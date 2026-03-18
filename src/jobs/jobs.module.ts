import { Module } from '@nestjs/common';

import { AnomalyDetectionService } from '../detect/anomaly-detection.service';
import { BoceProviderModule } from '../providers/boce/boce-provider.module';
import { TaskQueueModule } from '../queue/task-queue.module';
import { WhitelistValidationModule } from '../whitelist/whitelist-validation.module';
import { JobsController } from './jobs.controller';
import { TaskDispatchProcessor } from './task-dispatch.processor';
import { TaskDispatchService } from './task-dispatch.service';
import { JobsService } from './jobs.service';
import { TaskPollingService } from './task-polling.service';
import { TaskQueueSchedulerService } from './task-queue-scheduler.service';
import { TaskRecoveryService } from './task-recovery.service';
import { TaskRetryService } from './task-retry.service';

const workerProviders =
  process.env.ENABLE_TASK_DISPATCH_WORKER === 'false'
    ? []
    : [
        TaskPollingService,
        TaskRetryService,
        TaskRecoveryService,
        TaskDispatchProcessor,
      ];

@Module({
  imports: [TaskQueueModule, BoceProviderModule, WhitelistValidationModule],
  controllers: [JobsController],
  providers: [
    JobsService,
    TaskQueueSchedulerService,
    TaskDispatchService,
    AnomalyDetectionService,
    ...workerProviders,
  ],
})
export class JobsModule {}
