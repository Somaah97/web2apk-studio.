import {
  CircleAlert, CircleCheck, CircleX, Clock, Download, Globe, Hammer, KeyRound, LoaderCircle, PackageOpen, RefreshCw,
} from 'lucide-react';
import { ButtonHTMLAttributes, ReactNode, useEffect, useRef, useState } from 'react';
import { ApiError, Build, BuildStatus, isActive } from '../api';

const variants = {
  primary: 'bg-brand text-brand-ink hover:opacity-90',
  plain: 'bg-card text-ink border border-line hover:bg-sunken',
  danger: 'bg-bad-soft text-bad hover:opacity-85',
};
export const buttonClass = (variant: keyof typeof variants = 'primary') =>
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 font-semibold transition disabled:opacity-55 ${variants[variant]}`;

export function Button({ variant, busy, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof variants;
  busy?: boolean;
}) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy} className={`${buttonClass(variant)} ${className}`}>
      {busy && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-line bg-card p-4 sm:p-6 ${className}`}>{children}</section>
);

const tones = {
  bad: ['bg-bad-soft text-bad', CircleX],
  busy: ['bg-busy-soft text-busy', CircleAlert],
  ok: ['bg-ok-soft text-ok', CircleCheck],
} as const;
export function Notice({ tone, children }: { tone: keyof typeof tones; children: ReactNode }) {
  const [color, Icon] = tones[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`flex gap-3 rounded-xl p-3 ${color}`}>
      <Icon className="mt-1 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Loading({ error, retry }: { error: ApiError | null; retry: () => void }) {
  if (!error) {
    return (
      <div className="flex justify-center py-24 text-muted" role="status" aria-label="جاري التحميل">
        <LoaderCircle className="size-8 animate-spin" />
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-md space-y-4 py-16">
      <Notice tone="bad">{error.message}</Notice>
      <Button variant="plain" onClick={retry}><RefreshCw className="size-5" aria-hidden /> حاول مرة أخرى</Button>
    </div>
  );
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-4 py-14 text-center">
    <PackageOpen className="size-10 text-muted" aria-hidden />
    <p className="font-semibold">{title}</p>
    {children}
  </div>
);

const STATUS: Record<BuildStatus, [string, string, typeof Clock]> = {
  queued: ['في الانتظار', 'bg-sunken text-muted', Clock],
  preparing: ['جاري التجهيز', 'bg-busy-soft text-busy', LoaderCircle],
  building: ['جاري البناء', 'bg-busy-soft text-busy', Hammer],
  signing: ['جاري التوقيع', 'bg-busy-soft text-busy', KeyRound],
  succeeded: ['اكتمل بنجاح', 'bg-ok-soft text-ok', CircleCheck],
  failed: ['فشل البناء', 'bg-bad-soft text-bad', CircleX],
};
export function StatusBadge({ status }: { status: BuildStatus }) {
  const [label, color, Icon] = STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap ${color}`}>
      <Icon className={`size-4 ${status === 'preparing' ? 'animate-spin' : ''}`} aria-hidden />
      {label}
    </span>
  );
}

/** Shows finished steps out of all steps. Nothing is drawn until GitHub reports real steps. */
export function BuildProgress({ build }: { build: Build }) {
  if (!isActive(build.status)) return null;
  if (build.progress === null) return <p className="text-sm text-muted">ننتظر GitHub يبدأ المهمة…</p>;
  return (
    <div className="space-y-1">
      <div
        className="h-2 overflow-hidden rounded-full bg-sunken"
        role="progressbar" aria-valuenow={build.progress} aria-valuemin={0} aria-valuemax={100} aria-label="تقدم البناء"
      >
        <div className="h-full rounded-full bg-brand transition-[width] duration-500" style={{ width: `${build.progress}%` }} />
      </div>
      <p className="text-sm text-muted">اكتمل {build.progress}% من خطوات البناء. تقدر تقفل الصفحة والبناء يكمل.</p>
    </div>
  );
}

export const DownloadLink = ({ build }: { build: Build }) => (
  <a className={buttonClass()} href={`/api/builds/${build.id}/apk`} download>
    <Download className="size-5" aria-hidden /> تنزيل APK
  </a>
);

/** App icon the way Android cuts it: full pictures fill the shape, logos with transparency get padding. */
export function AppIcon({ src, color, size = 48 }: { src: string | null; color: string; size?: number }) {
  const [opaque, setOpaque] = useState(false);
  useEffect(() => {
    if (!src) return;
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const scale = 32 / Math.max(image.width, image.height);
      const [w, h] = [image.width * scale, image.height * scale];
      ctx.drawImage(image, (32 - w) / 2, (32 - h) / 2, w, h);
      const { data } = ctx.getImageData(0, 0, 32, 32);
      setOpaque(data.every((v, i) => i % 4 !== 3 || v > 250));
    };
    image.src = src;
  }, [src]);
  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden"
      style={{ width: size, height: size, background: color, borderRadius: size * 0.28 }}
    >
      {src ? (
        <img src={src} alt="" className="object-contain" style={{ width: opaque ? '100%' : '72%', height: opaque ? '100%' : '72%' }} />
      ) : (
        <Globe style={{ width: size * 0.6, height: size * 0.6, color: readableOn(color) }} strokeWidth={1.6} aria-hidden />
      )}
    </span>
  );
}

// Same rule as engine/prepare.mjs, so the preview matches the real app.
export const readableOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#111827' : '#FFFFFF';
};

export function ConfirmDialog({ open, title, children, action, busy, onConfirm, onClose }: {
  open: boolean; title: string; children: ReactNode; action: string; busy: boolean; onConfirm: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="confirm-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-line bg-card p-6 text-ink">
      <h2 id="confirm-title">{title}</h2>
      <div className="mt-2 text-muted">{children}</div>
      <div className="mt-6 flex gap-3">
        <Button variant="danger" busy={busy} onClick={onConfirm}>{action}</Button>
        <Button variant="plain" onClick={onClose}>إلغاء</Button>
      </div>
    </dialog>
  );
}
