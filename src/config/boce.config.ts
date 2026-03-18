import { registerAs } from '@nestjs/config';

const DEFAULT_BOCE_NODE_IDS: readonly string[] = ['replace-with-approved-node-id'];
const DEFAULT_BOCE_BALANCE_PATH = '/v3/balance';
const DEFAULT_MIN_AVAILABLE_POINTS = 0;

function getRequiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

function getOptionalEnv(name: string): string | undefined {
  const value = process.env[name];

  if (!value) {
    return undefined;
  }

  const normalizedValue = value.trim();

  return normalizedValue === '' ? undefined : normalizedValue;
}

function parseNodeIds(value: string | undefined): string[] {
  if (!value) {
    return [...DEFAULT_BOCE_NODE_IDS];
  }

  const nodeIds = value
    .split(',')
    .map((nodeId) => nodeId.trim())
    .filter((nodeId) => nodeId !== '');

  return nodeIds.length > 0 ? nodeIds : [...DEFAULT_BOCE_NODE_IDS];
}

export const boceConfig = registerAs('boce', () => ({
  baseUrl: getRequiredEnv('BOCE_BASE_URL'),
  apiKey: getRequiredEnv('BOCE_API_KEY'),
  requestTimeoutMs: Number(getRequiredEnv('BOCE_REQUEST_TIMEOUT_MS')),
  taskTimeoutMs: Number(getRequiredEnv('BOCE_TASK_TIMEOUT_MS')),
  pollIntervalMs: Number(getRequiredEnv('BOCE_POLL_INTERVAL_MS')),
  createTaskPath: getRequiredEnv('BOCE_CREATE_TASK_PATH'),
  getResultPath: getRequiredEnv('BOCE_GET_RESULT_PATH'),
  balancePath: getOptionalEnv('BOCE_BALANCE_PATH') ?? DEFAULT_BOCE_BALANCE_PATH,
  minimumAvailablePoints: Number(
    getOptionalEnv('BOCE_MIN_AVAILABLE_POINTS') ??
      getOptionalEnv('BOCE_MIN_AVAILABLE_BALANCE') ??
      DEFAULT_MIN_AVAILABLE_POINTS,
  ),
  nodeIds: parseNodeIds(getOptionalEnv('BOCE_NODE_IDS')),
  nodeType: getOptionalEnv('BOCE_NODE_TYPE'),
}));
