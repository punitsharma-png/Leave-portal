import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, MinLength } from 'class-validator';

const lower = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** The emailed token: 32 random bytes as base64url (43 characters). */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

export class ForgotPasswordDto {
  @ApiProperty({ example: 'you@yourcompany.com' })
  @Transform(lower)
  @IsEmail({}, { message: 'Enter a valid email address' })
  @MaxLength(254)
  email!: string;
}

export class TokenQueryDto {
  @ApiProperty({ description: 'The token from the emailed link' })
  @IsString()
  @Matches(TOKEN_SHAPE, { message: 'This link is invalid' })
  token!: string;
}

export class ResetPasswordWithTokenDto {
  @ApiProperty({ description: 'The token from the emailed link' })
  @IsString()
  @Matches(TOKEN_SHAPE, { message: 'This link is invalid' })
  token!: string;

  @ApiProperty({ format: 'password', description: 'The rules come from the password settings' })
  @IsString()
  @MinLength(1, { message: 'Enter a new password' })
  @MaxLength(128)
  newPassword!: string;
}

/** No fields on purpose: an address in the body is rejected, never used. */
export class RequestPasswordChangeDto {}

export class ChangePasswordDto {
  @ApiProperty({ format: 'password' })
  @IsString()
  @MinLength(1, { message: 'Enter your current password' })
  @MaxLength(128)
  currentPassword!: string;

  @ApiProperty({ format: 'password' })
  @IsString()
  @MinLength(1, { message: 'Enter a new password' })
  @MaxLength(128)
  newPassword!: string;
}

export class MessageDto {
  @ApiProperty() message!: string;
}

export class ValidTokenDto {
  @ApiProperty() valid!: boolean;
}
