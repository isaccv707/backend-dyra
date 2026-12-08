import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      // Optional auth: a public route still identifies the caller when a
      // Bearer token is sent (admin panel), so services can return the full
      // view to staff and the restricted one to anonymous visitors. An
      // invalid token on a public route is treated as anonymous.
      const req = context.switchToHttp().getRequest<Request>();
      if (req?.headers?.authorization?.startsWith('Bearer ')) {
        try {
          await (super.canActivate(context) as Promise<boolean>);
        } catch {
          // anonymous
        }
      }
      return true;
    }

    return (await super.canActivate(context)) as boolean;
  }
}
