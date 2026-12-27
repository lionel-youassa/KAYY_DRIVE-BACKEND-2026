import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { TraficService } from './trafic.service';
import { CreateTraficDto } from './dto/create-trafic.dto';
import { AuthGuard } from '../auth/guards/auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { UserProfile } from '../auth/auth.service';

@Controller('trafic')
@UseGuards(AuthGuard)
export class TraficController {
  constructor(private readonly traficService: TraficService) {}

  // GET /trafic?latitude=&longitude=&rayon=
  @Get()
  async getTrafic(
    @Query('latitude') latitude: string,
    @Query('longitude') longitude: string,
    @Query('rayon') rayon?: string,
  ) {
    const lat = Number.parseFloat(latitude);
    const lon = Number.parseFloat(longitude);
    const rayonMetres = rayon ? Number.parseFloat(rayon) : 1000;

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      throw new BadRequestException('latitude et longitude sont requis');
    }
    if (!Number.isFinite(rayonMetres) || rayonMetres <= 0) {
      throw new BadRequestException('rayon doit être un nombre positif');
    }

    const trafic = await this.traficService.getTraficActuel(
      lat,
      lon,
      rayonMetres,
    );
    const hasData = trafic.nombreReleves > 0;

    return {
      niveau: hasData ? trafic.niveau : 'inconnu',
      vitesseMoyenne: hasData ? trafic.vitesseMoyenne : null,
      nombreReleves: trafic.nombreReleves,
      rayonMetres,
      points: trafic.points,
      segments: [
        {
          roadName: 'Zone actuelle',
          congestionLevel: !hasData
            ? 'unknown'
            : trafic.niveau === 'bouchon'
              ? 'high'
              : trafic.niveau === 'dense'
                ? 'moderate'
                : 'low',
          averageSpeed: hasData ? trafic.vitesseMoyenne : null,
          sampleCount: trafic.nombreReleves,
        },
      ],
    };
  }

  // POST /trafic
  @Post()
  async create(@Body() dto: CreateTraficDto, @CurrentUser() user: UserProfile) {
    const relevé = await this.traficService.enregistrerRelevé({
      ...dto,
      id_utilisateur: user.uid,
    });
    return { success: true, relevé };
  }
}
