import { FormEvent, useState } from 'react';
import { api } from '../api';
import { Button, Card, Notice } from '../ui/kit';
import { Logo, ThemeToggle } from '../ui/Layout';

export function Login({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/login', 'POST', { password });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-4 py-10">
      <div className="flex items-center justify-between"><ThemeToggle /><Logo /></div>
      <Card>
        <h1>تسجيل الدخول</h1>
        <p className="mt-1 mb-6 text-muted">حوّل موقعك إلى تطبيق أندرويد من رابط واحد.</p>
        <form onSubmit={submit} className="space-y-4">
          <label className="block">
            <span className="mb-1 block font-semibold">كلمة المرور</span>
            <input type="password" autoComplete="current-password" autoFocus required value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="min-h-11 w-full rounded-xl border border-line bg-page px-3" />
          </label>
          {error && <Notice tone="bad">{error}</Notice>}
          <Button type="submit" busy={busy} className="w-full">دخول</Button>
        </form>
      </Card>
    </main>
  );
}
