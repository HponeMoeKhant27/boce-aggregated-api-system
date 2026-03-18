export const DISPATCH_TASK_JOB_NAME = 'dispatch-boce-task';
export const POLL_PROVIDER_TASK_JOB_NAME = 'poll-boce-task';
export const RETRY_TASK_JOB_NAME = 'retry-boce-task';

export interface DispatchTaskJobData {
  jobId: string;
  taskId: string;
  url: string;
  ipWhitelist: string[];
}

export interface PollProviderTaskJobData {
  taskId: string;
  providerTaskRecordId: string;
}

export interface RetryTaskJobData {
  taskId: string;
}

export type TaskQueueJobData =
  | DispatchTaskJobData
  | PollProviderTaskJobData
  | RetryTaskJobData;
