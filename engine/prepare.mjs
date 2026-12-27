// Turns a validated project config into a standalone Android project.
// Usage: node prepare.mjs <workflow event json | config json> <new output dir>
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const RESERVED = new Set(
  ('abstract assert boolean break byte case catch char class const continue default do double else enum ' +
    'extends final finally float for goto if implements import instanceof int interface long native new ' +
    'package private protected public return short static strictfp super switch synchronized this throw ' +
    'throws transient try void volatile while true false null').split(' '),
);

const fail = (message) => {
  throw new Error(`Invalid config: ${message}`);
};

const text = (value, name, max) => {
  if (typeof value !== 'string') fail(`${name} must be text`);
  const clean = value.normalize('NFC').trim();
  if (!clean || [...clean].length > max) fail(`${name} must be 1-${max} characters`);
  if (/[\p{Cc}\p{Cs}\p{Co}\p{Cn}\u2028\u2029]/u.test(clean)) fail(`${name} has unsupported characters`);
  return clean;
};

const color = (value, name) => {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) fail(`${name} must be #RRGGBB`);
  return value.toUpperCase();
};

const httpsUrl = (value, name) => {
  if (typeof value !== 'string' || !URL.canParse(value) || new URL(value).protocol !== 'https:') fail(name);
  return new URL(value).href;
};

export function validate(raw) {
  let url;
  try {
    url = new URL(raw.websiteUrl);
  } catch {
    fail('websiteUrl');
  }
  if (url.protocol !== 'https:' || url.username || url.password) fail('websiteUrl must be a plain https link');
  if (url.href.length > 2048) fail('websiteUrl is too long');

  const packageId = String(raw.packageId ?? '');
  const parts = packageId.split('.');
  if (
    packageId.length > 100 ||
    parts.length < 2 ||
    !parts.every((p) => /^[a-z][a-z0-9_]*$/.test(p) && !RESERVED.has(p))
  ) {
    fail('packageId');
  }

  const versionCode = Number(raw.versionCode ?? 1);
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_000_000_000) fail('versionCode');
  const versionName = String(raw.versionName ?? `1.0.${versionCode}`);
  if (!/^\d{1,9}(\.\d{1,9}){0,3}$/.test(versionName)) fail('versionName');

  const orientation = raw.orientation ?? 'auto';
  if (!['auto', 'portrait', 'landscape'].includes(orientation)) fail('orientation');

  let icon = null;
  if (raw.iconWebp) {
    icon = Buffer.from(String(raw.iconWebp), 'base64');
    const isWebp =
      icon.subarray(0, 4).toString('latin1') === 'RIFF' && icon.subarray(8, 12).toString('latin1') === 'WEBP';
    if (!isWebp || icon.length > 64 * 1024) fail('icon must be a small WebP image');
  }

  const appName = text(raw.appName, 'appName', 30);
  return {
    websiteUrl: url.href,
    packageId,
    versionCode,
    versionName,
    orientation,
    icon,
    iconFullBleed: raw.iconFullBleed === true,
    appName,
    splashText: raw.splashText ? text(raw.splashText, 'splashText', 60) : appName,
    primaryColor: color(raw.primaryColor ?? '#0F766E', 'primaryColor'),
    splashColor: color(raw.splashColor ?? raw.primaryColor ?? '#0F766E', 'splashColor'),
    darkMode: raw.darkMode === true,
    allowCamera: raw.allowCamera === true,
    allowLocation: raw.allowLocation === true,
    appLock: raw.appLock === true,
    shareButton: raw.shareButton === true,
    tapVibration: raw.tapVibration === true,
    liveUrl: raw.liveUrl ? httpsUrl(raw.liveUrl, 'liveUrl') : '',
    site: raw.site ? { url: httpsUrl(raw.site.url, 'site'), sha256: String(raw.site.sha256) } : null,
  };
}

