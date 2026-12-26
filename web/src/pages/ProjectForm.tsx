import { FileArchive, Globe, ImageUp, Link2, Trash2 } from 'lucide-react';
import { ChangeEvent, FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError, Orientation, ProjectWithBuilds, SiteCheck, uploadSite, useData, formatSize } from '../api';
import { AppIcon, Button, Card, Loading, Notice } from '../ui/kit';
import { drawGlyph, IconPicker } from '../ui/IconPicker';
import { PhonePreview } from '../ui/PhonePreview';

const input = 'min-h-11 w-full rounded-xl border bg-page px-3';

function Field({ label, hint, error, id, children }: { label: string; hint?: string; error?: string; id: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">{label}</label>
      {children}
      {error ? <p id={`${id}-note`} role="alert" className="mt-1 text-sm font-medium text-bad">{error}</p>
        : hint && <p id={`${id}-note`} className="mt-1 text-sm text-muted">{hint}</p>}
    </div>
  );
}

export function EditProject() {
  const { id } = useParams();
  const { data, error, reload } = useData<ProjectWithBuilds>(`/projects/${id}`);
  return data ? <ProjectForm project={data} /> : <Loading error={error} retry={reload} />;
}

export function ProjectForm({ project }: { project?: ProjectWithBuilds }) {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    source: (project && !project.websiteUrl ? 'files' : 'url') as 'url' | 'files',
    websiteUrl: project?.websiteUrl ?? '',
    appName: project?.appName ?? '',
    packageId: project?.packageId ?? '',
    primaryColor: project?.primaryColor ?? '#0B5C73',
    splashColor: project?.splashColor ?? '#FFFFFF',
    splashText: project?.splashText ?? '',
    darkMode: project?.darkMode ?? false,
    allowCamera: project?.allowCamera ?? false,
    allowLocation: project?.allowLocation ?? false,
    appLock: project?.appLock ?? false,
    shareButton: project?.shareButton ?? false,
    tapVibration: project?.tapVibration ?? false,
    orientation: project?.orientation ?? ('auto' as Orientation),
  });
  // undefined: keep what is saved. null: use the default icon.
  const [icon, setIcon] = useState<string | null | undefined>(undefined);
  const [checked, setChecked] = useState<(SiteCheck & { input: string }) | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const [glyph, setGlyph] = useState<string | null>(null);
  // Redrawn when the app color changes, so the glyph always stands out from it.
  useEffect(() => {
    if (!glyph) return;
    let current = true;
    void drawGlyph(glyph, form.primaryColor).then((image) => current && setIcon(image));
    return () => {
      current = false;
    };
  }, [glyph, form.primaryColor]);
  const [upload, setUpload] = useState<{ id?: string; fileCount: number; size: number } | null>(project?.site ?? null);
  const [uploading, setUploading] = useState(false);
  const siteInput = useRef<HTMLInputElement>(null);
  const files = form.source === 'files';
  const fileInput = useRef<HTMLInputElement>(null);

  const shownIcon = icon === undefined ? (project?.iconUrl ?? null) : icon;
  const site = checked?.input === form.websiteUrl ? checked : null;
  const fieldError = (name: string) => (error?.field === name ? error.message : undefined);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (error?.field === key) setError(null);
  };
  const props = (name: string) => ({
    id: name,
    'aria-invalid': !!fieldError(name),
    'aria-describedby': `${name}-note`,
    className: `${input} ${fieldError(name) ? 'border-bad' : 'border-line'}`,
  });

  const check = async () => {
    let url = form.websiteUrl.trim();
    if (url && !/^[a-z]+:/i.test(url)) url = `https://${url}`;
    set('websiteUrl', url);
    setChecking(true);
    setError(null);
    try {
      const result = await api<SiteCheck>('/check-url', 'POST', { url });
      setChecked({ ...result, input: url });
      if (result.title) setForm((f) => (f.appName ? f : { ...f, appName: [...result.title!].slice(0, 30).join('').trim() }));
    } catch (e) {
      setError({ message: (e as Error).message, field: 'websiteUrl' });
    } finally {
      setChecking(false);
    }
  };

  const pickSite = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) return setError({ field: 'site', message: 'حجم الملف لازم يكون أقل من 8 ميجابايت' });
    setUploading(true);
    setError(null);
    try {
      setUpload(await uploadSite(file));
    } catch (err) {
      setError({ field: 'site', message: (err as Error).message });
    }
    setUploading(false);
  };

  const pickIcon = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      return setError({ field: 'icon', message: 'الأيقونة لازم تكون صورة PNG أو JPG أو WebP' });
    }
    if (file.size > 2 * 1024 * 1024) return setError({ field: 'icon', message: 'حجم الأيقونة لازم يكون أقل من 2 ميجابايت' });
    const reader = new FileReader();
    reader.onload = () => {
      setGlyph(null);
      setIcon(reader.result as string);
      setError(null);
    };
    reader.readAsDataURL(file);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = await api<ProjectWithBuilds>(project ? `/projects/${project.id}` : '/projects', project ? 'PUT' : 'POST', {
        ...form, icon, siteId: files ? upload?.id : undefined, shareButton: form.shareButton && !files,
      });
      navigate(`/projects/${saved.id}`);
    } catch (err) {
      const { message, field } = err as ApiError;
      setError({ message, field });
      setSaving(false);
      if (field) document.getElementById(field)?.focus();
    }
  };

  const colorField = (key: 'primaryColor' | 'splashColor', label: string) => (
    <Field id={key} label={label} error={fieldError(key)}>
      <div className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-page px-3">
        <input id={key} type="color" value={form[key]} onChange={(e) => set(key, e.target.value.toUpperCase())}
          className="h-8 w-12 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
        <bdi className="text-muted">{form[key]}</bdi>
      </div>
    </Field>
  );

  const toggle = (key: 'darkMode' | 'shareButton' | 'tapVibration' | 'appLock' | 'allowCamera' | 'allowLocation', label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" className="mt-1.5 size-5 shrink-0 accent-brand" checked={form[key]} onChange={(e) => set(key, e.target.checked)} />
      <span>
        <span className="font-semibold">{label}</span>
        <span className="block text-sm text-muted">{hint}</span>
      </span>
    </label>
  );

  return (
    <form onSubmit={submit} noValidate>
      <h1 className="mb-6">{project ? 'تعديل بيانات التطبيق' : 'إنشاء تطبيق جديد'}</h1>
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <Card className="space-y-5">
            <h2>الموقع والتطبيق</h2>
            <fieldset>
              <legend className="mb-1 font-semibold">محتوى التطبيق</legend>
              <div className="grid grid-cols-2 gap-2">
                {([['url', 'رابط موقع', Globe], ['files', 'ملف HTML بدون نت', FileArchive]] as const).map(([value, label, Icon]) => (
                  <label key={value} className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line px-2 text-center font-medium has-checked:border-brand has-checked:bg-brand-soft has-checked:text-brand has-focus-visible:outline-2 has-focus-visible:outline-brand">
                    <input type="radio" name="source" className="sr-only" checked={form.source === value} onChange={() => { set('source', value); setError(null); }} />
                    <Icon className="size-5 shrink-0" aria-hidden /> {label}
                  </label>
                ))}
              </div>
            </fieldset>
            {files && (
              <div>
                <input ref={siteInput} type="file" accept=".html,.htm,.zip,text/html,application/zip" className="hidden" onChange={pickSite} aria-label="ملف التطبيق" />
                <Button id="site" variant="plain" busy={uploading} onClick={() => siteInput.current?.click()}>
                  {!uploading && <FileArchive className="size-5" aria-hidden />} {upload ? 'تغيير الملف' : 'رفع ملف HTML أو ZIP'}
                </Button>
                {upload && !uploading && (
                  <div className="mt-3"><Notice tone="ok">الملف جاهز: {upload.fileCount === 1 ? 'ملف واحد' : `${upload.fileCount} ملفات`}، {formatSize(upload.size)}</Notice></div>
                )}
                <p role={fieldError('site') ? 'alert' : undefined} className={`mt-2 text-sm ${fieldError('site') ? 'font-medium text-bad' : 'text-muted'}`}>
                  {fieldError('site') ?? 'صفحة HTML واحدة، أو ملف ZIP فيه index.html مع الصور والملفات. الحد 8 ميجابايت.'}
                </p>
              </div>
            )}
            {!files && <Field id="websiteUrl" label="رابط الموقع" error={fieldError('websiteUrl')} hint={'لازم يبدأ بـ \u2066https://\u2069'}>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input {...props('websiteUrl')} type="url" inputMode="url" dir="ltr" placeholder="https://example.com" autoComplete="url"
                  value={form.websiteUrl} onChange={(e) => set('websiteUrl', e.target.value)} />
                <Button variant="plain" busy={checking} onClick={check} disabled={!form.websiteUrl.trim()} className="shrink-0">
                  {!checking && <Link2 className="size-5" aria-hidden />} فحص الرابط
                </Button>
              </div>
            </Field>}
            {!files && site && <Notice tone={site.warning ? 'busy' : 'ok'}>{site.warning ?? 'الموقع شغال وجاهز للتحويل.'}</Notice>}
            <Field id="appName" label="اسم التطبيق" error={fieldError('appName')} hint="يظهر تحت الأيقونة في الجوال، والأفضل يكون قصير">
              <input {...props('appName')} maxLength={30} value={form.appName} onChange={(e) => set('appName', e.target.value)} />
            </Field>
            <div>
              <p className="mb-1 font-semibold" id="icon-label">أيقونة التطبيق</p>
              <div className="flex flex-wrap items-center gap-3">
                <AppIcon src={shownIcon} color={form.primaryColor} size={64} />
                <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={pickIcon} aria-labelledby="icon-label" />
                <Button id="icon" variant="plain" onClick={() => fileInput.current?.click()}>
                  <ImageUp className="size-5" aria-hidden /> رفع صورة
                </Button>
                {shownIcon && (
                  <Button variant="plain" onClick={() => { setGlyph(null); setIcon(null); }}>
                    <Trash2 className="size-5" aria-hidden /> الأيقونة الافتراضية
                  </Button>
                )}
              </div>
              <p role={fieldError('icon') ? 'alert' : undefined} className={`mt-2 text-sm ${fieldError('icon') ? 'font-medium text-bad' : 'text-muted'}`}>
                {fieldError('icon') ?? 'صورة مربعة PNG أو JPG أو WebP، أقل من 2 ميجابايت'}
              </p>
              <p className="mt-4 mb-2 font-semibold">أو اختر أيقونة جاهزة</p>
              <IconPicker color={form.primaryColor} value={glyph} onPick={(name) => { setGlyph(name); setError(null); }} />
            </div>
          </Card>

          <Card className="space-y-5">
            <h2>الشكل</h2>
            <div className="grid gap-5 sm:grid-cols-2">
              {colorField('primaryColor', 'لون التطبيق')}
              {colorField('splashColor', 'لون شاشة البداية')}
            </div>
            <Field id="splashText" label="نص شاشة البداية" error={fieldError('splashText')} hint="إذا تركته فاضي يظهر اسم التطبيق">
              <input {...props('splashText')} maxLength={60} value={form.splashText} onChange={(e) => set('splashText', e.target.value)} />
            </Field>
            <fieldset>
              <legend className="mb-1 font-semibold">اتجاه العرض</legend>
              <div className="grid grid-cols-3 gap-2">
                {([['auto', 'تلقائي'], ['portrait', 'عمودي'], ['landscape', 'أفقي']] as [Orientation, string][]).map(([value, label]) => (
                  <label key={value} className="grid min-h-11 cursor-pointer place-items-center rounded-xl border border-line px-2 font-medium has-checked:border-brand has-checked:bg-brand-soft has-checked:text-brand has-focus-visible:outline-2 has-focus-visible:outline-brand">
                    <input type="radio" name="orientation" className="sr-only" checked={form.orientation === value} onChange={() => set('orientation', value)} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            {toggle('darkMode', 'الوضع الداكن', 'يتبع إعداد الجوال، ويشتغل فقط إذا كان موقعك نفسه يدعم الوضع الداكن.')}
          </Card>

          <Card className="space-y-5">
            <h2>مميزات التطبيق</h2>
            {toggle('appLock', 'قفل بالبصمة أو الرمز', 'يطلب بصمة الجوال أو رمز قفل الشاشة عند الفتح، وبعد 30 ثانية من الخروج. يحتاج جوالًا عليه قفل شاشة.')}
            {!files && toggle('shareButton', 'زر مشاركة', 'زر صغير فوق الصفحة يرسل رابط الصفحة المفتوحة لواتساب وغيره.')}
            {toggle('tapVibration', 'اهتزاز عند الضغط', 'اهتزاز خفيف عند الضغط على الأزرار والروابط.')}
            {toggle('allowCamera', 'الكاميرا', 'للتصوير ومسح الباركود إذا كان موقعك يستخدمها. الصوت غير مشمول.')}
            {toggle('allowLocation', 'الموقع الجغرافي', 'للخرائط والتوصيل. الجوال يسأل المستخدم قبل ما يشارك موقعه.')}
          </Card>

          <Card>
            <Field id="packageId" label="معرّف الحزمة (Package ID)" error={fieldError('packageId')}
              hint={project
                ? 'إذا غيّرته، يعتبره الجوال تطبيقًا جديدًا وما يحدّث النسخة المثبتة.'
                : 'هوية التطبيق في أندرويد. اتركه فاضي ونولّد لك واحد فريد.'}>
              <input {...props('packageId')} dir="ltr" placeholder="com.mystore.app" autoCapitalize="none" spellCheck={false}
                value={form.packageId} onChange={(e) => set('packageId', e.target.value)} />
            </Field>
          </Card>

        </div>
        <Card className="xl:sticky xl:top-10 xl:row-span-2">
          <PhonePreview {...form} icon={shownIcon} offline={files} site={site && { url: site.finalUrl, framable: site.framable }} />
        </Card>
        <div className="space-y-4">
          {error && !error.field && <Notice tone="bad">{error.message}</Notice>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" busy={saving}>{project ? 'حفظ التعديلات' : 'حفظ المشروع'}</Button>
            <Button variant="plain" onClick={() => navigate(-1)}>إلغاء</Button>
          </div>
        </div>
      </div>
    </form>
  );
}
