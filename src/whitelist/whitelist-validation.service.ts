import { Injectable } from '@nestjs/common';

import type { DetectAnomaly, DetectRegionResult } from '../detect/detect.types';

@Injectable()
export class WhitelistValidationService {
  validate(
    regions: DetectRegionResult[],
    whitelist: string[],
  ): DetectAnomaly[] {
    const allowedIps = this.buildAllowedIpSet(whitelist);

    if (allowedIps.size === 0) {
      return [];
    }

    return regions.flatMap((region) => {
      if (region.resolvedIp === null || allowedIps.has(region.resolvedIp)) {
        return [];
      }

      return [
        {
          region: region.region,
          ip: region.resolvedIp,
          reason: 'ip_not_in_whitelist',
          ...(region.statusCode === null ? {} : { status: region.statusCode }),
        },
      ];
    });
  }

  private buildAllowedIpSet(whitelist: string[]): Set<string> {
    return new Set(whitelist.map((ip) => ip.trim()).filter((ip) => ip !== ''));
  }
}
