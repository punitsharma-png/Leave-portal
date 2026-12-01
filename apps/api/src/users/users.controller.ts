import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../auth/decorators';
import { PasswordResetService } from '../auth/password-reset.service';
import {
  AdjustBalanceDto,
  AssignRoleDto,
  LinkedAccountDto,
  BalancesQueryDto,
  CreateUserDto,
  ResetPasswordDto,
  UpdateUserDto,
  UsersQueryDto,
  UserStatusDto,
} from './dto/user.dto';
import { type BalanceView, UsersService, type UserView } from './users.service';

@ApiTags('users')
@Controller()
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly passwordReset: PasswordResetService,
  ) {}

  /** Admin manages users; HR (balances) and role managers need the list too. */
  @Get('users')
  @RequireAnyPermission('users.manage', 'balances.manage', 'roles.manage')
  @ApiOperation({ summary: 'Search users' })
  list(@Query() query: UsersQueryDto): Promise<UserView[]> {
    return this.users.list(query);
  }

  @Get('users/:id')
  @RequireAnyPermission('users.manage', 'balances.manage', 'roles.manage')
  @ApiOperation({ summary: 'One user' })
  get(@Param('id', ParseUUIDPipe) id: string): Promise<UserView> {
    return this.users.get(id);
  }

  @Post('users')
  @RequirePermissions('users.manage')
  @ApiOperation({ summary: "Add an employee (creates this year's balances)" })
  create(@Body() dto: CreateUserDto, @CurrentUser() actor: AuthUser): Promise<UserView> {
    return this.users.create(dto, actor);
  }

  @Patch('users/:id')
  @RequirePermissions('users.manage')
  @ApiOperation({ summary: 'Edit employee details' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<UserView> {
    return this.users.update(id, dto, actor);
  }

  @Patch('users/:id/status')
  @RequirePermissions('users.manage')
  @ApiOperation({ summary: 'Activate or deactivate (history is kept)' })
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UserStatusDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<UserView> {
    return this.users.setStatus(id, dto.isActive, actor);
  }

  @Post('users/:id/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('users.manage')
  @ApiOperation({ summary: 'Set a new temporary password' })
  resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    return this.users.resetPassword(id, dto.password, actor);
  }

  @Post('users/:id/send-reset-link')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('users.manage')
  @ApiOperation({
    summary: 'Email the user a password reset link (the Admin never sees or types a password)',
  })
  async sendResetLink(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Req() req: Request,
  ): Promise<void> {
    await this.passwordReset.sendToUser(id, actor.id, req.ip ?? null);
  }

  @Patch('users/:id/role')
  @RequirePermissions('roles.manage')
  @ApiOperation({ summary: 'Assign a role (an Admin cannot remove their own Admin role)' })
  assignRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignRoleDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<UserView> {
    return this.users.assignRole(id, dto.roleId, actor);
  }

  @Patch('users/:id/linked-account')
  @RequirePermissions('users.manage')
  @ApiOperation({
    summary: "Link an HR/Admin staff account to the same person's employee account (null unlinks)",
  })
  linkedAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LinkedAccountDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<UserView> {
    if (dto.linkedUserId === undefined) {
      throw new BadRequestException('linkedUserId is required (use null to unlink)');
    }
    return this.users.setLinkedAccount(id, dto.linkedUserId, actor);
  }

  @Get('users/:id/balances')
  @RequirePermissions('balances.manage')
  @ApiOperation({
    summary: "An employee's balances per leave type for a year, with adjustment history",
  })
  balances(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: BalancesQueryDto,
  ): Promise<{ year: number; balances: BalanceView[] }> {
    return this.users.balances(id, query.year);
  }

  @Post('balances/:id/adjust')
  @RequirePermissions('balances.manage')
  @ApiOperation({ summary: 'Add or remove days (reason required); stored as a BalanceAdjustment' })
  adjust(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AdjustBalanceDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<{ allocated: number }> {
    return this.users.adjustBalance(id, dto, actor);
  }
}
