import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { PlanCommentDto, PlanDraftDto, RequiredPlanCommentDto } from './dto/leave-plan.dto';
import { LeavePlansService, type MyPlanView, type PlanPreview } from './leave-plans.service';
import { PlanDecisionsService } from './plan-decisions.service';
import type { PlanView } from './plan-view';

@ApiTags('leave-plans')
@Controller('leave-plans')
export class LeavePlansController {
  constructor(
    private readonly plans: LeavePlansService,
    private readonly decisions: PlanDecisionsService,
  ) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('leave.apply')
  @ApiOperation({
    summary: 'Segments, totals, balance after, WFH per month, conflicts and the auto-approval time',
  })
  preview(@CurrentUser() user: AuthUser, @Body() dto: PlanDraftDto): Promise<PlanPreview> {
    return this.plans.preview(user, dto);
  }

  @Post()
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'Submit a plan (all segments in one transaction)' })
  create(@CurrentUser() user: AuthUser, @Body() dto: PlanDraftDto): Promise<PlanView> {
    return this.plans.create(user, dto);
  }

  @Get('mine')
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'My plans, newest first' })
  mine(@CurrentUser() user: AuthUser): Promise<MyPlanView[]> {
    return this.plans.mine(user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One plan (owner, or someone who may decide it)' })
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PlanView> {
    return this.plans.get(user, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel: the owner a PENDING plan; an approver an APPROVED one (comment required)',
  })
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PlanCommentDto,
  ): Promise<PlanView> {
    return this.decisions.cancel(user, id, dto.comment ?? null);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('approvals.manage')
  @ApiOperation({ summary: 'Approve the whole plan (routing-aware)' })
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: PlanCommentDto,
  ): Promise<PlanView> {
    return this.decisions.approve(user, id, dto.comment ?? null);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('approvals.manage')
  @ApiOperation({ summary: 'Reject the whole plan (comment required)' })
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: RequiredPlanCommentDto,
  ): Promise<PlanView> {
    return this.decisions.reject(user, id, dto.comment);
  }
}
