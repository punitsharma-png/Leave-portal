import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermissions } from '../auth/decorators';
import { CreateLeaveTypeDto, LeaveTypeQueryDto, UpdateLeaveTypeDto } from './leave-types.dto';
import { LeaveTypesService, type LeaveTypeView } from './leave-types.service';

@ApiTags('leave-types')
@Controller('leave-types')
export class LeaveTypesController {
  constructor(private readonly leaveTypes: LeaveTypesService) {}

  /** Any signed-in user gets the active types (apply form); settings managers may include inactive. */
  @Get()
  @ApiOperation({
    summary: 'Leave types (active only unless includeInactive=true for settings managers)',
  })
  list(@Query() query: LeaveTypeQueryDto, @CurrentUser() user: AuthUser): Promise<LeaveTypeView[]> {
    const includeInactive = query.includeInactive === true;
    if (includeInactive && !user.permissions.includes('settings.manage')) {
      throw new ForbiddenException('You do not have permission to see inactive leave types');
    }
    return this.leaveTypes.list(includeInactive);
  }

  @Post()
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: "Add a leave type (creates this year's balances for active employees)" })
  create(@Body() dto: CreateLeaveTypeDto, @CurrentUser() user: AuthUser): Promise<LeaveTypeView> {
    return this.leaveTypes.create(dto, user.id);
  }

  @Patch(':id')
  @RequirePermissions('settings.manage')
  @ApiOperation({ summary: 'Rename, change quota, or activate/deactivate a leave type' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateLeaveTypeDto,
    @CurrentUser() user: AuthUser,
  ): Promise<LeaveTypeView> {
    return this.leaveTypes.update(id, dto, user.id);
  }
}
