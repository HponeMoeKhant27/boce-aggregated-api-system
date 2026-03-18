import 'reflect-metadata';
import { INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.PORT = '3001';
process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/boce_aggregation_service_test?schema=public';
process.env.REDIS_URL = 'redis://localhost:6379';
process.env.BOCE_BASE_URL = 'https://api.boce.example';
process.env.BOCE_API_KEY = 'test-api-key';
process.env.BOCE_REQUEST_TIMEOUT_MS = '5000';
process.env.BOCE_TASK_TIMEOUT_MS = '5000';
process.env.BOCE_POLL_INTERVAL_MS = '100';
process.env.BOCE_CREATE_TASK_PATH = '/v3/task/create/curl';
process.env.BOCE_GET_RESULT_PATH = '/v3/task/curl';

import {
  buildValidationException,
  upstreamFailureException,
  upstreamTimeoutException,
} from '../common/errors/app-exception';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { boceConfig } from '../config/boce.config';
import { DetectModule } from './detect.module';
import { HealthController } from '../health/health.controller';
import { BoceProviderService } from '../providers/boce/boce-provider.service';
import type {
  BoceRawCreateTaskResponse,
  BoceRawTaskResultResponse,
} from '../providers/boce/boce.types';

@Module({
  controllers: [HealthController],
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [boceConfig],
    }),
    DetectModule,
  ],
})
class DetectIntegrationTestModule {}

describe('Detect endpoint integration', () => {
  let app: INestApplication;
  const createTaskMock = jest.fn<Promise<BoceRawCreateTaskResponse>, [string]>();
  const getResultMock = jest.fn<Promise<BoceRawTaskResultResponse>, [string]>();

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({
      imports: [DetectIntegrationTestModule],
    })
      .overrideProvider(BoceProviderService)
      .useValue({
        createTask: createTaskMock,
        getResult: getResultMock,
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
    createTaskMock.mockReset();
    getResultMock.mockReset();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('returns a health check response', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'boce-aggregation-service',
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
  });

  it('returns normalized data for a successful request', async () => {
    createTaskMock.mockResolvedValue({
      data: {
        id: 'task-success',
      },
    });
    getResultMock.mockResolvedValue({
      done: true,
      max_node: 2,
      list: [
        {
          node_name: 'us-east',
          http_code: 200,
          remote_ip: '1.1.1.1',
          time_total: 0.12,
        },
        {
          node_name: 'eu-west',
          http_code: 200,
          remote_ip: '1.1.1.1',
          time_total: 0.18,
        },
      ],
    });

    const response = await request(app.getHttpServer())
      .post('/api/detect')
      .send({
        url: ' https://example.com/health ',
        ip_whitelist: ['1.1.1.1', ' 1.1.1.1 ', ''],
      })
      .expect(200);

    expect(createTaskMock).toHaveBeenCalledWith('https://example.com/health');
    expect(getResultMock).toHaveBeenCalledWith('task-success');
    expect(response.body).toEqual({
      success: true,
      url: 'https://example.com/health',
      summary: {
        regions_checked: 2,
        regions_available: 2,
        global_availability_percent: 100,
        anomaly_count: 0,
      },
      regions: [
        {
          region: 'us-east',
          status_code: 200,
          response_ip: '1.1.1.1',
          latency_ms: 120,
          available: true,
          whitelist_match: true,
          anomalies: [],
        },
        {
          region: 'eu-west',
          status_code: 200,
          response_ip: '1.1.1.1',
          latency_ms: 180,
          available: true,
          whitelist_match: true,
          anomalies: [],
        },
      ],
      anomaly_list: [],
    });
  });

  it('returns a whitelist anomaly when the resolved IP is not allowed', async () => {
    createTaskMock.mockResolvedValue({
      data: {
        id: 'task-whitelist',
      },
    });
    getResultMock.mockResolvedValue({
      done: true,
      max_node: 1,
      list: [
        {
          node_name: 'us-east',
          http_code: 200,
          remote_ip: '9.9.9.9',
          time_total: 0.095,
        },
      ],
    });

    const response = await request(app.getHttpServer())
      .post('/api/detect')
      .send({
        url: 'https://example.com/health',
        ip_whitelist: ['1.1.1.1'],
      })
      .expect(200);

    expect(response.body).toMatchObject({
      success: true,
      url: 'https://example.com/health',
      summary: {
        regions_checked: 1,
        regions_available: 1,
        global_availability_percent: 100,
        anomaly_count: 1,
      },
      regions: [
        {
          region: 'us-east',
          status_code: 200,
          response_ip: '9.9.9.9',
          latency_ms: 95,
          available: true,
          whitelist_match: false,
          anomalies: ['IP_NOT_IN_WHITELIST'],
        },
      ],
      anomaly_list: [
        {
          region: 'us-east',
          reason: 'IP_NOT_IN_WHITELIST',
          ip: '9.9.9.9',
        },
      ],
    });
  });

  it('returns a 400 error for invalid URL input', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/detect')
      .send({
        url: 'not-a-valid-url',
      })
      .expect(400);

    expect(createTaskMock).not.toHaveBeenCalled();
    expect(getResultMock).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      statusCode: 400,
      path: '/api/detect',
      error: {
        code: 'invalid_input',
        message: 'Invalid URL input.',
        details: ['url must be a valid URL.'],
      },
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
  });

  it('returns a 400 error for non-string whitelist entries', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/detect')
      .send({
        url: 'https://example.com/health',
        ip_whitelist: [null],
      })
      .expect(400);

    expect(createTaskMock).not.toHaveBeenCalled();
    expect(getResultMock).not.toHaveBeenCalled();
    expect(response.body).toMatchObject({
      statusCode: 400,
      path: '/api/detect',
      error: {
        code: 'invalid_input',
        message: 'Invalid request input.',
        details: ['ip_whitelist: each value in ip_whitelist must be a string'],
      },
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
  });

  it('returns a 502 error when the upstream provider fails', async () => {
    createTaskMock.mockRejectedValue(upstreamFailureException());

    const response = await request(app.getHttpServer())
      .post('/api/detect')
      .send({
        url: 'https://example.com/health',
      })
      .expect(502);

    expect(response.body).toMatchObject({
      statusCode: 502,
      path: '/api/detect',
      error: {
        code: 'upstream_failure',
        message: 'Boce API request failed.',
        details: [],
      },
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
  });

  it('returns a 504 error when the upstream provider times out', async () => {
    createTaskMock.mockRejectedValue(upstreamTimeoutException());

    const response = await request(app.getHttpServer())
      .post('/api/detect')
      .send({
        url: 'https://example.com/health',
      })
      .expect(504);

    expect(response.body).toMatchObject({
      statusCode: 504,
      path: '/api/detect',
      error: {
        code: 'upstream_timeout',
        message: 'Boce API request timed out.',
        details: [],
      },
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
  });
});
