import { malformedUpstreamPayloadException } from '../../common/errors/app-exception';
import type {
  BoceRawBalanceResponse,
  BoceRawCreateTaskResponse,
} from './boce.types';

export function extractTaskId(rawResponse: BoceRawCreateTaskResponse): string {
  if (!isRecord(rawResponse)) {
    throw malformedUpstreamPayloadException();
  }

  const candidates = [rawResponse.id, rawResponse.taskId, rawResponse.task_id];
  const { data } = rawResponse;

  if (typeof data === 'string' || typeof data === 'number') {
    return String(data);
  }

  if (isRecord(data)) {
    candidates.push(data.id, data.taskId, data.task_id);
  }

  for (const candidate of candidates) {
    const normalizedTaskId = toNonEmptyString(candidate);

    if (normalizedTaskId !== null) {
      return normalizedTaskId;
    }
  }

  throw malformedUpstreamPayloadException();
}

export function extractAvailableBalance(rawResponse: BoceRawBalanceResponse): number {
  if (!isRecord(rawResponse)) {
    throw malformedUpstreamPayloadException();
  }

  const candidates = [
    rawResponse.availableBalance,
    rawResponse.available_balance,
    rawResponse.balance,
    rawResponse.money,
    rawResponse.amount,
  ];
  const { data } = rawResponse;

  if (isRecord(data)) {
    candidates.push(
      readRecordValue(data, 'availableBalance'),
      readRecordValue(data, 'available_balance'),
      readRecordValue(data, 'balance'),
      readRecordValue(data, 'money'),
      readRecordValue(data, 'amount'),
    );
  }

  for (const candidate of candidates) {
    const normalizedBalance = toFiniteNumber(candidate);

    if (normalizedBalance !== null) {
      return normalizedBalance;
    }
  }

  throw malformedUpstreamPayloadException();
}

export function extractAvailablePoints(rawResponse: BoceRawBalanceResponse): number {
  if (!isRecord(rawResponse)) {
    throw malformedUpstreamPayloadException();
  }

  const candidates = [
    rawResponse.point,
    rawResponse.availablePoint,
    rawResponse.available_point,
  ];
  const { data } = rawResponse;

  if (isRecord(data)) {
    candidates.push(
      readRecordValue(data, 'point'),
      readRecordValue(data, 'availablePoint'),
      readRecordValue(data, 'available_point'),
    );
  }

  for (const candidate of candidates) {
    const normalizedPoints = toFiniteNumber(candidate);

    if (normalizedPoints !== null) {
      return normalizedPoints;
    }
  }

  throw malformedUpstreamPayloadException();
}

function toNonEmptyString(value: unknown): string | null {
  if (typeof value === 'number') {
    return String(value);
  }

  if (typeof value !== 'string') {
    return null;
  }

  const normalizedValue = value.trim();

  return normalizedValue === '' ? null : normalizedValue;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const normalizedValue = value.trim();

  if (normalizedValue === '') {
    return null;
  }

  const parsedValue = Number(normalizedValue);

  return Number.isFinite(parsedValue) ? parsedValue : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readRecordValue(
  value: Record<string, unknown>,
  key: string,
): string | number | null | undefined {
  const propertyValue = value[key];

  if (
    propertyValue === null ||
    propertyValue === undefined ||
    typeof propertyValue === 'string' ||
    typeof propertyValue === 'number'
  ) {
    return propertyValue;
  }

  return undefined;
}
