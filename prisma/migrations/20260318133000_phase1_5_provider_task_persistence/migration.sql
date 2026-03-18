-- Rebuild existing enums so new values can be used safely
ALTER TYPE "JobStatus" RENAME TO "JobStatus_old";
CREATE TYPE "JobStatus" AS ENUM (
    'received',
    'queued',
    'in_progress',
    'running',
    'partially_completed',
    'completed',
    'failed',
    'cancelled'
);

ALTER TYPE "TaskStatus" RENAME TO "TaskStatus_old";
CREATE TYPE "TaskStatus" AS ENUM (
    'pending',
    'queued',
    'in_progress',
    'dispatching',
    'provider_task_created',
    'polling',
    'succeeded',
    'failed_retryable',
    'failed_terminal',
    'timed_out',
    'completed',
    'failed',
    'cancelled'
);

ALTER TYPE "TaskEventType" RENAME TO "TaskEventType_old";
CREATE TYPE "TaskEventType" AS ENUM (
    'job_created',
    'task_created',
    'task_queued',
    'task_enqueue_failed',
    'task_status_updated',
    'provider_task_recorded',
    'task_retry_scheduled',
    'task_recovered'
);

-- CreateEnum
CREATE TYPE "ProviderTaskStatus" AS ENUM (
    'created',
    'polling',
    'completed',
    'failed',
    'timed_out',
    'orphaned'
);

-- AlterTable
ALTER TABLE "batch_jobs" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "batch_jobs"
    ALTER COLUMN "status" TYPE "JobStatus"
    USING ("status"::text::"JobStatus");
ALTER TABLE "batch_jobs"
    ALTER COLUMN "status" SET DEFAULT 'received',
    ALTER COLUMN "queuedTaskCount" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "domain_tasks" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "domain_tasks"
    ALTER COLUMN "status" TYPE "TaskStatus"
    USING ("status"::text::"TaskStatus");
ALTER TABLE "domain_tasks"
    ALTER COLUMN "status" SET DEFAULT 'pending',
    ADD COLUMN "nextRetryAt" TIMESTAMP(3),
    ADD COLUMN "lastError" TEXT;

-- CreateTable
CREATE TABLE "provider_tasks" (
    "id" UUID NOT NULL,
    "domainTaskId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "ProviderTaskStatus" NOT NULL DEFAULT 'created',
    "providerTaskId" TEXT,
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "pollCount" INTEGER NOT NULL DEFAULT 0,
    "providerRequest" JSONB,
    "rawCreateResponse" JSONB,
    "lastRawResult" JSONB,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_provider_tasks_domain_task_id_status"
ON "provider_tasks"("domainTaskId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "uq_provider_tasks_provider_provider_task_id"
ON "provider_tasks"("provider", "providerTaskId");

-- AddForeignKey
ALTER TABLE "provider_tasks"
ADD CONSTRAINT "provider_tasks_domainTaskId_fkey"
FOREIGN KEY ("domainTaskId") REFERENCES "domain_tasks"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "task_events" ALTER COLUMN "eventType" TYPE "TaskEventType"
USING ("eventType"::text::"TaskEventType");

DROP TYPE "JobStatus_old";
DROP TYPE "TaskStatus_old";
DROP TYPE "TaskEventType_old";
