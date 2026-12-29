import { supabase } from '../lib/supabase'

/**
 * Explicit column list — avoids transferring large unused columns (description,
 * benefits, images) on every fetch while keeping all fields the app actually reads.
 */
const PRODUCT_COLUMNS = [
  'id', 'name', 'name_ta', 'tamil_name', 'category', 'category_id',
  'remedy', 'price', 'offer_price', 'unit_type', 'unit_label',
  'base_quantity', 'stock_quantity', 'stock_unit', 'allow_decimal_quantity',
  'predefined_options', 'is_active', 'sort_order', 'unit', 'rating',
  'description', 'description_ta', 'benefits', 'benefits_ta',
  'image_url', 'image', 'has_variants', 'barcode', 'sku',
  'has_special_offer', 'special_offer_note', 'special_offer_cost',
  'low_stock_alert', 'expiry_date', 'mfg_date', 'location',
  'purchase_price', 'brand',
].join(', ')

/** Jewellery columns added by supabase/migrations/jewellery_pos.sql. */
const JEWELLERY_COLUMNS = [
  'metal_type', 'purity', 'gross_weight', 'stone_weight', 'net_weight',
  'making_charge', 'making_charge_type', 'wastage', 'wastage_type',
  'stone_charge', 'other_charge', 'huid', 'design_number', 'subcategory',
].join(', ')

/** Added in the second part of the jewellery update (other weight, hallmark, stones). */
const JEWELLERY_EXTRA_COLUMNS = ['other_weight', 'hallmark_status', 'stone_details', 'gst_percent', 'gst_mode'].join(', ')

/** Piece status (reserved, under repair...), added with the inventory update. */
const ITEM_STATUS_COLUMN = 'item_status'

/** Serial and HUID of every piece (supabase/migrations/jewellery_pieces.sql). */
const PIECES_COLUMN = 'pieces'

/** True when an error is Postgres/PostgREST saying a column or table doesn't exist yet. */
export const isMissingSchemaError = (error: unknown) => {
  const e = (error || {}) as { code?: string; message?: string }
  return e.code === '42703' || e.code === '42P01' || e.code === 'PGRST204' || e.code === 'PGRST205'
    || /column .* does not exist|could not find the .* column|relation .* does not exist|could not find the table/i.test(e.message || '')
}

export function fetchAllCategories() {
  return supabase
    .from('categories')
    .select('id, name_en')
}

export async function fetchAllProducts() {
  const withPieces = await supabase
    .from('products')
    .select(`${PRODUCT_COLUMNS}, ${JEWELLERY_COLUMNS}, ${JEWELLERY_EXTRA_COLUMNS}, ${ITEM_STATUS_COLUMN}, ${PIECES_COLUMN}`)
    .order('sort_order', { ascending: true })
  if (!withPieces.error || !isMissingSchemaError(withPieces.error)) return withPieces
  const withStatus = await supabase
    .from('products')
    .select(`${PRODUCT_COLUMNS}, ${JEWELLERY_COLUMNS}, ${JEWELLERY_EXTRA_COLUMNS}, ${ITEM_STATUS_COLUMN}`)
    .order('sort_order', { ascending: true })
  if (!withStatus.error || !isMissingSchemaError(withStatus.error)) return withStatus
  const withExtras = await supabase
    .from('products')
    .select(`${PRODUCT_COLUMNS}, ${JEWELLERY_COLUMNS}, ${JEWELLERY_EXTRA_COLUMNS}`)
    .order('sort_order', { ascending: true })
  if (!withExtras.error || !isMissingSchemaError(withExtras.error)) return withExtras
  const withJewellery = await supabase
    .from('products')
    .select(`${PRODUCT_COLUMNS}, ${JEWELLERY_COLUMNS}`)
    .order('sort_order', { ascending: true })
  // Before the jewellery migration is applied, keep the catalogue loading with the original columns.
  if (withJewellery.error && isMissingSchemaError(withJewellery.error)) {
    return supabase
      .from('products')
      .select(PRODUCT_COLUMNS)
      .order('sort_order', { ascending: true })
  }
  return withJewellery
}

export async function updateItemPrice(params: {
  entityType: 'product' | 'variant'
  id: number | string
  newPrice: number
  newCostPrice?: number
}): Promise<void> {
  if (params.newPrice < 0) throw new Error('Price cannot be negative')

  if (params.entityType === 'variant') {
    const updatePayload: Record<string, unknown> = {
      price: params.newPrice,
      updated_at: new Date().toISOString(),
    }
    if (params.newCostPrice !== undefined && params.newCostPrice >= 0) {
      updatePayload.purchase_price = params.newCostPrice
    }
    const { error } = await supabase
      .from('product_variants')
      .update(updatePayload)
      .eq('id', params.id)
    if (error) throw error
  } else {
    const updatePayload: Record<string, unknown> = {
      price: params.newPrice,
      updated_at: new Date().toISOString(),
    }
    if (params.newCostPrice !== undefined && params.newCostPrice >= 0) {
      updatePayload.purchase_price = params.newCostPrice
    }
    const { error } = await supabase
      .from('products')
      .update(updatePayload)
      .eq('id', params.id)
    if (error) throw error
  }
}

export async function getOrCreateUnregisteredProduct(
  name: string,
  price: number
): Promise<{ id: number; name: string; price: number; category: string }> {
  const trimmedName = name.trim()

  // 1. Resolve or create 'Unregistered' category
  let { data: cat } = await supabase
    .from('categories')
    .select('id, name_en')
    .ilike('name_en', 'Unregistered')
    .maybeSingle()

  if (!cat) {
    const { data: newCat, error: catErr } = await supabase
      .from('categories')
      .insert({
        name_en: 'Unregistered',
        name_ta: 'பதிவுசெய்யப்படாதது',
        is_active: true,
        sort_order: 999,
      })
      .select('id, name_en')
      .single()

    if (catErr) throw catErr
    cat = newCat
  }

  const categoryId = Number(cat.id)

  // 2. Check if product already exists under Unregistered category
  const { data: existingProd } = await supabase
    .from('products')
    .select('id, name, price, category')
    .ilike('name', trimmedName)
    .eq('category_id', categoryId)
    .maybeSingle()

  if (existingProd) {
    // Update price if changed so Catalog displays the latest rate
    if (Number(existingProd.price) !== Number(price)) {
      await supabase
        .from('products')
        .update({ price: Number(price), updated_at: new Date().toISOString() })
        .eq('id', existingProd.id)
    }
    return {
      id: Number(existingProd.id),
      name: existingProd.name,
      price: Number(price),
      category: 'Unregistered',
    }
  }

  // 3. Create ad-hoc product row (stock 0, non-inventory)
  const { data: newProd, error: prodErr } = await supabase
    .from('products')
    .insert({
      name: trimmedName,
      category: 'Unregistered',
      category_id: categoryId,
      price: Number(price),
      offer_price: null,
      stock_quantity: 0,
      stock: 0,
      unit_type: 'unit',
      unit_label: 'piece',
      unit: 'piece',
      base_quantity: 1,
      has_variants: false,
      is_active: true,
      sort_order: 999,
    })
    .select('id, name, price, category')
    .single()

  if (prodErr) throw prodErr

  return {
    id: Number(newProd.id),
    name: newProd.name,
    price: Number(newProd.price),
    category: 'Unregistered',
  }
}

