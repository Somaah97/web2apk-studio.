import { LogOut, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, Engine, useData } from '../api';
import { Button, Card, Loading, Notice } from '../ui/kit';

export function Settings({ onSignedOut }: { onSignedOut: () => void }) {
  const { data, error, reload } = useData<Engine>('/engine');
  const [checking, setChecking] = useState(false);
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="space-y-6">
      <h1>الإعدادات</h1>
      <Card className="space-y-4">
        <h2>محرك البناء</h2>
        <Notice tone={data.ready ? 'ok' : 'bad'}>{data.message}</Notice>
        <dl className="space-y-1">
          <div className="flex flex-wrap gap-2"><dt className="text-muted">المستودع:</dt><dd><bdi>{data.repo || 'غير محدد'}</bdi></dd></div>
          <div className="flex flex-wrap gap-2"><dt className="text-muted">حد البناء اليومي:</dt><dd>{data.dailyBuildLimit}</dd></div>
        </dl>
        <p className="text-muted">
          المفاتيح وكلمة المرور محفوظة في إعدادات الاستضافة، وما تظهر هنا لحمايتها.{' '}
          <Link to="/help" className="text-brand underline">طريقة الربط</Link>
        </p>
        <Button variant="plain" busy={checking} onClick={async () => { setChecking(true); await reload(); setChecking(false); }}>
          {!checking && <RefreshCw className="size-5" aria-hidden />} فحص الاتصال
        </Button>
      </Card>
      <Card className="space-y-4">
        <h2>الحساب</h2>
        <p className="text-muted">لتغيير كلمة المرور، غيّر قيمة <bdi><code>APP_PASSWORD</code></bdi> في إعدادات الاستضافة.</p>
        <Button variant="plain" onClick={() => void api('/auth/logout', 'POST').finally(onSignedOut)}>
          <LogOut className="size-5" aria-hidden /> تسجيل الخروج
        </Button>
      </Card>
    </div>
  );
}
