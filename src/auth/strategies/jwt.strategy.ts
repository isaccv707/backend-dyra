import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from 'prisma/prisma/prisma.service';
import {
  JwtPayload,
  PASSWORD_RESET_TOKEN_TYPE,
  tokenVersionMatches,
} from '../interfaces/jwt-payload.interface';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    // Reset tokens share the secret but must never work as access tokens.
    if (payload.type === PASSWORD_RESET_TOKEN_TYPE) {
      throw new UnauthorizedException('Token inválido');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        name: true,
        isActive: true,
        tokenVersion: true,
        role: {
          select: {
            id: true,
            name: true,
            permissions: {
              select: { action: true },
            },
          },
        },
        branches: {
          select: { id: true, name: true },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }

    // Password changed / reset or session revoked since this token was issued.
    if (!tokenVersionMatches(payload, user.tokenVersion)) {
      throw new UnauthorizedException('Sesión expirada');
    }

    const { permissions, ...role } = user.role;
    const { tokenVersion: _tv, ...rest } = user;

    return {
      ...rest,
      role: {
        ...role,
        permissions: permissions.map((p) => p.action),
      },
    };
  }
}
