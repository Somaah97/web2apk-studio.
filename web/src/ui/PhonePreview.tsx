import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { AppIcon, readableOn } from './kit';

type View = 'splash' | 'site' | 'home';
const TABS: [View, string][] = [['splash', 'شاشة البداية'], ['site', 'الموقع'], ['home', 'الأيقونة']];

interface Props {
  appName: string;
  splashText: string;
  primaryColor: string;
  splashColor: string;
  icon: string | null;
  offline: boolean;
  /** Set once the link has been checked by the server. */
  site: { url: string; framable: boolean } | null;
}

export function PhonePreview({ appName, splashText, primaryColor, splashColor, icon, offline, site }: Props) {
  const [view, setView] = useState<View>('splash');
  const name = appName.trim() || 'اسم التطبيق';
  const onSplash = readableOn(splashColor);

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="المعاينة" className="flex rounded-xl bg-sunken p-1">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={`min-h-10 flex-1 rounded-lg px-2 text-sm font-semibold ${view === id ? 'bg-card text-ink shadow-sm' : 'text-muted'}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="mx-auto w-[270px] rounded-[2.4rem] border-[7px] border-[#1c2a30] bg-[#1c2a30] shadow-xl">
        <div className="relative h-[540px] overflow-hidden rounded-[1.95rem] bg-white">
          {view === 'splash' && (
            <div className="flex h-full flex-col items-center justify-center gap-5 px-6 text-center" style={{ background: splashColor, color: onSplash }}>
              <AppIcon src={icon} color={primaryColor} size={84} />
              <p className="text-lg font-bold break-words">{splashText.trim() || name}</p>
              <LoaderCircle className="size-7 animate-spin" aria-hidden />
            </div>
          )}
          {view === 'site' && (
            <div className="flex h-full flex-col" style={{ background: primaryColor }}>
              <div className="h-7 shrink-0" />
              {!offline && site?.framable ? (
                <div className="relative flex-1 overflow-hidden bg-white" dir="ltr">
                  {/* Drawn at a real phone width, then scaled down to fit the frame. */}
                  <iframe key={site.url} title="معاينة الموقع" src={site.url} referrerPolicy="no-referrer"
                    sandbox="allow-scripts allow-same-origin allow-forms"
                    className="absolute top-0 left-0 h-[730px] w-[366px] origin-top-left border-0" style={{ transform: 'scale(0.7)' }} />
                </div>
              ) : (
                <div className="grid flex-1 place-items-center bg-white p-6 text-center text-sm text-slate-600">
                  {offline
                    ? 'صفحاتك بتكون داخل التطبيق نفسه. جرّبها بعد البناء على جهاز أندرويد.'
                    : site
                    ? 'هذا الموقع يمنع عرضه داخل صفحات ثانية، فما نقدر نعاينه هنا. هذا ما يأثر على التطبيق نفسه.'
                    : 'اكتب رابط الموقع واضغط «فحص الرابط» عشان تظهر المعاينة.'}
                </div>
              )}
            </div>
          )}
          {view === 'home' && (
            <div className="flex h-full items-center justify-center bg-gradient-to-b from-[#29505f] to-[#122a34]">
              <div className="flex w-28 flex-col items-center gap-2 text-center text-sm text-white">
                <AppIcon src={icon} color={primaryColor} size={68} />
                <span className="w-full truncate">{name}</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <p className="text-center text-sm text-muted">هذه معاينة تقريبية وليست ملف APK. الاختبار النهائي يكون على جهاز أندرويد.</p>
    </div>
  );
}
