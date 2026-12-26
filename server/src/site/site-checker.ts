import { Injectable } from '@nestjs/common';
import { lookup as dnsLookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import ipaddr from 'ipaddr.js';
import { InputError } from '../http';

export interface SiteCheck {
  finalUrl: string;
  title: string | null;
  framable: boolean;
  warning: string | null;
}
export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}
type Address = { address: string; family: number };

const MAX_REDIRECTS = 5;
const TIMEOUT = 8_000;
const MAX_BODY = 64 * 1024;

/** Only ordinary internet addresses: no private, local, link-local (cloud metadata) or reserved ranges. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  return ipaddr.process(address).range() === 'unicast';
}

export function parseSiteUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new InputError('الرابط غير صحيح، مثال: https://example.com', 'websiteUrl');
  }
  if (url.protocol !== 'https:') throw new InputError('لازم يبدأ الرابط بـ \u2066https://\u2069', 'websiteUrl');
  if (url.username || url.password) throw new InputError('لا تكتب اسم مستخدم أو كلمة مرور داخل الرابط', 'websiteUrl');
  if (url.port) throw new InputError('الروابط اللي فيها رقم منفذ غير مدعومة', 'websiteUrl');
  if (url.href.length > 2048) throw new InputError('الرابط طويل جدًا', 'websiteUrl');
  return url;
}

function isFramable(headers: IncomingHttpHeaders) {
  const ancestors = /frame-ancestors\s+([^;]*)/i.exec(String(headers['content-security-policy'] ?? ''))?.[1];
  if (ancestors !== undefined) return /(^|\s)(\*|https:)(\s|$)/.test(ancestors);
  return !headers['x-frame-options'];
}

@Injectable()
export class SiteChecker {
  // Overridden in tests.
  protected resolve(host: string): Promise<Address[]> {
    return dnsLookup(host, { all: true });
  }

  protected fetchOnce(url: URL, pinned: Address): Promise<Reply> {
    return new Promise((done, fail) => {
      const req = request(
        url,
        {
          // Connect to the exact address that was checked, so DNS cannot change in between.
          lookup: (_host, options, cb) => {
            if (options.all) (cb as (e: null, a: Address[]) => void)(null, [pinned]);
            else cb(null, pinned.address, pinned.family);
          },
          agent: false,
          timeout: TIMEOUT,
          headers: {
            'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 Web2APK',
            accept: 'text/html,*/*;q=0.8',
            'accept-encoding': 'identity',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          const finish = () => {
            clearTimeout(deadline);
            done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
            req.destroy();
          };
          res.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
            size += chunk.length;
            if (size >= MAX_BODY) finish();
          });
          res.on('end', finish);
          res.on('error', finish);
        },
      );
      const deadline = setTimeout(() => req.destroy(new Error('timeout')), TIMEOUT);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (e) => {
        clearTimeout(deadline);
        fail(e);
      });
      req.end();
    });
  }

  async check(input: string): Promise<SiteCheck> {
    let url = parseSiteUrl(input);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const reply = await this.visit(url);
      const location = reply.headers.location;
      if (reply.status >= 300 && reply.status < 400 && location) {
        // Every redirect goes through the same checks as the first link.
        try {
          url = parseSiteUrl(new URL(location, url).href);
        } catch {
          throw new InputError('الموقع يحوّل إلى رابط غير آمن أو غير مدعوم', 'websiteUrl');
        }
        continue;
      }
      // Many sites answer servers with these while working normally in a phone browser.
      const guarded = [401, 403, 405, 429, 503].includes(reply.status);
      if (reply.status >= 400 && !guarded) {
        throw new InputError(`الموقع رد بخطأ (${reply.status})، تأكد من الرابط`, 'websiteUrl');
      }
      const title = /<title[^>]*>([^<]{1,200})/i.exec(reply.body)?.[1].replace(/\s+/g, ' ').trim() || null;
      return {
        finalUrl: url.href,
        title: guarded ? null : title,
        framable: !guarded && isFramable(reply.headers),
        warning: guarded ? 'الموقع يمنع الفحص الآلي. تأكد أنه يفتح في متصفح جوالك.' : null,
      };
    }
    throw new InputError('الموقع يحوّل بين الروابط أكثر من اللازم', 'websiteUrl');
  }

  private async visit(url: URL): Promise<Reply> {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addresses: Address[];
    try {
      addresses = await this.resolve(host);
    } catch {
      throw new InputError('ما لقينا هذا الموقع، تأكد من كتابة الرابط', 'websiteUrl');
    }
    if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
      throw new InputError('هذا الرابط يشير إلى عنوان داخلي وغير مسموح', 'websiteUrl');
    }
    try {
      return await this.fetchOnce(url, addresses.find((a) => a.family === 4) ?? addresses[0]);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (/CERT|SSL|TLS|SELF_SIGNED|ALTNAME/.test(code)) {
        throw new InputError('شهادة الأمان (HTTPS) في الموقع غير صالحة', 'websiteUrl');
      }
      throw new InputError('الموقع ما يستجيب حاليًا، تأكد أنه شغال وحاول مرة أخرى', 'websiteUrl');
    }
  }
}
