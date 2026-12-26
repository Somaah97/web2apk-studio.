import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { androidString, generate, readConfig, validate } from '../prepare.mjs';

const base = { websiteUrl: 'https://example.com', appName: 'App', packageId: 'com.a.b' };

test('accepts a minimal config and fills defaults', () => {
  const c = validate(base);
  assert.equal(c.splashText, 'App');
  assert.equal(c.versionName, '1.0.1');
});

test('rejects unsafe values', () => {
  for (const bad of [
    { websiteUrl: 'http://example.com' },
    { websiteUrl: 'https://user:pw@example.com' },
    { websiteUrl: 'javascript:alert(1)' },
    { packageId: 'com' },
    { packageId: 'com.new.app' },
    { packageId: 'com.a.b\nversionCode=9' },
    { packageId: 'com.1a.b' },
    { appName: 'a\nb' },
    { appName: '' },
    { appName: 'x'.repeat(31) },
    { primaryColor: '#fff' },
    { primaryColor: '#000000</color>' },
    { orientation: 'x' },
    { versionCode: 0 },
    { versionName: '1.0;rm' },
    { iconWebp: Buffer.from('not an image').toString('base64') },
  ]) {
    assert.throws(() => validate({ ...base, ...bad }), /Invalid config/, JSON.stringify(bad));
  }
});

test('escapes text for Android resources', () => {
  assert.equal(androidString(`a'b"c<d>&\\`), `"a\\'b\\"c&lt;d&gt;&amp;\\\\"`);
});

test('generates separate projects that do not share values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'w2a-'));
  generate(validate({ ...base, darkMode: true }), join(dir, 'one'));
  generate(validate({ ...base, packageId: 'com.other.app' }), join(dir, 'two'));
  assert.match(readFileSync(join(dir, 'one/app.properties'), 'utf8'), /com\.a\.b/);
  assert.match(readFileSync(join(dir, 'two/app.properties'), 'utf8'), /com\.other\.app/);
  assert.ok(existsSync(join(dir, 'one/app/src/main/res/values-night/themes.xml')));
  assert.ok(!existsSync(join(dir, 'two/app/src/main/res/values-night')));
  assert.throws(() => generate(validate(base), join(dir, 'two')), /already exists/);
});

test('only declares the permissions that were turned on', () => {
  const dir = mkdtempSync(join(tmpdir(), 'w2a-'));
  const manifest = (name) => readFileSync(join(dir, name, 'app/src/main/AndroidManifest.xml'), 'utf8');
  generate(validate(base), join(dir, 'none'));
  assert.deepEqual(manifest('none').match(/android\.permission\.\w+/g), ['android.permission.INTERNET']);
  generate(validate({ ...base, allowCamera: true, allowLocation: true, appLock: true }), join(dir, 'all'));
  for (const p of ['CAMERA', 'ACCESS_FINE_LOCATION', 'USE_BIOMETRIC']) assert.match(manifest('all'), new RegExp(p));
});

test('reads both kinds of workflow input', () => {
  const config = Buffer.from(JSON.stringify(base)).toString('base64');
  assert.deepEqual(readConfig({ inputs: { config } }), base);
  const manual = validate(readConfig({ inputs: { website_url: 'https://example.com', app_name: 'متجري' } }));
  assert.match(manual.packageId, /^com\.web2apk\.app[0-9a-f]{10}$/);
  assert.throws(() => readConfig({ inputs: { website_url: 'example' } }), /Invalid config/);
});
