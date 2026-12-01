import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { RequestDecisionsService } from '../requests/request-decisions.service';
import type { RequestView } from '../requests/request-view';
import { type ApprovalListItem, ApprovalsService } from './approvals.service';
import { ApprovalsQueryDto, ApproveDto, RequiredCommentDto } from './dto/approvals.dto';

@ApiTags('approvals')
@Controller('approvals')
@RequirePermissions('approvals.manage')
export class ApprovalsController {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly decisions: RequestDecisionsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Requests I may decide (per approval routing), with filters' })
  list(
    @Query() query: ApprovalsQueryDto,
    @CurrentUser() user: AuthUser,
  ): Promise<ApprovalListItem[]> {
    return this.approvals.list(user, query);
  }

  @Get('filters')
  @ApiOperation({ summary: 'Departments and leave types for the filter dropdowns' })
  filters(): Promise<{ departments: string[]; leaveTypes: { id: number; name: string }[] }> {
    return this.approvals.filters();
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve (comment optional); pending days become used' })
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveDto,
    @CurrentUser() user: AuthUser,
  ): Promise<RequestView> {
    return this.decisions.approve(user, id, dto.comment ?? null);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject (comment required); pending days are released' })
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequiredCommentDto,
    @CurrentUser() user: AuthUser,
  ): Promise<RequestView> {
    return this.decisions.reject(user, id, dto.comment);
  }

  @Post(':id/reverse')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reverse an approved request (comment required); used days are refunded',
  })
  reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RequiredCommentDto,
    @CurrentUser() user: AuthUser,
  ): Promise<RequestView> {
    return this.decisions.reverse(user, id, dto.comment);
  }
}
