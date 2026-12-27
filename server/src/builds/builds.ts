import {
  ConflictException, Controller, Get, HttpException, Inject, Injectable, Logger, NotFoundException, OnApplicationBootstrap,
  OnModuleDestroy, Param, ParseUUIDPipe, Post, StreamableFile,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { CurrentUser, Public, User } from '../auth/auth';
import { AppConfig, CONFIG } from '../config';
import { Db } from '../db.service';
import type { ProjectRow } from '../projects/projects';
import { BuildEngine, EngineError } from './engine';

type Status = 'queued' | 'preparing' | 'building' | 'signing' | 'succeeded' | 'failed';
const ACTIVE = `('queued', 'preparing', 'building', 'signing')`;
const POLL_MS = 8_000;
const PICKUP_LIMIT_MS = 5 * 60_000;
const TOTAL_LIMIT_MS = 45 * 60_000;

interface BuildRow {
  id: string;
  project_id: string;
  version: number;
  status: Status;
  progress: number | null;
  external_id: string | null;
  apk_path: string | null;
  apk_size: number | null;
  apk_sha256: string | null;
  apk_expires_at: Date | null;
  signing: 'permanent' | 'temporary' | null;
  error_message: string | null;
  build_log: string | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
}
type WithProject = BuildRow & { app_name: string; package_id: string };

export const versionName = (version: number) => `1.0.${version}`;

export const publicBuild = (b: BuildRow) => ({
  id: b.id,
  projectId: b.project_id,
  versionName: versionName(b.version),
  status: b.status,
  progress: b.progress,
  errorMessage: b.error_message,
  hasLog: b.build_log !== null,
  apkSize: b.apk_size,
  apkSha256: b.apk_sha256,
  apkExpiresAt: b.apk_expires_at,
  downloadable: b.status === 'succeeded' && !!b.apk_path && !!b.apk_expires_at && b.apk_expires_at > new Date(),
  signing: b.signing,
  createdAt: b.created_at,
  startedAt: b.started_at,
  completedAt: b.completed_at,
});

export const apkFile = ({ apk, name }: { apk: Buffer; name: string }) =>
  new StreamableFile(apk, {
    type: 'application/vnd.android.package-archive',
    disposition: `attachment; filename="${name}"`,
    length: apk.length,
  });

@Injectable()
export class BuildsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Builds');
  private timer: NodeJS.Timeout | null = null;
  private readonly onSuccess: (() => void)[] = [];
  // Many phones ask for the same new version at once; GitHub should be asked only once.
  private readonly recentApks = new Map<string, Buffer>();
  private stopped = false;

  constructor(private readonly db: Db, private readonly engine: BuildEngine, @Inject(CONFIG) private readonly config: AppConfig) {}

  whenBuildSucceeds(callback: () => void) {
    this.onSuccess.push(callback);
  }

  // Builds keep running in the cloud while this server sleeps, so pick them up again on start.
  onApplicationBootstrap() {
    this.schedule(0);
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(delay = POLL_MS) {
    if (this.timer || this.stopped) return;
    this.timer = setTimeout(() => {
      this.poll()
        .catch((e) => {
          this.log.error(`Poll failed: ${e.message}`);
          return true;
        })
        .then((more) => {
          this.timer = null;
          if (more) this.schedule();
        });
    }, delay);
  }

  /** One pass over the running builds. Returns whether any are left. */
  private async poll(): Promise<boolean> {
    const running = await this.db.rows<BuildRow>(`select * from builds where status in ${ACTIVE} order by created_at`);
    for (const build of running) {
      // One broken build must not stop the others from being followed.
      try {
        await this.sync(build);
      } catch (error) {
        this.log.warn(`Build ${build.id}: ${(error as Error).message}`);
        if (Date.now() - build.created_at.getTime() > TOTAL_LIMIT_MS) {
          const reason = error instanceof EngineError ? error.message : 'تعذّرت متابعة البناء. حاول مرة أخرى.';
          await this.fail(build.id, reason);
        }
      }
    }
    return running.length > 0;
  }

  private async sync(build: BuildRow) {
    const age = Date.now() - build.created_at.getTime();
    const externalId = build.external_id ?? (await this.engine.locate(build.id));
    if (!externalId) {
      if (age > PICKUP_LIMIT_MS) await this.fail(build.id, 'ما بدأ البناء في GitHub. تأكد أن Actions مفعّل ثم أعد المحاولة.');
      return;
    }
    const state = await this.engine.state(externalId);
    if (state.status === 'failed') {
      return this.fail(build.id, state.failure!.reason, state.failure!.log, externalId);
    }
    if (state.status !== 'succeeded' && age > TOTAL_LIMIT_MS) {
      await this.engine.discard(externalId, null).catch(() => {});
      return this.fail(build.id, 'أخذ البناء وقت أطول من المسموح وتم إيقافه.', null, externalId);
    }
    const r = state.result;
    await this.db.rows(
      `update builds set status = $2, progress = $3, external_id = $4, started_at = coalesce(started_at, $5),
         apk_path = $6, apk_size = $7, apk_sha256 = $8, signing = $9, apk_expires_at = $10,
         completed_at = case when $2 = 'succeeded' then now() end
       where id = $1 and status in ${ACTIVE}`,
      [build.id, state.status, state.progress, externalId, state.startedAt ?? null, r?.apkPath ?? null, r?.size ?? null,
        r?.sha256 ?? null, r?.signing ?? null, r?.expiresAt ?? null]);
    if (r) this.onSuccess.forEach((callback) => callback());
  }

  private async fail(id: string, reason: string, log: string | null = null, externalId: string | null = null) {
    await this.db.rows(
      `update builds set status = 'failed', progress = null, error_message = $2, build_log = $3,
         external_id = coalesce($4, external_id), completed_at = now()
       where id = $1 and status in ${ACTIVE}`,
      [id, reason, log, externalId]);
  }

  async start(user: User, projectId: string) {
    const ready = await this.engine.health();
    if (!ready.ready) throw new HttpException({ message: ready.message }, 503);

    const site = await this.db.one<{ sha256: string }>(
      'select s.sha256 from projects p join site_files s on s.id = p.site_id where p.id = $1 and p.user_id = $2', [projectId, user.id]);
    if (site && !this.config.publicUrl.startsWith('https://')) {
      throw new HttpException({ message: 'تطبيقات HTML تحتاج ضبط PUBLIC_URL في إعدادات الاستضافة' }, 503);
    }

    const { build, project } = await this.db
      .tx(async (c) => {
        const { rows: [project] } = await c.query<ProjectRow>(
          `update projects set last_version = last_version + 1 where id = $1 and user_id = $2 returning *`,
          [projectId, user.id]);
        if (!project) throw new NotFoundException({ message: 'المشروع غير موجود' });
        const limit = user.daily_build_limit ?? this.config.dailyBuildLimit;
        const { rows: [used] } = await c.query(
          `select count(*)::int as n from builds b join projects p on p.id = b.project_id
           where p.user_id = $1 and b.created_at > now() - interval '24 hours'`, [user.id]);
        if (used.n >= limit) throw new HttpException({ message: `وصلت حد البناء اليومي (${limit}). حاول بكرة.` }, 429);
        const { rows: [build] } = await c.query<BuildRow>(
          'insert into builds (project_id, version) values ($1, $2) returning *', [projectId, project.last_version]);
        return { build, project };
      })
      .catch((error) => {
        if (error.code === '23505') throw new ConflictException({ message: 'فيه عملية بناء شغالة لهذا التطبيق، انتظرها تخلص' });
        throw error;
      });

    try {
      await this.engine.start(build.id, {
        websiteUrl: project.website_url,
        appName: project.app_name,
        packageId: project.package_id,
        versionCode: build.version,
        versionName: versionName(build.version),
        iconWebp: project.icon?.toString('base64') ?? null,
        iconFullBleed: project.icon_full_bleed,
        primaryColor: project.primary_color,
        splashColor: project.splash_color,
        splashText: project.splash_text,
        darkMode: project.dark_mode,
        orientation: project.orientation,
        allowCamera: project.allow_camera,
        allowLocation: project.allow_location,
        appLock: project.app_lock,
        shareButton: project.share_button,
        tapVibration: project.tap_vibration,
        liveUrl: this.config.publicUrl ? `${this.config.publicUrl}/api/live/${project.live_key}` : null,
        site: site
          ? {
              url: `${this.config.publicUrl}/api/build-files/${build.id}/${this.fileSignature(build.id)}`,
              sha256: site.sha256,
            }
          : null,
      });
    } catch (error) {
      if (!(error instanceof EngineError)) this.log.error(error);
      await this.fail(build.id, error instanceof EngineError ? error.message : 'تعذّر إرسال مهمة البناء. حاول مرة أخرى.');
    }
    this.schedule();
    return publicBuild((await this.db.one<BuildRow>('select * from builds where id = $1', [build.id]))!);
  }

  private fileSignature(buildId: string) {
    return createHmac('sha256', this.config.sessionSecret).update(`build-files:${buildId}`).digest('hex');
  }

  /** The packed pages, for the build machine only and only while its build is running. */
  async filesFor(buildId: string, signature: string) {
    const ok = /^[0-9a-f]{64}$/.test(signature) &&
      timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(this.fileSignature(buildId), 'hex'));
    const found = ok && await this.db.one<{ data: Buffer }>(
      `select s.data from builds b join projects p on p.id = b.project_id join site_files s on s.id = p.site_id
       where b.id = $1 and b.status in ${ACTIVE}`, [buildId]);
    if (!found) throw new NotFoundException();
    return found.data;
  }

  private async owned(userId: string, id: string) {
    const build = await this.db.one<WithProject>(
      `select b.*, p.app_name, p.package_id from builds b join projects p on p.id = b.project_id
       where b.id = $1 and p.user_id = $2`, [id, userId]);
    if (!build) throw new NotFoundException({ message: 'عملية البناء غير موجودة' });
    return build;
  }

  async get(userId: string, id: string) {
    const build = await this.owned(userId, id);
    return { ...publicBuild(build), appName: build.app_name, log: build.build_log };
  }

  async list(userId: string, limit: number) {
    const rows = await this.db.rows<WithProject>(
      `select b.*, p.app_name, p.package_id from builds b join projects p on p.id = b.project_id
       where p.user_id = $1 order by b.created_at desc limit $2`, [userId, limit]);
    return rows.map((b) => ({ ...publicBuild(b), appName: b.app_name }));
  }

  forProject(projectId: string) {
    return this.db.rows<BuildRow>('select * from builds where project_id = $1 order by version desc limit 50', [projectId]);
  }

  async latestPerProject(userId: string) {
    const rows = await this.db.rows<BuildRow>(
      `select distinct on (b.project_id) b.* from builds b join projects p on p.id = b.project_id
       where p.user_id = $1 order by b.project_id, b.version desc`, [userId]);
    return new Map(rows.map((b) => [b.project_id, publicBuild(b)]));
  }

  async stats(userId: string) {
    return this.db.one(
      `select (select count(*)::int from projects where user_id = $1) as projects,
         count(distinct b.project_id) filter (where b.status = 'succeeded')::int as apps,
         count(*) filter (where b.status = 'succeeded')::int as succeeded,
         count(*) filter (where b.status = 'failed')::int as failed,
         count(*) filter (where b.status in ${ACTIVE})::int as running
       from builds b join projects p on p.id = b.project_id where p.user_id = $1`, [userId]);
  }

  async download(userId: string, id: string) {
    return this.readApk(await this.owned(userId, id));
  }

  /** The newest APK of a project that can still be downloaded. */
  async newestReady(projectId: string) {
    return this.db.one<WithProject>(
      `select b.*, p.app_name, p.package_id from builds b join projects p on p.id = b.project_id
       where b.project_id = $1 and b.status = 'succeeded' and b.apk_expires_at > now()
       order by b.version desc limit 1`, [projectId]);
  }

  async readApk(build: WithProject) {
    if (build.status !== 'succeeded' || !build.apk_path) throw new NotFoundException({ message: 'ملف APK غير جاهز' });
    if (!publicBuild(build).downloadable) {
      throw new HttpException({ message: 'انتهت مدة حفظ الملف. اضغط إعادة البناء للحصول على نسخة جديدة.' }, 410);
    }
    try {
      const apk = this.recentApks.get(build.id) ?? (await this.engine.readApk(build.apk_path));
      if (apk.length < 12_000_000) {
        this.recentApks.delete(build.id);
        this.recentApks.set(build.id, apk);
        if (this.recentApks.size > 4) this.recentApks.delete(this.recentApks.keys().next().value!);
      }
      return { apk, name: `${build.package_id}-${versionName(build.version)}.apk` };
    } catch (error) {
      if (error instanceof EngineError) throw new HttpException({ message: error.message }, 502);
      throw error;
    }
  }

  /** Cloud leftovers are cleaned on a best-effort basis; GitHub expires them anyway. */
  async discardForProject(projectId: string) {
    for (const b of await this.db.rows<BuildRow>('select * from builds where project_id = $1', [projectId])) {
      const running = !['succeeded', 'failed'].includes(b.status);
      if (!running && !b.apk_path) continue;
      const externalId = b.external_id ?? (running ? await this.engine.locate(b.id).catch(() => null) : null);
      await this.engine.discard(externalId, b.apk_path).catch((e) => this.log.warn(`Cleanup ${b.id}: ${e.message}`));
    }
  }

  health() {
    return this.engine.health();
  }
}

@Controller('api')
export class BuildsController {
  constructor(private readonly builds: BuildsService, @Inject(CONFIG) private readonly config: AppConfig) {}

  @Post('projects/:id/builds')
  start(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.builds.start(user, id);
  }

  @Get('builds')
  list(@CurrentUser() user: User) {
    return this.builds.list(user.id, 100);
  }

  @Get('builds/:id')
  get(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.builds.get(user.id, id);
  }

  @Get('builds/:id/apk')
  async apk(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return apkFile(await this.builds.download(user.id, id));
  }

  @Public()
  @Get('build-files/:id/:signature')
  async files(@Param('id', ParseUUIDPipe) id: string, @Param('signature') signature: string) {
    return new StreamableFile(await this.builds.filesFor(id, signature), { type: 'application/zip' });
  }

  @Get('stats')
  stats(@CurrentUser() user: User) {
    return this.builds.stats(user.id);
  }

  @Get('engine')
  async engine(@CurrentUser() user: User) {
    return {
      ...(await this.builds.health()),
      repo: this.config.github.repo,
      dailyBuildLimit: user.daily_build_limit ?? this.config.dailyBuildLimit,
    };
  }
}
