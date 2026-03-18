import { AppException } from '../../common/errors/app-exception';
import { normalizeBoceResponse } from './boce-response-normalizer';

describe('normalizeBoceResponse', () => {
  it('normalizes region results and calculates summary metrics', () => {
    const normalized = normalizeBoceResponse({
      done: true,
      max_node: 2,
      list: [
        {
          node_name: ' us-east ',
          http_code: '200',
          remote_ip: ' 1.1.1.1 ',
          time_total: '0.123',
        },
        {
          node_name: '   ',
          http_code: 503,
          remote_ip: null,
          time_total: 'not-a-number',
        },
      ],
    });

    expect(normalized).toEqual({
      summary: {
        totalRegions: 2,
        availableRegions: 1,
        unavailableRegions: 1,
        availabilityRate: 0.5,
      },
      regions: [
        {
          region: 'us-east',
          statusCode: 200,
          resolvedIp: '1.1.1.1',
          latencyMs: 123,
          isAvailable: true,
        },
        {
          region: 'unknown-region-2',
          statusCode: 503,
          resolvedIp: null,
          latencyMs: null,
          isAvailable: false,
        },
      ],
    });
  });

  it('returns a zeroed summary for an empty result set', () => {
    const normalized = normalizeBoceResponse({
      done: true,
      max_node: 0,
      list: [],
    });

    expect(normalized.summary).toEqual({
      totalRegions: 0,
      availableRegions: 0,
      unavailableRegions: 0,
      availabilityRate: 0,
    });
    expect(normalized.regions).toEqual([]);
  });

  it.each([
    ['non-object payload', null],
    ['missing top-level list', {}],
    ['non-array results list', { done: true, list: 'bad-shape' }],
    ['non-object region result', { done: true, list: ['bad-shape'] }],
  ])('throws a malformed upstream exception for %s', (_label, rawResponse) => {
    expect(() => normalizeBoceResponse(rawResponse as never)).toThrow(AppException);

    try {
      normalizeBoceResponse(rawResponse as never);
    } catch (error) {
      expect((error as AppException).getStatus()).toBe(502);
      expect((error as AppException).getErrorPayload()).toEqual({
        code: 'malformed_upstream_payload',
        message: 'Boce API returned an invalid payload.',
        details: [],
      });
    }
  });
});
