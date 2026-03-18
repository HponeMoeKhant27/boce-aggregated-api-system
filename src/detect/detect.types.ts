export type DetectProvider = 'boce';

export type DetectAnomalyReason = 'non_200_status' | 'ip_not_in_whitelist';
export type DetectResponseAnomalyReason =
  | 'NON_200_STATUS'
  | 'IP_NOT_IN_WHITELIST';

export interface DetectRequestPayload {
  url: string;
  ip_whitelist?: string[];
  ipWhitelist?: string[];
}

export interface DetectRequestInput {
  url: string;
  ipWhitelist: string[];
}

export interface DetectRequestSummary {
  url: string;
  ipWhitelist: string[];
  provider: DetectProvider;
}

export interface DetectMetricsSummary {
  totalRegions: number;
  availableRegions: number;
  unavailableRegions: number;
  availabilityRate: number;
}

export interface DetectRegionResult {
  region: string;
  statusCode: number | null;
  resolvedIp: string | null;
  latencyMs: number | null;
  isAvailable: boolean;
}

export interface DetectAnomaly {
  region: string;
  reason: DetectAnomalyReason;
  ip?: string;
  status?: number;
}

export interface DetectNormalizedResponse {
  request: DetectRequestSummary;
  summary: DetectMetricsSummary;
  regions: DetectRegionResult[];
  anomalies: DetectAnomaly[];
}

export type DetectNormalizedUpstreamPayload = Pick<
  DetectNormalizedResponse,
  'summary' | 'regions'
>;
