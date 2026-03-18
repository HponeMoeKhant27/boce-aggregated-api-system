import { Injectable, Logger } from '@nestjs/common';
import { Prisma, ProviderTaskStatus, TaskEventType, TaskStatus } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type { RetryTaskJobData } from './task-dispatch.types';
import {
  buildTaskStatusEvent,
  readIpWhitelist,
  summarizeBatchJob,
} from './task-orchestration.utils';
import { TaskDispatchService } from './task-dispatch.service';
import { TaskPollingService } from './task-polling.service';

@Injectable()
export class TaskRetryService {
  private readonly logger = new Logger(TaskRetryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly taskDispatchService: TaskDispatchService,
    private readonly taskPollingService: TaskPollingService,
  ) {}

  async retry(jobData: RetryTaskJobData): Promise<void> {
    const task = await this.prisma.domainTask.findUnique({
      where: { id: jobData.taskId },
      include: {
        providerTasks: {
          orderBy: [{ attemptNumber: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    });

    if (!task) {
      this.logger.warn(`Skipping retry for missing task ${jobData.taskId}.`);
      return;
    }

    if (task.status !== TaskStatus.failed_retryable) {
      this.logger.warn(
        `Skipping retry for task ${task.id} in status ${task.status}; expected failed_retryable.`,
      );
      return;
    }

    if (task.nextRetryAt && task.nextRetryAt.getTime() > Date.now()) {
      this.logger.warn(`Skipping early retry for task ${task.id}.`);
      return;
    }

    const latestProviderTask = task.providerTasks[0] ?? null;

    if (
      latestProviderTask?.providerTaskId &&
      RETRYABLE_PROVIDER_TASK_STATUSES.has(latestProviderTask.status)
    ) {
      await this.taskPollingService.poll({
        providerTaskRecordId: latestProviderTask.id,
        taskId: task.id,
      });
      return;
    }

    const taskRequeued = await this.requeueTaskForDispatch(task.id);

    if (!taskRequeued) {
      return;
    }

    await this.taskDispatchService.dispatch({
      ipWhitelist: readIpWhitelist(task.ipWhitelist),
      jobId: task.batchJobId,
      taskId: task.id,
      url: task.targetUrl,
    });
  }

  private async requeueTaskForDispatch(taskId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.domainTask.findUnique({
        where: { id: taskId },
        select: {
          batchJobId: true,
          id: true,
          status: true,
        },
      });

      if (!task || task.status !== TaskStatus.failed_retryable) {
        return false;
      }

      const updatedTaskCount = await tx.domainTask.updateMany({
        where: {
          id: task.id,
          status: TaskStatus.failed_retryable,
        },
        data: {
          status: TaskStatus.queued,
          lastError: null,
          nextRetryAt: null,
        },
      });

      if (updatedTaskCount.count === 0) {
        return false;
      }

      await tx.taskEvent.createMany({
        data: [
          {
            batchJobId: task.batchJobId,
            domainTaskId: task.id,
            eventType: TaskEventType.task_recovered,
            payload: {
              strategy: 'dispatch',
            },
          },
          buildTaskStatusEvent(
            task.batchJobId,
            task.id,
            TaskStatus.failed_retryable,
            {
              toStatus: TaskStatus.queued,
            },
          ),
        ],
      });

      await this.updateBatchJobSnapshot(tx, task.batchJobId);

      return true;
    });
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

const RETRYABLE_PROVIDER_TASK_STATUSES = new Set<ProviderTaskStatus>([
  ProviderTaskStatus.created,
  ProviderTaskStatus.polling,
  ProviderTaskStatus.orphaned,
]);
