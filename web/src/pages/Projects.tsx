import { CirclePlus } from 'lucide-react';
import { Link } from 'react-router';
import { isActive, ProjectWithBuild, useData } from '../api';
import { AppIcon, buttonClass, Empty, Loading, StatusBadge } from '../ui/kit';

export const ProjectCard = ({ project: p }: { project: ProjectWithBuild }) => (
  <Link to={`/projects/${p.id}`} className="flex flex-col gap-4 rounded-2xl border border-line bg-card p-4 transition hover:border-brand">
    <span className="flex items-center gap-3">
      <AppIcon src={p.iconUrl} color={p.primaryColor} />
      <span className="min-w-0">
        <span className="block truncate font-semibold">{p.appName}</span>
        <bdi className="block truncate text-sm text-muted" dir="ltr">{p.websiteUrl ? new URL(p.websiteUrl).hostname : 'HTML'}</bdi>
      </span>
    </span>
    <span>
      {p.latestBuild ? <StatusBadge status={p.latestBuild.status} /> : <span className="text-sm text-muted">ما انبنى للحين</span>}
    </span>
  </Link>
);

export function Projects() {
  const { data, error, reload } = useData<ProjectWithBuild[]>('/projects', (list) =>
    list.some((p) => p.latestBuild && isActive(p.latestBuild.status)));
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1>مشاريعي</h1>
        <Link to="/new" className={buttonClass()}><CirclePlus className="size-5" aria-hidden /> إنشاء تطبيق</Link>
      </div>
      {data.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{data.map((p) => <ProjectCard key={p.id} project={p} />)}</div>
      ) : (
        <Empty title="ما عندك مشاريع للحين" />
      )}
    </div>
  );
}
