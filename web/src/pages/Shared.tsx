import { Download } from 'lucide-react';
import { formatSize, useData } from '../api';
import { AppIcon, buttonClass, Card, Loading, Notice } from '../ui/kit';

interface SharedApp { appName: string; primaryColor: string; iconUrl: string | null; versionName: string | null; apkSize: number | null }

export function Shared({ token }: { token: string }) {
  const { data: app, error, reload } = useData<SharedApp>(`/shared/${encodeURIComponent(token)}`);
  if (!app) return <main className="px-4"><Loading error={error} retry={reload} /></main>;
  const iphone = /iPhone|iPad/.test(navigator.userAgent);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-10">
      <Card className="flex flex-col items-center gap-4 text-center">
        <AppIcon src={app.iconUrl} color={app.primaryColor} size={96} />
        <h1 className="max-w-full break-words">{app.appName}</h1>
        {app.versionName ? (
          <>
            <p className="text-muted">الإصدار <bdi>{app.versionName}</bdi>{app.apkSize ? ` · ${formatSize(app.apkSize)}` : ''}</p>
            {iphone && <Notice tone="busy">هذا التطبيق لأجهزة أندرويد وما يشتغل على الآيفون.</Notice>}
            <a className={`${buttonClass()} w-full`} href={`/api/shared/${token}/apk`} download><Download className="size-5" aria-hidden /> تنزيل التطبيق</a>
            <p className="text-sm text-muted">بعد التنزيل افتح الملف ووافق على التثبيت من هذا المصدر. ثبّته فقط إذا كنت تعرف الشخص اللي أرسل لك الرابط.</p>
          </>
        ) : (
          <Notice tone="busy">ما فيه نسخة جاهزة للتنزيل حاليًا. اطلب من صاحب التطبيق نسخة جديدة.</Notice>
        )}
      </Card>
    </main>
  );
}
