import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { AppConfig, CONFIG } from '../config';
import { BuildConfig, BuildEngine, EngineError, EngineState } from './engine';

const WORKFLOW = 'build-apk.yml';
const MAX_INPUTS = 65_000;

// Step names from .github/workflows/build-apk.yml, in order.
const STEPS: Record<string, { status: 'preparing' | 'building' | 'signing'; reason: string }> = {
  Checkout: { status: 'preparing', reason: 'تعذّر تجهيز ملفات البناء. حاول مرة أخرى.' },
  'Prepare project': { status: 'preparing', reason: 'بيانات التطبيق فيها قيمة غير مقبولة. راجع البيانات ثم أعد البناء.' },
  'Set up Java': { status: 'preparing', reason: 'تعذّر تجهيز أدوات البناء. غالبًا مشكلة مؤقتة، حاول مرة أخرى.' },
  'Set up Gradle': { status: 'preparing', reason: 'تعذّر تجهيز أدوات البناء. غالبًا مشكلة مؤقتة، حاول مرة أخرى.' },
  'Build APK': { status: 'building', reason: 'فشل تجميع التطبيق. التفاصيل موجودة في سجل البناء.' },
  'Sign APK': { status: 'signing', reason: 'فشل توقيع التطبيق. تأكد من قيمة SIGNING_PASSWORD في GitHub.' },
  'Upload APK': { status: 'signing', reason: 'تم بناء التطبيق لكن تعذّر حفظ الملف. قد تكون مساحة GitHub ممتلئة.' },
};
const STEP_COUNT = Object.keys(STEPS).length;

interface Run { id: number; display_title: string; status: string; conclusion: string | null; run_started_at: string }
interface Job { id: number; steps?: { name: string; status: string; conclusion: string | null }[] }
interface Artifact { id: number; name: string; expired: boolean; expires_at: string }

@Injectable()
export class GitHubActionsEngine extends BuildEngine {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {
    super();
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const { apiUrl, repo, token } = this.config.github;
    if (!token || !repo) throw new EngineError('محرك البناء غير مربوط بعد. أضف GITHUB_TOKEN من صفحة الإعدادات.');
    let res: Response;
    try {
      res = await fetch(`${apiUrl}/repos/${repo}${path}`, {
        ...init,
        signal: AbortSignal.timeout(30_000),
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'web2apk-studio',
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
      });
    } catch {
      throw new EngineError('تعذّر الاتصال بـ GitHub. حاول بعد قليل.');
    }
    if (res.ok) return res;
    if (res.status === 401) throw new EngineError('مفتاح GitHub غير صالح أو منتهي. أنشئ مفتاحًا جديدًا.');
    if (res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0') {
      throw new EngineError('وصلنا حد استخدام GitHub المؤقت. حاول بعد قليل.');
    }
    if (res.status === 403) throw new EngineError('مفتاح GitHub ما عنده صلاحية تشغيل البناء (Actions: Read and write).');
    if (res.status === 404) throw new EngineError('المستودع أو ملف البناء غير موجود، أو المفتاح ما يوصل له.');
    throw new EngineError(`رد GitHub بخطأ (${res.status}). حاول مرة أخرى.`);
  }

  private async json<T>(path: string): Promise<T> {
    return (await this.call(path)).json() as Promise<T>;
  }

  async health() {
    try {
      const workflow = await this.json<{ state: string }>(`/actions/workflows/${WORKFLOW}`);
      return workflow.state === 'active'
        ? { ready: true, message: 'محرك البناء جاهز' }
        : { ready: false, message: 'ملف البناء معطّل في GitHub. فعّله من تبويب Actions.' };
    } catch (error) {
      if (error instanceof EngineError) return { ready: false, message: error.message };
      throw error;
    }
  }

