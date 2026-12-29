import { supabase } from './supabase'
import { compressImage, LONG_CACHE } from './compressImage'

const PRODUCT_IMAGE_BUCKET = 'product-images'

const sanitizeFileName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9.\-_]/g, '-')
    .replace(/-+/g, '-')

export const uploadProductImage = async (original: File) => {
  const file = await compressImage(original, 1200)
  if (file.size > 1024 * 1024) throw new Error('The image is still over 1 MB after shrinking: use a smaller photo.')
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const safeName = sanitizeFileName(file.name.replace(/\.[^/.]+$/, ''))
  const filePath = `products/${Date.now()}-${safeName}.${ext}`

  const { error: uploadError } = await supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(filePath, file, { upsert: false, contentType: file.type, cacheControl: LONG_CACHE })

  if (uploadError) {
    throw uploadError
  }

  const { data } = supabase.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .getPublicUrl(filePath)

  return data.publicUrl
}
