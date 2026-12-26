import { useParams, Link } from 'react-router';
import { BuildWithApp, formatDate, formatSize, isActive, useData } from '../api';
import { BuildList } from '../ui/BuildList';
import { BuildProgress, Card, DownloadLink, Empty, Loading, Notice, StatusBadge } from '../ui/kit';
import { SigningNote } from './ProjectDetails';

export function Builds() {
  const { data, error, reload } = useData<BuildWithApp[]>('/builds', (list) => list.some((b) => isActive(b.status)));
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="space-y-6">
      <h1>سجل عمليات البناء</h1>
      {data.length ? <Card className="!p-2"><BuildList builds={data} /></Card> : <Empty title="ما فيه عمليات بناء للحين" />}
    </div>
  );
}

export function BuildDetails() {
  const { id } = useParams();
  const { data: b, error, reload } = useData<BuildWithApp & { log: string | null }>(`/builds/${id}`, (d) => isActive(d.status));
  if (!b) return <Loading error={error} retry={reload} />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>{b.appName} <bdi className="text-muted">{b.versionName}</bdi></h1>
          <Link to={`/projects/${b.projectId}`} className="text-brand underline">فتح المشروع</Link>
        </div>
        <StatusBadge status={b.status} />
      </div>
      <Card className="space-y-4">
        <BuildProgress build={b} />
        {b.errorMessage && <Notice tone="bad">{b.errorMessage}</Notice>}
        <p className="text-muted">
          بدأ الطلب: {formatDate(b.createdAt)}
          {b.completedAt && <><br />انتهى: {formatDate(b.completedAt)}</>}
        </p>
        {b.apkSize && b.apkSha256 && (
          <p>
            الحجم: {formatSize(b.apkSize)}
            <span className="block text-sm break-all text-muted">بصمة الملف (SHA-256): <bdi>{b.apkSha256}</bdi></span>
          </p>
        )}
        <SigningNote build={b} />
        {b.downloadable ? <DownloadLink build={b} /> : b.status === 'succeeded' && <Notice tone="busy">انتهت مدة حفظ الملف. أعد البناء من صفحة المشروع.</Notice>}
      </Card>
      {b.log && (
        <Card>
          <h2 className="mb-3">السجل التقني</h2>
          <pre dir="ltr" tabIndex={0} className="max-h-[32rem] overflow-auto rounded-xl bg-[#0c171b] p-4 text-left text-xs leading-relaxed text-[#d5e2e6]">{b.log}</pre>
        </Card>
      )}
    </div>
  );
}
