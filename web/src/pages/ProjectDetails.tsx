import { Hammer, Pencil, Radio, RefreshCw, Trash2 } from 'lucide-react';
import { ReactNode, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, Build, formatDate, formatSize, isActive, ProjectWithBuilds, useData } from '../api';
import { AppIcon, BuildProgress, Button, buttonClass, Card, ConfirmDialog, DownloadLink, Loading, Notice, StatusBadge } from '../ui/kit';
import { ShareCard } from '../ui/ShareCard';

const ORIENTATION = { auto: 'تلقائي', portrait: 'عمودي', landscape: 'أفقي' };

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex flex-wrap justify-between gap-x-4 py-2.5">
    <dt className="text-muted">{label}</dt>
    <dd className="min-w-0 font-medium break-all">{children}</dd>
  </div>
);

export const SigningNote = ({ build }: { build: Build }) =>
  build.signing === 'temporary' ? (
    <Notice tone="busy">
      هذه النسخة موقّعة بمفتاح مؤقت. تشتغل عادي، لكن النسخة الجاية ما تتثبت فوقها إلا بعد حذفها من الجوال.{' '}
      <Link to="/help#signing" className="font-semibold underline">فعّل التوقيع الدائم</Link>
    </Notice>
  ) : null;

export function ProjectDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data: p, error, reload } = useData<ProjectWithBuilds>(`/projects/${id}`, (d) => d.builds.some((b) => isActive(b.status)));
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  if (!p) return <Loading error={error} retry={reload} />;

  const latest: Build | undefined = p.builds[0];
  const running = !!latest && isActive(latest.status);
  const ready = p.builds.find((b) => b.downloadable);
  const changed = ready && new Date(p.updatedAt) > new Date(ready.createdAt);

  const build = async () => {
    setStarting(true);
    setProblem('');
    try {
      await api(`/projects/${p.id}/builds`, 'POST');
      await reload();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const remove = async () => {
    setDeleting(true);
    try {
      await api(`/projects/${p.id}`, 'DELETE');
      navigate('/projects');
    } catch (e) {
      setProblem((e as Error).message);
      setDeleting(false);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <AppIcon src={p.iconUrl} color={p.primaryColor} size={72} />
        <div className="min-w-0 flex-1 basis-52">
          <h1 className="break-words">{p.appName}</h1>
          {p.websiteUrl ? (
            <a href={p.websiteUrl} target="_blank" rel="noreferrer" dir="ltr" className="inline-block max-w-full truncate text-brand underline">{p.websiteUrl}</a>
          ) : (
            <p className="text-muted">يشتغل بدون إنترنت، {p.site?.fileCount === 1 ? 'ملف واحد' : `${p.site?.fileCount} ملفات`} ({formatSize(p.site?.size ?? 0)})</p>
          )}
        </div>
        <Link to={`/projects/${p.id}/edit`} className={buttonClass('plain')}><Pencil className="size-5" aria-hidden /> تعديل البيانات</Link>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2>ملف APK</h2>
          {latest && <StatusBadge status={latest.status} />}
        </div>
        {!latest && <p className="text-muted">بيانات التطبيق جاهزة. اضغط الزر ويبدأ البناء في السحابة، وعادةً ياخذ دقائق قليلة.</p>}
        {latest && <BuildProgress build={latest} />}
        {latest?.status === 'failed' && (
          <Notice tone="bad">
            {latest.errorMessage}{' '}
            {latest.hasLog && <Link to={`/builds/${latest.id}`} className="font-semibold underline">سجل البناء</Link>}
          </Notice>
        )}
        {ready && (
          <p>
            الإصدار <bdi>{ready.versionName}</bdi> جاهز{ready.apkSize ? `، الحجم ${formatSize(ready.apkSize)}` : ''}.{' '}
            <span className="text-muted">الملف محفوظ حتى {formatDate(ready.apkExpiresAt!)}.</span>
          </p>
        )}
        {changed && !running && <Notice tone="busy">عدّلت بيانات التطبيق بعد هذا الإصدار. أعد البناء عشان تظهر التعديلات.</Notice>}
        {ready && <SigningNote build={ready} />}
        {problem && <Notice tone="bad">{problem}</Notice>}
        <div className="flex flex-wrap gap-3">
          {ready && <DownloadLink build={ready} />}
          <Button variant={ready ? 'plain' : 'primary'} busy={starting} disabled={running} onClick={build}>
            {!starting && (latest ? <RefreshCw className="size-5" aria-hidden /> : <Hammer className="size-5" aria-hidden />)}
            {latest ? 'إعادة البناء' : 'إنشاء APK'}
          </Button>
        </div>
      </Card>

      <Card className="space-y-3">
        <h2>التحديث عن بُعد</h2>
        <p className="text-muted">تحكم بوصول الإصدارات الجديدة للمستخدمين، وغيّر الرابط أو أظهر بانر أو رسالة في التطبيقات المثبتة.</p>
        {p.liveActive && <Notice tone="ok">فيه تحديث مفعّل حاليًا.</Notice>}
        <Link to={`/projects/${p.id}/live`} className={buttonClass('plain')}><Radio className="size-5" aria-hidden /> فتح التحديث عن بُعد</Link>
      </Card>

      <ShareCard project={p} ready={!!ready} onChange={reload} />

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-2">البيانات</h2>
          <dl className="divide-y divide-line">
            <Row label="معرّف الحزمة"><bdi>{p.packageId}</bdi></Row>
            <Row label="آخر إصدار">{p.lastVersion ? <bdi>1.0.{p.lastVersion}</bdi> : 'لا يوجد'}</Row>
            <Row label="نص شاشة البداية">{p.splashText}</Row>
            <Row label="اتجاه العرض">{ORIENTATION[p.orientation]}</Row>
            <Row label="الوضع الداكن">{p.darkMode ? 'مفعّل' : 'غير مفعّل'}</Row>
            <Row label="المميزات">
              {[p.appLock && 'القفل', p.allowCamera && 'الكاميرا', p.allowLocation && 'الموقع', p.shareButton && 'زر المشاركة', p.tapVibration && 'الاهتزاز'].filter(Boolean).join('، ') || 'لا يوجد'}
            </Row>
            <Row label="تاريخ الإنشاء">{formatDate(p.createdAt)}</Row>
            <Row label="آخر تعديل">{formatDate(p.updatedAt)}</Row>
          </dl>
        </Card>
        <Card>
          <h2 className="mb-2">سجل الإصدارات</h2>
          {p.builds.length === 0 && <p className="text-muted">ما فيه إصدارات للحين.</p>}
          <ul className="divide-y divide-line">
            {p.builds.map((b) => (
              <li key={b.id}>
                <Link to={`/builds/${b.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 hover:bg-sunken">
                  <span><bdi className="font-semibold">{b.versionName}</bdi> <span className="block text-sm text-muted">{formatDate(b.createdAt)}</span></span>
                  <StatusBadge status={b.status} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Button variant="danger" onClick={() => setConfirming(true)}><Trash2 className="size-5" aria-hidden /> حذف المشروع</Button>
      <ConfirmDialog open={confirming} title={`حذف «${p.appName}»؟`} action="نعم، احذف المشروع" busy={deleting} onConfirm={remove} onClose={() => setConfirming(false)}>
        بتنحذف بيانات المشروع وكل إصداراته وملفات APK المحفوظة، وما تقدر ترجعها. التطبيق المثبت على الجوالات ما يتأثر.
      </ConfirmDialog>
    </div>
  );
}
