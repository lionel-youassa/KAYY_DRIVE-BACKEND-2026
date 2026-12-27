import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { SafeDriveService } from './safe-drive.service';
import { SecousseDto } from './dto/secousse.dto';
import { AuthGuard } from '../auth/guards/auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { UserProfile } from '../auth/auth.service';

@Controller('safe-drive')
@UseGuards(AuthGuard)
export class SafeDriveController {
  constructor(private readonly safeDriveService: SafeDriveService) {}

  // POST /safe-drive/secousse
  @Post('secousse')
  async secousse(@Body() dto: SecousseDto, @CurrentUser() user: UserProfile) {
    await this.safeDriveService.ajouterSecousse({
      id_utilisateur: user.uid,
      latitude: dto.latitude,
      longitude: dto.longitude,
      intensite: dto.intensite,
      timestamp: new Date().toISOString(),
    });
    return { success: true, message: 'Donnée reçue et mise en file' };
  }

  // GET /safe-drive/score?jours=7
  @Get('score')
  async score(
    @CurrentUser() user: UserProfile,
    @Query('jours') jours?: string,
  ) {
    const parsed = Number.parseInt(jours ?? '7', 10);
    return this.safeDriveService.getScore(
      user.uid,
      Number.isFinite(parsed) ? parsed : 7,
    );
  }
}
