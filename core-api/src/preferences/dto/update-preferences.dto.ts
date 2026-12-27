import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdatePreferencesDto {
  @ApiProperty({ description: 'Éviter les routes à péage', required: false })
  @IsOptional()
  @IsBoolean()
  eviterPeages?: boolean;

  @ApiProperty({
    description: 'Prioriser les routes sécurisées',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  prioriserRoutesSecu?: boolean;

  @ApiProperty({ description: 'Éviter les zones inondables', required: false })
  @IsOptional()
  @IsBoolean()
  eviterZonesInondables?: boolean;

  @ApiProperty({ description: 'Mode hors-ligne actif', required: false })
  @IsOptional()
  @IsBoolean()
  modeHorsLigneActif?: boolean;

  @ApiProperty({
    description: 'Recevoir les notifications communautaires optionnelles',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  notificationsCommunaute?: boolean;

  @ApiProperty({
    description: 'Début de la plage de silence au format HH:mm',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  silenceDebut?: string | null;

  @ApiProperty({
    description: 'Fin de la plage de silence au format HH:mm',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  silenceFin?: string | null;

  @ApiProperty({ description: 'Guidage actif en cours', required: false })
  @IsOptional()
  @IsBoolean()
  modeConduiteActif?: boolean;

  @ApiProperty({
    description: 'Mode passager explicite pendant le guidage',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  modePassagerActif?: boolean;

  @ApiProperty({
    description: 'Masquer sa réputation auprès des autres membres',
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  masquerReputation?: boolean;
}
