const MAX_PIXELS = 20_000_000 // OpenAI rejects images above ~30 MP
const MAX_SIDE = 16_383 // WebP limit
const MAX_BYTES = 1024 * 1024

export function imageScale(width: number, height: number) {
  return Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)), MAX_SIDE / Math.max(width, height))
}

/** Re-encodes heavy or oversized screenshots as WebP. PDFs and light images are returned untouched. */
export async function compressImage(file: File): Promise<File> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = imageScale(bitmap.width, bitmap.height)
    if (scale === 1 && file.size <= MAX_BYTES) return file
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(bitmap.width * scale)
    canvas.height = Math.floor(bitmap.height * scale)
    const context = canvas.getContext('2d')!
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.9))
    if (!blob || (scale === 1 && blob.size >= file.size)) return file
    // Browsers without WebP encoding return PNG, so name the file after the real type.
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.' + blob.type.split('/')[1], { type: blob.type })
  } catch {
    return file // unreadable by the browser: keep the original rather than block the upload
  }
}
