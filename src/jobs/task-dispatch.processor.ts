import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bullmq';

import { queueConfig } from '../config/queue.config';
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
import { TaskDispatchService } from './task-dispatch.service';
import { TaskPollingService } from './task-polling.service';
import { TaskRetryService } from './task-retry.service';

@Injectable()
@Processor({ name: TASK_QUEUE_NAME, configKey: String(queueConfig.KEY) })
export class TaskDispatchProcessor extends WorkerHost {
  private readonly logger = new Logger(TaskDispatchProcessor.name);

  constructor(
    private readonly taskDispatchService: TaskDispatchService,
    private readonly taskPollingService: TaskPollingService,
    private readonly taskRetryService: TaskRetryService,
  ) {
    super();
  }

  async process(job: Job<TaskQueueJobData>): Promise<void> {
    switch (job.name) {
      case DISPATCH_TASK_JOB_NAME:
        this.logger.log(`Dispatching queued task ${job.data.taskId}.`);
        await this.taskDispatchService.dispatch(job.data as DispatchTaskJobData);
        return;
      case POLL_PROVIDER_TASK_JOB_NAME:
        this.logger.log(`Polling provider task for ${job.data.taskId}.`);
        await this.taskPollingService.poll(job.data as PollProviderTaskJobData);
        return;
      case RETRY_TASK_JOB_NAME:
        this.logger.log(`Retrying task ${job.data.taskId}.`);
        await this.taskRetryService.retry(job.data as RetryTaskJobData);
        return;
      default:
        this.logger.warn(`Skipping unsupported queue job ${job.name}.`);
    }
  }
}
