import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import {
  CancelRequestDto,
  PreviewRequestDto,
  RequestDraftDto,
  UpdateRequestDto,
} from './dto/request.dto';
import type { RequestView } from './request-view';
import {
  type MyRequestView,
  type PreviewResponse,
  RequestsService,
  type SubmitResponse,
} from './requests.service';

@ApiTags('requests')
@Controller('requests')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'Working days, balance after, and every rule check, without saving' })
  preview(@Body() dto: PreviewRequestDto, @CurrentUser() user: AuthUser): Promise<PreviewResponse> {
    return this.requests.preview(user, dto);
  }

  @Post()
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'Apply for leave / WFH / half day' })
  create(@Body() dto: RequestDraftDto, @CurrentUser() user: AuthUser): Promise<SubmitResponse> {
    return this.requests.submitOwn(user, dto);
  }

  @Get('mine')
  @RequirePermissions('request.view_own')
  @ApiOperation({ summary: 'My requests with their latest decision' })
  mine(@CurrentUser() user: AuthUser): Promise<MyRequestView[]> {
    return this.requests.mine(user);
  }

  @Patch(':id')
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'Edit my pending request (when allowEditPendingRequest is on)' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRequestDto,
    @CurrentUser() user: AuthUser,
  ): Promise<SubmitResponse> {
    return this.requests.update(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'Cancel my pending request' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelRequestDto,
    @CurrentUser() user: AuthUser,
  ): Promise<RequestView> {
    return this.requests.cancel(user, id, dto);
  }
}
