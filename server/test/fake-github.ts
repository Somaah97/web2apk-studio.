import { createServer, IncomingMessage, Server } from 'node:http';
import { createHash } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { zipSync } from 'fflate';

const STEP_NAMES = ['Checkout', 'Prepare project', 'Set up Java', 'Set up Gradle', 'Build APK', 'Sign APK', 'Upload APK'];

/** Speaks the few GitHub endpoints the engine uses, with the run state set by the test. */
export class FakeGitHub {
  server: Server;
  url = '';
  dispatched: { build_id: string; config: string }[] = [];
  calls: string[] = [];
  token = 'test-token';
  runVisible = true;
  doneSteps = 0;
  conclusion: 'success' | 'failure' | null = null;
  failStep = 'Build APK';
  corrupt = false;
  signing = 'temporary';
  apk = Buffer.from('PK fake apk bytes');

  constructor() {
    this.server = createServer((req, res) => void this.handle(req).then(([status, body]) => {
      res.statusCode = status;
      res.end(body);
    }));
  }

  async listen() {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  reset() {
    Object.assign(this, { dispatched: [], calls: [], runVisible: true, doneSteps: 0, conclusion: null, corrupt: false, signing: 'temporary' });
  }

  private async handle(req: IncomingMessage): Promise<[number, string | Uint8Array]> {
    if (req.headers.authorization !== `Bearer ${this.token}`) return [401, '{}'];
    const path = req.url!.replace('/repos/me/repo./actions', '').split('?')[0];
    this.calls.push(`${req.method} ${path}`);
    const json = (v: unknown): [number, string] => [200, JSON.stringify(v)];
    const id = this.dispatched.length;
    const run = {
      id, display_title: `build ${this.dispatched.at(-1)?.build_id}`, run_started_at: new Date().toISOString(),
      status: this.conclusion ? 'completed' : 'in_progress', conclusion: this.conclusion,
    };
    if (path === '/workflows/build-apk.yml') return json({ state: 'active' });
    if (path === '/workflows/build-apk.yml/dispatches') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const parsed = JSON.parse(body);
      if (parsed.ref !== 'main') return [422, '{}'];
      this.dispatched.push(parsed.inputs);
      return [204, ''];
    }
    if (path === '/workflows/build-apk.yml/runs') return json({ workflow_runs: this.runVisible && id ? [run] : [] });
    if (/^\/runs\/\d+$/.test(path)) return json(run);
    if (/^\/runs\/\d+\/jobs$/.test(path)) {
      const steps = STEP_NAMES.map((name, i) => {
        if (this.conclusion === 'failure') {
          const at = STEP_NAMES.indexOf(this.failStep);
          return { name, status: 'completed', conclusion: i < at ? 'success' : i === at ? 'failure' : 'skipped' };
        }
        const done = this.conclusion === 'success' || i < this.doneSteps;
        return { name, status: done ? 'completed' : 'pending', conclusion: done ? 'success' : null };
      });
      return json({ jobs: [{ id: 7, steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, ...steps] }] });
    }
    if (path === '/jobs/7/logs') return [200, '2026-01-01T00:00:00.000Z > Task :app\n2026-01-01T00:00:01.000Z ##[error]boom\n'];
    if (/^\/runs\/\d+\/artifacts$/.test(path)) {
      return json({ artifacts: [{ id: 99, name: 'apk', expired: false, expires_at: new Date(Date.now() + 864e5).toISOString() }] });
    }
    if (path === '/artifacts/99/zip') {
      const sha256 = this.corrupt ? 'x' : createHash('sha256').update(this.apk).digest('hex');
      return [200, zipSync({ 'app.apk': this.apk, 'result.json': Buffer.from(JSON.stringify({ sha256, signing: this.signing })) })];
    }
    if (req.method === 'DELETE' || path.endsWith('/cancel')) return [204, ''];
    return [404, '{}'];
  }
}
