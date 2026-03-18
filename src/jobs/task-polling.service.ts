import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  Prisma,
  ProviderTaskStatus,
  TaskEventType,
  TaskStatus,
} from '@prisma/client';
import { ConfigType } from '@nestjs/config';

import {
  AppException,
  malformedUpstreamPayloadException,
} from '../common/errors/app-exception';
import { boceConfig } from '../config/boce.config';
import { AnomalyDetectionService } from '../detect/anomaly-detection.service';
import type { DetectAnomaly, DetectNormalizedUpstreamPayload } from '../detect/detect.types';
import { normalizeBoceResponse } from '../providers/boce/boce-response-normalizer';
import { BoceProviderService } from '../providers/boce/boce-provider.service';
import type { BoceRawTaskResultResponse } from '../providers/boce/boce.types';
import { PrismaService } from '../prisma/prisma.service';
import { WhitelistValidationService } from '../whitelist/whitelist-validation.service';
import type { PollProviderTaskJobData } from './task-dispatch.types';
import {
  buildTaskStatusEvent,
  readIpWhitelist,
  summarizeBatchJob,
  toJsonValue,
} from './task-orchestration.utils';
import { TaskQueueSchedulerService } from './task-queue-scheduler.service';

const RETRY_DELAY_MS = 5_000;

type ClaimedProviderTask = {
  batchJobId: string;
  ipWhitelist: string[];
  providerTaskId: string;
  providerTaskRecordId: string;
  taskId: string;
};

@Injectable()
export class TaskPollingService {
  private readonly logger = new Logger(TaskPollingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly boceProviderService: BoceProviderService,
    private readonly whitelistValidationService: WhitelistValidationService,
    private readonly anomalyDetectionService: AnomalyDetectionService,
    private readonly taskQueueScheduler: TaskQueueSchedulerService,
    @Inject(boceConfig.KEY)
    private readonly config: ConfigType<typeof boceConfig>,
  ) {}

  async poll(jobData: PollProviderTaskJobData): Promise<void> {
    const claimedTask = await this.claimProviderTaskForPolling(jobData);

    if (!claimedTask) {
      return;
    }

    try {
      await this.pollUntilCompleted(claimedTask);
    } catch (error) {
      const classification = await this.markPollingFailure(claimedTask, error);

      if (classification.retryable) {
        await this.scheduleRetry(
          claimedTask.batchJobId,
          claimedTask.taskId,
          classification.reason,
          classification.nextRetryAt,
        );
      }

      throw error;
    }
  }

  private async claimProviderTaskForPolling(
    jobData: PollProviderTaskJobData,
  ): Promise<ClaimedProviderTask | null> {
    return this.prisma.$transaction(async (tx) => {
      const providerTask = await tx.providerTask.findUnique({
        where: { id: jobData.providerTaskRecordId },
        select: {
          id: true,
          domainTaskId: true,
          providerTaskId: true,
          status: true,
        },
      });

      if (
        !providerTask ||
        providerTask.domainTaskId !== jobData.taskId ||
        providerTask.providerTaskId === null ||
        FINAL_PROVIDER_TASK_STATUSES.has(providerTask.status)
      ) {
        return null;
      }

      const task = await tx.domainTask.findUnique({
        where: { id: jobData.taskId },
        select: {
          id: true,
          batchJobId: true,
          ipWhitelist: true,
          status: true,
        },
      });

      if (!task || FINAL_TASK_STATUSES.has(task.status)) {
        return null;
      }

      const updatedTaskCount = await tx.domainTask.updateMany({
        where: {
          id: task.id,
          status: task.status,
        },
        data: {
          status: TaskStatus.polling,
          lastError: null,
          nextRetryAt: null,
        },
      });

      const updatedProviderTaskCount = await tx.providerTask.updateMany({
        where: {
          id: providerTask.id,
          status: providerTask.status,
        },
        data: {
          status: ProviderTaskStatus.polling,
          lastError: null,
        },
      });

      if (updatedTaskCount.count === 0 || updatedProviderTaskCount.count === 0) {
        return null;
      }

      if (task.status !== TaskStatus.polling) {
        await tx.taskEvent.create({
          data: buildTaskStatusEvent(task.batchJobId, task.id, task.status, {
            providerTaskRecordId: providerTask.id,
            toStatus: TaskStatus.polling,
          }),
        });
      }

      await this.updateBatchJobSnapshot(tx, task.batchJobId);

      return {
        batchJobId: task.batchJobId,
        ipWhitelist: readIpWhitelist(task.ipWhitelist),
        providerTaskId: providerTask.providerTaskId,
        providerTaskRecordId: providerTask.id,
        taskId: task.id,
      };
    });
  }

