// Plays the platform for the update test: offers version 2 and serves its APK over https.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';

const [, , key, cert, apkPath] = process.argv;
const apk = readFileSync(apkPath);
const update = {
  versionCode: 2, versionName: '1.0.2', size: apk.length, notes: 'NEW_NOTES', required: false,
  sha256: createHash('sha256').update(apk).digest('hex'),
};
createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  if (req.url === '/live') return res.end(JSON.stringify({ url: null, banner: null, message: null, update }));
  if (req.url === '/live/apk/2') {
    res.setHeader('content-length', apk.length);
    return res.end(apk);
  }
  res.statusCode = 404;
  res.end();
}).listen(8443, '0.0.0.0');
