import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../auth/guards/auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { UserProfile } from '../auth/auth.service';
import { actorFromProfile } from './chat-actor';
import { ChannelsService } from './channels.service';
import { MessagesService } from './messages.service';
import { ChatModerationService } from './moderation.service';
import { ChatGateway } from './chat.gateway';
import { ChatDigestService } from './chat-digest.service';
import { ChatReputationService } from './reputation.service';
import {
  AcceptCharterDto,
  CreateAppealDto,
  CreateHelpDto,
  EditMessageDto,
  ListChannelsQueryDto,
  ListMessagesQueryDto,
  MarkReadDto,
  MuteChannelDto,
  PresignAttachmentDto,
  ReactionDto,
  ReportMessageDto,
  SendMessageDto,
} from './dto/chat.dto';

@ApiTags('Chat')
@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private readonly channels: ChannelsService,
    private readonly messages: MessagesService,
    private readonly moderation: ChatModerationService,
    private readonly gateway: ChatGateway,
    private readonly digest: ChatDigestService,
    private readonly reputation: ChatReputationService,
  ) {}

  @Get('profile')
  getCommunityProfile(@CurrentUser() user: UserProfile) {
    return this.reputation.getProfile(user.uid);
  }

  @Get('faq')
  getFaq() {
    return this.moderation.getFaq();
  }

  @Get('digest')
  async getDigest(@CurrentUser() user: UserProfile) {
    return { digests: await this.digest.getPendingForUser(user.uid) };
  }

  @Post('appeals')
  createAppeal(@CurrentUser() user: UserProfile, @Body() dto: CreateAppealDto) {
    return this.moderation.createAppeal(
      actorFromProfile(user),
      dto.actionId,
      dto.message,
    );
  }

  @Get('appeals')
  getAppeals(@CurrentUser() user: UserProfile) {
    return this.moderation.getUserAppeals(actorFromProfile(user));
  }

  @Get('charter')
  getCharter(@CurrentUser() user: UserProfile) {
    return this.moderation.getCharterStatus(user.uid);
  }

  @Post('charter/accept')
  acceptCharter(
    @CurrentUser() user: UserProfile,
    @Body() dto: AcceptCharterDto,
  ) {
    return this.moderation.acceptCharter(user.uid, dto.version);
  }

  @Post('attachments/presign')
  presignAttachment(
    @CurrentUser() user: UserProfile,
    @Body() dto: PresignAttachmentDto,
  ) {
    return this.messages.presignAttachment(actorFromProfile(user), dto);
  }

  @Get('channels')
  listChannels(
    @CurrentUser() user: UserProfile,
    @Query() query: ListChannelsQueryDto,
  ) {
    return this.channels.listChannels(actorFromProfile(user), query);
  }

  @Post('channels/help')
  createHelp(@CurrentUser() user: UserProfile, @Body() dto: CreateHelpDto) {
    return this.channels.createHelpRequest(actorFromProfile(user), dto);
  }

  @Get('channels/:id')
  getChannel(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.channels.getChannel(actorFromProfile(user), id);
  }

  @Post('channels/:id/join')
  joinChannel(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.channels.joinChannel(actorFromProfile(user), id);
  }

  @Post('channels/:id/leave')
  leaveChannel(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.channels.leaveChannel(actorFromProfile(user), id);
  }

  @Post('channels/:id/read')
  markRead(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: MarkReadDto,
  ) {
    return this.channels.markRead(actorFromProfile(user), id, dto.messageId);
  }

  @Post('channels/:id/mute')
  muteChannel(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: MuteChannelDto,
  ) {
    return this.channels.muteChannel(
      actorFromProfile(user),
      id,
      dto.muted,
      dto.until,
    );
  }

  @Post('channels/:id/resolve')
  async resolveHelp(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    const actor = actorFromProfile(user);
    const result = await this.channels.resolveHelp(actor, id);
    if (result.systemMessage) {
      this.gateway.broadcastNewMessage(result.systemMessage);
    }
    this.gateway.broadcastChannelUpdated({
      id: result.channel.id,
      status: result.channel.status,
      resolved: true,
    });
    return result;
  }

  @Get('incidents/:incidentId/channel')
  getIncidentChannel(
    @CurrentUser() user: UserProfile,
    @Param('incidentId') incidentId: string,
  ) {
    return this.channels.getIncidentChannel(actorFromProfile(user), incidentId);
  }

  @Get('channels/:id/messages')
  getMessages(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.messages.getMessages(actorFromProfile(user), id, query);
  }

  @Post('channels/:id/messages')
  async sendMessage(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    const actor = actorFromProfile(user);
    const message = await this.messages.sendMessage(actor, id, dto);
    if (!message.duplicate) {
      this.gateway.broadcastNewMessage(message);
      void this.gateway.broadcastUnreadForChannel(id);
    }
    return message;
  }

  @Patch('messages/:id')
  async editMessage(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: EditMessageDto,
  ) {
    const actor = actorFromProfile(user);
    const message = await this.messages.editMessage(actor, id, dto);
    this.gateway.broadcastMessageUpdated(message);
    return message;
  }

  @Delete('messages/:id')
  async deleteMessage(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
  ) {
    const actor = actorFromProfile(user);
    const result = await this.messages.deleteMessage(actor, id);
    this.gateway.broadcastMessageDeleted(result);
    return result;
  }

  @Post('messages/:id/reactions')
  async addReaction(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: ReactionDto,
  ) {
    const actor = actorFromProfile(user);
    const result = await this.messages.addReaction(actor, id, dto.emoji);
    this.gateway.broadcastMessageUpdated({
      id: result.messageId,
      channelId: result.channelId,
      reaction: {
        emoji: result.emoji,
        count: result.count,
        added: result.added,
        userId: actor.id,
      },
    });
    return result;
  }

  @Delete('messages/:id/reactions/:emoji')
  async removeReaction(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Param('emoji') emoji: string,
  ) {
    const actor = actorFromProfile(user);
    const decoded = decodeURIComponent(emoji);
    const result = await this.messages.removeReaction(actor, id, decoded);
    this.gateway.broadcastMessageUpdated({
      id: result.messageId,
      channelId: result.channelId,
      reaction: {
        emoji: result.emoji,
        count: result.count,
        added: false,
        userId: actor.id,
      },
    });
    return result;
  }

  @Post('messages/:id/report')
  reportMessage(
    @CurrentUser() user: UserProfile,
    @Param('id') id: string,
    @Body() dto: ReportMessageDto,
  ) {
    return this.messages.reportMessage(actorFromProfile(user), id, dto);
  }

  @Get('reports/:id')
  getReportStatus(@CurrentUser() user: UserProfile, @Param('id') id: string) {
    return this.messages.getReportStatus(actorFromProfile(user), id);
  }

  @Get('unread')
  getUnread(@CurrentUser() user: UserProfile) {
    return this.channels.getUnreadSummary(user.uid);
  }

  @Get('users/blocked')
  getBlockedUsers(@CurrentUser() user: UserProfile) {
    return this.channels.getBlockedUsers(actorFromProfile(user));
  }

  @Post('users/:userId/block')
  blockUser(@CurrentUser() user: UserProfile, @Param('userId') userId: string) {
    return this.channels.blockUser(actorFromProfile(user), userId);
  }

  @Delete('users/:userId/block')
  unblockUser(
    @CurrentUser() user: UserProfile,
    @Param('userId') userId: string,
  ) {
    return this.channels.unblockUser(actorFromProfile(user), userId);
  }
}
