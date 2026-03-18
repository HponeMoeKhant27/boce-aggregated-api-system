import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';

import { CreateJobRequestDto } from './dto/create-job-request.dto';
import { JobsService } from './jobs.service';
import type {
  CreateJobResponse,
  JobDetailsResponse,
  JobTaskListResponse,
} from './jobs.types';

@Controller('jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createJob(@Body() request: CreateJobRequestDto): Promise<CreateJobResponse> {
    return this.jobsService.createJob(request);
  }

  @Get(':jobId')
  getJob(@Param('jobId') jobId: string): Promise<JobDetailsResponse> {
    return this.jobsService.getJob(jobId);
  }

  @Get(':jobId/tasks')
  getJobTasks(@Param('jobId') jobId: string): Promise<JobTaskListResponse> {
    return this.jobsService.getJobTasks(jobId);
  }
}
