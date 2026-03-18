# Boce Aggregation Service Architecture

## Source Of Truth
This document describes the current codebase as wired in `src/app.module.ts`. It is the canonical reference for runtime scope, orchestration behavior, persistence, retries, recovery, and limitations.

## Current System Scope
The service is a backend-only NestJS application that accepts internal job submissions, persists orchestration state in PostgreSQL, uses Redis-backed BullMQ jobs for background work, dispatches detection tasks to Boce, polls for completion, normalizes the provider response, evaluates whitelist and anomaly conditions, and stores the completed result.

The currently mounted HTTP surface is:
- `GET /api/health`
- `POST /api/jobs`
- `GET /api/jobs/:jobId`
- `GET /api/jobs/:jobId/tasks`

The older direct `/api/detect` flow is not part of the mounted application path in the current app module. Detection still exists as reusable services, but the live orchestration entrypoint is `/api/jobs`.

## Runtime Building Blocks
- NestJS provides the API and worker hosting process.
- PostgreSQL is the system of record.
- Prisma owns the schema and transactional writes.
- Redis provides queue transport.
- BullMQ schedules dispatch, poll, and retry jobs.
- Boce is the only upstream provider currently implemented.

## Phase 3 Orchestration Flow
Phase 3 is no longer placeholder orchestration. The service now persists work, dispatches real provider tasks, polls for completion, stores normalized results, retries selected failures, and performs startup recovery.

### End-To-End Request Flow
1. A client calls `POST /api/jobs` with one or more task definitions.
2. Each task is normalized before persistence:
- `url` must be a valid `http` or `https` URL.
- `ipWhitelist` is optional, trimmed, deduplicated, and stored as JSON.
3. The API creates one `batch_jobs` row with status `received`.
4. The API creates one `domain_tasks` row per requested task with status `pending`.
5. The API appends `job_created` and `task_created` events.
6. The API enqueues one BullMQ dispatch job per domain task.
7. If queueing succeeds:
- the batch job moves to `queued`
- all domain tasks move to `queued`
- `task_queued` events are appended
8. If queueing fails:
- the batch job moves to `failed`
- all domain tasks move to `failed`
- `task_enqueue_failed` events are appended
9. The API returns the persisted job id and summary fields immediately. It does not wait for provider completion.

### Dispatch Flow
1. A worker claims a queued task atomically by switching it from `queued` to `dispatching`.
2. `attemptCount` is incremented on the `domain_tasks` row.
3. A `task_status_updated` event records the transition.
4. The worker calls the Boce balance endpoint before dispatching.
5. A `balance_checked` event records available points, optional balance, the configured threshold, and whether dispatch is allowed.
6. If balance is sufficient, the worker creates a `provider_tasks` row containing the outbound provider request payload for this attempt.
7. The worker calls Boce task creation.
8. The upstream task id and raw create response are stored on `provider_tasks`.
9. The domain task moves to `provider_task_created`.
10. A `provider_task_recorded` event stores the provider task linkage.
11. The worker enqueues a poll job for that provider task record.

### Polling Flow
1. A poll worker claims the persisted `provider_tasks` row and matching `domain_tasks` row.
2. The domain task moves to `polling`.
3. The provider task row moves to `polling`.
4. The worker loops until one of these conditions is true:
- Boce returns a result with `done=true`
- the configured task timeout is reached
- an upstream or payload error occurs
5. On each polling pass:
- `pollCount` is incremented on `provider_tasks`
- the latest raw upstream result is persisted in `lastRawResult`
6. When Boce reports completion:
- the response is normalized into the internal detection schema
- whitelist validation runs against `ipWhitelist`
- anomaly detection runs on normalized regions plus whitelist mismatches
- the normalized payload and anomalies are saved to `provider_tasks.normalizedResult`
- the provider task moves to `completed`
- the domain task moves to `completed`
- batch-job counters and aggregate status are recomputed

### Read Flow
- `GET /api/jobs/:jobId` returns the persisted batch-job snapshot:
  - `status`
  - `requestedTaskCount`
  - `queuedTaskCount`
  - `completedTaskCount`
  - `failedTaskCount`
  - timestamps
- `GET /api/jobs/:jobId/tasks` returns the persisted domain-task rows for the batch job:
  - task id
  - provider
  - task status
  - normalized url
  - normalized whitelist
  - attempt count
  - timestamps

