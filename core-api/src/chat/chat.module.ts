import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { getJwtSecret } from '../auth/jwt-secret';
import { ChatController } from './chat.controller';
import { ChatAdminController } from './chat-admin.controller';
import { ChatGateway } from './chat.gateway';
import { ChannelsService } from './channels.service';
import { MessagesService } from './messages.service';
import { ChatModerationService } from './moderation.service';
import { ChatReputationService } from './reputation.service';
import { ChatDigestService } from './chat-digest.service';
import { ChatRetentionService } from './chat-retention.service';

@Module({
  imports: [
    AuthModule,
    PrismaModule,
    NotificationsModule,
    StorageModule,
    JwtModule.register({
      secret: getJwtSecret(),
    }),
  ],
  controllers: [ChatController, ChatAdminController],
  providers: [
    ChannelsService,
    MessagesService,
    ChatModerationService,
    ChatReputationService,
    ChatGateway,
    ChatDigestService,
    ChatRetentionService,
  ],
  exports: [
    ChannelsService,
    MessagesService,
    ChatModerationService,
    ChatReputationService,
    ChatGateway,
    ChatDigestService,
    ChatRetentionService,
  ],
})
export class ChatModule {}
