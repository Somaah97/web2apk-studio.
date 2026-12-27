import { X } from 'lucide-react';
import { FormEvent, ReactNode, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError, Live, ProjectWithBuilds, useData } from '../api';
import { Button, Card, Loading, Notice, readableOn } from '../ui/kit';

export function LiveSettings() {
  const { id } = useParams();
  const project = useData<ProjectWithBuilds>(`/projects/${id}`);
  const live = useData<Live>(`/projects/${id}/live`);
  if (!project.data || !live.data) {
    return <Loading error={project.error ?? live.error} retry={() => { void project.reload(); void live.reload(); }} />;
  }
  return <Form project={project.data} initial={live.data} />;
}

function Form({ project, initial }: { project: ProjectWithBuilds; initial: Live }) {
  const [live, setLive] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const change = (next: Partial<Live>) => {
    setLive((l) => ({ ...l, ...next }));
    setSaved(false);
    setError(null);
  };
  const banner = (next: Partial<Live['banner']>) => change({ banner: { ...live.banner, ...next } });
  const update = (next: Partial<Live['update']>) => change({ update: { ...live.update, ...next } });
  const message = (next: Partial<Live['message']>) => change({ message: { ...live.message, ...next } });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      setLive(await api<Live>(`/projects/${project.id}/live`, 'PUT', live));
      setSaved(true);
    } catch (err) {
      const { message: text, field } = err as ApiError;
      setError({ message: text, field });
      if (field) document.getElementById(field)?.focus();
    }
    setBusy(false);
  };

  const field = (id: string, label: string, value: string, onChange: (v: string) => void, options: { hint?: string; url?: boolean; max?: number; area?: boolean } = {}) => {
    const bad = error?.field === id;
    const common = {
      id, value, maxLength: options.max, 'aria-invalid': bad, 'aria-describedby': `${id}-note`,
      onChange: (e: { target: { value: string } }) => onChange(e.target.value),
      className: `min-h-11 w-full rounded-xl border bg-page px-3 ${bad ? 'border-bad' : 'border-line'}`,
    };
    return (
      <div>
        <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
        {options.area ? <textarea {...common} rows={3} className={`${common.className} py-2`} />
          : <input {...common} {...(options.url ? { type: 'url', inputMode: 'url' as const, dir: 'ltr', placeholder: 'https://' } : {})} />}
        <p id={`${id}-note`} role={bad ? 'alert' : undefined} className={`mt-1 text-sm ${bad ? 'font-medium text-bad' : 'text-muted'}`}>{bad ? error!.message : options.hint}</p>
      </div>
    );
  };
  const section = (title: string, on: boolean, toggle: (on: boolean) => void, children: ReactNode) => (
    <Card className="space-y-4">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <h2>{title}</h2>
        <input type="checkbox" className="size-6 accent-brand" checked={on} onChange={(e) => toggle(e.target.checked)} />
      </label>
      {on && children}
    </Card>
  );

  return (
    <form onSubmit={submit} noValidate className="max-w-3xl space-y-6">
      <div>
        <h1>التحديث عن بُعد</h1>
        <Link to={`/projects/${project.id}`} className="text-brand underline">{project.appName}</Link>
      </div>
      <Notice tone="busy">يوصل التحديث للجوال عند فتح التطبيق. النسخ المبنية قبل هذه الميزة تحتاج إعادة بناء وتثبيت مرة واحدة.</Notice>

      {section('وصول الإصدارات الجديدة للمستخدمين', live.update.on, (on) => update({ on }), (
        <>
          <p className="text-muted">
            كل ما بنيت إصدارًا جديدًا، يطلع للمستخدم داخل التطبيق «فيه إصدار جديد» مع زر تحديث. أول مرة يطلب الجوال السماح بالتثبيت من التطبيق.
          </p>
          {field('notes', 'وش الجديد (اختياري)', live.update.notes, (notes) => update({ notes }), { max: 300, area: true, hint: 'يظهر للمستخدم في نافذة التحديث' })}
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="mt-1.5 size-5 shrink-0 accent-brand" checked={live.update.required} onChange={(e) => update({ required: e.target.checked })} />
            <span>
              <span className="font-semibold">تحديث إجباري</span>
              <span className="block text-sm text-muted">يخفي زر «لاحقًا»، وما يقدر المستخدم يكمل بدون تحديث. استخدمه للضرورة فقط.</span>
            </span>
          </label>
        </>
      ))}

      <Card>
        {field('url', 'رابط بديل للموقع', live.url, (url) => change({ url }), {
          url: true,
          hint: project.websiteUrl
            ? 'اتركه فاضي لاستخدام الرابط الأصلي. الرابط الجديد يشتغل من الفتحة التالية للتطبيق.'
            : 'اتركه فاضي لاستخدام ملفاتك. إذا حطيت رابطًا، يفتحه التطبيق بدل الملفات ويحتاج إنترنت.',
        })}
      </Card>

      {section('بانر أعلى التطبيق', live.banner.on, (on) => banner({ on }), (
        <>
          {field('bannerText', 'النص', live.banner.text, (text) => banner({ text }), { max: 120 })}
          {field('bannerLink', 'رابط عند الضغط (اختياري)', live.banner.link, (link) => banner({ link }), { url: true })}
          <label className="flex items-center gap-3 font-semibold">
            اللون
            <input type="color" value={live.banner.color} onChange={(e) => banner({ color: e.target.value.toUpperCase() })} className="h-9 w-14 cursor-pointer rounded border-0 bg-transparent" />
          </label>
          <div className="flex items-center gap-2 rounded-lg px-4 py-2.5 font-bold" style={{ background: live.banner.color, color: readableOn(live.banner.color) }}>
            <span className="min-w-0 flex-1 break-words">{live.banner.text || 'نص البانر'}</span> <X className="size-5 shrink-0" aria-hidden />
          </div>
        </>
      ))}

      {section('رسالة عند الفتح', live.message.on, (on) => message({ on }), (
        <>
          <p className="text-sm text-muted">تظهر لكل جوال مرة واحدة. إذا غيّرت نصها تظهر من جديد.</p>
          {field('messageTitle', 'العنوان', live.message.title, (title) => message({ title }), { max: 60 })}
          {field('messageBody', 'النص', live.message.body, (body) => message({ body }), { max: 500, area: true })}
          {field('messageButton', 'نص الزر', live.message.button, (button) => message({ button }), { max: 20, hint: 'إذا تركته فاضي يكون «تمام»' })}
          {field('messageLink', 'رابط الزر (اختياري)', live.message.link, (link) => message({ link }), { url: true })}
        </>
      ))}

      {error && !error.field && <Notice tone="bad">{error.message}</Notice>}
      {saved && <Notice tone="ok">انحفظ. يظهر للمستخدمين عند فتح التطبيق.</Notice>}
      <Button type="submit" busy={busy}>حفظ ونشر</Button>
    </form>
  );
}
