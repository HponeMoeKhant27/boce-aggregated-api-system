import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';

import { queueConfig } from '../config/queue.config';
import { TASK_QUEUE_NAME } from './task-queue.constants';

function buildBullConnection(redisUrl: string): {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
} {
  const parsedUrl = new URL(redisUrl);
  const databasePath = parsedUrl.pathname.replace('/', '');

  return {
    host: parsedUrl.hostname,
    port: parsedUrl.port === '' ? 6379 : Number(parsedUrl.port),
    username: parsedUrl.username === '' ? undefined : decodeURIComponent(parsedUrl.username),
    password: parsedUrl.password === '' ? undefined : decodeURIComponent(parsedUrl.password),
    db: databasePath === '' ? undefined : Number(databasePath),
    tls: parsedUrl.protocol === 'rediss:' ? {} : undefined,
  };
}

@Module({
  imports: [
    BullModule.forRootAsync(String(queueConfig.KEY), {
      inject: [queueConfig.KEY],
      useFactory: (config: ConfigType<typeof queueConfig>) => ({
        connection: buildBullConnection(config.redisUrl),
      }),
    }),
    BullModule.registerQueue({
      name: TASK_QUEUE_NAME,
      configKey: String(queueConfig.KEY),
    }),
  ],
  exports: [BullModule],
})
export class TaskQueueModule {}
