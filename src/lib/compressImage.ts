/**
 * Shrinks a photo before it is uploaded, to keep storage and download traffic small.
 * PNG / JPG / WEBP images wider or taller than `maxSide` are scaled down and saved as WEBP.
 * Anything else (PDF, SVG, GIF) comes back unchanged, and so does an image that would not get smaller.
 */
export async function compressImage(file: File, maxSide = 1280, quality = 0.8): Promise<File> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
    if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' })
  } catch {
    return file
  }
}

/** Uploaded files never change (every upload gets a new name), so browsers and the CDN may keep them for a year. */
export const LONG_CACHE = '31536000'
