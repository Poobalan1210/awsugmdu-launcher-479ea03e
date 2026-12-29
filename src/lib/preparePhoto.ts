const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'];

/** What a file really is, from its first bytes. Names and labels can be wrong. */
function realType(bytes: Uint8Array): string {
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (text(1, 4) === 'PNG') return 'image/png';
  if (text(0, 4) === 'GIF8') return 'image/gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp';
  if (text(4, 8) === 'ftyp') return HEIC_BRANDS.includes(text(8, 12)) ? 'image/heic' : 'image/avif';
  return '';
}

/** Open a picture the right way up. Some browsers open more types in an <img>. */
async function openPicture(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Get a photo ready to upload: check it really is one, make it no larger than
 * it is shown, and leave out hidden details such as where it was taken. Throws
 * a message for the member when the file can't be used. JPEG and PNG only: the
 * badge share images can't use WebP. SVGs and GIFs keep their own form.
 */
export async function preparePhoto(file: File, { maxEdge, keepTransparency = false }: { maxEdge: number; keepTransparency?: boolean }): Promise<File> {
  if (file.type === 'image/svg+xml') return file;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const found = realType(bytes);
  if (!found) throw new Error("This file isn't a photo. Please choose a JPG or PNG.");
  const baseName = file.name.replace(/\.[^.]*$/, '') || 'image';
  const asFile = (content: Blob, type: string) =>
    new File([content], `${baseName}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`, { type });

  let picture: ImageBitmap | HTMLImageElement;
  try {
    picture = await openPicture(new Blob([bytes], { type: found }));
  } catch {
    throw new Error(found === 'image/heic'
      ? "This is an iPhone (HEIC) photo, which this browser can't open. Please save it as a JPG, or upload it from your iPhone."
      : "This photo is damaged and can't be opened. Please choose another one.");
  }
  if (found === 'image/gif') return asFile(file, found);

  const scale = Math.min(1, maxEdge / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const type = keepTransparency && found !== 'image/jpeg' ? 'image/png' : 'image/jpeg';
  const context = canvas.getContext('2d');
  if (context) {
    if (type === 'image/jpeg') {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  }
  if ('close' in picture) picture.close();
  const blob = context && await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  if (!blob) throw new Error("This photo couldn't be prepared. Please try again, or choose a smaller one.");

  // Keep the original only if it is smaller, any browser can show it, and it
  // carries no hidden details.
  const keepable = ['image/jpeg', 'image/png', 'image/webp'].includes(found)
    && !/exif|xmp|photoshop 3\.0/i.test(new TextDecoder('latin1').decode(bytes));
  return keepable && blob.size >= file.size ? asFile(file, found) : asFile(blob, type);
}
