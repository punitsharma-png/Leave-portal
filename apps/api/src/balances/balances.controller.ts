import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPermission } from '../auth/decorators';
import { todayInTimezone } from '../common/dates';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { type BalanceHistoryView, BalanceLedgerService } from './balance-ledger.service';

export class MyBalancesQueryDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

@ApiTags('balances')
@Controller('balances')
export class BalancesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: BalanceLedgerService,
    private readonly settings: SettingsService,
  ) {}

  @Get('mine')
  @RequireAnyPermission('leave.apply', 'request.view_own')
  @ApiOperation({ summary: 'Signed-in employee balance breakdown and adjustment history' })
  mine(
    @CurrentUser() user: AuthUser,
    @Query() query: MyBalancesQueryDto,
  ): Promise<{ year: number; balances: BalanceHistoryView[] }> {
    const year =
      query.year ?? todayInTimezone(this.settings.get('companyTimezone')).getUTCFullYear();
    return this.ledger.listForUser(this.prisma, user.id, year);
  }
}
