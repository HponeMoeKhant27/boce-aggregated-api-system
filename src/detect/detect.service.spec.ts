import type { BoceProviderService } from '../providers/boce/boce-provider.service';
import { WhitelistValidationService } from '../whitelist/whitelist-validation.service';
import { AnomalyDetectionService } from './anomaly-detection.service';
import { DetectService } from './detect.service';

describe('DetectService', () => {
  const whitelistValidationService = new WhitelistValidationService();
  const anomalyDetectionService = new AnomalyDetectionService();

  const provider = {
    createTask: jest.fn(),
    getResult: jest.fn(),
  } as unknown as jest.Mocked<BoceProviderService>;

  const config = {
    taskTimeoutMs: 50,
    pollIntervalMs: 10,
  };

  const service = new DetectService(
    provider,
    whitelistValidationService,
    anomalyDetectionService,
    config as never,
  );

  beforeEach(() => {
    jest.useRealTimers();
    provider.createTask.mockReset();
    provider.getResult.mockReset();
  });

  it('creates a task and polls until the result is done', async () => {
    provider.createTask.mockResolvedValue({
      data: {
        id: 'task-123',
      },
    });
    provider.getResult
      .mockResolvedValueOnce({
        done: false,
        max_node: 1,
        list: [],
      })
      .mockResolvedValueOnce({
        done: true,
        max_node: 1,
        list: [
          {
            node_name: 'us-east',
            http_code: 200,
            remote_ip: '1.1.1.1',
            time_total: 0.12,
          },
        ],
      });

    const response = await service.detect({
      url: 'https://example.com/health',
      ip_whitelist: ['1.1.1.1'],
    });

    expect(provider.createTask).toHaveBeenCalledWith(
      'https://example.com/health',
    );
    expect(provider.getResult).toHaveBeenCalledTimes(2);
    expect(provider.getResult).toHaveBeenNthCalledWith(1, 'task-123');
    expect(provider.getResult).toHaveBeenNthCalledWith(2, 'task-123');
    expect(response).toEqual({
      success: true,
      url: 'https://example.com/health',
      summary: {
        regions_checked: 1,
        regions_available: 1,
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
      ],
      anomaly_list: [],
    });
  });

  it('times out when the task never completes', async () => {
    jest.useFakeTimers();
    provider.createTask.mockResolvedValue({
      data: {
        id: 'task-timeout',
      },
    });
    provider.getResult.mockResolvedValue({
      done: false,
      max_node: 0,
      list: [],
    });

    const detectPromise = expect(
      service.detect({
        url: 'https://example.com/health',
      }),
    ).rejects.toMatchObject({
      status: 504,
    });

    await jest.advanceTimersByTimeAsync(60);

    await detectPromise;
    expect(provider.getResult).toHaveBeenCalled();
  });
});