  private async pollUntilCompleted(task: ClaimedProviderTask): Promise<void> {
    const deadline = Date.now() + this.config.taskTimeoutMs;

    while (true) {
      await this.prisma.providerTask.update({
        where: { id: task.providerTaskRecordId },
        data: {
          pollCount: {
            increment: 1,
          },
        },
      });

      const rawResponse = await this.boceProviderService.getResult(task.providerTaskId);

      await this.prisma.providerTask.update({
        where: { id: task.providerTaskRecordId },
        data: {
          lastError: null,
          lastRawResult: toJsonValue(rawResponse),
        },
      });

      if (isTaskDone(rawResponse)) {
        const normalizedProviderResult = normalizeBoceResponse(rawResponse);
        const whitelistAnomalies = this.whitelistValidationService.validate(
          normalizedProviderResult.regions,
          task.ipWhitelist,
        );
        const anomalies = this.anomalyDetectionService.collect(
          normalizedProviderResult.regions,
          whitelistAnomalies,
        );

        await this.persistCompletedResult(task, rawResponse, {
          ...normalizedProviderResult,
          anomalies,
        });
        return;
      }

      if (Date.now() >= deadline) {
        throw new ProviderTaskPollingTimeoutError(task.providerTaskId);
      }

      await wait(this.config.pollIntervalMs);
    }
  }

