import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MinLength,
  Min,
  ValidationError,
  validateSync,
} from 'class-validator';

class EnvironmentVariables {
  @IsString()
  NODE_ENV!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT!: number;

  @IsUrl({
    require_tld: false,
    require_protocol: true,
    protocols: ['postgres', 'postgresql'],
  })
  DATABASE_URL!: string;

  @IsUrl({
    require_tld: false,
    require_protocol: true,
    protocols: ['redis', 'rediss'],
  })
  REDIS_URL!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  BOCE_NODE_IDS?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  BOCE_NODE_TYPE?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  BOCE_BALANCE_PATH?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  BOCE_MIN_AVAILABLE_BALANCE?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  BOCE_MIN_AVAILABLE_POINTS?: number;

  @IsUrl({
    require_tld: false,
    require_protocol: true,
    protocols: ['http', 'https'],
  })
  BOCE_BASE_URL!: string;

  @IsString()
  @MinLength(1)
  BOCE_API_KEY!: string;

  @IsInt()
  @Min(1)
  BOCE_REQUEST_TIMEOUT_MS!: number;

  @IsInt()
  @Min(1)
  BOCE_TASK_TIMEOUT_MS!: number;

  @IsInt()
  @Min(1)
  BOCE_POLL_INTERVAL_MS!: number;

  @IsString()
  @MinLength(1)
  BOCE_CREATE_TASK_PATH!: string;

  @IsString()
  @MinLength(1)
  BOCE_GET_RESULT_PATH!: string;
}

function formatValidationErrors(errors: ValidationError[]): string {
  const messages: string[] = [];

  for (const error of errors) {
    if (error.constraints) {
      messages.push(
        `${error.property}: ${Object.values(error.constraints).join(', ')}`,
      );
    }

    if (error.children?.length) {
      messages.push(formatValidationErrors(error.children));
    }
  }

  return messages.join('; ');
}

function normalizeEnv(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(config).map(([key, value]) => {
      if (typeof value !== 'string') {
        return [key, value];
      }

      const normalizedValue = value.trim();

      return [key, normalizedValue === '' ? undefined : normalizedValue];
    }),
  );
}

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const validatedConfig = plainToInstance(
    EnvironmentVariables,
    normalizeEnv(config),
    {
      enableImplicitConversion: true,
    },
  );

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
    validationError: {
      target: false,
      value: false,
    },
  });

  if (errors.length > 0) {
    throw new Error(
      `Invalid environment configuration: ${formatValidationErrors(errors)}`,
    );
  }

  return validatedConfig;
}
