import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';

import { TASK_QUEUE_NAME } from '../queue/task-queue.constants';
import {
  DISPATCH_TASK_JOB_NAME,
  POLL_PROVIDER_TASK_JOB_NAME,
  RETRY_TASK_JOB_NAME,
  type DispatchTaskJobData,
  type PollProviderTaskJobData,
  type RetryTaskJobData,
  type TaskQueueJobData,
} from './task-dispatch.types';

@Injectable()
export class TaskQueueSchedulerService {
  constructor(
    @InjectQueue(TASK_QUEUE_NAME)
    private readonly taskQueue: Queue<TaskQueueJobData>,
  ) {}

  async enqueueDispatchTasks(tasks: DispatchTaskJobData[]): Promise<void> {
    await this.taskQueue.addBulk(
      tasks.map((task) => ({
        name: DISPATCH_TASK_JOB_NAME,
        data: task,
        opts: {
          jobId: task.taskId,
          removeOnComplete: 1000,
          removeOnFail: false,
        },
      })),
    );
  }

  async enqueuePollTask(data: PollProviderTaskJobData): Promise<void> {
    await this.taskQueue.add(POLL_PROVIDER_TASK_JOB_NAME, data, {
      jobId: `poll-${data.providerTaskRecordId}`,
      removeOnComplete: 1000,
      removeOnFail: false,
    });
  }

  async enqueueRetryTask(data: RetryTaskJobData, delayMs: number): Promise<void> {
    await this.taskQueue.add(RETRY_TASK_JOB_NAME, data, {
      delay: delayMs,
      jobId: `retry-${data.taskId}`,
      removeOnComplete: 1000,
      removeOnFail: false,
    });
  }
}
