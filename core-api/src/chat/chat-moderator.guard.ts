import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

@Injectable()
export class ChatModeratorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user || (user.role !== 'admin' && user.role !== 'moderator')) {
      throw new ForbiddenException(
        'Accès réservé aux modérateurs et administrateurs',
      );
    }

    return true;
  }
}
