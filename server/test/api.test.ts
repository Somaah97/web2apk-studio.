import 'reflect-metadata';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { unzipSync, zipSync } from 'fflate';
import sharp from 'sharp';
import { createApp } from '../src/main';
import { packSite } from '../src/projects/site-files';
import { SiteChecker } from '../src/site/site-checker';
import { FakeGitHub } from './fake-github';

const databaseUrl = process.env.TEST_DATABASE_URL ?? 'postgres://w2a:w2a@127.0.0.1:5432/w2a_test';
const github = new FakeGitHub();
const config = {
  port: 0, databaseUrl, appPassword: 'a-long-password', sessionSecret: 's'.repeat(32), production: false, publicUrl: 'https://platform.test', dailyBuildLimit: 3,
  github: { apiUrl: '', repo: 'me/repo.', branch: 'main', token: 'test-token' },
};
let app: INestApplication;
let base = '';
let cookie = '';

async function start() {
  app = await createApp(config);
  // The network is not part of these tests; the checker has its own.
  app.get(SiteChecker).check = async (url: string) => {
    if (url.includes('down')) throw new Error('unexpected');
    return { finalUrl: url, title: null, framable: true, warning: null };
  };
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, 'x-requested-with': 'web2apk', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, res, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
};
const until = async (id: string, status: string) => {
  for (let i = 0; i < 60; i++) {
    const { body } = await call('GET', `/api/builds/${id}`);
    if (body.status === status) return body;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.fail(`build never became ${status}`);
};
const valid = { websiteUrl: 'https://example.com', appName: 'متجري', primaryColor: '#0f766e', splashColor: '#ffffff' };

before(async () => {
  const db = new Client(databaseUrl);
  await db.connect();
  await db.query('drop table if exists builds, projects, site_files, users, schema_version');
  await db.end();
  await github.listen();
  config.github.apiUrl = github.url;
  await start();
  const login = await call('POST', '/api/auth/login', { password: config.appPassword });
  cookie = login.res.headers.get('set-cookie')!.split(';')[0];
});
beforeEach(() => github.reset());
after(async () => {
  await app.close();
  github.server.close();
});

test('needs a login, a valid cookie and the CSRF header', async () => {
  assert.equal((await call('GET', '/api/projects', undefined, { cookie: '' })).status, 401);
  assert.equal((await call('GET', '/api/projects', undefined, { cookie: cookie.slice(0, -2) + 'ff' })).status, 401);
  assert.equal((await call('POST', '/api/projects', valid, { 'x-requested-with': '' })).status, 403);
  const wrong = await call('POST', '/api/auth/login', { password: 'nope' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.message, 'كلمة المرور غير صحيحة');
  assert.equal((await call('GET', '/api/health', undefined, { cookie: '' })).status, 200);
});

test('validates projects in Arabic and keeps package IDs unique', async () => {
  for (const [change, field] of [
    [{ websiteUrl: 'http://example.com' }, 'websiteUrl'],
    [{ appName: ' ' }, 'appName'],
    [{ packageId: 'com.new.x' }, 'packageId'],
    [{ primaryColor: 'red' }, 'primaryColor'],
    [{ icon: 'data:image/svg+xml;base64,AAAA' }, 'icon'],
    [{ icon: `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}` }, 'icon'],
  ] as const) {
    const res = await call('POST', '/api/projects', { ...valid, ...change });
    assert.equal(res.status, 400, field);
    assert.equal(res.body.field, field);
    assert.match(res.body.message, /[\u0600-\u06ff]/);
  }
  const a = await call('POST', '/api/projects', { ...valid, packageId: 'com.shop.one' });
  assert.equal(a.status, 201);
  assert.equal(a.body.splashText, 'متجري');
  assert.equal((await call('POST', '/api/projects', { ...valid, packageId: 'com.shop.one' })).body.field, 'packageId');
  const auto = await call('POST', '/api/projects', valid);
  assert.match(auto.body.packageId, /^com\.web2apk\.app[0-9a-f]{10}$/);
  assert.equal((await call('DELETE', `/api/projects/${auto.body.id}`)).status, 204);
  assert.equal((await call('GET', `/api/projects/${auto.body.id}`)).status, 404);
});

test('stores, serves, keeps and removes the icon', async () => {
  const noise = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#ff0000', noise: { type: 'gaussian', mean: 120, sigma: 60 } } }).png().toBuffer();
  const icon = `data:image/png;base64,${noise.toString('base64')}`;
  const { body: p } = await call('POST', '/api/projects', { ...valid, icon });
  const image = await fetch(base + p.iconUrl, { headers: { cookie } });
  const bytes = Buffer.from(await image.arrayBuffer());
  assert.equal((await sharp(bytes).metadata()).format, 'webp');
  assert.ok(bytes.length <= 30 * 1024);
  assert.ok((await call('PUT', `/api/projects/${p.id}`, { ...valid, appName: 'جديد' })).body.iconUrl);
  assert.equal((await call('PUT', `/api/projects/${p.id}`, { ...valid, icon: null })).body.iconUrl, null);
  // Even the largest stored icon must fit inside GitHub's input limit.
  await call('PUT', `/api/projects/${p.id}`, { ...valid, icon });
  const build = await call('POST', `/api/projects/${p.id}/builds`);
  assert.equal(build.body.status, 'queued');
  assert.ok(github.dispatched[0].config.length < 65_000);
  github.conclusion = 'success';
  await until(build.body.id, 'succeeded');
});

test('follows a build to a downloadable APK, across a server restart', async () => {
  const { body: p } = await call('POST', '/api/projects', { ...valid, packageId: 'com.shop.two', appLock: true });
  const { body: build } = await call('POST', `/api/projects/${p.id}/builds`);
  const sent = JSON.parse(Buffer.from(github.dispatched[0].config, 'base64').toString());
  assert.equal(sent.packageId, 'com.shop.two');
  assert.equal(sent.versionCode, 1);
  assert.equal(sent.appLock, true);
  assert.equal(sent.allowCamera, false);
  assert.equal((await call('POST', `/api/projects/${p.id}/builds`)).status, 409);
  assert.equal((await call('GET', `/api/builds/${build.id}/apk`)).status, 404);

  github.doneSteps = 4;
  await app.close();
  await start();
  const mid = await until(build.id, 'building');
  assert.equal(mid.progress, 57);
  github.conclusion = 'success';
  const done = await until(build.id, 'succeeded');
  assert.equal(done.downloadable, true);
  assert.equal(done.versionName, '1.0.1');
  const apk = await fetch(`${base}/api/builds/${build.id}/apk`, { headers: { cookie } });
  assert.deepEqual(Buffer.from(await apk.arrayBuffer()), github.apk);
  assert.match(apk.headers.get('content-disposition')!, /com\.shop\.two-1\.0\.1\.apk/);
  // Sharing: works without a login, reveals little, and stops when turned off.
  assert.equal((await call('GET', `/api/projects/${p.id}`)).body.shareToken, null);
  const { shareToken } = (await call('POST', `/api/projects/${p.id}/share`)).body;
  const visitor = { cookie: '' };
  const shared = await call('GET', `/api/shared/${shareToken}`, undefined, visitor);
  assert.deepEqual(Object.keys(shared.body).sort(), ['apkSize', 'appName', 'iconUrl', 'primaryColor', 'versionName']);
  assert.equal((await call('GET', `/api/shared/${shareToken}/apk`, undefined, visitor)).status, 200);
  assert.equal((await call('POST', `/api/projects/${p.id}/share`, undefined, visitor)).status, 401);
  await call('DELETE', `/api/projects/${p.id}/share`);
  assert.equal((await call('GET', `/api/shared/${shareToken}/apk`, undefined, visitor)).status, 404);
  assert.equal((await call('GET', '/api/shared/null', undefined, visitor)).status, 404);
  assert.notEqual((await call('POST', `/api/projects/${p.id}/share`)).body.shareToken, shareToken);

  await call('DELETE', `/api/projects/${p.id}`);
  assert.ok(github.calls.includes('DELETE /artifacts/99'));
});

test('packs uploaded pages and refuses unsafe ones', () => {
  const page = Buffer.from('<!doctype html><h1>hi</h1>');
  const zip = (files: Record<string, Uint8Array>) => Buffer.from(zipSync(files));
  const names = (b: Buffer) => Object.keys(unzipSync(packSite(b).zip)).sort();
  assert.deepEqual(names(page), ['index.html']);
  assert.deepEqual(names(zip({ 'my/index.html': page, 'my/_next/a.js': page, '__MACOSX/x': page, 'readme.txt': page })), ['_next/a.js', 'index.html']);
  assert.deepEqual(names(zip({ 'shop.html': page })), ['index.html', 'shop.html']);
  assert.throws(() => packSite(zip({ '../../evil.html': page })), /غير مدعوم/);
  assert.throws(() => packSite(zip({ 'a.txt': page })), /index\.html/);
  assert.throws(() => packSite(Buffer.from('hello')), /HTML/);
  assert.throws(() => packSite(zip({ 'index.html': page, 'big.bin': new Uint8Array(26 * 1024 * 1024) })), /25 ميجابايت/);
});

test('builds an app from uploaded files and updates it remotely', async () => {
  const upload = (body: string, headers = {}) => fetch(`${base}/api/uploads`, {
    method: 'POST', body, headers: { cookie, 'x-requested-with': 'web2apk', 'content-type': 'application/octet-stream', ...headers },
  });
  assert.equal((await upload('<h1>x</h1>', { cookie: '' })).status, 401);
  assert.equal((await call('POST', '/api/projects', { ...valid, source: 'files' })).body.field, 'site');
  const { id: siteId } = (await (await upload('<h1>x</h1>')).json()) as { id: string };
  const { body: p } = await call('POST', '/api/projects', { ...valid, source: 'files', siteId, packageId: 'com.shop.files' });
  assert.equal(p.websiteUrl, null);
  assert.equal(p.site.fileCount, 1);
  assert.equal((await call('PUT', `/api/projects/${p.id}`, { ...valid, source: 'files', shareButton: true })).body.site.fileCount, 1);

  const { body: build } = await call('POST', `/api/projects/${p.id}/builds`);
  const sent = JSON.parse(Buffer.from(github.dispatched[0].config, 'base64').toString());
  const path = sent.site.url.replace('https://platform.test', '');
  const anyone = { cookie: '' };
  assert.equal((await call('GET', path, undefined, anyone)).status, 200);
  assert.equal((await call('GET', path.slice(0, -1) + (path.endsWith('0') ? '1' : '0'), undefined, anyone)).status, 404);
  github.conclusion = 'success';
  await until(build.id, 'succeeded');
  assert.equal((await call('GET', path, undefined, anyone)).status, 404);

  const livePath = sent.liveUrl.replace('https://platform.test', '');
  assert.deepEqual((await call('GET', livePath, undefined, anyone)).body, { url: null, banner: null, message: null, update: null });

  // A new permanently signed build reaches installed apps by itself, and stops when turned off.
  github.reset();
  github.signing = 'permanent';
  const { body: second } = await call('POST', `/api/projects/${p.id}/builds`);
  github.conclusion = 'success';
  await until(second.id, 'succeeded');
  const { update } = (await call('GET', livePath, undefined, anyone)).body;
  assert.equal(update.versionCode, 2);
  const file = await fetch(`${base}${livePath}/apk/2`);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), github.apk);
  assert.equal((await fetch(`${base}${livePath}/apk/1`)).status, 404);
  const quiet = { on: false, text: '', link: '' };
  const off = { url: '', banner: quiet, message: { ...quiet, title: '', body: '', button: '' }, update: { on: false, notes: '', required: false } };
  assert.equal((await call('PUT', `/api/projects/${p.id}/live`, off)).status, 200);
  assert.equal((await call('GET', livePath, undefined, anyone)).body.update, null);
  assert.equal((await fetch(`${base}${livePath}/apk/2`)).status, 404);
  const live = { url: '', banner: { on: true, text: 'خصم', color: '#FF0000', link: '' }, message: { on: false, title: '', body: '', button: '', link: '' } };
  assert.equal((await call('PUT', `/api/projects/${p.id}/live`, live, anyone)).status, 401);
  assert.equal((await call('PUT', `/api/projects/${p.id}/live`, { ...live, url: 'http://a.com' })).body.field, 'url');
  assert.equal((await call('PUT', `/api/projects/${p.id}/live`, { ...live, banner: { ...live.banner, text: '' } })).body.field, 'bannerText');
  assert.equal((await call('PUT', `/api/projects/${p.id}/live`, live)).status, 200);
  const first = (await call('GET', livePath, undefined, anyone)).body.banner;
  assert.equal(first.text, 'خصم');
  await call('PUT', `/api/projects/${p.id}/live`, { ...live, banner: { ...live.banner, text: 'خصم جديد' } });
  assert.notEqual((await call('GET', livePath, undefined, anyone)).body.banner.id, first.id);
  assert.equal((await call('GET', `/api/projects/${p.id}`)).body.liveActive, true);
  await call('DELETE', `/api/projects/${p.id}`);
});

test('a failed build explains itself and the project survives', async () => {
  const { body: p } = await call('POST', '/api/projects', { ...valid, packageId: 'com.shop.three' });
  const { body: build } = await call('POST', `/api/projects/${p.id}/builds`);
  github.conclusion = 'failure';
  const failed = await until(build.id, 'failed');
  assert.match(failed.errorMessage, /فشل تجميع/);
  assert.match(failed.log, /boom/);
  const again = await call('POST', `/api/projects/${p.id}/builds`);
  assert.equal(again.body.versionName, '1.0.2');
  // Three builds in 24 hours are allowed in this test, and this is the limit.
  github.conclusion = 'success';
  await until(again.body.id, 'succeeded');
  assert.equal((await call('POST', `/api/projects/${p.id}/builds`)).status, 429);
  const { body: stats } = await call('GET', '/api/stats');
  assert.equal(stats.failed, 1);
  assert.equal(stats.running, 0);
});

test('says clearly when the engine is not connected', async () => {
  config.github.token = 'wrong';
  const { body: engine } = await call('GET', '/api/engine');
  assert.equal(engine.ready, false);
  assert.match(engine.message, /مفتاح GitHub/);
  config.github.token = 'test-token';
});
