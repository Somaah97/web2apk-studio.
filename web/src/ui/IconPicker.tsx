import {
  BookOpen, Briefcase, Building2, Calendar, Camera, Car, Coffee, Dumbbell, GraduationCap, Heart, type LucideIcon, Music,
  Newspaper, Package, Plane, Scissors, ShoppingCart, Store, Truck, Utensils, Warehouse,
} from 'lucide-react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { readableOn } from './kit';

const GLYPHS: [string, LucideIcon][] = [
  ['متجر', Store], ['عربة تسوق', ShoppingCart], ['مطعم', Utensils], ['قهوة', Coffee], ['صالون', Scissors],
  ['مستودع', Warehouse], ['منتجات', Package], ['توصيل', Truck], ['مواعيد', Calendar], ['صحة', Heart],
  ['كتب', BookOpen], ['تعليم', GraduationCap], ['أخبار', Newspaper], ['شركة', Building2], ['سيارات', Car],
  ['تصوير', Camera], ['موسيقى', Music], ['أعمال', Briefcase], ['رياضة', Dumbbell], ['سفر', Plane],
];

/** Draws a ready-made glyph on a transparent square; the app color shows behind it. */
export async function drawGlyph(name: string, background: string): Promise<string> {
  await Promise.resolve(); // flushSync must not run inside a React effect
  const Icon = GLYPHS.find(([label]) => label === name)![1];
  const holder = document.createElement('div');
  const root = createRoot(holder);
  flushSync(() => root.render(<Icon size={512} color={readableOn(background)} strokeWidth={1.7} />));
  const svg = new XMLSerializer().serializeToString(holder.firstElementChild!);
  root.unmount();
  return new Promise((done, fail) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      canvas.getContext('2d')!.drawImage(image, 0, 0, 512, 512);
      done(canvas.toDataURL('image/png'));
    };
    image.onerror = fail;
    image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  });
}

export const IconPicker = ({ color, value, onPick }: { color: string; value: string | null; onPick: (name: string) => void }) => (
  <div role="radiogroup" aria-label="أيقونات جاهزة" className="grid grid-cols-5 gap-2 sm:grid-cols-10">
    {GLYPHS.map(([name, Icon]) => (
      <button key={name} type="button" role="radio" aria-checked={value === name} aria-label={name} title={name} onClick={() => onPick(name)}
        className={`grid aspect-square min-h-11 place-items-center rounded-xl ${value === name ? 'outline-3 outline-offset-2 outline-brand' : ''}`}
        style={{ background: color, color: readableOn(color) }}>
        <Icon className="size-6" strokeWidth={1.7} aria-hidden />
      </button>
    ))}
  </div>
);
