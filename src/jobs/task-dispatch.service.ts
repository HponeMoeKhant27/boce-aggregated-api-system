import { Injectable, Logger } from '@nestjs/common';
import {
  Prisma,
  ProviderTaskStatus,
  TaskEventType,
  TaskStatus,
} from '@prisma/client';

import { AppException } from '../common/errors/app-exception';
import { PrismaService } from '../prisma/prisma.service';
import { BoceProviderService } from '../providers/boce/boce-provider.service';
import {
  extractAvailableBalance,
  extractAvailablePoints,
  extractTaskId,
} from '../providers/boce/boce-task.utils';
import type { BoceRawCreateTaskResponse } from '../providers/boce/boce.types';
import type { DispatchTaskJobData } from './task-dispatch.types';
import {
  buildTaskStatusEvent,
  summarizeBatchJob,
  toJsonValue,
} from './task-orchestration.utils';
import { TaskQueueSchedulerService } from './task-queue-scheduler.service';

type ClaimedTask = {
  id: string;
  batchJobId: string;
  provider: string;
  targetUrl: string;
  attemptCount: number;
};

@Injectable()
export class TaskDispatchService {
  private readonly logger = new Logger(TaskDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly boceProviderService: BoceProviderService,
    private readonly taskQueueScheduler: TaskQueueSchedulerService,
  ) {}

  async dispatch(jobData: DispatchTaskJobData): Promise<void> {
    const task = await this.claimQueuedTask(jobData.taskId);

    if (!task) {
      return;
    }

    let providerTaskRecordId: string | null = null;
    let providerTaskId: string | null = null;
    let rawCreateResponse: BoceRawCreateTaskResponse | null = null;
    let providerTaskCreatedUpstream = false;

    try {
      await this.assertBoceBalance(task);

      const providerRequest = this.boceProviderService.buildCreateTaskRequest(task.targetUrl);
      const providerTaskRecord = await this.prisma.providerTask.create({
        data: {
          domainTaskId: task.id,
          provider: task.provider,
          status: ProviderTaskStatus.created,
          attemptNumber: task.attemptCount,
          providerRequest: toJsonValue(providerRequest),
        },
      });

      providerTaskRecordId = providerTaskRecord.id;

      rawCreateResponse = await this.boceProviderService.createTask(task.targetUrl);
      providerTaskId = extractTaskId(rawCreateResponse);
      providerTaskCreatedUpstream = true;

      await this.prisma.providerTask.update({
        where: { id: providerTaskRecordId },
        data: {
          providerTaskId,
          rawCreateResponse: toJsonValue(rawCreateResponse),
          lastError: null,
        },
      });

      await this.markProviderTaskCreated(
        task,
        providerTaskRecordId,
        providerTaskId,
      );
      await this.taskQueueScheduler.enqueuePollTask({
        providerTaskRecordId,
        taskId: task.id,
      });
    } catch (error) {
      const classification = await this.markTaskDispatchFailed(
        task,
        error,
        providerTaskRecordId,
        providerTaskCreatedUpstream,
        providerTaskId,
        rawCreateResponse,
      );

      if (classification.retryable) {
        await this.scheduleRetry(task.batchJobId, task.id, classification.reason);
      }
      throw error;
    }
  }

  private async assertBoceBalance(task: ClaimedTask): Promise<void> {
    const balanceResponse = await this.boceProviderService.getBalance();
    const availablePoints = extractAvailablePoints(balanceResponse);
    const minimumPoints = this.boceProviderService.getMinimumAvailablePoints();
    const availableBalance = tryExtractAvailableBalance(balanceResponse);

    await this.prisma.taskEvent.create({
      data: {
        batchJobId: task.batchJobId,
        domainTaskId: task.id,
        eventType: TaskEventType.balance_checked,
        payload: {
          availableBalance,
          availablePoints,
          minimumPoints,
          allowed: availablePoints >= minimumPoints,
        },
      },
    });

    if (availablePoints < minimumPoints) {
      throw new InsufficientBocePointsError(availablePoints, minimumPoints);
    }
  }

