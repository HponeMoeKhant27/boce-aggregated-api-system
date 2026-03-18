import { ProviderTaskStatus, TaskStatus } from '@prisma/client';

import { upstreamFailureException } from '../common/errors/app-exception';
import { TaskPollingService } from './task-polling.service';
import type { PollProviderTaskJobData } from './task-dispatch.types';

describe('TaskPollingService', () => {
  const providerTaskFindUniqueMock = jest.fn();
  const providerTaskUpdateManyMock = jest.fn();
  const providerTaskUpdateMock = jest.fn();
  const domainTaskFindUniqueMock = jest.fn();
  const domainTaskFindManyMock = jest.fn();
  const domainTaskUpdateManyMock = jest.fn();
  const domainTaskUpdateMock = jest.fn();
  const batchJobUpdateMock = jest.fn();
  const taskEventCreateMock = jest.fn();
  const taskEventCreateManyMock = jest.fn();
  const transactionMock = jest.fn();
  const getResultMock = jest.fn();
  const whitelistValidateMock = jest.fn();
  const anomalyCollectMock = jest.fn();
  const enqueueRetryTaskMock = jest.fn();

  const prismaMock = {
    $transaction: transactionMock,
    providerTask: {
      findUnique: providerTaskFindUniqueMock,
      update: providerTaskUpdateMock,
    },
    domainTask: {
      findUnique: domainTaskFindUniqueMock,
    },
    taskEvent: {
      create: taskEventCreateMock,
    },
  };

  const boceProviderServiceMock = {
    getResult: getResultMock,
  };

  const whitelistValidationServiceMock = {
    validate: whitelistValidateMock,
  };

  const anomalyDetectionServiceMock = {
    collect: anomalyCollectMock,
  };

  const taskQueueSchedulerMock = {
    enqueueRetryTask: enqueueRetryTaskMock,
  };

  const service = new TaskPollingService(
    prismaMock as never,
    boceProviderServiceMock as never,
    whitelistValidationServiceMock as never,
    anomalyDetectionServiceMock as never,
    taskQueueSchedulerMock as never,
    {
      pollIntervalMs: 1,
      taskTimeoutMs: 5000,
    } as never,
  );

  const jobData: PollProviderTaskJobData = {
    providerTaskRecordId: 'provider-record-1',
    taskId: 'task-1',
  };

  beforeEach(() => {
    providerTaskFindUniqueMock.mockReset();
    providerTaskUpdateManyMock.mockReset();
    providerTaskUpdateMock.mockReset();
    domainTaskFindUniqueMock.mockReset();
    domainTaskFindManyMock.mockReset();
    domainTaskUpdateManyMock.mockReset();
    domainTaskUpdateMock.mockReset();
    batchJobUpdateMock.mockReset();
    taskEventCreateMock.mockReset();
    taskEventCreateManyMock.mockReset();
    transactionMock.mockReset();
    getResultMock.mockReset();
    whitelistValidateMock.mockReset();
    anomalyCollectMock.mockReset();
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
          findMany: domainTaskFindManyMock,
          findUnique: domainTaskFindUniqueMock,
          update: domainTaskUpdateMock,
          updateMany: domainTaskUpdateManyMock,
        },
        providerTask: {
          findUnique: providerTaskFindUniqueMock,
          update: providerTaskUpdateMock,
          updateMany: providerTaskUpdateManyMock,
        },
        taskEvent: {
          create: taskEventCreateMock,
          createMany: taskEventCreateManyMock,
        },
      });
    });
  });

  it('persists the raw and normalized result before completing the task', async () => {
    providerTaskFindUniqueMock.mockResolvedValue({
      id: 'provider-record-1',
      domainTaskId: 'task-1',
      providerTaskId: 'provider-task-1',
      status: ProviderTaskStatus.created,
    });
    domainTaskFindUniqueMock.mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      ipWhitelist: ['1.1.1.1'],
      status: TaskStatus.provider_task_created,
    });
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    providerTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    domainTaskFindManyMock
      .mockResolvedValueOnce([{ status: TaskStatus.polling }])
      .mockResolvedValueOnce([{ status: TaskStatus.completed }]);
    getResultMock.mockResolvedValue({
      done: true,
      list: [
        {
          http_code: 200,
          node_name: 'us-east',
          remote_ip: '1.1.1.1',
          time_total: 0.1,
        },
      ],
    });
    whitelistValidateMock.mockReturnValue([]);
    anomalyCollectMock.mockReturnValue([]);

    await service.poll(jobData);

    expect(providerTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'provider-record-1' },
      data: {
        pollCount: {
          increment: 1,
        },
      },
    });
    expect(providerTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'provider-record-1' },
      data: expect.objectContaining({
        status: 'completed',
        normalizedResult: {
          anomalies: [],
          regions: [
            {
              region: 'us-east',
              statusCode: 200,
              resolvedIp: '1.1.1.1',
              latencyMs: 100,
              isAvailable: true,
            },
          ],
          summary: {
            totalRegions: 1,
            availableRegions: 1,
            unavailableRegions: 0,
            availabilityRate: 1,
          },
        },
      }),
    });
    expect(domainTaskUpdateMock).toHaveBeenCalledWith({
      where: { id: 'task-1' },
      data: {
        status: 'completed',
        lastError: null,
        nextRetryAt: null,
      },
    });
    expect(enqueueRetryTaskMock).not.toHaveBeenCalled();
  });

  it('marks retryable polling failures and schedules a retry', async () => {
    providerTaskFindUniqueMock.mockResolvedValue({
      id: 'provider-record-1',
      domainTaskId: 'task-1',
      providerTaskId: 'provider-task-1',
      status: ProviderTaskStatus.created,
    });
    domainTaskFindUniqueMock.mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      ipWhitelist: [],
      status: TaskStatus.provider_task_created,
    });
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    providerTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    domainTaskFindManyMock
      .mockResolvedValueOnce([{ status: TaskStatus.polling }])
      .mockResolvedValueOnce([{ status: TaskStatus.failed_retryable }]);
    getResultMock.mockRejectedValue(upstreamFailureException());
    enqueueRetryTaskMock.mockResolvedValue(undefined);

    await expect(service.poll(jobData)).rejects.toThrow();

    expect(providerTaskUpdateMock).toHaveBeenLastCalledWith({
      where: { id: 'provider-record-1' },
      data: {
        lastError: 'Boce API request failed.',
        status: 'orphaned',
      },
    });
    expect(domainTaskUpdateMock).toHaveBeenLastCalledWith({
      where: { id: 'task-1' },
      data: expect.objectContaining({
        status: 'failed_retryable',
        lastError: 'Boce API request failed.',
        nextRetryAt: expect.any(Date),
      }),
    });
    expect(enqueueRetryTaskMock).toHaveBeenCalledWith({ taskId: 'task-1' }, 5000);
  });
});
