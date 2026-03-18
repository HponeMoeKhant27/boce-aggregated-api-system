import { Injectable } from '@nestjs/common';
import { JobStatus, Prisma, TaskStatus } from '@prisma/client';

import { resourceNotFoundException } from '../common/errors/app-exception';
import {
  normalizeHttpUrl,
  normalizeIpWhitelist,
} from '../common/validation/network-input';
import { PrismaService } from '../prisma/prisma.service';
import { TASK_QUEUE_NAME } from '../queue/task-queue.constants';
import { CreateJobRequestDto } from './dto/create-job-request.dto';
import type {
  CreateJobResponse,
  CreateJobTaskInput,
  JobDetailsResponse,
  JobTaskListResponse,
  JobTaskResponse,
  TaskProvider,
} from './jobs.types';
import { readIpWhitelist } from './task-orchestration.utils';
import { TaskQueueSchedulerService } from './task-queue-scheduler.service';

const DEFAULT_PROVIDER: TaskProvider = 'boce';

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly taskQueueScheduler: TaskQueueSchedulerService,
  ) {}

  async createJob(request: CreateJobRequestDto): Promise<CreateJobResponse> {
    const input = this.validateCreateRequest(request);
    const createdJob = await this.prisma.$transaction(async (tx) => {
      const job = await tx.batchJob.create({
        data: {
          provider: DEFAULT_PROVIDER,
          status: JobStatus.received,
          requestedTaskCount: input.length,
          queuedTaskCount: 0,
        },
      });
      const tasks = await Promise.all(
        input.map((task) =>
          tx.domainTask.create({
            data: {
              batchJobId: job.id,
              provider: DEFAULT_PROVIDER,
              status: TaskStatus.pending,
              targetUrl: task.url,
              ipWhitelist: task.ipWhitelist,
            },
          }),
        ),
      );

      await tx.taskEvent.createMany({
        data: [
          {
            batchJobId: job.id,
            eventType: 'job_created',
            payload: { taskCount: input.length },
          },
          ...tasks.map((task) => ({
            batchJobId: job.id,
            domainTaskId: task.id,
            eventType: 'task_created' as const,
            payload: {
              url: task.targetUrl,
              provider: task.provider,
            },
          })),
        ],
      });

      return { job, tasks };
    });

    try {
      await this.taskQueueScheduler.enqueueDispatchTasks(
        createdJob.tasks.map((task) => ({
          jobId: createdJob.job.id,
          taskId: task.id,
          url: task.targetUrl,
          ipWhitelist: readIpWhitelist(task.ipWhitelist),
        })),
      );
      await this.prisma.$transaction([
        this.prisma.batchJob.update({
          where: { id: createdJob.job.id },
          data: {
            status: JobStatus.queued,
            queuedTaskCount: createdJob.tasks.length,
          },
        }),
        this.prisma.domainTask.updateMany({
          where: {
            id: {
              in: createdJob.tasks.map((task) => task.id),
            },
          },
          data: {
            status: TaskStatus.queued,
          },
        }),
      ]);
      await this.prisma.taskEvent.createMany({
        data: createdJob.tasks.map((task) => ({
          batchJobId: createdJob.job.id,
          domainTaskId: task.id,
          eventType: 'task_queued',
          payload: {
            queueName: TASK_QUEUE_NAME,
          },
        })),
      });
    } catch (error) {
      await this.markQueueFailure(
        createdJob.job.id,
        createdJob.tasks.map((task) => task.id),
        error,
      );
      throw error;
    }

    return {
      id: createdJob.job.id,
      provider: DEFAULT_PROVIDER,
      status: JobStatus.queued,
      taskCount: createdJob.job.requestedTaskCount,
      createdAt: createdJob.job.createdAt.toISOString(),
    };
  }

  async getJob(jobId: string): Promise<JobDetailsResponse> {
    const job = await this.prisma.batchJob.findUnique({
      where: { id: jobId },
    });

    if (!job) {
      throw resourceNotFoundException(`job ${jobId} was not found.`);
    }

    return {
      id: job.id,
      provider: job.provider as TaskProvider,
      status: job.status,
      requestedTaskCount: job.requestedTaskCount,
      queuedTaskCount: job.queuedTaskCount,
      completedTaskCount: job.completedTaskCount,
      failedTaskCount: job.failedTaskCount,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }

  async getJobTasks(jobId: string): Promise<JobTaskListResponse> {
    const job = await this.prisma.batchJob.findUnique({
      where: { id: jobId },
      include: {
        tasks: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!job) {
      throw resourceNotFoundException(`job ${jobId} was not found.`);
    }

    return {
      jobId: job.id,
      items: job.tasks.map((task) => this.mapTask(task)),
    };
  }

  private validateCreateRequest(request: CreateJobRequestDto): CreateJobTaskInput[] {
    return request.tasks.map((task) => ({
      url: normalizeHttpUrl(task.url),
      ipWhitelist: normalizeIpWhitelist(task.ipWhitelist),
    }));
  }

  private async markQueueFailure(
    jobId: string,
    taskIds: string[],
    error: unknown,
  ): Promise<void> {
    const message = error instanceof Error ? error.message : 'Queue enqueue failed.';

    await this.prisma.$transaction([
      this.prisma.batchJob.update({
        where: { id: jobId },
        data: {
          status: JobStatus.failed,
          queuedTaskCount: 0,
          failedTaskCount: taskIds.length,
        },
      }),
      this.prisma.domainTask.updateMany({
        where: {
          id: {
            in: taskIds,
          },
        },
        data: {
          status: TaskStatus.failed,
        },
      }),
      this.prisma.taskEvent.createMany({
        data: taskIds.map((taskId) => ({
          batchJobId: jobId,
          domainTaskId: taskId,
          eventType: 'task_enqueue_failed',
          payload: { message },
        })),
      }),
    ]);
  }

  private mapTask(task: {
    id: string;
    status: TaskStatus;
    provider: string;
    targetUrl: string;
    ipWhitelist: Prisma.JsonValue | null;
    attemptCount: number;
    createdAt: Date;
    updatedAt: Date;
  }): JobTaskResponse {
    return {
      id: task.id,
      status: task.status,
      provider: task.provider as TaskProvider,
      url: task.targetUrl,
      ipWhitelist: readIpWhitelist(task.ipWhitelist),
      attemptCount: task.attemptCount,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
    };
  }
}
