import {
  Body, CanActivate, Controller, createParamDecorator, ExecutionContext, Get, HttpCode, HttpException, Inject,
  Injectable, OnApplicationBootstrap, Post, Res, SetMetadata, UnauthorizedException, UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Throttle } from '@nestjs/throttler';
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppConfig, CONFIG } from '../config';
import { Db } from '../db.service';
import { parse } from '../http';

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const COOKIE = 'w2a_session';
const SESSION_DAYS = 14;
const OWNER_EMAIL = 'owner@web2apk.local';

export interface User {
  id: string;
  name: string;
  role: 'admin' | 'user';
  daily_build_limit: number | null;
}
type UserRow = User & { password_hash: string };

export const Public = () => SetMetadata('public', true);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): User => {
  return ctx.switchToHttp().getRequest().user;
});

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 32)).toString('hex')}`;
}

async function verifyPassword(password: string, stored: string) {
  const [salt, hash] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(await scrypt(password, salt, 32), hash);
}

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  constructor(private readonly db: Db, @Inject(CONFIG) private readonly config: AppConfig) {}

  // Personal mode: one owner whose password comes from the environment.
  async onApplicationBootstrap() {
    const owner = await this.db.one<UserRow>('select * from users where email = $1', [OWNER_EMAIL]);
    if (owner && (await verifyPassword(this.config.appPassword, owner.password_hash))) return;
    await this.db.rows(
      `insert into users (name, email, password_hash, role) values ('صاحب المنصة', $1, $2, 'admin')
       on conflict (email) do update set password_hash = excluded.password_hash`,
      [OWNER_EMAIL, await hashPassword(this.config.appPassword)],
    );
  }

  async login(password: string) {
    const owner = await this.db.one<UserRow>('select * from users where email = $1', [OWNER_EMAIL]);
    if (!owner || !(await verifyPassword(password, owner.password_hash))) return null;
    const expires = Date.now() + SESSION_DAYS * 86_400_000;
    return `${owner.id}.${expires}.${this.sign(owner, expires)}`;
  }

  // The password hash is part of the signature, so changing the password ends old sessions.
  private sign(user: UserRow, expires: number) {
    return createHmac('sha256', this.config.sessionSecret)
      .update(`${user.id}.${expires}.${user.password_hash}`)
      .digest('hex');
  }

  async fromCookie(req: Request): Promise<User | null> {
    const raw = req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const [id, expires, signature] = raw?.split('.') ?? [];
    if (!/^[0-9a-f-]{36}$/.test(id ?? '') || !/^[0-9a-f]{64}$/.test(signature ?? '')) return null;
    if (!(Number(expires) > Date.now())) return null;
    const user = await this.db.one<UserRow>('select * from users where id = $1', [id]);
    if (!user) return null;
    const ok = timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(this.sign(user, Number(expires)), 'hex'));
    return ok ? user : null;
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: User }>();
    // Browsers cannot add this header from another site without permission, which blocks CSRF.
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-requested-with'] !== 'web2apk') {
      throw new HttpException({ message: 'الطلب مرفوض' }, 403);
    }
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const user = await this.auth.fromCookie(req);
    if (!user) throw new UnauthorizedException();
    req.user = user;
    return true;
  }
}

@Controller('api/auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(CONFIG) private readonly config: AppConfig) {}

  private readonly cookie = () =>
    ({ httpOnly: true, sameSite: 'strict', secure: this.config.production, path: '/' }) as const;

  @Public()
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { password } = parse(z.object({ password: z.string('اكتب كلمة المرور').min(1, 'اكتب كلمة المرور').max(200) }), body);
    const token = await this.auth.login(password);
    if (!token) throw new UnauthorizedException({ message: 'كلمة المرور غير صحيحة' });
    res.cookie(COOKIE, token, { ...this.cookie(), maxAge: SESSION_DAYS * 86_400_000 });
    return { ok: true };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(COOKIE, this.cookie());
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() user: User) {
    return { name: user.name, role: user.role };
  }
}
