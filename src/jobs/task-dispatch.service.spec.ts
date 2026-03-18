import { TaskStatus, TaskEventType } from '@prisma/client';

import { upstreamFailureException } from '../common/errors/app-exception';
import { TaskDispatchService } from './task-dispatch.service';
import type { DispatchTaskJobData } from './task-dispatch.types';

describe('TaskDispatchService', () => {
  const domainTaskFindUniqueMock = jest.fn();
  const domainTaskFindUniqueOrThrowMock = jest.fn();
  const domainTaskFindManyMock = jest.fn();
  const domainTaskUpdateManyMock = jest.fn();
  const batchJobUpdateMock = jest.fn();
  const domainTaskUpdateMock = jest.fn();
  const providerTaskCreateMock = jest.fn();
  const providerTaskUpdateMock = jest.fn();
  const taskEventCreateMock = jest.fn();
  const taskEventCreateManyMock = jest.fn();
  const transactionMock = jest.fn();
  const getBalanceMock = jest.fn();
  const createTaskMock = jest.fn();
  const buildCreateTaskRequestMock = jest.fn();
  const getMinimumAvailablePointsMock = jest.fn();
  const enqueuePollTaskMock = jest.fn();
  const enqueueRetryTaskMock = jest.fn();

  const prismaMock = {
    $transaction: transactionMock,
    domainTask: {
      findUnique: domainTaskFindUniqueMock,
    },
    providerTask: {
      create: providerTaskCreateMock,
      update: providerTaskUpdateMock,
    },
    taskEvent: {
      create: taskEventCreateMock,
    },
  };

  const boceProviderServiceMock = {
    getBalance: getBalanceMock,
    createTask: createTaskMock,
    buildCreateTaskRequest: buildCreateTaskRequestMock,
    getMinimumAvailablePoints: getMinimumAvailablePointsMock,
  };

  const taskQueueSchedulerMock = {
    enqueuePollTask: enqueuePollTaskMock,
    enqueueRetryTask: enqueueRetryTaskMock,
  };

  const service = new TaskDispatchService(
    prismaMock as never,
    boceProviderServiceMock as never,
    taskQueueSchedulerMock as never,
  );

  const jobData: DispatchTaskJobData = {
    jobId: 'job-1',
    taskId: 'task-1',
    url: 'https://example.com/health',
    ipWhitelist: [],
  };

  beforeEach(() => {
    domainTaskFindUniqueMock.mockReset();
    domainTaskFindUniqueOrThrowMock.mockReset();
    domainTaskFindManyMock.mockReset();
    domainTaskUpdateManyMock.mockReset();
    batchJobUpdateMock.mockReset();
    domainTaskUpdateMock.mockReset();
    providerTaskCreateMock.mockReset();
    providerTaskUpdateMock.mockReset();
    taskEventCreateMock.mockReset();
    taskEventCreateManyMock.mockReset();
    transactionMock.mockReset();
    getBalanceMock.mockReset();
    createTaskMock.mockReset();
    buildCreateTaskRequestMock.mockReset();
    getMinimumAvailablePointsMock.mockReset();
    enqueuePollTaskMock.mockReset();
    enqueueRetryTaskMock.mockReset();

    transactionMock.mockImplementation(async (callback: unknown) => {
      if (typeof callback !== 'function') {
        throw new Error('Unexpected transaction call.');
      }

      return callback({
        batchJob: {
          update: batchJobUpdateMock,
        },
        domainTask: {
          findUniqueOrThrow: domainTaskFindUniqueOrThrowMock,
          findMany: domainTaskFindManyMock,
          updateMany: domainTaskUpdateManyMock,
          update: domainTaskUpdateMock,
        },
        providerTask: {
          create: providerTaskCreateMock,
          update: providerTaskUpdateMock,
        },
        taskEvent: {
          create: taskEventCreateMock,
          createMany: taskEventCreateManyMock,
        },
      });
    });
  });

  it('claims a queued task atomically and records the created provider task', async () => {
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    domainTaskFindUniqueOrThrowMock.mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      provider: 'boce',
      targetUrl: 'https://example.com/health',
      attemptCount: 1,
    });
    domainTaskFindManyMock
      .mockResolvedValueOnce([{ status: TaskStatus.dispatching }])
      .mockResolvedValueOnce([{ status: TaskStatus.provider_task_created }]);
    getBalanceMock.mockResolvedValue({
      data: {
        balance: '12.5',
        point: '15',
      },
    });
    getMinimumAvailablePointsMock.mockReturnValue(1);
    buildCreateTaskRequestMock.mockReturnValue({
      node_ids: ['node-a'],
      host: 'https://example.com/health',
    });
    providerTaskCreateMock.mockResolvedValue({
      id: 'provider-record-1',
    });
    createTaskMock.mockResolvedValue({
      data: {
        task_id: 'provider-task-1',
      },
    });
    enqueuePollTaskMock.mockResolvedValue(undefined);

    await service.dispatch(jobData);

    expect(domainTaskUpdateManyMock).toHaveBeenCalledWith({
      where: {
        id: 'task-1',
        status: 'queued',
      },
      data: {
        status: 'dispatching',
        attemptCount: {
          increment: 1,
        },
        lastError: null,
      },
    });
    expect(getBalanceMock).toHaveBeenCalledTimes(1);
    expect(createTaskMock).toHaveBeenCalledWith('https://example.com/health');
    expect(taskEventCreateMock).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        eventType: TaskEventType.balance_checked,
        payload: expect.objectContaining({
          availableBalance: 12.5,
          availablePoints: 15,
          minimumPoints: 1,
          allowed: true,
        }),
      }),
    });
    expect(batchJobUpdateMock).toHaveBeenNthCalledWith(1, {
      where: { id: 'job-1' },
      data: {
        status: 'in_progress',
        queuedTaskCount: 0,
        completedTaskCount: 0,
        failedTaskCount: 0,
      },
    });
    expect(providerTaskCreateMock).toHaveBeenCalledWith({
      data: {
        domainTaskId: 'task-1',
        provider: 'boce',
        status: 'created',
        attemptNumber: 1,
        providerRequest: {
          node_ids: ['node-a'],
          host: 'https://example.com/health',
        },
      },
    });
    expect(providerTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'provider-record-1' },
      data: {
        providerTaskId: 'provider-task-1',
        rawCreateResponse: {
          data: {
            task_id: 'provider-task-1',
          },
        },
        lastError: null,
      },
    });
    expect(domainTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: {
        status: 'provider_task_created',
        lastError: null,
      },
    });
    expect(taskEventCreateManyMock).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          eventType: 'task_status_updated',
          payload: expect.objectContaining({
            fromStatus: 'dispatching',
            toStatus: 'provider_task_created',
            attemptNumber: 1,
          }),
        }),
        expect.objectContaining({
          eventType: 'provider_task_recorded',
          payload: expect.objectContaining({
            providerTaskRecordId: 'provider-record-1',
            providerTaskId: 'provider-task-1',
            attemptNumber: 1,
          }),
        }),
      ]),
    });
    expect(batchJobUpdateMock).toHaveBeenNthCalledWith(2, {
      where: { id: 'job-1' },
      data: {
        status: 'running',
        queuedTaskCount: 0,
        completedTaskCount: 0,
        failedTaskCount: 0,
      },
    });
    expect(enqueuePollTaskMock).toHaveBeenCalledWith({
      providerTaskRecordId: 'provider-record-1',
      taskId: 'task-1',
    });
  });

  it('records retryable dispatch blocking and keeps mixed batches partially completed', async () => {
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    domainTaskFindUniqueOrThrowMock.mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      provider: 'boce',
      targetUrl: 'https://example.com/health',
      attemptCount: 1,
    });
    domainTaskFindManyMock
      .mockResolvedValueOnce([{ status: TaskStatus.dispatching }, { status: TaskStatus.queued }])
      .mockResolvedValueOnce([
        { status: TaskStatus.failed_retryable },
        { status: TaskStatus.provider_task_created },
      ]);
    getBalanceMock.mockResolvedValue({
      data: {
        point: 0,
      },
    });
    getMinimumAvailablePointsMock.mockReturnValue(1);
    providerTaskCreateMock.mockResolvedValue({
      id: 'provider-record-1',
    });
    buildCreateTaskRequestMock.mockReturnValue({
      node_ids: ['node-a'],
      host: 'https://example.com/health',
    });
    createTaskMock.mockResolvedValue({
      data: {
        task_id: 'provider-task-1',
      },
    });
    enqueueRetryTaskMock.mockResolvedValue(undefined);

    await expect(service.dispatch(jobData)).rejects.toThrow(
      'Boce points 0 are below the minimum 1.',
    );

    expect(providerTaskCreateMock).not.toHaveBeenCalled();
    expect(domainTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: expect.objectContaining({
        status: 'failed_retryable',
        lastError: 'Boce points 0 are below the minimum 1.',
        nextRetryAt: expect.any(Date),
      }),
    });
    expect(taskEventCreateManyMock).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          eventType: 'dispatch_blocked',
          payload: expect.objectContaining({
            reason: 'insufficient_points',
            retryable: true,
          }),
        }),
        expect.objectContaining({
          eventType: 'task_status_updated',
          payload: expect.objectContaining({
            fromStatus: 'dispatching',
            toStatus: 'failed_retryable',
            reason: 'insufficient_points',
            retryable: true,
          }),
        }),
      ]),
    });
    expect(batchJobUpdateMock).toHaveBeenNthCalledWith(2, {
      where: { id: 'job-1' },
      data: {
        status: 'partially_completed',
        queuedTaskCount: 0,
        completedTaskCount: 0,
        failedTaskCount: 1,
      },
    });
    expect(enqueueRetryTaskMock).toHaveBeenCalledWith({ taskId: 'task-1' }, 5000);
  });

  it('marks upstream dispatch failures as retryable after the atomic claim', async () => {
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    domainTaskFindUniqueOrThrowMock.mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      provider: 'boce',
      targetUrl: 'https://example.com/health',
      attemptCount: 1,
    });
    domainTaskFindManyMock
      .mockResolvedValueOnce([{ status: TaskStatus.dispatching }])
      .mockResolvedValueOnce([{ status: TaskStatus.failed_retryable }]);
    getBalanceMock.mockResolvedValue({
      data: {
        point: 10,
      },
    });
    getMinimumAvailablePointsMock.mockReturnValue(0);
    buildCreateTaskRequestMock.mockReturnValue({
      node_ids: ['node-a'],
      host: 'https://example.com/health',
    });
    providerTaskCreateMock.mockResolvedValue({
      id: 'provider-record-1',
    });
    createTaskMock.mockRejectedValue(upstreamFailureException());
    enqueueRetryTaskMock.mockResolvedValue(undefined);

    await expect(service.dispatch(jobData)).rejects.toThrow();

    expect(providerTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'provider-record-1' },
      data: {
        status: 'failed',
        lastError: 'Boce API request failed.',
      },
    });
    expect(domainTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: expect.objectContaining({
        status: 'failed_retryable',
        lastError: 'Boce API request failed.',
        nextRetryAt: expect.any(Date),
      }),
    });
    expect(taskEventCreateManyMock).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({
          eventType: 'dispatch_failed',
          payload: expect.objectContaining({
            reason: 'upstream_failure',
            retryable: true,
          }),
        }),
        expect.objectContaining({
          eventType: 'task_status_updated',
          payload: expect.objectContaining({
            toStatus: 'failed_retryable',
            retryable: true,
          }),
        }),
      ]),
    });
    expect(enqueueRetryTaskMock).toHaveBeenCalledWith({ taskId: 'task-1' }, 5000);
  });

  it('reconciles upstream-created tasks when poll scheduling fails after persistence', async () => {
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    domainTaskFindUniqueOrThrowMock.mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      provider: 'boce',
      targetUrl: 'https://example.com/health',
      attemptCount: 1,
    });
    domainTaskFindManyMock
      .mockResolvedValueOnce([{ status: TaskStatus.dispatching }])
      .mockResolvedValueOnce([{ status: TaskStatus.provider_task_created }])
      .mockResolvedValueOnce([{ status: TaskStatus.failed_retryable }]);
    getBalanceMock.mockResolvedValue({
      data: {
        point: 10,
      },
    });
    getMinimumAvailablePointsMock.mockReturnValue(0);
    buildCreateTaskRequestMock.mockReturnValue({
      node_ids: ['node-a'],
      host: 'https://example.com/health',
    });
    providerTaskCreateMock.mockResolvedValue({
      id: 'provider-record-1',
    });
    createTaskMock.mockResolvedValue({
      data: {
        task_id: 'provider-task-1',
      },
    });
    enqueuePollTaskMock.mockRejectedValue(new Error('Redis unavailable.'));
    enqueueRetryTaskMock.mockResolvedValue(undefined);

    await expect(service.dispatch(jobData)).rejects.toThrow('Redis unavailable.');

    expect(providerTaskUpdateMock).toHaveBeenLastCalledWith({
      where: { id: 'provider-record-1' },
      data: {
        providerTaskId: 'provider-task-1',
        rawCreateResponse: {
          data: {
            task_id: 'provider-task-1',
          },
        },
        status: 'orphaned',
        lastError: 'Redis unavailable.',
      },
    });
    expect(domainTaskUpdateMock).toHaveBeenLastCalledWith({
      where: { id: 'task-1' },
      data: expect.objectContaining({
        status: 'failed_retryable',
        lastError: 'Redis unavailable.',
        nextRetryAt: expect.any(Date),
      }),
    });
    expect(enqueueRetryTaskMock).toHaveBeenCalledWith({ taskId: 'task-1' }, 5000);
  });

  it('skips tasks that are no longer queued when another worker already claimed them', async () => {
    domainTaskUpdateManyMock.mockResolvedValue({ count: 0 });
    domainTaskFindUniqueMock.mockResolvedValue({
      id: 'task-1',
      status: TaskStatus.dispatching,
    });

    await service.dispatch(jobData);

    expect(getBalanceMock).not.toHaveBeenCalled();
    expect(providerTaskCreateMock).not.toHaveBeenCalled();
    expect(domainTaskUpdateMock).not.toHaveBeenCalled();
  });
});
