import { Module } from '@nestjs/common';

import { WhitelistValidationService } from './whitelist-validation.service';

@Module({
  providers: [WhitelistValidationService],
  exports: [WhitelistValidationService],
})
export class WhitelistValidationModule {}