  private async claimQueuedTask(taskId: string): Promise<ClaimedTask | null> {
    const claimedTask = await this.prisma.$transaction(async (tx) => {
      const updatedTaskCount = await tx.domainTask.updateMany({
        where: {
          id: taskId,
          status: TaskStatus.queued,
        },
        data: {
          status: TaskStatus.dispatching,
          attemptCount: {
            increment: 1,
          },
          lastError: null,
        },
      });

      if (updatedTaskCount.count === 0) {
        return null;
      }

      const task = await tx.domainTask.findUniqueOrThrow({
        where: { id: taskId },
        select: {
          id: true,
          batchJobId: true,
          provider: true,
          targetUrl: true,
          attemptCount: true,
        },
      });

      await tx.taskEvent.create({
        data: buildTaskStatusEvent(task.batchJobId, task.id, TaskStatus.queued, {
          attemptNumber: task.attemptCount,
          toStatus: TaskStatus.dispatching,
        }),
      });

      await this.updateBatchJobSnapshot(tx, task.batchJobId);

      return task;
    });

    if (claimedTask) {
      return claimedTask;
    }

    const existingTask = await this.prisma.domainTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        status: true,
      },
    });

    if (!existingTask) {
      this.logger.warn(`Skipping missing task ${taskId}.`);
      return null;
    }

    this.logger.warn(
      `Skipping task ${existingTask.id} in status ${existingTask.status}; expected queued.`,
    );

    return null;
  }

  private async markProviderTaskCreated(
    task: ClaimedTask,
    providerTaskRecordId: string,
    providerTaskId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.domainTask.update({
        where: { id: task.id },
        data: {
          status: TaskStatus.provider_task_created,
          lastError: null,
        },
      });

      await tx.taskEvent.createMany({
        data: [
          buildTaskStatusEvent(task.batchJobId, task.id, TaskStatus.dispatching, {
            attemptNumber: task.attemptCount,
            toStatus: TaskStatus.provider_task_created,
          }),
          {
            batchJobId: task.batchJobId,
            domainTaskId: task.id,
            eventType: TaskEventType.provider_task_recorded,
            payload: {
              providerTaskRecordId,
              providerTaskId,
              attemptNumber: task.attemptCount,
            },
          },
        ],
      });

      await this.updateBatchJobSnapshot(tx, task.batchJobId);
    });
  }

  private async markTaskDispatchFailed(
    task: ClaimedTask,
    error: unknown,
    providerTaskRecordId: string | null,
    providerTaskCreatedUpstream: boolean,
    providerTaskId: string | null,
    rawCreateResponse: BoceRawCreateTaskResponse | null,
  ): Promise<{
    reason: string;
    retryable: boolean;
  }> {
    const classification = classifyDispatchFailure(error, providerTaskCreatedUpstream);
    const nextRetryAt = classification.retryable
      ? new Date(Date.now() + RETRY_DELAY_MS)
      : null;

    await this.prisma.$transaction(async (tx) => {
      if (providerTaskRecordId) {
        await tx.providerTask.update({
          where: { id: providerTaskRecordId },
          data: {
            ...(providerTaskCreatedUpstream && providerTaskId
              ? {
                  providerTaskId,
                  rawCreateResponse:
                    rawCreateResponse === null ? undefined : toJsonValue(rawCreateResponse),
                }
              : {}),
            status: classification.providerTaskStatus,
            lastError: classification.message,
          },
        });
      }

      await tx.domainTask.update({
        where: { id: task.id },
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
            domainTaskId: task.id,
            eventType: classification.eventType,
            payload: {
              message: classification.message,
              providerTaskCreatedUpstream,
              providerTaskRecordId,
              reason: classification.reason,
              retryable: classification.retryable,
            },
          },
          buildTaskStatusEvent(task.batchJobId, task.id, TaskStatus.dispatching, {
            error: classification.message,
            reason: classification.reason,
            retryable: classification.retryable,
            toStatus: classification.taskStatus,
          }),
        ],
      });

      await this.updateBatchJobSnapshot(tx, task.batchJobId);
    });

    return {
      reason: classification.reason,
      retryable: classification.retryable,
    };
  }

  private async scheduleRetry(
    batchJobId: string,
    taskId: string,
    reason: string,
  ): Promise<void> {
    try {
      await this.taskQueueScheduler.enqueueRetryTask({ taskId }, RETRY_DELAY_MS);
      await this.prisma.taskEvent.create({
        data: {
          batchJobId,
          domainTaskId: taskId,
          eventType: TaskEventType.task_retry_scheduled,
          payload: {
            nextRetryAt: new Date(Date.now() + RETRY_DELAY_MS).toISOString(),
            queueDelayMs: RETRY_DELAY_MS,
            reason,
          },
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Retry scheduling failed.';
      this.logger.warn(`Failed to schedule retry for task ${taskId}: ${message}`);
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

function getErrorMessage(error: unknown): string {
  if (error instanceof AppException) {
    return error.getErrorPayload().message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Task dispatch failed.';
}

function tryExtractAvailableBalance(error: unknown): number | null {
  try {
    return extractAvailableBalance(error as Parameters<typeof extractAvailableBalance>[0]);
  } catch {
    return null;
  }
}

function classifyDispatchFailure(
  error: unknown,
  providerTaskCreatedUpstream: boolean,
): {
  eventType: TaskEventType;
  message: string;
  providerTaskStatus: ProviderTaskStatus;
  reason: string;
  retryable: boolean;
  taskStatus: TaskStatus;
} {
  const message = getErrorMessage(error);

  if (error instanceof InsufficientBocePointsError) {
    return {
      eventType: TaskEventType.dispatch_blocked,
      message,
      providerTaskStatus: ProviderTaskStatus.failed,
      reason: 'insufficient_points',
      retryable: true,
      taskStatus: TaskStatus.failed_retryable,
    };
  }

  if (providerTaskCreatedUpstream) {
    return {
      eventType: TaskEventType.dispatch_failed,
      message,
      providerTaskStatus: ProviderTaskStatus.orphaned,
      reason: 'provider_task_persistence_incomplete',
      retryable: true,
      taskStatus: TaskStatus.failed_retryable,
    };
  }

  if (error instanceof AppException) {
    const code = error.getErrorPayload().code;

    if (code === 'upstream_timeout' || code === 'upstream_failure') {
      return {
        eventType: TaskEventType.dispatch_failed,
        message,
        providerTaskStatus: ProviderTaskStatus.failed,
        reason: code,
        retryable: true,
        taskStatus: TaskStatus.failed_retryable,
      };
    }

    if (code === 'malformed_upstream_payload') {
      return {
        eventType: TaskEventType.dispatch_failed,
        message,
        providerTaskStatus: ProviderTaskStatus.failed,
        reason: code,
        retryable: false,
        taskStatus: TaskStatus.failed_terminal,
      };
    }
  }

  return {
    eventType: TaskEventType.dispatch_failed,
    message,
    providerTaskStatus: ProviderTaskStatus.failed,
    reason: 'dispatch_error',
    retryable: false,
    taskStatus: TaskStatus.failed_terminal,
  };
}

class InsufficientBocePointsError extends Error {
  constructor(
    readonly availablePoints: number,
    readonly minimumPoints: number,
  ) {
    super(
      `Boce points ${availablePoints} are below the minimum ${minimumPoints}.`,
    );
  }
}

const RETRY_DELAY_MS = 5_000;
