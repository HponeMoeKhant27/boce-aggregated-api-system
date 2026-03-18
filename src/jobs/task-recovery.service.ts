import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Prisma, ProviderTaskStatus, TaskEventType, TaskStatus } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  buildTaskStatusEvent,
  summarizeBatchJob,
} from './task-orchestration.utils';
import { TaskQueueSchedulerService } from './task-queue-scheduler.service';

@Injectable()
export class TaskRecoveryService implements OnModuleInit {
  private readonly logger = new Logger(TaskRecoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly taskQueueScheduler: TaskQueueSchedulerService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.recoverOutstandingTasks();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Startup recovery failed.';
      this.logger.error(`Failed startup task recovery: ${message}`);
    }
  }

  private async recoverOutstandingTasks(): Promise<void> {
    await this.recoverStaleDispatchingTasks();
    await this.recoverFailedRetryableTasks();
    await this.recoverUnfinishedProviderTasks();
  }

  private async recoverStaleDispatchingTasks(): Promise<void> {
    const tasks = await this.prisma.domainTask.findMany({
      where: {
        status: TaskStatus.dispatching,
      },
      select: {
        batchJobId: true,
        id: true,
      },
    });

    for (const task of tasks) {
      const recovered = await this.prisma.$transaction(async (tx) => {
        const updatedTaskCount = await tx.domainTask.updateMany({
          where: {
            id: task.id,
            status: TaskStatus.dispatching,
          },
          data: {
            status: TaskStatus.failed_retryable,
            lastError: 'Task recovery resumed after an interrupted dispatch.',
            nextRetryAt: new Date(),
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
                reason: 'stale_dispatching_task',
                strategy: 'retry',
              },
            },
            buildTaskStatusEvent(
              task.batchJobId,
              task.id,
              TaskStatus.dispatching,
              {
                reason: 'stale_dispatching_task',
                retryable: true,
                toStatus: TaskStatus.failed_retryable,
              },
            ),
          ],
        });

        await this.updateBatchJobSnapshot(tx, task.batchJobId);

        return true;
      });

      if (recovered) {
        await this.taskQueueScheduler.enqueueRetryTask({ taskId: task.id }, 0);
      }
    }
  }

  private async recoverFailedRetryableTasks(): Promise<void> {
    const tasks = await this.prisma.domainTask.findMany({
      where: {
        status: TaskStatus.failed_retryable,
        OR: [
          { nextRetryAt: null },
          { nextRetryAt: { lte: new Date() } },
        ],
      },
      select: {
        batchJobId: true,
        id: true,
      },
    });

    for (const task of tasks) {
      await this.prisma.taskEvent.create({
        data: {
          batchJobId: task.batchJobId,
          domainTaskId: task.id,
          eventType: TaskEventType.task_recovered,
          payload: {
            reason: 'startup_retry_recovery',
            strategy: 'retry',
          },
        },
      });
      await this.taskQueueScheduler.enqueueRetryTask({ taskId: task.id }, 0);
    }
  }

  private async recoverUnfinishedProviderTasks(): Promise<void> {
    const providerTasks = await this.prisma.providerTask.findMany({
      where: {
        status: {
          in: [
            ProviderTaskStatus.created,
            ProviderTaskStatus.polling,
            ProviderTaskStatus.orphaned,
          ],
        },
        domainTask: {
          status: {
            in: [
              TaskStatus.dispatching,
              TaskStatus.provider_task_created,
              TaskStatus.polling,
            ],
          },
        },
      },
      select: {
        domainTask: {
          select: {
            batchJobId: true,
            id: true,
          },
        },
        id: true,
        providerTaskId: true,
      },
    });

    for (const providerTask of providerTasks) {
      if (!providerTask.providerTaskId) {
        await this.taskQueueScheduler.enqueueRetryTask(
          { taskId: providerTask.domainTask.id },
          0,
        );
        continue;
      }

      await this.prisma.taskEvent.create({
        data: {
          batchJobId: providerTask.domainTask.batchJobId,
          domainTaskId: providerTask.domainTask.id,
          eventType: TaskEventType.task_recovered,
          payload: {
            providerTaskId: providerTask.providerTaskId,
            providerTaskRecordId: providerTask.id,
            reason: 'startup_provider_task_recovery',
            strategy: 'poll',
          },
        },
      });

      await this.taskQueueScheduler.enqueuePollTask({
        providerTaskRecordId: providerTask.id,
        taskId: providerTask.domainTask.id,
      });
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
