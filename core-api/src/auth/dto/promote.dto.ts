import { IsIn, IsString } from 'class-validator';

export class PromoteDto {
  @IsString()
  uid!: string;

  @IsIn(['user', 'moderator', 'admin'])
  role!: 'user' | 'moderator' | 'admin';
}
