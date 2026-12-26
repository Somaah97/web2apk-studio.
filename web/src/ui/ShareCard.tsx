import { Copy, QrCode, Share2 } from 'lucide-react';
import { useState } from 'react';
import { encode } from 'uqr';
import { api, ProjectWithBuilds } from '../api';
import { Button, Card, Notice } from './kit';

function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 2 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="رمز QR لرابط التنزيل" className="w-44 rounded-xl bg-white" shapeRendering="crispEdges">
      <path d={path} fill="#000" />
    </svg>
  );
}

export function ShareCard({ project, ready, onChange }: { project: ProjectWithBuilds; ready: boolean; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const link = project.shareToken && `${location.origin}/s/${project.shareToken}`;

  const change = async (method: 'POST' | 'DELETE') => {
    setBusy(true);
    setMessage(null);
    try {
      await api(`/projects/${project.id}/share`, method);
      await onChange();
    } catch (e) {
      setMessage({ tone: 'bad', text: (e as Error).message });
    }
    setBusy(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link!);
      setMessage({ tone: 'ok', text: 'انتسخ الرابط' });
    } catch {
      setMessage({ tone: 'bad', text: 'ما قدرنا ننسخ. اضغط مطوّلًا على الرابط وانسخه.' });
    }
  };

  return (
    <Card className="space-y-4">
      <h2>مشاركة التطبيق</h2>
      {!link ? (
        <>
          <p className="text-muted">سوّ رابط تنزيل ترسله لأي شخص. يقدر ينزّل آخر نسخة بدون ما يدخل منصتك.</p>
          <Button variant="plain" busy={busy} onClick={() => change('POST')}>
            {!busy && <QrCode className="size-5" aria-hidden />} إنشاء رابط ورمز QR
          </Button>
        </>
      ) : (
        <>
          {!ready && <Notice tone="busy">الرابط شغال، لكن ما فيه نسخة جاهزة للتنزيل. ابنِ التطبيق أول.</Notice>}
          <div className="flex flex-wrap items-start gap-5">
            <Qr text={link} />
            <div className="min-w-0 flex-1 basis-60 space-y-3">
              <p dir="ltr" className="rounded-xl bg-sunken p-3 text-left text-sm break-all select-all">{link}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={copy}><Copy className="size-5" aria-hidden /> نسخ</Button>
                {'share' in navigator && (
                  <Button variant="plain" onClick={() => void navigator.share({ title: project.appName, url: link }).catch(() => {})}>
                    <Share2 className="size-5" aria-hidden /> إرسال
                  </Button>
                )}
                <Button variant="danger" busy={busy} onClick={() => change('DELETE')}>إيقاف الرابط</Button>
              </div>
              <p className="text-sm text-muted">أي شخص عنده الرابط يقدر ينزّل التطبيق. إذا أوقفته، ما يشتغل مرة ثانية وتقدر تسوي رابطًا جديدًا.</p>
            </div>
          </div>
        </>
      )}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
    </Card>
  );
}
