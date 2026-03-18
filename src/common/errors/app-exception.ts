import { HttpException, HttpStatus } from '@nestjs/common';
import { ValidationError } from 'class-validator';

export type AppErrorCode =
  | 'invalid_input'
  | 'resource_not_found'
  | 'upstream_timeout'
  | 'upstream_failure'
  | 'malformed_upstream_payload'
  | 'internal_error'
  | 'request_failed';

export interface AppErrorPayload {
  code: AppErrorCode;
  message: string;
  details: string[];
}

interface AppExceptionResponseBody {
  error: AppErrorPayload;
}

const INVALID_REQUEST_MESSAGE = 'Invalid request input.';
const INVALID_URL_MESSAGE = 'Invalid URL input.';
const RESOURCE_NOT_FOUND_MESSAGE = 'Requested resource was not found.';
const UPSTREAM_TIMEOUT_MESSAGE = 'Boce API request timed out.';
const UPSTREAM_FAILURE_MESSAGE = 'Boce API request failed.';
const MALFORMED_UPSTREAM_PAYLOAD_MESSAGE = 'Boce API returned an invalid payload.';
const INTERNAL_ERROR_MESSAGE = 'An unexpected internal error occurred.';
const REQUEST_FAILED_MESSAGE = 'Request failed.';

function createErrorPayload(
  code: AppErrorCode,
  message: string,
  details: string[] = [],
): AppErrorPayload {
  return {
    code,
    message,
    details,
  };
}

export class AppException extends HttpException {
  constructor(status: number, error: AppErrorPayload) {
    super({ error }, status);
  }

  getErrorPayload(): AppErrorPayload {
    return (this.getResponse() as AppExceptionResponseBody).error;
  }
}

export function invalidInputException(details?: string[]): AppException {
  return new AppException(
    HttpStatus.BAD_REQUEST,
    createErrorPayload('invalid_input', INVALID_REQUEST_MESSAGE, details ?? []),
  );
}

export function invalidUrlException(detail: string): AppException {
  return new AppException(
    HttpStatus.BAD_REQUEST,
    createErrorPayload('invalid_input', INVALID_URL_MESSAGE, [detail]),
  );
}

export function resourceNotFoundException(detail: string): AppException {
  return new AppException(
    HttpStatus.NOT_FOUND,
    createErrorPayload('resource_not_found', RESOURCE_NOT_FOUND_MESSAGE, [detail]),
  );
}

export function upstreamTimeoutException(): AppException {
  return new AppException(
    HttpStatus.GATEWAY_TIMEOUT,
    createErrorPayload('upstream_timeout', UPSTREAM_TIMEOUT_MESSAGE),
  );
}

export function upstreamFailureException(status = HttpStatus.BAD_GATEWAY): AppException {
  return new AppException(
    status,
    createErrorPayload('upstream_failure', UPSTREAM_FAILURE_MESSAGE),
  );
}

export function malformedUpstreamPayloadException(): AppException {
  return new AppException(
    HttpStatus.BAD_GATEWAY,
    createErrorPayload(
      'malformed_upstream_payload',
      MALFORMED_UPSTREAM_PAYLOAD_MESSAGE,
    ),
  );
}

export function buildValidationException(errors: ValidationError[]): AppException {
  const details = flattenValidationErrors(errors);

  return invalidInputException(details.length > 0 ? details : undefined);
}

export function fallbackErrorForStatus(status: number): AppErrorPayload {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return createErrorPayload('invalid_input', INVALID_REQUEST_MESSAGE);
    case HttpStatus.NOT_FOUND:
      return createErrorPayload('resource_not_found', RESOURCE_NOT_FOUND_MESSAGE);
    case HttpStatus.BAD_GATEWAY:
    case HttpStatus.SERVICE_UNAVAILABLE:
      return createErrorPayload('upstream_failure', UPSTREAM_FAILURE_MESSAGE);
    case HttpStatus.GATEWAY_TIMEOUT:
      return createErrorPayload('upstream_timeout', UPSTREAM_TIMEOUT_MESSAGE);
    case HttpStatus.INTERNAL_SERVER_ERROR:
      return createErrorPayload('internal_error', INTERNAL_ERROR_MESSAGE);
    default:
      return createErrorPayload('request_failed', REQUEST_FAILED_MESSAGE);
  }
}

export function internalErrorPayload(): AppErrorPayload {
  return createErrorPayload('internal_error', INTERNAL_ERROR_MESSAGE);
}

function flattenValidationErrors(errors: ValidationError[], parentPath?: string): string[] {
  return errors.flatMap((error) => {
    const propertyPath = parentPath ? `${parentPath}.${error.property}` : error.property;
    const ownMessages = Object.values(error.constraints ?? {}).map(
      (message) => `${propertyPath}: ${message}`,
    );
    const childMessages = flattenValidationErrors(error.children ?? [], propertyPath);

    return [...ownMessages, ...childMessages];
  });
}
