import type { DetectAnomaly, DetectRegionResult } from './detect.types';
import { AnomalyDetectionService } from './anomaly-detection.service';

describe('AnomalyDetectionService', () => {
  const service = new AnomalyDetectionService();

  it('collects non-200 anomalies and appends whitelist anomalies', () => {
    const regions: DetectRegionResult[] = [
      {
        region: 'us-east',
        statusCode: 200,
        resolvedIp: '1.1.1.1',
        latencyMs: 100,
        isAvailable: true,
      },
      {
        region: 'eu-west',
        statusCode: 503,
        resolvedIp: '2.2.2.2',
        latencyMs: 250,
        isAvailable: false,
      },
      {
        region: 'ap-south',
        statusCode: 404,
        resolvedIp: null,
        latencyMs: 300,
        isAvailable: false,
      },
      {
        region: 'sa-east',
        statusCode: null,
        resolvedIp: '3.3.3.3',
        latencyMs: 180,
        isAvailable: false,
      },
    ];
    const whitelistAnomalies: DetectAnomaly[] = [
      {
        region: 'sa-east',
        ip: '3.3.3.3',
        reason: 'ip_not_in_whitelist',
      },
    ];

    expect(service.collect(regions, whitelistAnomalies)).toEqual([
      {
        region: 'eu-west',
        reason: 'non_200_status',
        status: 503,
        ip: '2.2.2.2',
      },
      {
        region: 'ap-south',
        reason: 'non_200_status',
        status: 404,
      },
      {
        region: 'sa-east',
        ip: '3.3.3.3',
        reason: 'ip_not_in_whitelist',
      },
    ]);
  });
});
