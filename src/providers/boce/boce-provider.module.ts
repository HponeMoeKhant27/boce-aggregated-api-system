import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';

import { boceConfig } from '../../config/boce.config';
import { BoceProviderService } from './boce-provider.service';

@Module({
  imports: [
    HttpModule.registerAsync({
      inject: [boceConfig.KEY],
      useFactory: (config: ConfigType<typeof boceConfig>) => ({
        baseURL: config.baseUrl,
        timeout: config.requestTimeoutMs,
      }),
    }),
  ],
  providers: [BoceProviderService],
  exports: [BoceProviderService],
})
export class BoceProviderModule {}
