import 'reflect-metadata';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { Test } from '@nestjs/testing';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.PORT = '3002';
process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/boce_aggregation_service_test?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.BOCE_BASE_URL = 'https://api.boce.example';
process.env.BOCE_API_KEY = 'test-api-key';
process.env.BOCE_REQUEST_TIMEOUT_MS = '5000';
process.env.BOCE_TASK_TIMEOUT_MS = '5000';
process.env.BOCE_POLL_INTERVAL_MS = '100';
process.env.BOCE_CREATE_TASK_PATH = '/v3/task/create/curl';
process.env.BOCE_GET_RESULT_PATH = '/v3/task/curl';
process.env.ENABLE_TASK_DISPATCH_WORKER = 'false';

import { AppModule } from '../app.module';
import { buildValidationException } from '../common/errors/app-exception';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { PrismaService } from '../prisma/prisma.service';
import { TASK_QUEUE_NAME } from '../queue/task-queue.constants';

describe('Jobs endpoint integration', () => {
  let app: INestApplication;
  const transactionMock = jest.fn();
  const batchJobFindUniqueMock = jest.fn();
  const batchJobUpdateMock = jest.fn();
  const domainTaskUpdateManyMock = jest.fn();
  const taskEventCreateManyMock = jest.fn();
  const queueAddBulkMock = jest.fn();

  const prismaMock = {
    $transaction: transactionMock,
    batchJob: {
      findUnique: batchJobFindUniqueMock,
      update: batchJobUpdateMock,
    },
    domainTask: {
      updateMany: domainTaskUpdateManyMock,
    },
    taskEvent: {
      createMany: taskEventCreateManyMock,
    },
  };

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(getQueueToken(TASK_QUEUE_NAME))
      .useValue({
        addBulk: queueAddBulkMock,
      })
      .compile();

    app = testingModule.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        exceptionFactory: (errors) => buildValidationException(errors),
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();
  });

  beforeEach(() => {
    transactionMock.mockReset();
    batchJobFindUniqueMock.mockReset();
    batchJobUpdateMock.mockReset();
    domainTaskUpdateManyMock.mockReset();
    taskEventCreateManyMock.mockReset();
    queueAddBulkMock.mockReset();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('creates a queued job and enqueues placeholder task work', async () => {
    const createdAt = new Date('2026-03-18T00:00:00.000Z');
    const updatedAt = new Date('2026-03-18T00:00:01.000Z');
    const batchJobCreateMock = jest.fn().mockResolvedValue({
      id: 'job-1',
      provider: 'boce',
      status: 'received',
      requestedTaskCount: 1,
      queuedTaskCount: 0,
      completedTaskCount: 0,
      failedTaskCount: 0,
      createdAt,
      updatedAt,
    });
    const domainTaskCreateMock = jest.fn().mockResolvedValue({
      id: 'task-1',
      batchJobId: 'job-1',
      provider: 'boce',
      status: 'queued',
      targetUrl: 'https://example.com/health',
      ipWhitelist: ['1.1.1.1'],
      attemptCount: 0,
      createdAt,
      updatedAt,
    });
    const txTaskEventCreateManyMock = jest.fn().mockResolvedValue({ count: 2 });

    transactionMock.mockImplementation(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return arg({
          batchJob: {
            create: batchJobCreateMock,
          },
          domainTask: {
            create: domainTaskCreateMock,
          },
          taskEvent: {
            createMany: txTaskEventCreateManyMock,
          },
        });
      }

      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }

      throw new Error('Unexpected transaction argument.');
    });
    queueAddBulkMock.mockResolvedValue([]);
    batchJobUpdateMock.mockResolvedValue({
      id: 'job-1',
      status: 'queued',
    });
    domainTaskUpdateManyMock.mockResolvedValue({ count: 1 });
    taskEventCreateManyMock.mockResolvedValue({ count: 1 });

    const response = await request(app.getHttpServer())
      .post('/api/jobs')
      .send({
        tasks: [
          {
            url: ' https://example.com/health ',
            ipWhitelist: ['1.1.1.1', ' 1.1.1.1 ', ''],
          },
        ],
      })
      .expect(201);

    expect(response.body).toEqual({
      id: 'job-1',
      provider: 'boce',
      status: 'queued',
      taskCount: 1,
      createdAt: '2026-03-18T00:00:00.000Z',
    });
    expect(queueAddBulkMock).toHaveBeenCalledWith([
      {
        name: 'dispatch-boce-task',
        data: {
          jobId: 'job-1',
          taskId: 'task-1',
          url: 'https://example.com/health',
          ipWhitelist: ['1.1.1.1'],
        },
        opts: {
          jobId: 'task-1',
          removeOnComplete: 1000,
          removeOnFail: false,
        },
      },
    ]);
  });

  it('returns persisted job details', async () => {
    batchJobFindUniqueMock.mockResolvedValue({
      id: 'job-1',
      provider: 'boce',
      status: 'queued',
      requestedTaskCount: 1,
      queuedTaskCount: 1,
      completedTaskCount: 0,
      failedTaskCount: 0,
      createdAt: new Date('2026-03-18T00:00:00.000Z'),
      updatedAt: new Date('2026-03-18T00:00:01.000Z'),
    });

    const response = await request(app.getHttpServer()).get('/api/jobs/job-1').expect(200);

    expect(response.body).toEqual({
      id: 'job-1',
      provider: 'boce',
      status: 'queued',
      requestedTaskCount: 1,
      queuedTaskCount: 1,
      completedTaskCount: 0,
      failedTaskCount: 0,
      createdAt: '2026-03-18T00:00:00.000Z',
      updatedAt: '2026-03-18T00:00:01.000Z',
    });
  });

  it('returns persisted task rows for a job', async () => {
    batchJobFindUniqueMock.mockResolvedValue({
      id: 'job-1',
      tasks: [
        {
          id: 'task-1',
          status: 'queued',
          provider: 'boce',
          targetUrl: 'https://example.com/health',
          ipWhitelist: ['1.1.1.1'],
          attemptCount: 0,
          createdAt: new Date('2026-03-18T00:00:00.000Z'),
          updatedAt: new Date('2026-03-18T00:00:01.000Z'),
        },
      ],
    });

    const response = await request(app.getHttpServer())
      .get('/api/jobs/job-1/tasks')
      .expect(200);

    expect(response.body).toEqual({
      jobId: 'job-1',
      items: [
        {
          id: 'task-1',
          status: 'queued',
          provider: 'boce',
          url: 'https://example.com/health',
          ipWhitelist: ['1.1.1.1'],
          attemptCount: 0,
          createdAt: '2026-03-18T00:00:00.000Z',
          updatedAt: '2026-03-18T00:00:01.000Z',
        },
      ],
    });
  });
});
