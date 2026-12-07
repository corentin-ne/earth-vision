// A picture of the map as it is on screen, for Claude to look at.
import { mapCtl } from '../map/controller';

/** A picture of the map as it is on screen, made small enough to send (JPEG, base64). */
export async function mapPicture(): Promise<string | null> {
  const blob = await mapCtl?.snapshot();
  if (!blob || typeof document === 'undefined') return null;
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#0b1120';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.85);
  return url.slice(url.indexOf(',') + 1);
}
