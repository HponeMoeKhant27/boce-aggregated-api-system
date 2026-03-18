import { Module } from '@nestjs/common';

import { BoceProviderModule } from '../providers/boce/boce-provider.module';
import { WhitelistValidationModule } from '../whitelist/whitelist-validation.module';
import { AnomalyDetectionService } from './anomaly-detection.service';
import { DetectController } from './detect.controller';
import { DetectService } from './detect.service';

@Module({
  imports: [BoceProviderModule, WhitelistValidationModule],
  controllers: [DetectController],
  providers: [DetectService, AnomalyDetectionService],
})
export class DetectModule {}