  async start(buildId: string, config: BuildConfig) {
    const inputs = { build_id: buildId, config: Buffer.from(JSON.stringify(config)).toString('base64') };
    if (JSON.stringify(inputs).length > MAX_INPUTS) throw new EngineError('بيانات التطبيق كبيرة. جرب أيقونة أبسط.');
    await this.call(`/actions/workflows/${WORKFLOW}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: this.config.github.branch, inputs }),
    });
  }

  async locate(buildId: string) {
    const { workflow_runs } = await this.json<{ workflow_runs: Run[] }>(
      `/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=50`);
    const run = workflow_runs.find((r) => r.display_title === `build ${buildId}`);
    return run ? String(run.id) : null;
  }

  async state(externalId: string): Promise<EngineState> {
    const run = await this.json<Run>(`/actions/runs/${externalId}`);
    const { jobs } = await this.json<{ jobs: Job[] }>(`/actions/runs/${externalId}/jobs`);
    const steps = (jobs[0]?.steps ?? []).filter((s) => s.name in STEPS);
    const startedAt = run.run_started_at ? new Date(run.run_started_at) : undefined;

    if (run.status === 'completed') {
      if (run.conclusion === 'success') {
        return { status: 'succeeded', progress: 100, startedAt, result: await this.result(externalId) };
      }
      const failed = steps.find((s) => s.conclusion && !['success', 'skipped'].includes(s.conclusion));
      const reason =
        run.conclusion === 'cancelled'
          ? 'تم إيقاف عملية البناء قبل اكتمالها.'
          : (failed && STEPS[failed.name].reason) ||
            'توقف البناء قبل ما يبدأ. تأكد أن GitHub Actions مفعّل وأن الحصة المجانية ما خلصت.';
      return { status: 'failed', progress: null, startedAt, failure: { reason, log: await this.log(jobs[0]?.id) } };
    }

    if (!steps.length || run.status !== 'in_progress') return { status: 'queued', progress: null };
    const done = steps.filter((s) => s.status === 'completed').length;
    const current = steps.find((s) => s.status !== 'completed');
    return {
      status: current ? STEPS[current.name].status : 'signing',
      progress: Math.round((done / STEP_COUNT) * 100),
      startedAt,
    };
  }

  private async log(jobId?: number): Promise<string | null> {
    if (!jobId) return null;
    try {
      const text = await (await this.call(`/actions/jobs/${jobId}/logs`)).text();
      // GitHub already masks secrets. Drop timestamps and keep the part that explains the failure.
      const lines = text.replace(/^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '').replace(/\u0000/g, '').split('\n');
      const error = lines.findIndex((l) => l.startsWith('##[error]'));
      const end = error < 0 ? lines.length : error + 5;
      return lines.slice(Math.max(0, end - 200), end).join('\n').slice(-40_000);
    } catch {
      return null;
    }
  }

  private async open(artifactId: string) {
    const zip = new Uint8Array(await (await this.call(`/actions/artifacts/${artifactId}/zip`)).arrayBuffer());
    const files = unzipSync(zip, { filter: (f) => ['app.apk', 'result.json'].includes(f.name) && f.originalSize < 100_000_000 });
    const apk = files['app.apk'];
    const info = files['result.json'] && JSON.parse(Buffer.from(files['result.json']).toString('utf8'));
    // Never report success unless a real, intact APK came back.
    if (!apk || !info || createHash('sha256').update(apk).digest('hex') !== info.sha256) {
      throw new EngineError('ملف APK الناتج غير مكتمل. أعد البناء.');
    }
    return { apk: Buffer.from(apk), info: info as { sha256: string; signing: 'permanent' | 'temporary' } };
  }

  private async result(runId: string): Promise<NonNullable<EngineState['result']>> {
    const { artifacts } = await this.json<{ artifacts: Artifact[] }>(`/actions/runs/${runId}/artifacts`);
    const artifact = artifacts.find((a) => a.name === 'apk' && !a.expired);
    if (!artifact) throw new EngineError('اكتمل البناء لكن ملف APK غير موجود. أعد البناء.');
    const { apk, info } = await this.open(String(artifact.id));
    return {
      apkPath: String(artifact.id),
      size: apk.length,
      sha256: info.sha256,
      signing: info.signing === 'permanent' ? 'permanent' : 'temporary',
      expiresAt: new Date(artifact.expires_at),
    };
  }

  async readApk(apkPath: string) {
    return (await this.open(apkPath)).apk;
  }

  async discard(externalId: string | null, apkPath: string | null) {
    if (apkPath) await this.call(`/actions/artifacts/${apkPath}`, { method: 'DELETE' });
    else if (externalId) await this.call(`/actions/runs/${externalId}/cancel`, { method: 'POST' });
  }
}
