-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('queued', 'in_progress', 'completed', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('queued', 'in_progress', 'completed', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "TaskEventType" AS ENUM ('job_created', 'task_created', 'task_queued', 'task_enqueue_failed');

-- CreateTable
CREATE TABLE "batch_jobs" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'queued',
    "requestedTaskCount" INTEGER NOT NULL,
    "queuedTaskCount" INTEGER NOT NULL,
    "completedTaskCount" INTEGER NOT NULL DEFAULT 0,
    "failedTaskCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "batch_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_tasks" (
    "id" UUID NOT NULL,
    "batchJobId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "TaskStatus" NOT NULL DEFAULT 'queued',
    "targetUrl" TEXT NOT NULL,
    "ipWhitelist" JSONB,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "domain_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_events" (
    "id" UUID NOT NULL,
    "batchJobId" UUID,
    "domainTaskId" UUID,
    "eventType" "TaskEventType" NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_domain_tasks_batch_job_id_status" ON "domain_tasks"("batchJobId", "status");

-- CreateIndex
CREATE INDEX "idx_task_events_batch_job_id_created_at" ON "task_events"("batchJobId", "createdAt");

-- CreateIndex
CREATE INDEX "idx_task_events_domain_task_id_created_at" ON "task_events"("domainTaskId", "createdAt");

-- AddForeignKey
ALTER TABLE "domain_tasks" ADD CONSTRAINT "domain_tasks_batchJobId_fkey" FOREIGN KEY ("batchJobId") REFERENCES "batch_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_batchJobId_fkey" FOREIGN KEY ("batchJobId") REFERENCES "batch_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_domainTaskId_fkey" FOREIGN KEY ("domainTaskId") REFERENCES "domain_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

