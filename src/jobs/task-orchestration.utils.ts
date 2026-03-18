import { JobStatus, Prisma, TaskEventType, TaskStatus } from '@prisma/client';

export function buildTaskStatusEvent(
  batchJobId: string,
  taskId: string,
  fromStatus: TaskStatus,
  payload: Record<string, Prisma.JsonValue>,
): Prisma.TaskEventCreateManyInput {
  return {
    batchJobId,
    domainTaskId: taskId,
    eventType: TaskEventType.task_status_updated,
    payload: {
      fromStatus,
      ...payload,
    },
  };
}

export function readIpWhitelist(value: Prisma.JsonValue | null): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === 'string');
}

export function summarizeBatchJob(taskStatuses: TaskStatus[]): {
  status: JobStatus;
  queuedTaskCount: number;
  completedTaskCount: number;
  failedTaskCount: number;
} {
  const queuedTaskCount = taskStatuses.filter(
    (status) => status === TaskStatus.queued,
  ).length;
  const completedTaskCount = taskStatuses.filter((status) =>
    COMPLETED_TASK_STATUSES.has(status),
  ).length;
  const failedTaskCount = taskStatuses.filter((status) =>
    FAILED_TASK_STATUSES.has(status),
  ).length;
  const hasRunningProviderTask = taskStatuses.some((status) =>
    RUNNING_PROVIDER_TASK_STATUSES.has(status),
  );
  const activeTaskCount = taskStatuses.filter((status) =>
    ACTIVE_TASK_STATUSES.has(status),
  ).length;
  const pendingTaskCount = taskStatuses.filter(
    (status) => status === TaskStatus.pending,
  ).length;

  if (taskStatuses.length === 0) {
    return {
      status: JobStatus.received,
      queuedTaskCount,
      completedTaskCount,
      failedTaskCount,
    };
  }

  let status: JobStatus = JobStatus.in_progress;

  if (queuedTaskCount === taskStatuses.length) {
    status = JobStatus.queued;
  } else if (completedTaskCount === taskStatuses.length) {
    status = JobStatus.completed;
  } else if (failedTaskCount === taskStatuses.length) {
    status = JobStatus.failed;
  } else if (completedTaskCount + failedTaskCount === taskStatuses.length) {
    status = JobStatus.partially_completed;
  } else if (failedTaskCount > 0) {
    status = JobStatus.partially_completed;
  } else if (hasRunningProviderTask) {
    status = JobStatus.running;
  } else if (activeTaskCount > 0 || pendingTaskCount > 0 || queuedTaskCount > 0) {
    status = JobStatus.in_progress;
  }

  return {
    status,
    queuedTaskCount,
    completedTaskCount,
    failedTaskCount,
  };
}

export function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

const ACTIVE_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.in_progress,
  TaskStatus.dispatching,
  TaskStatus.provider_task_created,
  TaskStatus.polling,
  TaskStatus.succeeded,
]);

const RUNNING_PROVIDER_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.provider_task_created,
  TaskStatus.polling,
  TaskStatus.succeeded,
  TaskStatus.completed,
]);

const COMPLETED_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.succeeded,
  TaskStatus.completed,
]);

const FAILED_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.failed_retryable,
  TaskStatus.failed_terminal,
  TaskStatus.timed_out,
  TaskStatus.failed,
  TaskStatus.cancelled,
]);
