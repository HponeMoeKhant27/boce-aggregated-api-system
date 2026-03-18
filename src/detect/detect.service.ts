import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';

import {
  AppException,
  malformedUpstreamPayloadException,
  upstreamTimeoutException,
} from '../common/errors/app-exception';
import { sanitizeForLog } from '../common/logging/safe-log';
import {
  normalizeHttpUrl,
  normalizeIpWhitelist,
} from '../common/validation/network-input';
import { boceConfig } from '../config/boce.config';
import { normalizeBoceResponse } from '../providers/boce/boce-response-normalizer';
import { BoceProviderService } from '../providers/boce/boce-provider.service';
import { extractTaskId } from '../providers/boce/boce-task.utils';
import type {
  BoceRawTaskResultResponse,
} from '../providers/boce/boce.types';
import { WhitelistValidationService } from '../whitelist/whitelist-validation.service';
import { AnomalyDetectionService } from './anomaly-detection.service';
import { DetectResponseDto } from './dto/detect-response.dto';
import type {
  DetectAnomaly,
  DetectAnomalyReason,
  DetectNormalizedUpstreamPayload,
  DetectRequestInput,
  DetectRequestPayload,
  DetectResponseAnomalyReason,
} from './detect.types';

@Injectable()
export class DetectService {
  private readonly logger = new Logger(DetectService.name);

  constructor(
    private readonly boceProviderService: BoceProviderService,
    private readonly whitelistValidationService: WhitelistValidationService,
    private readonly anomalyDetectionService: AnomalyDetectionService,
    @Inject(boceConfig.KEY)
    private readonly config: ConfigType<typeof boceConfig>,
  ) {}

  async detect(request: DetectRequestPayload): Promise<DetectResponseDto> {
    const input = this.validateInput(request);
    const taskId = await this.createTask(input.url);
    const rawResponse = await this.pollForCompletedTask(taskId);
    const normalizedResponse = this.normalizeResponse(rawResponse, taskId);
    const whitelistAnomalies = this.whitelistValidationService.validate(
      normalizedResponse.regions,
      input.ipWhitelist,
    );
    const anomalies = this.anomalyDetectionService.collect(
      normalizedResponse.regions,
      whitelistAnomalies,
    );

    return this.buildResponse(input, normalizedResponse, anomalies);
  }

  private normalizeResponse(
    rawResponse: BoceRawTaskResultResponse,
    taskId: string,
  ): DetectNormalizedUpstreamPayload {
    try {
      return normalizeBoceResponse(rawResponse);
    } catch (error) {
      if (isMalformedUpstreamPayloadError(error)) {
        this.logger.warn(
          `Boce task ${taskId} returned an unexpected detect payload: ${sanitizeForLog(rawResponse)}`,
        );
      }

      throw error;
    }
  }

  private async pollForCompletedTask(
    taskId: string,
  ): Promise<BoceRawTaskResultResponse> {
    const deadline = Date.now() + this.config.taskTimeoutMs;

    while (true) {
      const rawResponse = await this.boceProviderService.getResult(taskId);

      if (isTaskDone(rawResponse)) {
        return rawResponse;
      }

      if (Date.now() >= deadline) {
        throw upstreamTimeoutException();
      }

      await wait(this.config.pollIntervalMs);
    }
  }

  private validateInput(request: DetectRequestPayload): DetectRequestInput {
    return {
      url: normalizeHttpUrl(request.url),
      ipWhitelist: normalizeIpWhitelist(request.ip_whitelist ?? request.ipWhitelist),
    };
  }

  private buildResponse(
    input: DetectRequestInput,
    normalizedResponse: DetectNormalizedUpstreamPayload,
    anomalies: DetectAnomaly[],
  ): DetectResponseDto {
    const anomaliesByRegion = groupAnomaliesByRegion(anomalies);

    return {
      success: true,
      url: input.url,
      summary: {
        regions_checked: normalizedResponse.summary.totalRegions,
        regions_available: normalizedResponse.summary.availableRegions,
        global_availability_percent: toPercent(
          normalizedResponse.summary.availabilityRate,
        ),
        anomaly_count: anomalies.length,
      },
      regions: normalizedResponse.regions.map((region) => ({
        region: region.region,
        status_code: region.statusCode,
        response_ip: region.resolvedIp,
        latency_ms: region.latencyMs,
        available: region.isAvailable,
        whitelist_match: isWhitelistMatch(region.resolvedIp, input.ipWhitelist),
        anomalies: anomaliesByRegion.get(region.region) ?? [],
      })),
      anomaly_list: anomalies.map((anomaly) => ({
        region: anomaly.region,
        reason: toResponseAnomalyReason(anomaly.reason),
        ...(anomaly.ip === undefined ? {} : { ip: anomaly.ip }),
      })),
    };
  }
  private async createTask(url: string): Promise<string> {
    const rawResponse = await this.boceProviderService.createTask(url);

    return extractTaskId(rawResponse);
  }
}

function isTaskDone(rawResponse: BoceRawTaskResultResponse): boolean {
  if (!isRecord(rawResponse)) {
    throw malformedUpstreamPayloadException();
  }

  const { done } = rawResponse;

  return done === true || done === 1 || done === '1' || done === 'true';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

function groupAnomaliesByRegion(
  anomalies: DetectAnomaly[],
): Map<string, DetectResponseAnomalyReason[]> {
  const anomaliesByRegion = new Map<string, DetectResponseAnomalyReason[]>();

  for (const anomaly of anomalies) {
    const regionAnomalies = anomaliesByRegion.get(anomaly.region) ?? [];
    regionAnomalies.push(toResponseAnomalyReason(anomaly.reason));
    anomaliesByRegion.set(anomaly.region, regionAnomalies);
  }

  return anomaliesByRegion;
}

function toResponseAnomalyReason(
  reason: DetectAnomalyReason,
): DetectResponseAnomalyReason {
  switch (reason) {
    case 'non_200_status':
      return 'NON_200_STATUS';
    case 'ip_not_in_whitelist':
      return 'IP_NOT_IN_WHITELIST';
  }
}

function isWhitelistMatch(resolvedIp: string | null, whitelist: string[]): boolean {
  if (whitelist.length === 0) {
    return true;
  }

  return resolvedIp !== null && whitelist.includes(resolvedIp);
}

function toPercent(rate: number): number {
  return Math.round(rate * 10000) / 100;
}

function isMalformedUpstreamPayloadError(error: unknown): error is AppException {
  return (
    error instanceof AppException &&
    error.getErrorPayload().code === 'malformed_upstream_payload'
  );
}
