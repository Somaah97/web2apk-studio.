import { CirclePlus } from 'lucide-react';
import { Link } from 'react-router';
import { BuildWithApp, isActive, ProjectWithBuild, Stats, useData } from '../api';
import { BuildList } from '../ui/BuildList';
import { buttonClass, Card, Empty, Loading } from '../ui/kit';
import { ProjectCard } from './Projects';

export function Dashboard() {
  const stats = useData<Stats>('/stats', (s) => s.running > 0);
  const projects = useData<ProjectWithBuild[]>('/projects', (list) => list.some((p) => p.latestBuild && isActive(p.latestBuild.status)));
  const builds = useData<BuildWithApp[]>('/builds', (list) => list.some((b) => isActive(b.status)));
  const first = [stats, projects, builds].find((d) => !d.data);
  if (first) return <Loading error={first.error} retry={() => [stats, projects, builds].forEach((d) => void d.reload())} />;

  const s = stats.data!;
  const numbers: [string, number, string][] = [
    ['المشاريع', s.projects, ''],
    ['تطبيقات جاهزة', s.apps, ''],
    ['بناء ناجح', s.succeeded, 'text-ok'],
    ['بناء فاشل', s.failed, s.failed ? 'text-bad' : ''],
    ['بناء جاري', s.running, s.running ? 'text-busy' : ''],
  ];
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1>الرئيسية</h1>
        <Link to="/new" className={buttonClass()}><CirclePlus className="size-5" aria-hidden /> إنشاء تطبيق جديد</Link>
      </div>
      <Card className="!p-0">
        <dl className="grid grid-cols-2 sm:grid-cols-5">
          {numbers.map(([label, value, color], i) => (
            <div key={label} className={`flex flex-col-reverse p-4 sm:p-5 ${i === 0 ? 'max-sm:col-span-2' : ''}`}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className={`text-3xl font-bold tabular-nums ${color}`}>{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
      {projects.data!.length === 0 ? (
        <Empty title="ما عندك تطبيقات للحين">
          <p className="max-w-sm text-muted">كل اللي تحتاجه رابط موقعك واسم للتطبيق، والباقي علينا.</p>
          <Link to="/new" className={buttonClass()}>ابدأ أول تطبيق</Link>
        </Empty>
      ) : (
        <>
          <section className="space-y-3">
            <h2>آخر المشاريع</h2>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {projects.data!.slice(0, 3).map((p) => <ProjectCard key={p.id} project={p} />)}
            </div>
          </section>
          {builds.data!.length > 0 && (
            <section className="space-y-3">
              <h2>آخر عمليات البناء</h2>
              <Card className="!p-2"><BuildList builds={builds.data!.slice(0, 5)} /></Card>
            </section>
          )}
        </>
      )}
    </div>
  );
}