  private async persistCompletedResult(
    task: ClaimedProviderTask,
    rawResponse: BoceRawTaskResultResponse,
    normalizedResult: DetectNormalizedUpstreamPayload & {
      anomalies: DetectAnomaly[];
    },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.providerTask.update({
        where: { id: task.providerTaskRecordId },
        data: {
          lastError: null,
          lastRawResult: toJsonValue(rawResponse),
          normalizedResult: toJsonValue(normalizedResult),
          status: ProviderTaskStatus.completed,
        },
      });

      await tx.domainTask.update({
        where: { id: task.taskId },
        data: {
          status: TaskStatus.completed,
          lastError: null,
          nextRetryAt: null,
        },
      });

      await tx.taskEvent.create({
        data: buildTaskStatusEvent(task.batchJobId, task.taskId, TaskStatus.polling, {
          providerTaskRecordId: task.providerTaskRecordId,
          toStatus: TaskStatus.completed,
        }),
      });

      await this.updateBatchJobSnapshot(tx, task.batchJobId);
    });
  }

  private async markPollingFailure(
    task: ClaimedProviderTask,
    error: unknown,
  ): Promise<{
    nextRetryAt: Date | null;
    reason: string;
    retryable: boolean;
  }> {
    const classification = classifyPollingFailure(error);
    const nextRetryAt = classification.retryable
      ? new Date(Date.now() + RETRY_DELAY_MS)
      : null;

    await this.prisma.$transaction(async (tx) => {
      await tx.providerTask.update({
        where: { id: task.providerTaskRecordId },
        data: {
          lastError: classification.message,
          status: classification.providerTaskStatus,
        },
      });

      await tx.domainTask.update({
        where: { id: task.taskId },
        data: {
          status: classification.taskStatus,
          lastError: classification.message,
          nextRetryAt,
        },
      });

      await tx.taskEvent.createMany({
        data: [
          {
            batchJobId: task.batchJobId,
            domainTaskId: task.taskId,
            eventType: TaskEventType.dispatch_failed,
            payload: {
              message: classification.message,
              providerTaskRecordId: task.providerTaskRecordId,
              providerTaskId: task.providerTaskId,
              reason: classification.reason,
              retryable: classification.retryable,
            },
          },
          buildTaskStatusEvent(task.batchJobId, task.taskId, TaskStatus.polling, {
            error: classification.message,
            providerTaskRecordId: task.providerTaskRecordId,
            reason: classification.reason,
            retryable: classification.retryable,
            toStatus: classification.taskStatus,
          }),
        ],
      });

      await this.updateBatchJobSnapshot(tx, task.batchJobId);
    });

    return {
      nextRetryAt,
      reason: classification.reason,
      retryable: classification.retryable,
    };
  }

  private async scheduleRetry(
    batchJobId: string,
    taskId: string,
    reason: string,
    nextRetryAt: Date | null,
  ): Promise<void> {
    if (!nextRetryAt) {
      return;
    }

    try {
      await this.taskQueueScheduler.enqueueRetryTask({ taskId }, RETRY_DELAY_MS);
      await this.prisma.taskEvent.create({
        data: {
          batchJobId,
          domainTaskId: taskId,
          eventType: TaskEventType.task_retry_scheduled,
          payload: {
            nextRetryAt: nextRetryAt.toISOString(),
            queueDelayMs: RETRY_DELAY_MS,
            reason,
          },
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Retry scheduling failed.';
      this.logger.warn(`Failed to schedule polling retry for task ${taskId}: ${message}`);
    }
  }

  private async updateBatchJobSnapshot(
    tx: Prisma.TransactionClient,
    batchJobId: string,
  ): Promise<void> {
    const tasks = await tx.domainTask.findMany({
      where: { batchJobId },
      select: { status: true },
    });

    const snapshot = summarizeBatchJob(tasks.map((task) => task.status));

    await tx.batchJob.update({
      where: { id: batchJobId },
      data: {
        status: snapshot.status,
        queuedTaskCount: snapshot.queuedTaskCount,
        completedTaskCount: snapshot.completedTaskCount,
        failedTaskCount: snapshot.failedTaskCount,
      },
    });
  }
}

function classifyPollingFailure(error: unknown): {
  message: string;
  providerTaskStatus: ProviderTaskStatus;
  reason: string;
  retryable: boolean;
  taskStatus: TaskStatus;
} {
  const message = getErrorMessage(error);

  if (error instanceof ProviderTaskPollingTimeoutError) {
    return {
      message,
      providerTaskStatus: ProviderTaskStatus.timed_out,
      reason: 'provider_task_timeout',
      retryable: false,
      taskStatus: TaskStatus.timed_out,
    };
  }

  if (error instanceof AppException) {
    const code = error.getErrorPayload().code;

    if (code === 'upstream_timeout' || code === 'upstream_failure') {
      return {
        message,
        providerTaskStatus: ProviderTaskStatus.orphaned,
        reason: code,
        retryable: true,
        taskStatus: TaskStatus.failed_retryable,
      };
    }

    if (code === 'malformed_upstream_payload') {
      return {
        message,
        providerTaskStatus: ProviderTaskStatus.failed,
        reason: code,
        retryable: false,
        taskStatus: TaskStatus.failed_terminal,
      };
    }
  }

  return {
    message,
    providerTaskStatus: ProviderTaskStatus.failed,
    reason: 'polling_error',
    retryable: false,
    taskStatus: TaskStatus.failed_terminal,
  };
}

function getErrorMessage(error: unknown): string {
  if (error instanceof AppException) {
    return error.getErrorPayload().message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Task polling failed.';
}

function isTaskDone(rawResponse: BoceRawTaskResultResponse): boolean {
  if (!isRecord(rawResponse)) {
    throw malformedUpstreamPayloadException();
  }

  const { done } = rawResponse;

  return done === true || done === 1 || done === '1' || done === 'true';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

class ProviderTaskPollingTimeoutError extends Error {
  constructor(readonly providerTaskId: string) {
    super(`Provider task ${providerTaskId} exceeded the polling timeout.`);
  }
}

const FINAL_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.completed,
  TaskStatus.failed,
  TaskStatus.failed_terminal,
  TaskStatus.timed_out,
  TaskStatus.cancelled,
]);

const FINAL_PROVIDER_TASK_STATUSES = new Set<ProviderTaskStatus>([
  ProviderTaskStatus.completed,
  ProviderTaskStatus.failed,
  ProviderTaskStatus.timed_out,
]);