// Quoted Android string, with the characters special to Android and XML escaped.
export const androidString = (value) =>
  '"' +
  value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'")
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;') +
  '"';

export const readableOn = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#111827' : '#FFFFFF';
};

const xml = (body) => `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${body}\n</resources>\n`;

export function generate(config, outDir) {
  // Every build gets its own fresh folder; reusing one could mix two apps.
  if (existsSync(outDir)) throw new Error(`Output folder already exists: ${outDir}`);
  cpSync(join(here, 'template'), outDir, { recursive: true });

  const orientation = { auto: 'unspecified', portrait: 'portrait', landscape: 'landscape' }[config.orientation];
  writeFileSync(
    join(outDir, 'app.properties'),
    `applicationId=${config.packageId}\nversionCode=${config.versionCode}\n` +
      `versionName=${config.versionName}\nscreenOrientation=${orientation}\n`,
  );

  // An app only declares the permissions its project turned on.
  const permissions = [
    ...(config.allowCamera ? ['CAMERA'] : []),
    ...(config.allowLocation ? ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION'] : []),
    ...(config.appLock ? ['USE_BIOMETRIC'] : []),
    // For the app to offer its own new versions.
    ...(config.liveUrl ? ['REQUEST_INSTALL_PACKAGES'] : []),
  ].map((name) => `<uses-permission android:name="android.permission.${name}" />`);
  // Optional, so phones without the hardware can still install the app.
  if (config.allowCamera) permissions.push('<uses-feature android:name="android.hardware.camera" android:required="false" />');
  if (config.allowLocation) permissions.push('<uses-feature android:name="android.hardware.location.gps" android:required="false" />');
  const manifest = join(outDir, 'app/src/main/AndroidManifest.xml');
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('<!-- extra-permissions -->', permissions.join('\n    ')));

  const res = join(outDir, 'app/src/main/res');
  const strings = { app_name: config.appName, splash_text: config.splashText, start_url: config.websiteUrl, live_url: config.liveUrl };
  writeFileSync(
    join(res, 'values/generated.xml'),
    xml(
      [
        ...Object.entries(strings).map(
          ([k, v]) => `    <string name="${k}" translatable="false" formatted="false">${androidString(v)}</string>`,
        ),
        `    <color name="primary">${config.primaryColor}</color>`,
        `    <color name="on_primary">${readableOn(config.primaryColor)}</color>`,
        `    <color name="splash">${config.splashColor}</color>`,
        `    <color name="on_splash">${readableOn(config.splashColor)}</color>`,
        `    <bool name="dark_mode">${config.darkMode}</bool>`,
        `    <bool name="allow_camera">${config.allowCamera}</bool>`,
        `    <bool name="allow_location">${config.allowLocation}</bool>`,
        `    <bool name="app_lock">${config.appLock}</bool>`,
        `    <bool name="share_button">${config.shareButton}</bool>`,
        `    <bool name="tap_vibration">${config.tapVibration}</bool>`,
      ].join('\n'),
    ),
  );

  if (config.darkMode) {
    // A dark app theme is what makes the page see prefers-color-scheme: dark.
    for (const [dir, extra] of [
      ['values-night', ''],
      ['values-night-v31', '\n        <item name="android:windowSplashScreenBackground">@color/splash</item>'],
    ]) {
      mkdirSync(join(res, dir), { recursive: true });
      writeFileSync(
        join(res, dir, 'themes.xml'),
        xml(`    <style name="AppTheme" parent="android:Theme.Material.NoActionBar">
        <item name="android:colorPrimary">@color/primary</item>
        <item name="android:colorAccent">@color/primary</item>
        <item name="android:windowBackground">@color/splash</item>${extra}
    </style>`),
      );
    }
  }

  // Adaptive icons show the middle 72 of 108 units; logos with transparency get extra room.
  const inset = config.icon && config.iconFullBleed ? '16.7%' : '26%';
  mkdirSync(join(res, 'drawable-nodpi'), { recursive: true });
  mkdirSync(join(res, 'drawable'), { recursive: true });
  if (config.icon) {
    writeFileSync(join(res, 'drawable-nodpi/icon_image.webp'), config.icon);
  } else {
    writeFileSync(
      join(res, 'drawable/icon_image.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="96dp" android:height="96dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:strokeColor="${readableOn(config.primaryColor)}" android:strokeWidth="1.6"
        android:pathData="M12,3a9,9 0 1,0 0,18a9,9 0 1,0 0,-18M3,12h18M12,3c5,5 5,13 0,18M12,3c-5,5 -5,13 0,18" />
</vector>
`,
    );
  }
  writeFileSync(
    join(res, 'drawable/icon_foreground.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<inset xmlns:android="http://schemas.android.com/apk/res/android"
    android:drawable="@drawable/icon_image" android:inset="${inset}" />
`,
  );
}

/** Downloads the packed pages from the platform and checks that they are the ones it sent. */
export async function fetchSite(site, get = fetch) {
  const response = await get(site.url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Could not download the site files (${response.status})`);
  const zip = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(zip).digest('hex') !== site.sha256) throw new Error('The site files are damaged');
  return zip;
}

export function addSite(zip, outDir) {
  const assets = join(outDir, 'app/src/main/assets/site');
  mkdirSync(assets, { recursive: true });
  const file = join(outDir, 'site.zip');
  writeFileSync(file, zip);
  execFileSync('unzip', ['-q', file, '-d', assets]);
  if (!existsSync(join(assets, 'index.html'))) throw new Error('The site files have no index.html');
}

// Emulator tests only: lets the app talk to a server on the test machine.
function trustTestServer(certificate, outDir) {
  const main = join(outDir, 'app/src/main');
  mkdirSync(join(main, 'res/raw'), { recursive: true });
  cpSync(certificate, join(main, 'res/raw/test_ca.pem'));
  writeFileSync(
    join(main, 'res/xml/test_network.xml'),
    '<network-security-config><base-config><trust-anchors><certificates src="system" /><certificates src="@raw/test_ca" /></trust-anchors></base-config></network-security-config>',
  );
  const manifest = join(main, 'AndroidManifest.xml');
  writeFileSync(manifest, readFileSync(manifest, 'utf8').replace('<application', '<application android:networkSecurityConfig="@xml/test_network"'));
}

// Accepts a GitHub event, whose inputs hold either a full config or the simple manual form.
export function readConfig(json) {
  const inputs = json.inputs;
  if (!inputs) return json;
  if (inputs.config) return JSON.parse(Buffer.from(inputs.config, 'base64').toString('utf8'));
  if (!URL.canParse(inputs.website_url ?? '')) fail('website_url');
  const host = new URL(inputs.website_url).hostname;
  return {
    websiteUrl: inputs.website_url,
    appName: inputs.app_name,
    // Same site, same ID, so a newer manual build updates the installed app.
    packageId: `com.web2apk.app${createHash('sha256').update(host).digest('hex').slice(0, 10)}`,
    primaryColor: inputs.color || undefined,
    versionCode: Number(process.env.GITHUB_RUN_NUMBER || 1),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , source, out] = process.argv;
  if (!source || !out) {
    console.error('Usage: node prepare.mjs <config.json> <new output dir>');
    process.exit(2);
  }
  try {
    const config = validate(readConfig(JSON.parse(readFileSync(source, 'utf8'))));
    generate(config, out);
    // SITE_ZIP lets tests use a local file.
    if (process.env.SITE_ZIP) addSite(readFileSync(process.env.SITE_ZIP), out);
    else if (config.site) addSite(await fetchSite(config.site), out);
    if (process.env.TEST_CA) trustTestServer(process.env.TEST_CA, out);
    console.log(`Prepared ${config.packageId} version ${config.versionName}`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