The current read API does not expose `provider_tasks`, `task_events`, or the stored normalized detection result directly.

## Persistence Model

### `batch_jobs`
Represents one client submission containing one or more domain tasks.

Key fields:
- `id`
- `provider`
- `status`
- `requestedTaskCount`
- `queuedTaskCount`
- `completedTaskCount`
- `failedTaskCount`
- `createdAt`
- `updatedAt`

This table is the public aggregate view returned by `GET /api/jobs/:jobId`.

### `domain_tasks`
Represents one customer-visible unit of work within a batch job.

Key fields:
- `id`
- `batchJobId`
- `provider`
- `status`
- `targetUrl`
- `ipWhitelist`
- `attemptCount`
- `nextRetryAt`
- `lastError`
- `createdAt`
- `updatedAt`

This table tracks the current execution state for a logical task across retries.

### `provider_tasks`
Represents a concrete provider attempt created while dispatching a domain task.

Key fields:
- `id`
- `domainTaskId`
- `provider`
- `status`
- `providerTaskId`
- `attemptNumber`
- `pollCount`
- `providerRequest`
- `rawCreateResponse`
- `lastRawResult`
- `normalizedResult`
- `lastError`
- `createdAt`
- `updatedAt`

This table captures per-attempt provider state and is the durable record used for polling recovery.

### `task_events`
Represents append-only lifecycle events for auditing and recovery hints.

Key fields:
- `id`
- `batchJobId`
- `domainTaskId`
- `eventType`
- `payload`
- `createdAt`

Current event types include:
- `job_created`
- `task_created`
- `task_queued`
- `task_enqueue_failed`
- `task_status_updated`
- `provider_task_recorded`
- `balance_checked`
- `dispatch_blocked`
- `dispatch_failed`
- `task_retry_scheduled`
- `task_recovered`

## Status Model

### Batch Job Status
`batch_jobs.status` is recalculated from current task states rather than being treated as an independent workflow.

Current aggregate values:
- `received`
- `queued`
- `in_progress`
- `running`
- `partially_completed`
- `completed`
- `failed`
- `cancelled`

In practice:
- `queued` means every task is still queued
- `running` means at least one task has an active provider attempt
- `completed` means every task completed successfully
- `failed` means every task is in a terminal failed state
- `partially_completed` means the batch contains a mix of successful and failed outcomes, or any mixed state with failures

### Domain Task Status
Current task-level states:
- `pending`
- `queued`
- `in_progress`
- `dispatching`
- `provider_task_created`
- `polling`
- `succeeded`
- `failed_retryable`
- `failed_terminal`
- `timed_out`
- `completed`
- `failed`
- `cancelled`

The active Phase 3 flow primarily uses:
- `pending`
- `queued`
- `dispatching`
- `provider_task_created`
- `polling`
- `completed`
- `failed_retryable`
- `failed_terminal`
- `timed_out`
- `failed`

### Provider Task Status
Current attempt-level provider states:
- `created`
- `polling`
- `completed`
- `failed`
- `timed_out`
- `orphaned`

`orphaned` is used when upstream work may have been created or may still exist, but local orchestration cannot yet prove the attempt finished cleanly.

## Retry Behavior
Retries are implemented in application code rather than delegated to BullMQ automatic retry settings.

### Fixed Delay
- Retry delay is currently fixed at `5000ms`.
- The same delay is used after retryable dispatch failures and retryable polling failures.
- There is no per-error backoff strategy.

### Retryable Dispatch Failures
Dispatch marks the task `failed_retryable` and schedules a retry when the failure is classified as:
- `insufficient_points`
- `upstream_timeout`
- `upstream_failure`
- `provider_task_persistence_incomplete`

### Non-Retryable Dispatch Failures
Dispatch marks the task `failed_terminal` when the failure is classified as:
- `malformed_upstream_payload`
- `dispatch_error`

### Retryable Polling Failures
Polling marks the task `failed_retryable` and schedules a retry when the failure is classified as:
- `upstream_timeout`
- `upstream_failure`

In these cases the provider task is marked `orphaned`, which allows recovery to resume polling later.

### Non-Retryable Polling Failures
Polling does not retry when the failure is classified as:
- `provider_task_timeout`
- `malformed_upstream_payload`
- `polling_error`

