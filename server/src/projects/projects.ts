import { Body, Controller, Delete, Get, Header, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { CurrentUser, Public, User } from '../auth/auth';
import { apkFile, BuildsService, publicBuild, versionName } from '../builds/builds';
import { Db } from '../db.service';
import { InputError, parse } from '../http';
import { parseSiteUrl, SiteChecker } from '../site/site-checker';
import { processIcon } from './icon';
import { SiteFilesService } from './site-files';

// Pages packed in the app are served from this address inside it. See SiteFiles.kt.
const PACKED_URL = 'https://appassets.androidplatform.net/index.html';

export interface ProjectRow {
  id: string;
  user_id: string;
  app_name: string;
  website_url: string;
  package_id: string;
  icon: Buffer | null;
  icon_full_bleed: boolean;
  primary_color: string;
  splash_color: string;
  splash_text: string;
  dark_mode: boolean;
  orientation: 'auto' | 'portrait' | 'landscape';
  allow_camera: boolean;
  allow_location: boolean;
  app_lock: boolean;
  share_token: string | null;
  share_button: boolean;
  tap_vibration: boolean;
  live_key: string;
  site_id: string | null;
  last_version: number;
  created_at: Date;
  updated_at: Date;
}

const RESERVED = new Set(
  ('abstract assert boolean break byte case catch char class const continue default do double else enum extends ' +
    'final finally float for goto if implements import instanceof int interface long native new package private ' +
    'protected public return short static strictfp super switch synchronized this throw throws transient try void ' +
    'volatile while true false null').split(' '),
);

export const validPackageId = (id: string) =>
  id.length <= 100 &&
  id.split('.').length >= 2 &&
  id.split('.').every((part) => /^[a-z][a-z0-9_]*$/.test(part) && !RESERVED.has(part));

const line = (max: number, empty: string, long: string) =>
  z
    .string(empty)
    .transform((s) => s.normalize('NFC').trim())
    .refine((s) => [...s].length <= max, long)
    .refine((s) => !/[\p{Cc}\p{Cs}\p{Co}\p{Cn}\u2028\u2029]/u.test(s), 'النص فيه رموز غير مدعومة');
const color = z.string('اختر اللون').regex(/^#[0-9a-fA-F]{6}$/, 'اللون غير صحيح').transform((c) => c.toUpperCase());

const projectSchema = z.object({
  source: z.enum(['url', 'files']).default('url'),
  websiteUrl: z.string('اكتب رابط الموقع').trim().default(''),
  // Left out on edits that keep the files already saved.
  siteId: z.uuid('ارفع الملف مرة ثانية').optional(),
  appName: line(30, 'اكتب اسم التطبيق', 'اسم التطبيق طويل، الحد 30 حرف').refine((s) => s.length > 0, 'اكتب اسم التطبيق'),
  packageId: z
    .string()
    .trim()
    .toLowerCase()
    .refine((id) => id === '' || validPackageId(id), 'معرّف الحزمة غير صحيح، مثال: com.mystore.app')
    .default(''),
  // undefined keeps the current icon, null removes it.
  icon: z.string().nullable().optional(),
  primaryColor: color,
  splashColor: color,
  splashText: line(60, 'اكتب نص شاشة البداية', 'نص شاشة البداية طويل، الحد 60 حرف').default(''),
  darkMode: z.boolean().default(false),
  allowCamera: z.boolean().default(false),
  allowLocation: z.boolean().default(false),
  appLock: z.boolean().default(false),
  shareButton: z.boolean().default(false),
  tapVibration: z.boolean().default(false),
  orientation: z.enum(['auto', 'portrait', 'landscape'], 'اختر اتجاه العرض').default('auto'),
});

const COLUMNS = `id, user_id, app_name, website_url, package_id, icon is not null as has_icon, primary_color, splash_color,
  splash_text, dark_mode, orientation, allow_camera, allow_location, app_lock, share_token, share_button, tap_vibration, site_id, live, last_version, created_at, updated_at,
  (select json_build_object('fileCount', s.file_count, 'size', s.size) from site_files s where s.id = site_id) as site`;
type Listed = Omit<ProjectRow, 'icon'> & {
  has_icon: boolean;
  live: { url?: string; banner?: { on: boolean }; message?: { on: boolean } };
  site: { fileCount: number; size: number } | null;
};

const publicProject = (p: Listed) => ({
  id: p.id,
  appName: p.app_name,
  websiteUrl: p.site_id ? null : p.website_url,
  site: p.site,
  liveActive: !!(p.live.url || p.live.banner?.on || p.live.message?.on),
  packageId: p.package_id,
  iconUrl: p.has_icon ? `/api/projects/${p.id}/icon?v=${p.updated_at.getTime()}` : null,
  primaryColor: p.primary_color,
  splashColor: p.splash_color,
  splashText: p.splash_text,
  darkMode: p.dark_mode,
  orientation: p.orientation,
  allowCamera: p.allow_camera,
  allowLocation: p.allow_location,
  appLock: p.app_lock,
  shareToken: p.share_token,
  shareButton: p.share_button,
  tapVibration: p.tap_vibration,
  lastVersion: p.last_version,
  createdAt: p.created_at,
  updatedAt: p.updated_at,
});

function rethrowDuplicate(error: unknown): never {
  if ((error as { code?: string }).code === '23505') {
    throw new InputError('معرّف الحزمة مستخدم في مشروع ثاني عندك', 'packageId');
  }
  throw error;
}

@Injectable()
export class ProjectsService {
  constructor(private readonly db: Db, private readonly sites: SiteChecker, private readonly builds: BuildsService, private readonly siteFiles: SiteFilesService) {}

  /** Works out where the app's pages come from: a checked website, or files the user uploaded. */
  private async source(userId: string, input: z.infer<typeof projectSchema>, current?: Listed) {
    if (input.source === 'files') {
      const siteId = input.siteId ?? current?.site_id;
      if (!siteId || !(await this.siteFiles.owns(userId, siteId))) throw new InputError('ارفع ملف HTML أو ZIP', 'site');
      return { websiteUrl: PACKED_URL, siteId };
    }
    if (!input.websiteUrl) throw new InputError('اكتب رابط الموقع', 'websiteUrl');
    const websiteUrl = parseSiteUrl(input.websiteUrl).href;
    if (websiteUrl !== current?.website_url) await this.sites.check(websiteUrl);
    return { websiteUrl, siteId: null };
  }

  async list(userId: string) {
    const projects = await this.db.rows<Listed>(
      `select ${COLUMNS} from projects where user_id = $1 order by updated_at desc`, [userId]);
    const latest = await this.builds.latestPerProject(userId);
    return projects.map((p) => ({ ...publicProject(p), latestBuild: latest.get(p.id) ?? null }));
  }

  private async row(userId: string, id: string) {
    const project = await this.db.one<Listed>(`select ${COLUMNS} from projects where id = $1 and user_id = $2`, [id, userId]);
    if (!project) throw new NotFoundException({ message: 'المشروع غير موجود' });
    return project;
  }

  async get(userId: string, id: string) {
    const project = await this.row(userId, id);
    return { ...publicProject(project), builds: (await this.builds.forProject(id)).map(publicBuild) };
  }

  async icon(userId: string, id: string) {
    const found = await this.db.one<{ icon: Buffer | null }>(
      'select icon from projects where id = $1 and user_id = $2', [id, userId]);
    if (!found?.icon) throw new NotFoundException();
    return found.icon;
  }

  async create(userId: string, body: unknown) {
    const input = parse(projectSchema, body);
    const icon = input.icon ? await processIcon(input.icon) : null;
    const { websiteUrl, siteId } = await this.source(userId, input);
    const packageId = input.packageId || `com.web2apk.app${randomBytes(5).toString('hex')}`;
    const created = await this.db
      .one<{ id: string }>(
        `insert into projects (user_id, app_name, website_url, package_id, icon, icon_full_bleed, primary_color,
           splash_color, splash_text, dark_mode, orientation, allow_camera, allow_location, app_lock,
           share_button, tap_vibration, site_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) returning id`,
        [userId, input.appName, websiteUrl, packageId, icon?.icon ?? null, icon?.fullBleed ?? false, input.primaryColor,
          input.splashColor, input.splashText || input.appName, input.darkMode, input.orientation,
          input.allowCamera, input.allowLocation, input.appLock, input.shareButton, input.tapVibration, siteId])
      .catch(rethrowDuplicate);
    return this.get(userId, created!.id);
  }

  async update(userId: string, id: string, body: unknown) {
    const current = await this.row(userId, id);
    const input = parse(projectSchema, body);
    const icon = input.icon ? await processIcon(input.icon) : null;
    const { websiteUrl, siteId } = await this.source(userId, input, current);
    await this.db
      .rows(
        `update projects set app_name = $3, website_url = $4, package_id = $5, primary_color = $6, splash_color = $7,
           splash_text = $8, dark_mode = $9, orientation = $10,
           icon = case when $11 then $12 else icon end,
           icon_full_bleed = case when $11 then $13 else icon_full_bleed end,
           allow_camera = $14, allow_location = $15, app_lock = $16,
           share_button = $17, tap_vibration = $18, site_id = $19,
           updated_at = now()
         where id = $1 and user_id = $2`,
        [id, userId, input.appName, websiteUrl, input.packageId || current.package_id, input.primaryColor, input.splashColor,
          input.splashText || input.appName, input.darkMode, input.orientation,
          input.icon !== undefined, icon?.icon ?? null, icon?.fullBleed ?? false,
          input.allowCamera, input.allowLocation, input.appLock, input.shareButton, input.tapVibration, siteId])
      .catch(rethrowDuplicate);
    return this.get(userId, id);
  }

  /** Turning sharing off and on again makes a new link, so an old one stops working for good. */
  async share(userId: string, id: string, on: boolean) {
    await this.row(userId, id);
    await this.db.rows(
      `update projects set share_token = case when $3 then coalesce(share_token, $4) end where id = $1 and user_id = $2`,
      [id, userId, on, randomBytes(16).toString('hex')]);
    return this.get(userId, id);
  }

  async shared(token: string) {
    const project = /^[0-9a-f]{32}$/.test(token)
      ? await this.db.one<ProjectRow>('select * from projects where share_token = $1', [token])
      : undefined;
    if (!project) throw new NotFoundException({ message: 'رابط المشاركة غير صحيح أو تم إيقافه' });
    return { project, build: await this.builds.newestReady(project.id) };
  }

  async sharedApk(token: string) {
    const { build } = await this.shared(token);
    if (!build) throw new NotFoundException({ message: 'ما فيه نسخة جاهزة للتنزيل حاليًا' });
    return this.builds.readApk(build);
  }

  async remove(userId: string, id: string) {
    await this.row(userId, id);
    await this.builds.discardForProject(id);
    await this.db.rows('delete from projects where id = $1 and user_id = $2', [id, userId]);
  }
}

@Controller('api')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService, private readonly sites: SiteChecker) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('check-url')
  @HttpCode(200)
  checkUrl(@Body() body: unknown) {
    return this.sites.check(parse(z.object({ url: z.string('اكتب رابط الموقع') }), body).url);
  }

  @Get('projects')
  list(@CurrentUser() user: User) {
    return this.projects.list(user.id);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('projects')
  create(@CurrentUser() user: User, @Body() body: unknown) {
    return this.projects.create(user.id, body);
  }

  @Get('projects/:id')
  get(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.get(user.id, id);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Put('projects/:id')
  update(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.projects.update(user.id, id, body);
  }

  @Post('projects/:id/share')
  @HttpCode(200)
  share(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.share(user.id, id, true);
  }

  @Delete('projects/:id/share')
  unshare(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.share(user.id, id, false);
  }

  @Delete('projects/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.remove(user.id, id);
  }

  @Get('projects/:id/icon')
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  async icon(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return new StreamableFile(await this.projects.icon(user.id, id), { type: 'image/webp' });
  }
}

/** What a visitor with a share link can see: the app's name, icon and file, and nothing about the owner. */
@Public()
@Controller('api/shared/:token')
export class SharedController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  async info(@Param('token') token: string) {
    const { project, build } = await this.projects.shared(token);
    return {
      appName: project.app_name,
      primaryColor: project.primary_color,
      iconUrl: project.icon ? `/api/shared/${token}/icon` : null,
      versionName: build ? versionName(build.version) : null,
      apkSize: build?.apk_size ?? null,
    };
  }

  @Get('icon')
  async icon(@Param('token') token: string) {
    const { project } = await this.projects.shared(token);
    if (!project.icon) throw new NotFoundException();
    return new StreamableFile(project.icon, { type: 'image/webp' });
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get('apk')
  async apk(@Param('token') token: string) {
    return apkFile(await this.projects.sharedApk(token));
  }
}
