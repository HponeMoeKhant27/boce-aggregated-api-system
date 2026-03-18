import { Injectable } from '@nestjs/common';

import type { DetectAnomaly, DetectRegionResult } from './detect.types';

@Injectable()
export class AnomalyDetectionService {
  collect(
    regions: DetectRegionResult[],
    whitelistAnomalies: DetectAnomaly[],
  ): DetectAnomaly[] {
    return [
      ...this.findNon200StatusAnomalies(regions),
      ...whitelistAnomalies,
    ];
  }

  private findNon200StatusAnomalies(
    regions: DetectRegionResult[],
  ): DetectAnomaly[] {
    return regions.flatMap((region) => {
      if (region.statusCode === null || region.statusCode === 200) {
        return [];
      }

      return [
        {
          region: region.region,
          reason: 'non_200_status',
          status: region.statusCode,
          ...(region.resolvedIp === null ? {} : { ip: region.resolvedIp }),
        },
      ];
    });
  }
}
