import { CirclePlus, History, House, LayoutGrid, LifeBuoy, Moon, Settings, Sun } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';

const LINKS = [
  { to: '/', label: 'الرئيسية', icon: House },
  { to: '/projects', label: 'مشاريعي', icon: LayoutGrid },
  { to: '/new', label: 'إنشاء تطبيق', icon: CirclePlus },
  { to: '/builds', label: 'سجل البناء', icon: History },
  { to: '/settings', label: 'الإعدادات', icon: Settings },
  { to: '/help', label: 'المساعدة', icon: LifeBuoy },
];

export function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    document.documentElement.classList.toggle('dark', !dark);
    try {
      localStorage.setItem('theme', dark ? 'light' : 'dark');
    } catch {
      // Private browsing: the choice simply lasts for this visit.
    }
    setDark(!dark);
  };
  const label = dark ? 'الوضع النهاري' : 'الوضع الليلي';
  return (
    <button type="button" onClick={toggle} aria-label={label} title={label}
      className="grid size-11 place-items-center rounded-xl text-muted hover:bg-sunken">
      {dark ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </button>
  );
}

export const Logo = () => (
  <span className="flex items-center gap-3 font-bold" dir="ltr">
    <img src="/favicon.svg" alt="" className="size-9" /> Web2APK Studio
  </span>
);

export function Layout() {
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[16rem_1fr]">
      <header className="flex items-center justify-between border-b border-line bg-card px-4 py-2 lg:hidden">
        <Logo />
        <ThemeToggle />
      </header>

      <aside className="sticky top-0 hidden h-dvh flex-col border-e border-line bg-card p-4 lg:flex">
        <div className="flex justify-end px-2 pt-2 pb-6"><Logo /></div>
        <nav aria-label="القائمة الرئيسية" className="flex-1 space-y-1">
          {LINKS.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium ${isActive ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-sunken hover:text-ink'}`}>
              <Icon className="size-5" aria-hidden /> {label}
            </NavLink>
          ))}
        </nav>
        <ThemeToggle />
      </aside>

      <main className="mx-auto w-full max-w-6xl min-w-0 px-4 pt-6 pb-28 sm:px-6 lg:px-10 lg:py-10">
        <Outlet />
      </main>

      <nav aria-label="القائمة الرئيسية"
        className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-6 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
        {LINKS.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === '/'}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 px-0.5 py-2 text-[0.7rem] font-medium ${isActive ? 'text-brand' : 'text-muted'}`}>
            <Icon className="size-6" aria-hidden /> <span className="whitespace-nowrap">{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
