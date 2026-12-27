import { Throttle } from '@nestjs/throttler';
import { Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Put } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CurrentUser, Public, User } from '../auth/auth';
import { apkFile, BuildsService, versionName } from '../builds/builds';
import { Db } from '../db.service';
import { InputError, parse } from '../http';
import { parseSiteUrl, SiteChecker } from '../site/site-checker';

const text = (max: number, long: string) => z.string().trim().max(max, long).default('');
const link = z.string().trim().default('');

const liveSchema = z.object({
  url: link,
  banner: z.object({
    on: z.boolean(),
    text: text(120, 'نص البانر طويل، الحد 120 حرف'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'اللون غير صحيح').default('#F59E0B'),
    link,
  }),
  message: z.object({
    on: z.boolean(),
    title: text(60, 'عنوان الرسالة طويل، الحد 60 حرف'),
    body: text(500, 'نص الرسالة طويل، الحد 500 حرف'),
    button: text(20, 'نص الزر طويل، الحد 20 حرف'),
    link,
  }),
  // Whether installed apps offer the newest build by themselves.
  update: z
    .object({ on: z.boolean(), notes: text(300, 'نص «وش الجديد» طويل، الحد 300 حرف'), required: z.boolean() })
    .default({ on: true, notes: '', required: false }),
});
export type Live = z.infer<typeof liveSchema>;

const EMPTY: Live = {
  url: '',
  banner: { on: false, text: '', color: '#F59E0B', link: '' },
  message: { on: false, title: '', body: '', button: '', link: '' },
  update: { on: true, notes: '', required: false },
};

const checkLink = (value: string, field: string) => {
  if (!value) return '';
  try {
    return parseSiteUrl(value).href;
  } catch (error) {
    throw new InputError(((error as InputError).getResponse() as { message: string }).message, field);
  }
};

/** What phones receive. The id changes with the content, so a new text shows again to those who closed the old one. */
export function forPhones(live: Live) {
  const id = (part: object) => createHash('sha256').update(JSON.stringify(part)).digest('hex').slice(0, 12);
  const { banner, message } = live;
  return {
    url: live.url || null,
    banner: banner.on ? { id: id(banner), text: banner.text, color: banner.color, link: banner.link || null } : null,
    message: message.on
      ? { id: id(message), title: message.title, body: message.body, button: message.button || 'تمام', link: message.link || null }
      : null,
  };
}

type NewVersion = { versionCode: number; versionName: string; size: number | null; sha256: string | null; notes: string | null; required: boolean };
type PhoneSettings = ReturnType<typeof forPhones> & { update: NewVersion | null };

@Injectable()
export class LiveService {
  // Every app start asks for this. Answering from memory lets the free database sleep.
  private readonly cache = new Map<string, { until: number; value: PhoneSettings | null }>();

  constructor(private readonly db: Db, private readonly sites: SiteChecker, private readonly builds: BuildsService) {
    builds.whenBuildSucceeds(() => this.cache.clear());
  }

  async get(userId: string, projectId: string): Promise<Live> {
    const row = await this.db.one<{ live: Partial<Live> }>('select live from projects where id = $1 and user_id = $2', [projectId, userId]);
    if (!row) throw new NotFoundException({ message: 'المشروع غير موجود' });
    return { ...EMPTY, ...row.live };
  }

  async save(userId: string, projectId: string, body: unknown): Promise<Live> {
    const current = await this.get(userId, projectId);
    const input = parse(liveSchema, body);
    if (input.banner.on && !input.banner.text) throw new InputError('اكتب نص البانر', 'bannerText');
    if (input.message.on && !input.message.title) throw new InputError('اكتب عنوان الرسالة', 'messageTitle');
    const live: Live = {
      update: input.update,
      url: checkLink(input.url, 'url'),
      banner: { ...input.banner, link: checkLink(input.banner.link, 'bannerLink') },
      message: { ...input.message, link: checkLink(input.message.link, 'messageLink') },
    };
    // A dead address here would break every installed app, so it must open first.
    if (live.url && live.url !== current.url) {
      await this.sites.check(live.url).catch((error) => {
        if (!(error instanceof InputError)) throw error;
        throw new InputError((error.getResponse() as { message: string }).message, 'url');
      });
    }
    const row = await this.db.one<{ live_key: string }>(
      'update projects set live = $3 where id = $1 and user_id = $2 returning live_key', [projectId, userId, JSON.stringify(live)]);
    this.cache.delete(row!.live_key);
    return live;
  }

  // Phones refuse an update signed with another key, so temporary ones are never offered.
  private async newest(projectId: string) {
    const build = await this.builds.newestReady(projectId);
    return build?.signing === 'permanent' ? build : null;
  }

  async apk(key: string, version: number) {
    if ((await this.byKey(key)).update?.versionCode !== version) throw new NotFoundException();
    const row = await this.db.one<{ id: string }>('select id from projects where live_key = $1', [key]);
    const build = row && (await this.newest(row.id));
    if (!build || build.version !== version) throw new NotFoundException();
    return this.builds.readApk(build);
  }

  async byKey(key: string) {
    if (!/^[0-9a-f]{32}$/.test(key)) throw new NotFoundException();
    let hit = this.cache.get(key);
    if (!hit || hit.until < Date.now()) {
      const row = await this.db.one<{ id: string; live: Partial<Live> }>('select id, live from projects where live_key = $1', [key]);
      const live = { ...EMPTY, ...row?.live };
      const build = row && live.update.on ? await this.newest(row.id) : null;
      if (this.cache.size > 5000) this.cache.clear();
      hit = { until: Date.now() + 6 * 3_600_000, value: row
          ? {
              ...forPhones(live),
              update: build && {
                versionCode: build.version, versionName: versionName(build.version), size: build.apk_size, sha256: build.apk_sha256,
                notes: live.update.notes || null, required: live.update.required,
              },
            }
          : null };
      this.cache.set(key, hit);
    }
    if (!hit.value) throw new NotFoundException();
    return hit.value;
  }
}

@Controller('api')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get('projects/:id/live')
  get(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.live.get(user.id, id);
  }

  @Put('projects/:id/live')
  save(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.live.save(user.id, id, body);
  }

  @Public()
  @Get('live/:key')
  forPhone(@Param('key') key: string) {
    return this.live.byKey(key);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('live/:key/apk/:version')
  async apk(@Param('key') key: string, @Param('version', ParseIntPipe) version: number) {
    return apkFile(await this.live.apk(key, version));
  }
}