### Retry Execution Strategy
When a retry job runs:
- if the latest `provider_tasks` row already has a `providerTaskId` and its status is `created`, `polling`, or `orphaned`, the worker resumes polling that attempt
- otherwise the worker requeues the domain task for a fresh dispatch attempt

There is currently no max-attempt ceiling. A retryable task can continue cycling until an operator intervenes or the failure condition changes.

## Recovery Behavior
Startup recovery runs from `TaskRecoveryService.onModuleInit()`. Recovery is process-local and happens when the module starts.

### Startup Recovery Paths
- stale `dispatching` tasks are moved to `failed_retryable`, given `nextRetryAt=now`, and immediately re-enqueued for retry
- `failed_retryable` tasks whose retry time is due are re-enqueued for retry
- unfinished provider attempts in `created`, `polling`, or `orphaned` are resumed:
  - if `providerTaskId` is missing, recovery schedules a retry
  - if `providerTaskId` exists, recovery schedules a poll job

Each recovery action emits a `task_recovered` event with a reason and strategy.

## Environment Variables
The runtime environment contract comes from `src/config/env.validation.ts` plus the active config modules.

| Variable | Required | Example | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes | `development` | Runtime mode label |
| `PORT` | Yes | `3000` | NestJS listen port |
| `DATABASE_URL` | Yes | `postgresql://postgres:postgres@localhost:5432/boce_aggregation_service?schema=public` | Prisma PostgreSQL connection string |
| `REDIS_URL` | Yes | `redis://localhost:6379` | BullMQ Redis connection string |
| `BOCE_BASE_URL` | Yes | `https://api.boce.example` | Upstream Boce base URL |
| `BOCE_API_KEY` | Yes | `replace-me` | Server-side Boce credential |
| `BOCE_REQUEST_TIMEOUT_MS` | Yes | `5000` | Per-request HTTP timeout for Boce API calls |
| `BOCE_TASK_TIMEOUT_MS` | Yes | `5000` | Total time a worker will poll a provider task before marking it timed out |
| `BOCE_POLL_INTERVAL_MS` | Yes | `250` | Delay between polling attempts inside a poll worker |
| `BOCE_CREATE_TASK_PATH` | Yes | `/v3/task/create/curl` | Relative path used to create a Boce task |
| `BOCE_GET_RESULT_PATH` | Yes | `/v3/task/curl` | Relative base path used to fetch a Boce task result |
| `BOCE_NODE_IDS` | No | `123,456` | Comma-separated node ids used when dispatching tasks |
| `BOCE_NODE_TYPE` | No | `curl` | Optional node type forwarded to Boce |
| `BOCE_BALANCE_PATH` | No | `/v3/balance` | Relative path used for the pre-dispatch balance check |
| `BOCE_MIN_AVAILABLE_POINTS` | No | `0` | Minimum points required before dispatching |
| `BOCE_MIN_AVAILABLE_BALANCE` | No | `0` | Compatibility alias for the same minimum-threshold setting |
| `ENABLE_TASK_DISPATCH_WORKER` | No | `false` | Operational switch; when set to `false`, the module does not register in-process worker providers |

Notes:
- startup fails fast if a validated required variable is missing or malformed
- `ENABLE_TASK_DISPATCH_WORKER` is operationally relevant, but it is not part of the strict validation class
- if `BOCE_NODE_IDS` is absent or blank, the config falls back to the placeholder default node id
- `BOCE_MIN_AVAILABLE_POINTS` takes precedence over `BOCE_MIN_AVAILABLE_BALANCE`

## Known Current Limitations
- Only the Boce provider is implemented.
- The mounted API is job-based; `/api/detect` is not part of the current runtime surface.
- There is no read endpoint for `provider_tasks`, `task_events`, or the persisted normalized detection result.
- Retry delay is fixed at 5 seconds and there is no max-attempt policy.
- Recovery runs on startup only; there is no separate periodic sweeper for stuck work after boot.
- Polling occupies a worker while it loops until completion or timeout instead of re-enqueuing each poll tick.
- Cancellation, pause, and operator control endpoints are not implemented.
- Queue failures are retained rather than automatically removed from Redis for later inspection.

## Design Intent
The current architecture favors durable orchestration state and recoverability over a thin request-response API. The source of truth for progress is the database-backed job model, while queue jobs are treated as transient execution triggers that can be reconstructed from persisted task and provider-task state.