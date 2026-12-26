import sharp from 'sharp';
import { InputError } from '../http';

const MAX_UPLOAD = 2 * 1024 * 1024;
// The icon travels inside the workflow input, which GitHub caps at 65,535 characters.
const MAX_STORED = 30 * 1024;

const bad = (message: string) => new InputError(message, 'icon');

/** Decodes the upload and re-encodes it, so only clean pixels are ever stored. */
export async function processIcon(dataUrl: string): Promise<{ icon: Buffer; fullBleed: boolean }> {
  const base64 = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)?.[1];
  if (!base64) throw bad('الأيقونة لازم تكون صورة PNG أو JPG أو WebP');
  const input = Buffer.from(base64, 'base64');
  if (input.length > MAX_UPLOAD) throw bad('حجم الأيقونة لازم يكون أقل من 2 ميجابايت');

  let format: string | undefined, width: number, height: number;
  try {
    ({ format, width, height } = await sharp(input, { limitInputPixels: 25_000_000 }).metadata());
  } catch {
    throw bad('ما قدرنا نقرأ الصورة، جرب صورة ثانية');
  }
  if (!['png', 'jpeg', 'webp'].includes(format ?? '')) throw bad('الأيقونة لازم تكون صورة PNG أو JPG أو WebP');
  if (Math.min(width, height) < 96) throw bad('الأيقونة صغيرة، أقل مقاس 96×96 بكسل');

  try {
    for (const [size, quality] of [[384, 88], [384, 70], [288, 70], [192, 60]]) {
      const image = sharp(input, { limitInputPixels: 25_000_000 })
        .rotate()
        .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
      const icon = await image.webp({ quality, alphaQuality: 80 }).toBuffer();
      if (icon.length <= MAX_STORED) return { icon, fullBleed: (await sharp(icon).stats()).isOpaque };
    }
  } catch {
    throw bad('الصورة تالفة، جرب صورة ثانية');
  }
  throw bad('الصورة معقدة جدًا، جرب أيقونة أبسط');
}
