import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AuthGuard } from '../auth/guards/auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { UserProfile } from '../auth/auth.service';
import { actorFromProfile } from './chat-actor';
import { ChatModeratorGuard } from './chat-moderator.guard';
import { ChatGateway } from './chat.gateway';
import { ChatModerationService } from './moderation.service';
import { ChatReputationService } from './reputation.service';
import { ChatRetentionService } from './chat-retention.service';
import {
  AdminAppealsQueryDto,
  AdminAuditQueryDto,
  AdminReportsQueryDto,
  AdminSearchQueryDto,
  BulkResolveReportsDto,
  HideMessageDto,
  LockChannelDto,
  ResolveAppealDto,
  ResolveReportDto,
  SanctionUserDto,
  SetAmbassadorDto,
} from './dto/chat.dto';

@ApiTags('Chat Admin')
@Controller('admin/chat')
@UseGuards(AuthGuard, ChatModeratorGuard)
export class ChatAdminController {
  constructor(
    private readonly moderation: ChatModerationService,
    private readonly gateway: ChatGateway,
    private readonly retention: ChatRetentionService,
    private readonly reputation: ChatReputationService,
  ) {}

  @Get('templates')
  getTemplates(@CurrentUser() user: UserProfile) {
    return this.moderation.getResponseTemplates(actorFromProfile(user));
  }

  @Get('actions')
  getActions(
    @CurrentUser() user: UserProfile,
    @Query() query: AdminAuditQueryDto,
  ) {
    return this.moderation.getAuditActions(actorFromProfile(user), query);
  }

  @Post('retention/run')
  runRetention() {
    return this.retention.runRetention();
  }

  @Get('appeals')
  getAppeals(
    @CurrentUser() user: UserProfile,
    @Query() query: AdminAppealsQueryDto,
  ) {
    return this.moderation.getAppeals(actorFromProfile(user), query);
  }

  @Post('appeals/:id/resolve')
  resolveAppeal(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: ResolveAppealDto,
  ) {
    return this.moderation.resolveAppeal(
      actorFromProfile(user),
      id,
      dto.decision,
      dto.reason,
    );
  }

  @Get('reports')
  getReports(
    @CurrentUser() user: UserProfile,
    @Query() query: AdminReportsQueryDto,
  ) {
    return this.moderation.getReports(actorFromProfile(user), query);
  }

  @Get('search')
  search(
    @CurrentUser() user: UserProfile,
    @Query() query: AdminSearchQueryDto,
  ) {
    return this.moderation.search(actorFromProfile(user), query.q);
  }

  @Get('actions/export')
  async exportActions(
    @CurrentUser() user: UserProfile,
    @Query() query: AdminAuditQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const csv = await this.moderation.exportActions(
      actorFromProfile(user),
      query,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="chat-moderation-actions-${Date.now()}.csv"`,
    );
    res.setHeader('Cache-Control', 'no-store');
    return `\uFEFF${csv}`;
  }

  private broadcastResolution(
    actorId: string,
    reportId: string,
    result: any,
  ): void {
    if (result.messageUpdate) {
      if (result.messageUpdate.status === 'DELETED') {
        this.gateway.broadcastMessageDeleted(result.messageUpdate);
      } else {
        this.gateway.broadcastMessageUpdated(result.messageUpdate);
      }
    }
    if (result.systemMessage) {
      this.gateway.broadcastNewMessage(result.systemMessage);
    }
    if (result.channelUpdate) {
      this.gateway.broadcastChannelUpdated({
        id: result.channelUpdate.id,
        status: result.channelUpdate.status,
      });
    }
    const channelId =
      result.channelUpdate?.id ??
      result.messageUpdate?.channelId ??
      result.report?.channelId;
    if (channelId) {
      this.gateway.broadcastModerationAction(channelId, {
        action: result.decision,
        reportId,
        messageId: result.messageUpdate?.id ?? null,
        moderatorId: actorId,
      });
    }
  }

  @Post('reports/bulk-resolve')
  async bulkResolveReports(
    @CurrentUser() user: UserProfile,
    @Body() dto: BulkResolveReportsDto,
  ) {
    const actor = actorFromProfile(user);
    const summary = await this.moderation.bulkResolveReports(actor, dto);
    for (const entry of summary.results) {
      if (entry.success && entry.result) {
        this.broadcastResolution(actor.id, entry.reportId, entry.result);
      }
    }
    return summary;
  }

  @Post('reports/:id/resolve')
  async resolveReport(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: ResolveReportDto,
  ) {
    const actor = actorFromProfile(user);
    const result = await this.moderation.resolveReport(
      actor,
      id,
      dto.action,
      dto.reason,
    );
    this.broadcastResolution(actor.id, id, result);
    return result;
  }

  @Post('messages/:id/hide')
  async hideMessage(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: HideMessageDto,
  ) {
    const actor = actorFromProfile(user);
    const result = await this.moderation.hideMessage(actor, id, dto.reason);
    this.gateway.broadcastMessageUpdated(result.messageUpdate);
    this.gateway.broadcastModerationAction(result.messageUpdate.channelId, {
      action: 'HIDE',
      messageId: result.messageUpdate.id,
      moderatorId: actor.id,
      reason: result.action.reason,
    });
    return result;
  }

  @Post('messages/:id/delete')
  async deleteMessage(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: HideMessageDto,
  ) {
    const actor = actorFromProfile(user);
    const result = await this.moderation.removeMessage(actor, id, dto.reason);
    this.gateway.broadcastMessageDeleted(result.messageUpdate);
    this.gateway.broadcastModerationAction(result.messageUpdate.channelId, {
      action: 'DELETE',
      messageId: result.messageUpdate.id,
      moderatorId: actor.id,
      reason: result.action.reason,
    });
    return result;
  }

  @Post('channels/:id/lock')
  async lockChannel(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: LockChannelDto,
  ) {
    const actor = actorFromProfile(user);
    const result = await this.moderation.lockChannel(
      actor,
      id,
      dto.locked,
      dto.reason,
    );
    if (result.systemMessage) {
      this.gateway.broadcastNewMessage(result.systemMessage);
    }
    this.gateway.broadcastChannelUpdated({
      id: result.channel.id,
      status: result.channel.status,
    });
    this.gateway.broadcastModerationAction(id, {
      action: dto.locked ? 'LOCK_CHANNEL' : 'UNLOCK_CHANNEL',
      moderatorId: actor.id,
      reason: dto.reason ?? null,
    });
    return result;
  }

  @Post('users/:userId/sanction')
  sanctionUser(
    @CurrentUser() user: UserProfile,
    @Param('userId') userId: string,
    @Body() dto: SanctionUserDto,
  ) {
    return this.moderation.applyUserSanction(
      actorFromProfile(user),
      userId,
      dto.action,
      dto.reason,
    );
  }

  @Post('users/:userId/ambassador')
  setAmbassador(
    @CurrentUser() user: UserProfile,
    @Param('userId') userId: string,
    @Body() dto: SetAmbassadorDto,
  ) {
    return this.reputation.setAmbassador(
      actorFromProfile(user),
      userId,
      dto.enabled,
    );
  }

  @Get('stats')
  getStats(@CurrentUser() user: UserProfile) {
    return this.moderation.getStats(actorFromProfile(user));
  }
}
