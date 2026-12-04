import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/** base64url, as browsers encode the subscription keys */
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export class PushKeysDto {
  @ApiProperty({ description: "The device's public key (base64url)" })
  @IsString()
  @MaxLength(200)
  @Matches(BASE64URL, { message: 'p256dh must be base64url' })
  p256dh!: string;

  @ApiProperty({ description: 'The shared authentication secret (base64url)' })
  @IsString()
  @MaxLength(100)
  @Matches(BASE64URL, { message: 'auth must be base64url' })
  auth!: string;
}

/** Exactly what the browser's `PushSubscription.toJSON()` returns. */
export class PushSubscriptionDto {
  @ApiProperty({ description: 'Push service URL for this device' })
  @IsString()
  @MaxLength(2048)
  @IsUrl({ protocols: ['https'], require_protocol: true })
  endpoint!: string;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsNumber()
  expirationTime?: number | null;

  @ApiProperty({ type: PushKeysDto })
  @IsObject()
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys!: PushKeysDto;
}

export class PushUnsubscribeDto {
  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  endpoint!: string;
}

export class PushPublicKeyDto {
  @ApiProperty({ nullable: true, type: String, description: 'null when push is not set up' })
  publicKey!: string | null;
}
