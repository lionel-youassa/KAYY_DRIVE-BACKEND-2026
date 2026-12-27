import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ChatChannelType } from '@prisma/client';
import {
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENT_MIME_TYPES,
  CHAT_HELP_TYPES,
  CHAT_MODERATION_DECISIONS,
  CHAT_REACTIONS,
  CHAT_REPORT_REASONS,
} from '../chat.constants';

export class AcceptCharterDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  version?: string;
}

export class PresignAttachmentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName!: string;

  @IsIn(CHAT_ATTACHMENT_MIME_TYPES)
  mimeType!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CHAT_ATTACHMENT_MAX_BYTES)
  size!: number;
}

export class ListChannelsQueryDto {
  @IsOptional()
  @IsEnum(ChatChannelType)
  type?: ChatChannelType;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  quartier?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(100)
  @Max(100000)
  rayon?: number;

  @IsOptional()
  @IsString()
  includeArchived?: string;
}

export class ListMessagesQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class SendMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientMessageId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  body?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  attachmentUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  attachmentMimeType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  attachmentWidth?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  attachmentHeight?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  attachmentSize?: number;

  @IsOptional()
  @IsString()
  replyToId?: string;
}

export class EditMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  body!: string;
}

export class ReactionDto {
  @IsIn(CHAT_REACTIONS)
  emoji!: string;
}

export class ReportMessageDto {
  @IsIn(CHAT_REPORT_REASONS)
  reason!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  details?: string;
}

export class CreateHelpDto {
  @IsIn(CHAT_HELP_TYPES)
  type!: string;

  @IsString()
  @MinLength(5)
  @MaxLength(1000)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  quartier?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;
}

export class MuteChannelDto {
  @IsBoolean()
  muted!: boolean;

  @IsOptional()
  @IsISO8601()
  until?: string;
}

export class MarkReadDto {
  @IsOptional()
  @IsString()
  messageId?: string;
}

export class ResolveReportDto {
  @IsIn(CHAT_MODERATION_DECISIONS)
  action!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class LockChannelDto {
  @IsBoolean()
  locked!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class HideMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminReportsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsIn(CHAT_REPORT_REASONS)
  reason?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  reporterId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  channelId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  incidentId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminSearchQueryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  q!: string;
}

export class AdminAuditQueryDto {
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  action?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetUserId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  moderatorId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  channelId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  limit?: number;
}

export class BulkResolveReportsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  reportIds!: string[];

  @IsIn(CHAT_MODERATION_DECISIONS)
  action!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateAppealDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  actionId!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  message!: string;
}

export class ResolveAppealDto {
  @IsIn(['accept', 'reject'])
  decision!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminAppealsQueryDto {
  @IsOptional()
  @IsIn(['PENDING', 'ACCEPTED', 'REJECTED'])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class SanctionUserDto {
  @IsIn(['warn', 'suspend_24h', 'suspend_7d', 'ban'])
  action!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SetAmbassadorDto {
  @IsBoolean()
  enabled!: boolean;
}
