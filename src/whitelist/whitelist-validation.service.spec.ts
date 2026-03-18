import type { DetectRegionResult } from '../detect/detect.types';
import { WhitelistValidationService } from './whitelist-validation.service';

describe('WhitelistValidationService', () => {
  const service = new WhitelistValidationService();

  it('returns no anomalies when the whitelist is empty', () => {
    const regions: DetectRegionResult[] = [
      {
        region: 'us-east',
        statusCode: 200,
        resolvedIp: '1.1.1.1',
        latencyMs: 100,
        isAvailable: true,
      },
    ];

    expect(service.validate(regions, [])).toEqual([]);
  });

  it('flags resolved IPs that are not present in the whitelist', () => {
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
        statusCode: null,
        resolvedIp: null,
        latencyMs: null,
        isAvailable: false,
      },
    ];

    expect(service.validate(regions, [' 1.1.1.1 ', '', '3.3.3.3'])).toEqual([
      {
        region: 'eu-west',
        ip: '2.2.2.2',
        reason: 'ip_not_in_whitelist',
        status: 503,
      },
    ]);
  });

  it('omits status when the mismatched region has no status code', () => {
    const regions: DetectRegionResult[] = [
      {
        region: 'ap-south',
        statusCode: null,
        resolvedIp: '4.4.4.4',
        latencyMs: 90,
        isAvailable: false,
      },
    ];

    expect(service.validate(regions, ['1.1.1.1'])).toEqual([
      {
        region: 'ap-south',
        ip: '4.4.4.4',
        reason: 'ip_not_in_whitelist',
      },
    ]);
  });
});
