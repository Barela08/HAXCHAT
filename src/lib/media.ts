/**
 * Compresses an image file client-side to a compact JPEG data URL suitable for
 * staying well beneath Firestore's 1MB document limit on the zero-budget free tier.
 */
export async function compressImageToDataUrl(
  file: Blob,
  maxDimension = 960,
  quality = 0.72,
  maxChars = 380000,
): Promise<string> {
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    let dim = maxDimension;
    let dataUrl = '';
    for (let pass = 0; pass < 4; pass++) {
      const scale = Math.min(1, dim / Math.max(img.width, img.height));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image processing is not supported in this browser.');
      ctx.drawImage(img, 0, 0, width, height);

      let q = quality;
      dataUrl = canvas.toDataURL('image/jpeg', q);
      while (dataUrl.length > maxChars && q > 0.35) {
        q -= 0.1;
        dataUrl = canvas.toDataURL('image/jpeg', q);
      }
      if (dataUrl.length <= maxChars) return dataUrl;
      dim = Math.max(320, Math.round(dim * 0.72));
    }

    throw new Error('Image is still too large after compression. Try a smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
