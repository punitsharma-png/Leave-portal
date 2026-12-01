import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { MAX_PAGE } from '../notifications.service';

export class NotificationsQueryDto {
  @ApiPropertyOptional({ description: 'The `nextCursor` of the previous page' })
  @IsOptional()
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ description: 'Only unread notifications' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  unread?: boolean;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_PAGE, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  limit?: number;
}

export class NotificationViewDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Event name, e.g. request.approved' }) type!: string;
  @ApiProperty() title!: string;
  @ApiProperty() message!: string;
  @ApiProperty({ nullable: true, description: 'In-app path to open' }) link!: string | null;
  @ApiProperty({ enum: ['direct', 'announcement'] }) kind!: 'direct' | 'announcement';
  @ApiProperty() isRead!: boolean;
  @ApiProperty() createdAt!: string;
}

export class NotificationPageDto {
  @ApiProperty({ type: [NotificationViewDto] }) items!: NotificationViewDto[];
  @ApiProperty({ nullable: true }) nextCursor!: string | null;
}

export class UnreadCountDto {
  @ApiProperty() count!: number;
}

export class MarkAllReadDto {
  @ApiProperty({ description: 'How many were marked read' }) updated!: number;
}
