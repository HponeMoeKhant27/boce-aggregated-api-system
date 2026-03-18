import type { DetectResponseAnomalyReason } from '../detect.types';

export class DetectSummaryDto {
  regions_checked!: number;
  regions_available!: number;
  global_availability_percent!: number;
  anomaly_count!: number;
}

export class DetectRegionResultDto {
  region!: string;
  status_code!: number | null;
  response_ip!: string | null;
  latency_ms!: number | null;
  available!: boolean;
  whitelist_match!: boolean;
  anomalies!: DetectResponseAnomalyReason[];
}

export class DetectAnomalyDto {
  region!: string;
  reason!: DetectResponseAnomalyReason;
  ip?: string;
}

export class DetectResponseDto {
  success!: true;
  url!: string;
  summary!: DetectSummaryDto;
  regions!: DetectRegionResultDto[];
  anomaly_list!: DetectAnomalyDto[];
}
