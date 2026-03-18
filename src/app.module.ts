import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { appConfig } from './config/app.config';
import { boceConfig } from './config/boce.config';
import { databaseConfig } from './config/database.config';
import { DetectModule } from './detect/detect.module';
import { validateEnv } from './config/env.validation';
import { HealthController } from './health/health.controller';
import { JobsModule } from './jobs/jobs.module';
import { PrismaModule } from './prisma/prisma.module';
import { queueConfig } from './config/queue.config';

@Module({
  controllers: [HealthController],
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [appConfig, databaseConfig, queueConfig, boceConfig],
      validate: validateEnv,
    }),
    PrismaModule,
    DetectModule,
    JobsModule,
  ],
})
export class AppModule {}
