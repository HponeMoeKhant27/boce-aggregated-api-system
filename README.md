# Boce Aggregation Service

Internal NestJS service for Boce-backed detection. The live runtime supports both synchronous detection under `/api/detect` and persisted job orchestration under `/api/jobs`. The job runtime stores orchestration state in PostgreSQL, uses Redis and BullMQ for background execution, dispatches Boce tasks, polls for completion, and persists normalized results for later use.

`docs/architecture.md` is the source of truth for the current design and runtime behavior.

## Current Scope
- one provider: Boce
- API entrypoints: `/api/detect` and `/api/jobs`
- persistent orchestration state in PostgreSQL via Prisma
- Redis-backed BullMQ queue for dispatch, polling, and retry jobs
- startup recovery for interrupted work

## Quick Start
1. Install dependencies: `npm install`
2. Copy the template: `cp .env.example .env`
3. Set real environment values for PostgreSQL, Redis, and Boce
4. Generate the Prisma client: `npm run prisma:generate`
5. Apply migrations locally: `npm run prisma:migrate:dev`
6. Start the app: `npm run start:dev`

The service listens on `http://localhost:3000` by default and exposes routes under `/api`.

## Endpoints
- `GET /api/health`
- `POST /api/detect`
- `POST /api/jobs`
- `GET /api/jobs/:jobId`
- `GET /api/jobs/:jobId/tasks`

### `POST /api/detect`
Submit a single detection request and wait for the normalized Boce result.

Request body:
```json
{
  "url": "https://example.com/api/v1/server/get_time",
  "ip_whitelist": ["1.2.3.4", "5.6.7.8"]
}
```

Success response shape:
```json
{
  "success": true,
  "url": "https://example.com/api/v1/server/get_time",
  "summary": {
    "regions_checked": 3,
    "regions_available": 2,
    "global_availability_percent": 66.67,
    "anomaly_count": 2
  },
  "regions": [
    {
      "region": "CN",
      "status_code": 200,
      "response_ip": "1.2.3.4",
      "latency_ms": 320,
      "available": true,
      "whitelist_match": true,
      "anomalies": []
    }
  ],
  "anomaly_list": [
    { "region": "US", "ip": "8.8.8.8", "reason": "NON_200_STATUS" }
  ]
}
```

### `POST /api/jobs`
Submit one or more detection tasks.

Request body:
```json
{
  "tasks": [
    {
      "url": "https://example.com/health",
      "ipWhitelist": ["1.1.1.1"]
    }
  ]
}
```

Behavior:
- trims and validates `http` and `https` URLs
- normalizes and deduplicates `ipWhitelist`
- persists the job and tasks before queueing work
- returns immediately after queue submission, not after provider completion

Example:
```bash
curl -X POST http://localhost:3000/api/jobs \
  -H "Content-Type: application/json" \
  -d '{
    "tasks": [
      {
        "url": "https://example.com/health",
        "ipWhitelist": ["1.1.1.1"]
      }
    ]
  }'
```

Example response:
```json
{
  "id": "8b6d170b-59fb-4f06-9a6f-1932ddf0e19d",
  "provider": "boce",
  "status": "queued",
  "taskCount": 1,
  "createdAt": "2026-03-18T00:00:00.000Z"
}
```

### `GET /api/jobs/:jobId`
Returns the persisted batch-job snapshot, including aggregate counters for queued, completed, and failed tasks.

### `GET /api/jobs/:jobId/tasks`
Returns the persisted task rows for the batch job, including task status, normalized url, whitelist, and attempt count.

## `/api/jobs` Flow
1. `POST /api/jobs` creates one `batch_jobs` row and one `domain_tasks` row per task.
2. The API writes creation events to `task_events`.
3. The API enqueues one BullMQ dispatch job per task and marks the job/tasks as `queued`.
4. A worker claims each queued task, checks Boce balance, creates an upstream task, and persists a `provider_tasks` row for that attempt.
5. The worker enqueues a poll job and transitions the task to `provider_task_created`, then `polling`.
6. Polling persists raw results, normalizes the completed Boce response, runs whitelist and anomaly checks, and stores the normalized result on `provider_tasks`.
7. The domain task moves to `completed` on success, and batch-job counters are recomputed from current task states.

