/**
 * Browser only. Turns any image the browser can open (PNG, JPEG, WebP, GIF, BMP...) into a
 * PNG or JPEG of at most 1 MB, so a large logo straight from a designer or phone still
 * uploads. Small PNG/JPEG files are sent as they are.
 */
export const LOGO_MAX_BYTES = 1024 * 1024;
const MAX_SIDE = 800;

export async function prepareLogo(file: File): Promise<Blob> {
  const isPngOrJpeg = file.type === 'image/png' || file.type === 'image/jpeg';
  let img: ImageBitmap;
  try {
    img = await createImageBitmap(file);
  } catch {
    throw new Error('This file cannot be opened as an image. Choose a PNG or JPEG logo.');
  }
  try {
    if (isPngOrJpeg && file.size <= LOGO_MAX_BYTES && Math.max(img.width, img.height) <= MAX_SIDE * 2) {
      return file;
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot resize the image. Choose a PNG or JPEG under 1 MB.');

    // PNG keeps a transparent background
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = await toBlob(canvas, 'image/png');
    if (png && png.size <= LOGO_MAX_BYTES) return png;

    // Still too big (a photo-like logo): JPEG on white
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.8, 0.6]) {
      const jpeg = await toBlob(canvas, 'image/jpeg', quality);
      if (jpeg && jpeg.size <= LOGO_MAX_BYTES) return jpeg;
    }
    throw new Error('The logo is still over 1 MB after shrinking it. Choose a simpler image.');
  } finally {
    img.close();
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
