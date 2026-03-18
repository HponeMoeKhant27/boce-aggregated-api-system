import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';

import { DetectRequestDto } from './dto/detect-request.dto';
import { DetectResponseDto } from './dto/detect-response.dto';
import { DetectService } from './detect.service';

@Controller('detect')
export class DetectController {
  constructor(private readonly detectService: DetectService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  detect(@Body() request: DetectRequestDto): Promise<DetectResponseDto> {
    return this.detectService.detect(request);
  }
}
