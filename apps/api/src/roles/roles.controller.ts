import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPermission, RequirePermissions } from '../auth/decorators';
import { type Permission, PERMISSION_DESCRIPTIONS, PERMISSIONS } from '../common/permissions';
import { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';
import { RolesService, type RoleView } from './roles.service';

@ApiTags('roles')
@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @RequirePermissions('roles.manage')
  @ApiOperation({ summary: 'All permission keys with descriptions' })
  permissions(): { key: Permission; description: string }[] {
    return PERMISSIONS.map((key) => ({ key, description: PERMISSION_DESCRIPTIONS[key] }));
  }

  @Get('roles')
  // The user form needs the role list too.
  @RequireAnyPermission('roles.manage', 'users.manage')
  @ApiOperation({ summary: 'List roles with user counts' })
  list(): Promise<RoleView[]> {
    return this.roles.list();
  }

  @Post('roles')
  @RequirePermissions('roles.manage')
  @ApiOperation({ summary: 'Create a custom role' })
  create(@Body() dto: CreateRoleDto, @CurrentUser() user: AuthUser): Promise<RoleView> {
    return this.roles.create(dto, user.id);
  }

  @Patch('roles/:id')
  @RequirePermissions('roles.manage')
  @ApiOperation({ summary: 'Edit a custom role (system roles are read-only)' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRoleDto,
    @CurrentUser() user: AuthUser,
  ): Promise<RoleView> {
    return this.roles.update(id, dto, user.id);
  }

  @Delete('roles/:id')
  @RequirePermissions('roles.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a custom role that has no users' })
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser): Promise<void> {
    return this.roles.remove(id, user.id);
  }
}
