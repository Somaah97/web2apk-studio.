import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicAddress, parseSiteUrl, Reply, SiteChecker } from '../src/site/site-checker';

class Fake extends SiteChecker {
  fetched: string[] = [];
  constructor(private dns: Record<string, string[]>, private pages: Record<string, Partial<Reply>>) {
    super();
  }
  protected async resolve(host: string) {
    const list = this.dns[host] ?? (isPublicAddress(host) || /^[\d.:a-f]+$/.test(host) ? [host] : null);
    if (!list) throw new Error('ENOTFOUND');
    return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  }
  protected async fetchOnce(url: URL) {
    this.fetched.push(url.href);
    return { status: 200, headers: {}, body: '', ...this.pages[url.href] };
  }
}
const dns = { 'a.com': ['93.184.216.34'], 'b.com': ['1.1.1.1'], 'evil.com': ['10.0.0.5'], 'mixed.com': ['1.1.1.1', '127.0.0.1'] };

test('internal and metadata addresses are not public', () => {
  for (const ip of ['127.0.0.1', '10.1.1.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '::1', 'fd00:ec2::254', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', 'nonsense']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  assert.equal(isPublicAddress('93.184.216.34'), true);
  assert.equal(isPublicAddress('2606:4700::1111'), true);
});

test('only plain https links are accepted', () => {
  for (const bad of ['http://a.com', 'ftp://a.com', 'a.com', 'https://u:p@a.com', 'https://a.com:8443', 'file:///etc/passwd', 'javascript:1']) {
    assert.throws(() => parseSiteUrl(bad), Error, bad);
  }
  assert.equal(parseSiteUrl(' https://a.com ').href, 'https://a.com/');
});

test('blocked hosts are never contacted', async () => {
  for (const bad of ['https://evil.com', 'https://mixed.com', 'https://127.0.0.1', 'https://2130706433', 'https://0x7f.1', 'https://[::1]',
    'https://[::ffff:169.254.169.254]']) {
    const checker = new Fake(dns, {});
    await assert.rejects(checker.check(bad), /عنوان داخلي/, bad);
    assert.deepEqual(checker.fetched, [], bad);
  }
});

test('every redirect is checked', async () => {
  const to = (location: string) => ({ 'https://a.com/': { status: 302, headers: { location } } });
  assert.equal((await new Fake(dns, to('https://b.com/x')).check('https://a.com')).finalUrl, 'https://b.com/x');
  await assert.rejects(new Fake(dns, to('https://evil.com/')).check('https://a.com'), /عنوان داخلي/);
  await assert.rejects(new Fake(dns, to('http://b.com/')).check('https://a.com'), /غير آمن/);
  await assert.rejects(new Fake(dns, to('https://169.254.169.254/latest')).check('https://a.com'), /عنوان داخلي/);
  await assert.rejects(new Fake(dns, to('/')).check('https://a.com'), /أكثر من اللازم/);
});

test('reports title, framing and errors', async () => {
  const page = (p: Partial<Reply>) => new Fake(dns, { 'https://a.com/': p }).check('https://a.com');
  assert.equal((await page({ body: '<title> My\n Shop </title>' })).title, 'My Shop');
  assert.equal((await page({})).framable, true);
  assert.equal((await page({ headers: { 'x-frame-options': 'SAMEORIGIN' } })).framable, false);
  assert.equal((await page({ headers: { 'content-security-policy': "default-src *; frame-ancestors 'self'" } })).framable, false);
  assert.equal((await page({ headers: { 'content-security-policy': 'frame-ancestors *' } })).framable, true);
  assert.ok((await page({ status: 403 })).warning);
  await assert.rejects(page({ status: 404 }), /404/);
});
