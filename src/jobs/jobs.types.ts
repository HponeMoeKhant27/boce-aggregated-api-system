import { JobStatus, TaskStatus } from '@prisma/client';

export type TaskProvider = 'boce';

export interface CreateJobTaskInput {
  url: string;
  ipWhitelist: string[];
}

export interface CreateJobResponse {
  id: string;
  provider: TaskProvider;
  status: JobStatus;
  taskCount: number;
  createdAt: string;
}

export interface JobDetailsResponse {
  id: string;
  provider: TaskProvider;
  status: JobStatus;
  requestedTaskCount: number;
  queuedTaskCount: number;
  completedTaskCount: number;
  failedTaskCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface JobTaskResponse {
  id: string;
  status: TaskStatus;
  provider: TaskProvider;
  url: string;
  ipWhitelist: string[];
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface JobTaskListResponse {
  jobId: string;
  items: JobTaskResponse[];
}
