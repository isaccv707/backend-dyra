import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomInt, timingSafeEqual } from 'crypto';
import { PrismaService } from 'prisma/prisma/prisma.service';
import { MailService } from 'src/mail/mail.service';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import type { RequestUser } from './interfaces/request-user.interface';
import {
  JwtPayload,
  PASSWORD_RESET_TOKEN_TYPE,
  tokenVersionMatches,
} from './interfaces/jwt-payload.interface';

const OTP_TTL_MS = 15 * 60 * 1000;
export const BCRYPT_ROUNDS = 12;
/** Per-account lockout (complements the per-IP throttle on /auth/login). */
export const LOGIN_MAX_FAILED_ATTEMPTS = 10;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;
const LOCKED_MESSAGE =
  'Demasiados intentos fallidos. Intenta de nuevo en 15 minutos';
/** Compared when the email does not exist, so response time doesn't reveal it. */
const DUMMY_HASH =
  '$2b$12$.jWXGLC0/x4mnc5tw7kbvu3HZC.OmKSEivZslpr4/FzNJqTn/mq.y';
const OTP_MAX_ATTEMPTS = 5;
const FORGOT_PASSWORD_MESSAGE =
  'Si el correo está registrado, recibirás el código en breve';

const hashOtp = (otp: string) => createHash('sha256').update(otp).digest('hex');

const otpMatches = (otp: string, storedHash: string) => {
  const candidate = Buffer.from(hashOtp(otp), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return (
    candidate.length === stored.length && timingSafeEqual(candidate, stored)
  );
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
  ) {}

  async login(loginDto: LoginDto) {
    const { email, password } = loginDto;

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        name: true,
        password: true,
        isActive: true,
        tokenVersion: true,
        failedLoginAttempts: true,
        lockedUntil: true,
        role: {
          select: {
            id: true,
            name: true,
            description: true,
          },
        },
        branches: {
          select: { id: true, name: true },
        },
      },
    });

    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      throw new UnauthorizedException('Credenciales inválidas');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(LOCKED_MESSAGE);
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      const attempts = user.failedLoginAttempts + 1;
      const lock = attempts >= LOGIN_MAX_FAILED_ATTEMPTS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: lock ? 0 : attempts,
          ...(lock && { lockedUntil: new Date(Date.now() + LOGIN_LOCK_MS) }),
        },
      });
      throw new UnauthorizedException(
        lock ? LOCKED_MESSAGE : 'Credenciales inválidas',
      );
    }

    if (user.failedLoginAttempts > 0 || user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null },
      });
    }

    // Checked after the password so it doesn't reveal which accounts exist.
    if (!user.isActive) {
      throw new UnauthorizedException('Cuenta inactiva');
    }

    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      tv: user.tokenVersion,
    };

    const {
      password: _,
      tokenVersion: _tv,
      failedLoginAttempts: _fa,
      lockedUntil: _lu,
      ...userWithoutPassword
    } = user;

    return {
      access_token: this.jwtService.sign(payload),
      user: userWithoutPassword,
    };
  }

  /** Session user plus how many active people report to them (0 = no team). */
  async me(user: RequestUser) {
    const directReportsCount = await this.prisma.user.count({
      where: { managerId: user.id, isActive: true },
    });
    return { ...user, directReportsCount };
  }

  async forgotPassword({ email }: ForgotPasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { isActive: true },
    });

    if (!user?.isActive) {
      return { message: FORGOT_PASSWORD_MESSAGE };
    }

    const otp = randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    await this.prisma.passwordResetToken.deleteMany({ where: { email } });

    await this.prisma.passwordResetToken.create({
      data: { email, otp: hashOtp(otp), expiresAt },
    });

    await this.mailService.sendOtpEmail(email, otp);

    return { message: FORGOT_PASSWORD_MESSAGE };
  }

  async verifyOtp({ email, otp }: VerifyOtpDto) {
    const token = await this.prisma.passwordResetToken.findFirst({
      where: {
        email,
        used: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!token) {
      throw new UnauthorizedException('Código inválido o expirado');
    }

    if (!otpMatches(otp, token.otp)) {
      const attempts = token.attempts + 1;
      await this.prisma.passwordResetToken.update({
        where: { id: token.id },
        data: { attempts, used: attempts >= OTP_MAX_ATTEMPTS },
      });
      throw new UnauthorizedException('Código inválido o expirado');
    }

    await this.prisma.passwordResetToken.update({
      where: { id: token.id },
      data: { used: true },
    });

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, isActive: true, tokenVersion: true },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Código inválido o expirado');
    }

    const resetPayload: JwtPayload = {
      sub: user.id,
      email,
      type: PASSWORD_RESET_TOKEN_TYPE,
      tv: user.tokenVersion,
    };
    const resetToken = this.jwtService.sign(resetPayload, {
      expiresIn: '15m',
    });

    return { resetToken };
  }

  async resetPassword({ resetToken, newPassword }: ResetPasswordDto) {
    let payload: JwtPayload;

    try {
      payload = this.jwtService.verify<JwtPayload>(resetToken);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    if (payload.type !== PASSWORD_RESET_TOKEN_TYPE) {
      throw new UnauthorizedException('Token inválido');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { isActive: true, tokenVersion: true },
    });
    // tokenVersion is bumped below, so a reset token works only once.
    if (!user?.isActive || !tokenVersionMatches(payload, user.tokenVersion)) {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: payload.sub },
        data: {
          password: hashedPassword,
          tokenVersion: { increment: 1 },
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.passwordResetToken.deleteMany({
        where: { email: payload.email },
      }),
    ]);

    return { message: 'Contraseña actualizada exitosamente' };
  }

  async changePassword(
    userId: string,
    { currentPassword, newPassword }: ChangePasswordDto,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new UnauthorizedException('Usuario no encontrado');
    }

    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      user.password,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('La contraseña actual es incorrecta');
    }

    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

    // Revokes every other session; the caller gets a fresh token to stay in.
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { password: hashedPassword, tokenVersion: { increment: 1 } },
      select: { id: true, email: true, tokenVersion: true },
    });

    const payload: JwtPayload = {
      sub: updated.id,
      email: updated.email,
      tv: updated.tokenVersion,
    };

    return {
      message: 'Contraseña actualizada exitosamente',
      access_token: this.jwtService.sign(payload),
    };
  }
}
