import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import {
  CompOffQueryDto,
  CreateCompOffDto,
  DecideCompOffDto,
  RejectCompOffDto,
} from './dto/comp-off.dto';
import { CompOffService, type CompOffView } from './comp-off.service';

@ApiTags('comp-off')
@Controller('comp-off')
export class CompOffController {
  constructor(private readonly compOff: CompOffService) {}

  @Post()
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'Claim compensatory off for working on a weekend or holiday' })
  claim(@CurrentUser() user: AuthUser, @Body() dto: CreateCompOffDto): Promise<CompOffView> {
    return this.compOff.claim(user, dto);
  }

  @Get('mine')
  @RequirePermissions('leave.apply')
  @ApiOperation({ summary: 'List own comp-off claims' })
  mine(@CurrentUser() user: AuthUser): Promise<CompOffView[]> {
    return this.compOff.mine(user);
  }

  @Get()
  @RequirePermissions('approvals.manage')
  @ApiOperation({ summary: 'List comp-off claims awaiting or decided by approver' })
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: CompOffQueryDto,
  ): Promise<CompOffView[]> {
    return this.compOff.list(user, query.status ?? 'PENDING');
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('approvals.manage')
  @ApiOperation({ summary: 'Approve a comp-off claim and credit employee leave balance' })
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: DecideCompOffDto,
  ): Promise<CompOffView> {
    return this.compOff.approve(id, user, dto.note);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('approvals.manage')
  @ApiOperation({ summary: 'Reject a comp-off claim' })
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: RejectCompOffDto,
  ): Promise<CompOffView> {
    return this.compOff.reject(id, user, dto.note);
  }
}
