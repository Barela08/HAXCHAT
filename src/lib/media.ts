/**
 * Compresses an image file client-side to a compact JPEG data URL suitable for
 * staying well beneath Firestore's 1MB document limit on the zero-budget free tier.
 * Uses createImageBitmap (with EXIF orientation support) first, then object URL,
 * then FileReader Data URL fallback for maximum mobile WebView & browser reliability.
 */
async function loadDrawableImage(file: Blob): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  // 1. Prefer createImageBitmap (respects camera EXIF rotation on modern mobile browsers)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      } as ImageBitmapOptions);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          cleanup: () => {
            try {
              bitmap.close();
            } catch {
              // ignore
            }
          },
        };
      }
      bitmap.close();
    } catch {
      // Fall back to HTMLImageElement below
    }
  }

  // 2. Try object URL + <img>
  const loadImgFromSrc = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => {
        const w = el.naturalWidth || el.width;
        const h = el.naturalHeight || el.height;
        if (w > 0 && h > 0) resolve(el);
        else reject(new Error('Image has zero dimensions.'));
      };
      el.onerror = () => reject(new Error('Image decoding failed.'));
      el.src = src;
    });

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImgFromSrc(objectUrl);
      return {
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        cleanup: () => URL.revokeObjectURL(objectUrl),
      };
    } catch {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // 3. Final fallback: FileReader data URL + <img>
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read the selected image.'));
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
  const img = await loadImgFromSrc(rawDataUrl);
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    cleanup: () => {},
  };
}

export async function compressImageToDataUrl(
  file: Blob,
  maxDimension = 1024,
  quality = 0.78,
  maxChars = 340000,
): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  if (mime && !mime.startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }
  if (mime === 'image/svg+xml') {
    throw new Error('SVG images are blocked for security reasons.');
  }

  let drawable: Awaited<ReturnType<typeof loadDrawableImage>>;
  try {
    drawable = await loadDrawableImage(file);
  } catch {
    throw new Error(
      'Could not open this image format on your device. Try a JPG, PNG, or WEBP photo.',
    );
  }

  try {
    let dim = maxDimension;
    let lastDataUrl = '';
    for (let pass = 0; pass < 7; pass++) {
      const longest = Math.max(drawable.width, drawable.height);
      const scale = Math.min(1, dim / longest);
      const width = Math.max(1, Math.round(drawable.width * scale));
      const height = Math.max(1, Math.round(drawable.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image processing is not supported in this browser.');

      // Paint white background so transparent PNG/WEBP screenshots never render black
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      drawable.draw(ctx, width, height);

      let q = pass === 0 ? quality : Math.max(0.32, quality - pass * 0.08);
      lastDataUrl = canvas.toDataURL('image/jpeg', q);
      while (lastDataUrl.length > maxChars && q > 0.28) {
        q = Math.max(0.25, q - 0.1);
        lastDataUrl = canvas.toDataURL('image/jpeg', q);
      }
      if (lastDataUrl.length <= maxChars) return lastDataUrl;
      dim = Math.max(220, Math.round(dim * 0.72));
    }

    if (lastDataUrl && lastDataUrl.length <= 680000) {
      return lastDataUrl;
    }
    throw new Error('Image is still too large after compression. Try a smaller image.');
  } finally {
    drawable.cleanup();
  }
}
