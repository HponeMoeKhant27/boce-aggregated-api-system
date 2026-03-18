import {
  Inject,
  Injectable,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigType } from '@nestjs/config';
import { isAxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

import {
  AppException,
  upstreamFailureException,
  upstreamTimeoutException,
} from '../../common/errors/app-exception';
import { boceConfig } from '../../config/boce.config';
import type {
  BoceCreateTaskRequest,
  BoceRawBalanceResponse,
  BoceRawCreateTaskResponse,
  BoceRawTaskResultResponse,
} from './boce.types';

@Injectable()
export class BoceProviderService {
  private readonly logger = new Logger(BoceProviderService.name);

  constructor(
    private readonly httpService: HttpService,
    @Inject(boceConfig.KEY)
    private readonly config: ConfigType<typeof boceConfig>,
  ) {}

  buildCreateTaskRequest(host: string): BoceCreateTaskRequest {
    return {
      node_ids: [...this.config.nodeIds],
      host,
      node_type: this.config.nodeType,
    };
  }

  async createTask(host: string): Promise<BoceRawCreateTaskResponse> {
    return this.post<BoceRawCreateTaskResponse>(this.config.createTaskPath, {
      key: this.config.apiKey,
      ...this.buildCreateTaskRequest(host),
    });
  }

  async getResult(taskId: string): Promise<BoceRawTaskResultResponse> {
    return this.get<BoceRawTaskResultResponse>(
      `${this.config.getResultPath}/${encodeURIComponent(taskId)}`,
      {
        key: this.config.apiKey,
      },
    );
  }

  async getBalance(): Promise<BoceRawBalanceResponse> {
    return this.get<BoceRawBalanceResponse>(this.config.balancePath, {
      key: this.config.apiKey,
    });
  }

  getMinimumAvailablePoints(): number {
    return this.config.minimumAvailablePoints;
  }

  private async post<TResponse>(
    path: string,
    payload: Record<string, unknown>,
  ): Promise<TResponse> {
    try {
      const response = await firstValueFrom(
        this.httpService.post<TResponse>(path, payload, {
          timeout: this.config.requestTimeoutMs,
        }),
      );

      return response.data;
    } catch (error) {
      throw this.toUpstreamException(error, 'POST', path);
    }
  }

  private async get<TResponse>(
    path: string,
    params: Record<string, unknown>,
  ): Promise<TResponse> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<TResponse>(path, {
          params,
          timeout: this.config.requestTimeoutMs,
        }),
      );

      return response.data;
    } catch (error) {
      throw this.toUpstreamException(error, 'GET', path);
    }
  }

  private toUpstreamException(
    error: unknown,
    method: 'GET' | 'POST',
    path: string,
  ): AppException {
    if (isAxiosError(error)) {
      if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
        this.logger.warn(`Boce request timed out: ${method} ${path}`);
        return upstreamTimeoutException();
      }

      if (error.response) {
        this.logger.warn(
          `Boce request failed with status ${error.response.status}: ${method} ${path}`,
        );
        return upstreamFailureException();
      }

      if (error.request) {
        this.logger.error(`Boce API was unavailable: ${method} ${path}`);
        return upstreamFailureException(HttpStatus.SERVICE_UNAVAILABLE);
      }
    }

    this.logger.error(`Unexpected Boce client failure: ${method} ${path}`);
    return upstreamFailureException();
  }
}
