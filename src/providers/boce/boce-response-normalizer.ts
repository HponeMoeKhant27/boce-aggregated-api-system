import { malformedUpstreamPayloadException } from '../../common/errors/app-exception';
import type { DetectMetricsSummary, DetectNormalizedUpstreamPayload, DetectRegionResult } from '../../detect/detect.types';
import type { BoceRawTaskResultResponse } from './boce.types';

const UNKNOWN_REGION_PREFIX = 'unknown-region';

export function normalizeBoceResponse(
  rawResponse: BoceRawTaskResultResponse,
): DetectNormalizedUpstreamPayload {
  const rawResults = extractRawResults(rawResponse);
  const regions = rawResults.map((result, index) => normalizeRegionResult(result, index));
  const summary = buildSummary(regions);

  return {
    summary,
    regions,
  };
}

function extractRawResults(rawResponse: BoceRawTaskResultResponse): unknown[] {
  if (!isRecord(rawResponse)) {
    throw malformedUpstreamPayloadException();
  }

  if (!Array.isArray(rawResponse.list)) {
    throw malformedUpstreamPayloadException();
  }

  return rawResponse.list;
}

function normalizeRegionResult(rawResult: unknown, index: number): DetectRegionResult {
  if (!isRecord(rawResult)) {
    throw malformedUpstreamPayloadException();
  }

  const result = rawResult;
  const statusCode = toNumberOrNull(result.http_code);

  return {
    region:
      toNonEmptyString(result.node_name) ?? `${UNKNOWN_REGION_PREFIX}-${index + 1}`,
    statusCode,
    resolvedIp: toNonEmptyString(result.remote_ip),
    latencyMs: toMilliseconds(result.time_total),
    isAvailable: statusCode === 200,
  };
}

function buildSummary(regions: DetectRegionResult[]): DetectMetricsSummary {
  const totalRegions = regions.length;
  const availableRegions = regions.filter((region) => region.isAvailable).length;
  const unavailableRegions = totalRegions - availableRegions;

  return {
    totalRegions,
    availableRegions,
    unavailableRegions,
    availabilityRate: totalRegions === 0 ? 0 : availableRegions / totalRegions,
  };
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalizedValue = value.trim();

  return normalizedValue === '' ? null : normalizedValue;
}

function toNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string') {
    const normalizedValue = value.trim();

    if (normalizedValue === '') {
      return null;
    }

    const parsedValue = Number(normalizedValue);

    return Number.isFinite(parsedValue) ? parsedValue : null;
  }

  return null;
}

function toMilliseconds(value: unknown): number | null {
  const seconds = toNumberOrNull(value);

  return seconds === null ? null : seconds * 1000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