## Persistence Model
- `batch_jobs`: public aggregate job state and counters
- `domain_tasks`: logical task state, retry timing, last error, and attempt count
- `provider_tasks`: per-attempt provider payloads, provider task ids, raw responses, normalized result, and poll count
- `task_events`: append-only lifecycle and recovery events

The API currently exposes `batch_jobs` and `domain_tasks`. It does not yet expose `provider_tasks`, `task_events`, or the stored normalized result directly.

## Environment Variables
| Variable | Required | Example | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes | `development` | Runtime mode label |
| `PORT` | Yes | `3000` | NestJS listen port |
| `DATABASE_URL` | Yes | `postgresql://postgres:postgres@localhost:5432/boce_aggregation_service?schema=public` | PostgreSQL connection for Prisma |
| `REDIS_URL` | Yes | `redis://localhost:6379` | Redis connection for BullMQ |
| `BOCE_BASE_URL` | Yes | `https://api.boce.example` | Boce API base URL |
| `BOCE_API_KEY` | Yes | `replace-me` | Server-side Boce credential |
| `BOCE_REQUEST_TIMEOUT_MS` | Yes | `5000` | HTTP timeout for each Boce request |
| `BOCE_TASK_TIMEOUT_MS` | Yes | `5000` | Total polling window for one provider task |
| `BOCE_POLL_INTERVAL_MS` | Yes | `250` | Delay between poll attempts |
| `BOCE_CREATE_TASK_PATH` | Yes | `/v3/task/create/curl` | Relative path for Boce task creation |
| `BOCE_GET_RESULT_PATH` | Yes | `/v3/task/curl` | Relative base path for Boce task results |
| `BOCE_NODE_IDS` | No | `123,456` | Comma-separated Boce node ids |
| `BOCE_NODE_TYPE` | No | `curl` | Optional node type sent to Boce |
| `BOCE_BALANCE_PATH` | No | `/v3/balance` | Relative path for the Boce balance check |
| `BOCE_MIN_AVAILABLE_POINTS` | No | `0` | Minimum points required before dispatching |
| `BOCE_MIN_AVAILABLE_BALANCE` | No | `0` | Compatibility alias for the same minimum threshold |
| `ENABLE_TASK_DISPATCH_WORKER` | No | `false` | Disable in-process worker registration for API-only runs |

Startup fails fast when required validated values are missing or malformed. See `docs/architecture.md` for precedence rules and additional notes.

## Retries And Recovery
- retry scheduling is app-driven, not BullMQ automatic retry
- retry delay is fixed at `5000ms`
- dispatch retries cover insufficient points, upstream timeouts, upstream failures, and incomplete provider-task persistence
- polling retries cover upstream timeouts and upstream failures
- startup recovery re-enqueues stale dispatching tasks, due retryable tasks, and unfinished provider tasks
- if the latest provider attempt already has a provider task id, retry prefers resuming polling over creating a fresh upstream task

There is currently no max-attempt ceiling.

## Known Current Limitations
- only Boce is supported
- there is no endpoint yet for task events, provider attempts, or persisted normalized results
- retry delay is fixed and there is no adaptive backoff policy
- recovery runs on startup only
- polling holds a worker while it loops until completion or timeout
- cancellation and operator control endpoints are not implemented

## Health Check
```bash
curl http://localhost:3000/api/health
```

## Logging And Errors
- Boce credentials stay server-side and are not returned to clients
- upstream failures are converted into sanitized application errors
- client-facing error responses use a consistent structured error shape

## Testing
- `npm test`
- `npm run test:ci`
- `npm run typecheck`
