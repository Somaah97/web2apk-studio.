import { Controller, Injectable, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { createHash } from 'node:crypto';
import { unzipSync, Zippable, zipSync } from 'fflate';
import { CurrentUser, User } from '../auth/auth';
import { Db } from '../db.service';
import { InputError } from '../http';

export const MAX_SITE_UPLOAD = 8 * 1024 * 1024;
const MAX_UNPACKED = 25 * 1024 * 1024;
const MAX_FILES = 1000;

const bad = (message: string) => new InputError(message, 'site');

/** Checks an uploaded HTML file or zip and repacks it, so the build only ever sees clean, plain files. */
export function packSite(upload: Buffer): { zip: Buffer; fileCount: number; size: number } {
  if (!upload.length) throw bad('الملف فاضي');
  if (upload.length > MAX_SITE_UPLOAD) throw bad('حجم الملف لازم يكون أقل من 8 ميجابايت');
  let files: Record<string, Uint8Array>;

  if (upload.subarray(0, 4).equals(Buffer.from('PK\x03\x04', 'latin1'))) {
    let count = 0;
    let total = 0;
    try {
      files = unzipSync(new Uint8Array(upload), {
        filter: (f) => {
          if (f.name.endsWith('/') || /(^|\/)(__MACOSX|\.git|\.DS_Store|Thumbs\.db)(\/|$)/.test(f.name)) return false;
          // Sizes are checked before unpacking, so a zip bomb is refused and never opened.
          count += 1;
          total += f.originalSize;
          if (count > MAX_FILES) throw bad(`عدد الملفات أكثر من ${MAX_FILES}`);
          if (total > MAX_UNPACKED) throw bad('حجم الملفات بعد فك الضغط أكبر من 25 ميجابايت');
          return true;
        },
      });
    } catch (error) {
      if (error instanceof InputError) throw error;
      throw bad('ملف ZIP تالف أو محمي بكلمة مرور');
    }
  } else {
    const start = upload.subarray(0, 2000).toString('utf8');
    if (!/<(!doctype|html|head|body|meta|title|div|script|h1|p)[\s>]/i.test(start)) throw bad('ارفع ملف HTML أو ملف ZIP');
    files = { 'index.html': new Uint8Array(upload) };
  }

  const clean: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(files)) {
    const path = name.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
    if (path.startsWith('/') || /[\x00-\x1f:*?"<>|]/.test(path) || path.split('/').some((p) => !p || p === '.' || p === '..') || path.length > 200) {
      throw bad(`اسم ملف غير مدعوم: ${path.slice(0, 60)}`);
    }
    clean[path] = data;
  }

  // Zips often hold one outer folder: use the shallowest folder that has a page.
  const pages = Object.keys(clean).filter((p) => /\.html?$/i.test(p));
  const byDepth = (a: string, b: string) => a.split('/').length - b.split('/').length || a.localeCompare(b);
  const home = pages.filter((p) => /(^|\/)index\.html?$/i.test(p)).sort(byDepth)[0] ?? (pages.length === 1 ? pages[0] : undefined);
  if (!home) throw bad('ما لقينا ملف index.html داخل الملف المضغوط');
  const root = home.slice(0, home.lastIndexOf('/') + 1);

  const out: Zippable = {};
  let size = 0;
  for (const [path, data] of Object.entries(clean)) {
    if (!path.startsWith(root)) continue;
    out[path.slice(root.length)] = data;
    size += data.length;
  }
  out['index.html'] ??= clean[home];
  return { zip: Buffer.from(zipSync(out, { level: 9 })), fileCount: Object.keys(out).length, size };
}

@Injectable()
export class SiteFilesService {
  constructor(private readonly db: Db) {}

  async store(userId: string, upload: Buffer) {
    const { zip, fileCount, size } = packSite(upload);
    // Uploads that never became part of a project.
    await this.db.rows(
      `delete from site_files s where s.created_at < now() - interval '1 day'
         and not exists (select 1 from projects p where p.site_id = s.id)`);
    const saved = await this.db.one<{ id: string }>(
      'insert into site_files (user_id, data, sha256, file_count, size) values ($1, $2, $3, $4, $5) returning id',
      [userId, zip, createHash('sha256').update(zip).digest('hex'), fileCount, size]);
    return { id: saved!.id, fileCount, size };
  }

  async owns(userId: string, id: string) {
    return !!(await this.db.one('select 1 from site_files where id = $1 and user_id = $2', [id, userId]));
  }
}

@Controller('api/uploads')
export class SiteFilesController {
  constructor(private readonly sites: SiteFilesService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  upload(@CurrentUser() user: User, @Req() req: Request) {
    if (!Buffer.isBuffer(req.body)) throw bad('ارفع ملف HTML أو ملف ZIP');
    return this.sites.store(user.id, req.body);
  }
}
