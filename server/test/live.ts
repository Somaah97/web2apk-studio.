// Drives the real platform against the real GitHub and a real website. Run by .github/workflows/live-test.yml.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config';
import { createApp } from '../src/main';
import { SiteChecker } from '../src/site/site-checker';

(async () => {
  const checker = new SiteChecker();
  assert.equal((await checker.check('https://example.com')).title, 'Example Domain');
  // A public name that points to 127.0.0.1.
  await assert.rejects(checker.check('https://localtest.me'), /عنوان داخلي/);

  const config = loadConfig();
  const app = await createApp(config);
  await app.listen(config.port, '127.0.0.1');
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${config.port}/api${path}`, {
      method,
      headers: { cookie, 'x-requested-with': 'web2apk', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res;
  };
  cookie = (await call('POST', '/auth/login', { password: config.appPassword })).headers.get('set-cookie')!.split(';')[0];

  const project = await (await call('POST', '/projects', {
    websiteUrl: 'https://example.com', appName: 'تجربة حية', packageId: 'com.web2apk.live', primaryColor: '#0B5C73', splashColor: '#FFFFFF',
    icon: `data:image/png;base64,${process.env.TEST_ICON}`,
  })).json();
  const { id } = await (await call('POST', `/projects/${project.id}/builds`)).json();
  let last = '';
  for (const started = Date.now(); Date.now() - started < 12 * 60_000; await new Promise((r) => setTimeout(r, 3000))) {
    const build = await (await call('GET', `/builds/${id}`)).json();
    const now = `${build.status} ${build.progress}`;
    if (now !== last) console.log((last = now));
    if (build.status === 'failed') throw new Error(`${build.errorMessage}\n${build.log}`);
    if (build.status !== 'succeeded') continue;
    writeFileSync(process.env.APK_OUT!, Buffer.from(await (await call('GET', `/builds/${id}/apk`)).arrayBuffer()));
    console.log(`::notice title=live::${build.signing} ${build.apkSize} bytes`);
    await app.close();
    return;
  }
  throw new Error('Build did not finish in time');
})().catch((error) => {
  console.log(`::error title=live::${String(error.message).slice(0, 900).replace(/\n/g, '%0A')}`);
  process.exit(1);
});
