/**
 * Make a photo no larger than it is shown, before it is uploaded. Phone photos
 * are often several MB, which every visitor would otherwise download. Anything
 * that isn't a plain photo, can't be read, or wouldn't get smaller is returned
 * unchanged. JPEG and PNG only: the badge share images can't use WebP.
 */
export async function shrinkImage(file: File, { maxEdge, keepTransparency = false }: { maxEdge: number; keepTransparency?: boolean }): Promise<File> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxEdge / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const type = keepTransparency && file.type !== 'image/jpeg' ? 'image/png' : 'image/jpeg';
    const context = canvas.getContext('2d');
    if (!context) return file;
    if (type === 'image/jpeg') {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
    if (!blob || blob.size >= file.size) return file;
    const name = file.name.replace(/\.[^.]*$/, '') || 'image';
    return new File([blob], `${name}.${type === 'image/png' ? 'png' : 'jpg'}`, { type });
  } catch {
    return file;
  }
}
