import { create } from 'zustand'
import { DEFAULT_ALERT_SETTINGS, normalizeAlertSettings, type AlertSettings } from '../lib/alertSettings'
import { persist } from 'zustand/middleware'
import { isSupabaseConfigured } from '../lib/supabase'
import { getErrorMessage } from '../lib/errorMessage'
import { compressImage, LONG_CACHE } from '../lib/compressImage'
import { supabase } from '../lib/supabase'
import { fetchAllCategories, fetchAllProducts } from '../services/productService'
import { fetchAllVariants, type ProductVariant } from '../services/variantService'
import { BRAND_ACCENT, BRAND_ADDRESS, BRAND_EN, BRAND_PHONE_DISPLAY, BRAND_INSTAGRAM, BRAND_OWNER_NAME } from '../lib/brand'
import {
  normalizeUnitType,
  toNumber,
  type QuantityOption,
  type UnitType,
} from '../lib/retail'
import {
  normalizeHallmarkStatus,
  normalizeItemStatus,
  normalizeMakingChargeType,
  normalizeMetalType,
  normalizeStoneDetails,
  normalizePieces,
  normalizeWastageType,
  type HallmarkStatus,
  type ItemStatus,
  type StoneDetails,
  type JewelleryPiece,
  type MakingChargeType,
  type MetalType,
  type WastageType,
} from '../lib/jewellery'

export type { ProductVariant }

/** Shared state for authentication, products, billing, and settings. */

// --- Types ---
export interface Product {
  id: string | number // Support both legacy numeric IDs and new UUIDs
  name: string
  category: string
  categoryId?: number | string | null
  remedy: string[]
  price: number
  offerPrice?: number | null
  unitType: UnitType
  unitLabel: string
  baseQuantity: number
  stockQuantity: number
  stockUnit: string
  allowDecimalQuantity: boolean
  predefinedOptions: QuantityOption[]
  isActive: boolean
  sortOrder: number
  unit: string
  rating: number
  stock: number
  description: string
  descriptionTa?: string
  benefits: string
  benefitsTa?: string
  image: string
  imageUrl?: string
  source?: 'catalogue' | 'manual'
  note?: string | null
  hasVariants?: boolean
  /** Special offer / free gift configured for this product, e.g. "Buy 1 Get 1 Free" or "Free gift: sample sachet". */
  hasSpecialOffer?: boolean
  specialOfferNote?: string | null
  /** Store's cost of giving away the free gift/offer (for margin tracking), separate from the note text. */
  specialOfferCost?: number | null

  // POS inventory fields
  sku?: string
  barcode?: string
  brand?: string
  purchasePrice?: number
  mrp?: number
  /** Product's own GST rate; null = use the shop default (Store Settings) */
  gstPercent?: number | null
  /** Whether the product's price includes GST; null = shop default */
  gstMode?: 'inclusive' | 'exclusive' | null
  openingStock?: number
  lowStockAlert?: number
  supplier?: string
  size?: string
  color?: string
  /** Optional expiry date (YYYY-MM-DD). Products without one are never flagged by the expiry alert. */
  expiryDate?: string | null
  /** Optional manufacture date (YYYY-MM-DD), shown alongside the expiry date. */
  mfgDate?: string | null
  /** Optional free-text rack/row storage location (e.g. "Rack 3, Row 2"). */
  location?: string | null

  // Jewellery fields. An item with a gold/silver/platinum metal type is priced
  // from the current metal rate at billing time, not from `price`.
  metalType?: MetalType | null
  /** Name of a shop-added metal when metalType is "other" (Rose Gold, White Gold, Palladium...) */
  metalName?: string
  purity?: string
  grossWeight?: number
  stoneWeight?: number
  netWeight?: number
  makingCharge?: number
  makingChargeType?: MakingChargeType
  wastage?: number
  wastageType?: WastageType
  stoneCharge?: number
  otherCharge?: number
  huid?: string
  /** Serial number. On a bill line it is the piece being sold. */
  serialNo?: string
  /** Every piece in stock with its own serial and HUID */
  pieces?: JewelleryPiece[]
  designNumber?: string
  subcategory?: string
  otherWeight?: number
  hallmarkStatus?: HallmarkStatus | null
  stoneDetails?: StoneDetails[] | null
  /** Where the piece is (available, reserved, under repair...). Only available pieces can be billed. */
  itemStatus?: ItemStatus
}

interface AuthUser {
  id: string
  name: string
  email: string
  mobile?: string
  role: 'admin' | 'customer'
  avatarUrl?: string
}

interface AuthState {
  user: AuthUser | null
  loading: boolean
  isAuthenticated: () => boolean
  isAdmin: () => boolean
  setAuth: (user: AuthUser | null) => void
  logout: () => Promise<void>
  initialize: () => Promise<void>
}

interface ProductState {
  products: Product[]
  loading: boolean
  error: string | null
  lastFetch: number
  fetchProducts: (force?: boolean) => Promise<void>
}

export interface StoreSettings {
  name: string
  ownerName: string
  phone: string
  email: string
  address: string
  instagramHandle: string
  gstEnabled: boolean
  /** GST for products that have no rate of their own */
  defaultGstRate: number
  defaultGstMode: 'inclusive' | 'exclusive'
  lowStockThreshold: number
  /** How many days before a product's expiry date it starts showing under "Expiring Soon". Customizable in Store Settings. */
  expiryAlertDays: number
  logoUrl: string | null
  /** Same image as logoUrl, pre-converted to a base64 data URI so PDF generation (invoicePdf.ts, advanceReceipt.ts) can embed it synchronously without an extra fetch. */
  logoBase64: string | null
  /** Site-wide accent colour (hex). Applied to CSS var(--accent)/var(--accent-dark) everywhere. */
  accentColor: string
  businessType: string
  /** Separate shop/business contact number, distinct from the owner's personal phone. */
  shopContactNumber: string
  /** Shop GSTIN, state and state code, printed on invoices. */
  gstin: string
  stateName: string
  stateCode: string
  posPermissions: PosPermissions
}

/** What staff may do at the counter (configured by admin in Store Settings). */
export interface PosPermissions {
  /** Largest manual discount staff may give, as % of the bill subtotal (0 = none). Admin is not limited. */
  staffMaxDiscountPercent: number
  /** Whether staff may change a scheme type's terms when enrolling a customer. */
  staffCanCustomiseSchemes: boolean
  /** Staff may replace a stone's price-list rate with a negotiated price (always with a reason). */
  staffCanOverrideStonePrice: boolean
  /** Most cash accepted on one bill / advance (Income Tax s.269ST: below ₹2,00,000). */
  cashLimit: number
  /** Admin may accept cash above cashLimit (staff never can). */
  allowCashAboveLimit: boolean
  /** Net Profit subtracts expenses from the Expense Tracker. */
  netProfitIncludeExpenses: boolean
  /** Net Profit subtracts old gold taken in on bills (part-payment). */
  netProfitIncludeOldGold: boolean
  /** Net Profit subtracts old gold bought at the counter (paid out or given as store credit). */
  netProfitIncludeCounterOldGold: boolean
  /** Net Profit subtracts refunds paid on returns. */
  netProfitIncludeRefunds: boolean
  /** Net Profit subtracts customer advances cancelled and refunded. */
  netProfitIncludeCancelledAdvances: boolean
  /** Net Profit subtracts change given back on cash bills (off: bills already count only the bill amount). */
  netProfitIncludeChange: boolean
  /** Net Profit subtracts supplier purchases (off by default: stock bought is not yet sold) */
  netProfitIncludePurchases: boolean
  /** Due-date reminders: pop-up, sound and how early each kind shows */
  alerts: AlertSettings
}

export const DEFAULT_POS_PERMISSIONS: PosPermissions = { staffMaxDiscountPercent: 5, staffCanCustomiseSchemes: false, staffCanOverrideStonePrice: false, cashLimit: 199500, allowCashAboveLimit: false, netProfitIncludeExpenses: true, netProfitIncludeOldGold: true, netProfitIncludeCounterOldGold: true, netProfitIncludeRefunds: true, netProfitIncludeCancelledAdvances: true, netProfitIncludeChange: false, netProfitIncludePurchases: false, alerts: DEFAULT_ALERT_SETTINGS }

export const normalizePosPermissions = (raw: unknown): PosPermissions => {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const pct = Number(r.staffMaxDiscountPercent)
  return {
    staffMaxDiscountPercent: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : DEFAULT_POS_PERMISSIONS.staffMaxDiscountPercent,
    staffCanCustomiseSchemes: typeof r.staffCanCustomiseSchemes === 'boolean' ? r.staffCanCustomiseSchemes : DEFAULT_POS_PERMISSIONS.staffCanCustomiseSchemes,
    staffCanOverrideStonePrice: typeof r.staffCanOverrideStonePrice === 'boolean' ? r.staffCanOverrideStonePrice : DEFAULT_POS_PERMISSIONS.staffCanOverrideStonePrice,
    cashLimit: Number(r.cashLimit) > 0 ? Number(r.cashLimit) : DEFAULT_POS_PERMISSIONS.cashLimit,
    allowCashAboveLimit: typeof r.allowCashAboveLimit === 'boolean' ? r.allowCashAboveLimit : DEFAULT_POS_PERMISSIONS.allowCashAboveLimit,
    netProfitIncludeExpenses: typeof r.netProfitIncludeExpenses === 'boolean' ? r.netProfitIncludeExpenses : DEFAULT_POS_PERMISSIONS.netProfitIncludeExpenses,
    netProfitIncludeOldGold: typeof r.netProfitIncludeOldGold === 'boolean' ? r.netProfitIncludeOldGold : DEFAULT_POS_PERMISSIONS.netProfitIncludeOldGold,
    netProfitIncludePurchases: typeof r.netProfitIncludePurchases === 'boolean' ? r.netProfitIncludePurchases : DEFAULT_POS_PERMISSIONS.netProfitIncludePurchases,
    // Before the split, one switch covered both kinds of old gold: keep what was chosen.
    netProfitIncludeCounterOldGold: typeof r.netProfitIncludeCounterOldGold === 'boolean' ? r.netProfitIncludeCounterOldGold
      : typeof r.netProfitIncludeOldGold === 'boolean' ? r.netProfitIncludeOldGold : DEFAULT_POS_PERMISSIONS.netProfitIncludeCounterOldGold,
    netProfitIncludeRefunds: typeof r.netProfitIncludeRefunds === 'boolean' ? r.netProfitIncludeRefunds : DEFAULT_POS_PERMISSIONS.netProfitIncludeRefunds,
    netProfitIncludeCancelledAdvances: typeof r.netProfitIncludeCancelledAdvances === 'boolean' ? r.netProfitIncludeCancelledAdvances : DEFAULT_POS_PERMISSIONS.netProfitIncludeCancelledAdvances,
    netProfitIncludeChange: typeof r.netProfitIncludeChange === 'boolean' ? r.netProfitIncludeChange : DEFAULT_POS_PERMISSIONS.netProfitIncludeChange,
    alerts: normalizeAlertSettings(r.alerts),
  }
}

/**
 * Why this much cash cannot be taken (null = fine). Above the limit only the admin can accept,
 * and only when "Allow cash above the limit" is on; then the caller asks to confirm.
 */
/** GST invoices: cash above this is never accepted, whatever the shop's own setting (government rule, Income Tax s.269ST). */
export const GST_CASH_LIMIT = 199000
export const gstCashBlocked = (cash: number, earlierCash = 0): string | null => {
  if (!(cash + earlierCash > GST_CASH_LIMIT)) return null
  const room = Math.max(0, GST_CASH_LIMIT - earlierCash)
  return `GST invoice: cash above ₹${GST_CASH_LIMIT.toLocaleString('en-IN')} is not allowed (government rule).`
    + (earlierCash > 0 ? ` ₹${earlierCash.toLocaleString('en-IN')} was already paid in cash on this order, so at most ₹${room.toLocaleString('en-IN')} more can be cash.` : '')
    + ' Take the rest by UPI / card / bank.'
}

export const cashLimitCheck = (cash: number, role: string | null, p: PosPermissions | undefined): { blocked: string | null; needsConfirm: boolean } => {
  const perms = p || DEFAULT_POS_PERMISSIONS
  if (!(cash > perms.cashLimit)) return { blocked: null, needsConfirm: false }
  const limit = `₹${perms.cashLimit.toLocaleString('en-IN')}`
  if (role === 'admin' && perms.allowCashAboveLimit) return { blocked: null, needsConfirm: true }
  return {
    blocked: role === 'admin'
      ? `Cash above ${limit} is not accepted (Income Tax s.269ST). Take the rest by UPI / card / bank, or allow it in Store Settings → Staff Permissions.`
      : `Cash above ${limit} is not accepted. Take the rest by UPI / card / bank, or ask the admin.`,
    needsConfirm: false,
  }
}

export interface StoreSettingsInput {
  name: string
  ownerName: string
  phone: string
  email: string
  address: string
  instagramHandle: string
  gstEnabled: boolean
  defaultGstRate: number
  defaultGstMode: 'inclusive' | 'exclusive'
  lowStockThreshold: number
  expiryAlertDays: number
  accentColor: string
  businessType: string
  shopContactNumber: string
  gstin: string
  stateName: string
  stateCode: string
  posPermissions: PosPermissions
}

interface SettingsState {
  settings: StoreSettings | null
  loading: boolean
  saving: boolean
  fetchSettings: () => Promise<void>
  updateSettings: (input: StoreSettingsInput) => Promise<{ error: string | null }>
  uploadLogo: (file: File) => Promise<{ url: string | null; error: string | null }>
  clearLogo: () => Promise<{ error: string | null }>
  changePassword: (role: 'admin' | 'staff', newPassword: string) => Promise<{ error: string | null }>
}

async function urlToBase64(url: string): Promise<string | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onloadend = () => resolve(String(reader.result))
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

interface VariantStoreState {
  variantsMap: Record<string, ProductVariant[]>
  fetched: boolean
  fetchVariants: () => Promise<void>
  refetchVariants: () => Promise<void>
  getVariants: (productId: string) => ProductVariant[]
  getDefaultVariant: (productId: string) => ProductVariant | null
  hasVariants: (productId: string | number) => boolean
}

interface VariantModalState {
  product: Product | null
  open: boolean
  openVariantModal: (product: Product) => void
  closeVariantModal: () => void
}

type SessionFallback = {
  id?: string
  email?: string | null
  phone?: string | null
  user_metadata?: {
    name?: string
    mobile?: string
  }
}

const asRecord = (value: unknown): Record<string, unknown> => {
  if (typeof value === 'object' && value !== null) {
    return value as Record<string, unknown>
  }
  return {}
}

const readString = (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback)

const LEGACY_CATEGORY_NAMES = new Set<string>()

const toAuthUser = (profile: unknown, fallback?: SessionFallback): AuthUser => {
  const profileRow = asRecord(profile)
  const fallbackMeta = asRecord(fallback?.user_metadata)
  const email = String(profileRow.email || fallback?.email || '')
  const isAdmin = profileRow.role === 'admin'

  return {
    id: String(profileRow.id || fallback?.id || ''),
    name: String(profileRow.name || fallbackMeta.name || fallback?.email || 'Customer'),
    email,
    mobile: String(profileRow.mobile || fallbackMeta.mobile || fallback?.phone || ''),
    role: isAdmin ? 'admin' : 'customer',
    avatarUrl: readString(profileRow.avatar_url) || undefined,
  }
}

const mapDbProduct = (input: unknown, categoriesById: Record<string, string> = {}): Product => {
  const p = asRecord(input)
  const categoryId = typeof p.category_id === 'string' || typeof p.category_id === 'number' ? p.category_id : null
  const image = readString(p.image_url) || readString(p.image) || '/product-placeholder.svg'
  const remedy = Array.isArray(p.remedy)
    ? p.remedy.filter((entry): entry is string => typeof entry === 'string')
    : []

  return {
    id: String(p.id || ''),
    name: readString(p.name, 'Product'),
    category: categoriesById[String(categoryId)] || (() => {
      const legacyCategory = readString(p.category).trim()
      return LEGACY_CATEGORY_NAMES.has(legacyCategory.toLowerCase()) ? '' : legacyCategory
    })(),
    categoryId,
    remedy,
    price: toNumber(p.price, 0),
    offerPrice: p.offer_price != null ? toNumber(p.offer_price, 0) : null,
    unitType: normalizeUnitType(p.unit_type, 'unit'),
    unitLabel: readString(p.unit_label, 'piece'),
    baseQuantity: toNumber(p.base_quantity, 1),
    stockQuantity: toNumber(p.stock_quantity, 0),
    stockUnit: readString(p.stock_unit, 'piece'),
    allowDecimalQuantity: Boolean(p.allow_decimal_quantity),
    predefinedOptions: Array.isArray(p.predefined_options) ? p.predefined_options as QuantityOption[] : [],
    isActive: p.is_active !== false,
    sortOrder: toNumber(p.sort_order, 0),
    unit: readString(p.unit, '100g'),
    rating: toNumber(p.rating, 4.7),
    stock: Math.floor(toNumber(p.stock_quantity ?? p.stock, 0)),
    description: readString(p.description),
    descriptionTa: readString(p.description_ta),
    benefits: readString(p.benefits),
    benefitsTa: readString(p.benefits_ta),
    image,
    imageUrl: image,
    hasVariants: Boolean(p.has_variants),
    hasSpecialOffer: Boolean(p.has_special_offer),
    specialOfferNote: readString(p.special_offer_note) || null,
    specialOfferCost: p.special_offer_cost != null ? toNumber(p.special_offer_cost, 0) : null,

    // POS inventory mapping
    sku: readString(p.sku),
    barcode: readString(p.barcode),
    brand: readString(p.brand),
    purchasePrice: toNumber(p.purchase_price, 0),
    mrp: toNumber(p.mrp, 0),
    gstPercent: p.gst_percent == null || p.gst_percent === '' ? null : toNumber(p.gst_percent, 0),
    gstMode: p.gst_mode === 'inclusive' || p.gst_mode === 'exclusive' ? p.gst_mode : null,
    openingStock: toNumber(p.opening_stock, 0),
    lowStockAlert: toNumber(p.low_stock_alert, 5),
    supplier: readString(p.supplier),
    size: readString(p.size),
    color: readString(p.color),
    expiryDate: readString(p.expiry_date) || null,
    mfgDate: readString(p.mfg_date) || null,
    location: readString(p.location) || null,

    metalType: normalizeMetalType(p.metal_type),
    metalName: readString(p.metal_name),
    purity: readString(p.purity),
    grossWeight: toNumber(p.gross_weight, 0),
    stoneWeight: toNumber(p.stone_weight, 0),
    netWeight: toNumber(p.net_weight, 0),
    makingCharge: toNumber(p.making_charge, 0),
    makingChargeType: normalizeMakingChargeType(p.making_charge_type),
    wastage: toNumber(p.wastage, 0),
    wastageType: normalizeWastageType(p.wastage_type),
    stoneCharge: toNumber(p.stone_charge, 0),
    otherCharge: toNumber(p.other_charge, 0),
    huid: readString(p.huid),
    pieces: normalizePieces(p.pieces),
    designNumber: readString(p.design_number),
    subcategory: readString(p.subcategory),
    otherWeight: toNumber(p.other_weight, 0),
    hallmarkStatus: normalizeHallmarkStatus(p.hallmark_status),
    stoneDetails: normalizeStoneDetails(p.stone_details),
    itemStatus: normalizeItemStatus(p.item_status),
  }
}

// --- Auth Store ---
export const useAuthStore = create<AuthState>()(
  persist(
    (set, get): AuthState => ({
      user: null,
      loading: true,
      isAuthenticated: () => !!get().user,
      isAdmin: () => get().user?.role === 'admin',
      setAuth: (user: AuthUser | null) => set({ user, loading: false }),
      logout: async () => {
        await supabase.auth.signOut()
        set({ user: null, loading: false })
      },
      initialize: async () => {
        set({ loading: true })
        try {
          const { data: { session } } = await supabase.auth.getSession()
          if (session?.user) {
            let { data: profile } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', session.user.id)
              .single()

            const meta = session.user.user_metadata || {}
            const email = session.user.email || ''
            const metaName  = String(meta.full_name || meta.name || (email ? email.split('@')[0] : 'Customer'))
            const metaMobile = String(meta.mobile || meta.phone || '')

            if (!profile) {
              // Bootstrap profile for users signed up before the DB trigger existed
              const role = 'customer'
              const { data: upserted } = await supabase
                .from('profiles')
                .upsert({
                  id: session.user.id,
                  email,
                  name: metaName,
                  mobile: metaMobile,
                  role,
                }, { onConflict: 'id' })
                .select()
                .single()
              profile = upserted
            } else {
              // Profile exists — backfill missing fields from user_metadata
              // (handles users who signed up before phone field was added to the form)
              const needsUpdate: Record<string, string> = {}
              if (!profile.mobile && metaMobile) needsUpdate.mobile = metaMobile
              if (!profile.name   && metaName)   needsUpdate.name   = metaName
              if (!profile.email  && email)       needsUpdate.email  = email

              if (Object.keys(needsUpdate).length > 0) {
                const { data: updated } = await supabase
                  .from('profiles')
                  .update(needsUpdate)
                  .eq('id', session.user.id)
                  .select()
                  .single()
                if (updated) profile = updated
              }
            }

            set({ user: toAuthUser(profile, session.user) })
          } else {
            set({ user: null })
          }
        } catch (e) {
          console.error('Auth init error', e)
        } finally {
          set({ loading: false })
        }
      }
    }),
    { name: 'jewellery-pos-auth' }
  )
)

// --- Product Store ---
export const useProductStore = create<ProductState>((set, get) => ({
  products: [],
  loading: false,
  error: null,
  lastFetch: 0,
  fetchProducts: async (force = false) => {
    if (!force && Date.now() - get().lastFetch < 300000 && get().products.length > 0) return

    if (!isSupabaseConfigured) {
      set({
        products: [],
        loading: false,
        error: 'Supabase is not configured',
        lastFetch: Date.now(),
      })
      return
    }

    set({ loading: true, error: null })
    try {
      const [{ data, error }, { data: categoryData }] = await Promise.all([
        fetchAllProducts(),
        fetchAllCategories(),
      ])

      if (error) throw error

      const categoriesById = Object.fromEntries(
        (categoryData || []).map(category => [String(category.id), String(category.name_en || '').trim()]),
      )
      const normalized = (data || []).map(product => mapDbProduct(product, categoriesById))

      set({ products: normalized, loading: false, lastFetch: Date.now() })
    } catch (err) {
      set({
        error: getErrorMessage(err, 'Unable to fetch products'),
        loading: false,
      })
    }
  }
}))

// --- Variant Store ---
export const useVariantStore = create<VariantStoreState>()((set, get) => ({
  variantsMap: {},
  fetched: false,
  fetchVariants: async () => {
    if (get().fetched) return
    const { data } = await fetchAllVariants()
    const map: Record<string, ProductVariant[]> = {}
    for (const v of data) {
      if (!map[v.productId]) map[v.productId] = []
      map[v.productId].push(v)
    }
    set({ variantsMap: map, fetched: true })
  },
  refetchVariants: async () => {
    set({ fetched: false })
    const { data } = await fetchAllVariants()
    const map: Record<string, ProductVariant[]> = {}
    for (const v of data) {
      if (!map[v.productId]) map[v.productId] = []
      map[v.productId].push(v)
    }
    set({ variantsMap: map, fetched: true })
  },
  getVariants: (productId) => get().variantsMap[String(productId)] || [],
  getDefaultVariant: (productId) => {
    const variants = get().variantsMap[String(productId)] || []
    return variants.find(v => v.isDefault) || variants[0] || null
  },
  hasVariants: (productId) => (get().variantsMap[String(productId)] || []).length > 0,
}))

// --- Variant Selector Modal Store ---
export const useVariantModalStore = create<VariantModalState>()((set) => ({
  product: null,
  open: false,
  openVariantModal: (product) => set({ product, open: true }),
  closeVariantModal: () => set({ open: false, product: null }),
}))

// --- Store Settings State ---
export const useSettingsStore = create<SettingsState>()((set) => ({
  settings: null,
  loading: false,
  saving: false,
  fetchSettings: async () => {
    set({ loading: true })
    if (isSupabaseConfigured) {
      let { data, error } = await supabase.from('store_settings').select('*').limit(1).single()
      if (error || !data) {
        // Locked database without a shop login yet (login screen, public pages): the safe public profile
        const pub = await supabase.rpc('get_public_shop_profile')
        if (!pub.error && pub.data) { data = pub.data as typeof data; error = null }
      }
      if (!error && data) {
        const logoUrl: string | null = data.logo_url || null
        set({
          settings: {
            name: data.name,
            ownerName: data.owner_name,
            phone: data.phone,
            email: data.email || '',
            address: data.address,
            instagramHandle: String(data.instagram_handle || '').trim().replace(/^@+/, ''),
            gstEnabled: data.gst_enabled,
            defaultGstRate: data.default_gst_rate == null ? 3 : Number(data.default_gst_rate),
            defaultGstMode: data.default_gst_mode === 'inclusive' ? 'inclusive' : 'exclusive',
            lowStockThreshold: Number(data.low_stock_threshold ?? 5),
            expiryAlertDays: Number(data.expiry_alert_days ?? 30),
            logoUrl,
            logoBase64: null,
            accentColor: data.accent_color || BRAND_ACCENT,
            businessType: data.business_type || '',
            shopContactNumber: data.shop_contact_number || '',
            gstin: String(data.gstin || ''),
            stateName: String(data.state_name || ''),
            stateCode: String(data.state_code || ''),
            posPermissions: normalizePosPermissions(data.pos_permissions),
          },
          loading: false
        })
        if (logoUrl) {
          const base64 = await urlToBase64(logoUrl)
          if (base64) {
            set((state) => state.settings ? { settings: { ...state.settings, logoBase64: base64 } } : state)
          }
        }
        return
      }
    }
    // Fallback/Demo settings
    set({
      settings: {
        name: BRAND_EN,
        ownerName: BRAND_OWNER_NAME,
        phone: BRAND_PHONE_DISPLAY,
        email: '',
        address: BRAND_ADDRESS,
        instagramHandle: BRAND_INSTAGRAM,
        gstEnabled: false,
        defaultGstRate: 3,
        defaultGstMode: 'exclusive',
        lowStockThreshold: 5,
        expiryAlertDays: 30,
        logoUrl: null,
        logoBase64: null,
        accentColor: BRAND_ACCENT,
        businessType: '',
        shopContactNumber: '',
        gstin: '',
        stateName: '',
        stateCode: '',
        posPermissions: DEFAULT_POS_PERMISSIONS,
      },
      loading: false
    })
  },
  updateSettings: async (input) => {
    if (!isSupabaseConfigured) {
      set((state) => state.settings ? { settings: { ...state.settings, ...input } } : state)
      return { error: null }
    }
    set({ saving: true })
    const { error } = await supabase.from('store_settings').update({
      name: input.name,
      owner_name: input.ownerName,
      phone: input.phone,
      email: input.email,
      address: input.address,
      instagram_handle: input.instagramHandle,
      gst_enabled: input.gstEnabled,
      default_gst_rate: input.defaultGstRate,
      default_gst_mode: input.defaultGstMode,
      low_stock_threshold: input.lowStockThreshold,
      expiry_alert_days: input.expiryAlertDays,
      accent_color: input.accentColor,
      business_type: input.businessType,
      shop_contact_number: input.shopContactNumber,
      updated_at: new Date().toISOString(),
    }).eq('id', 1)
    if (error) { set({ saving: false }); return { error: error.message } }
    // Saved separately: these columns come with the jewellery database update.
    const { error: extraError } = await supabase.from('store_settings').update({
      gstin: input.gstin.trim().toUpperCase(),
      state_name: input.stateName.trim(),
      state_code: input.stateCode.trim(),
      pos_permissions: input.posPermissions,
    }).eq('id', 1)
    set({ saving: false })
    set((state) => state.settings ? { settings: { ...state.settings, ...input, gstin: input.gstin.trim().toUpperCase() } } : state)
    if (extraError) {
      return { error: 'Shop details saved. GSTIN / state / staff permissions need the database update: run supabase/migrations/jewellery_pos.sql again.' }
    }
    return { error: null }
  },
  uploadLogo: async (original) => {
    if (!isSupabaseConfigured) {
      return { url: null, error: 'Supabase is required to upload a logo' }
    }
    const file = await compressImage(original, 600, 0.9)
    if (file.size > 1024 * 1024) return { url: null, error: 'The logo is still over 1 MB after shrinking: use a smaller image.' }
    const ext = file.name.split('.').pop() || 'png'
    const path = `logo-${Date.now()}.${ext}`
    const { error: uploadError } = await supabase.storage.from('branding').upload(path, file, { upsert: true, contentType: file.type, cacheControl: LONG_CACHE })
    if (uploadError) return { url: null, error: uploadError.message }
    const { data: pub } = supabase.storage.from('branding').getPublicUrl(path)
    const url = pub.publicUrl
    const { error: dbError } = await supabase.from('store_settings').update({ logo_url: url, updated_at: new Date().toISOString() }).eq('id', 1)
    if (dbError) return { url: null, error: dbError.message }
    const base64 = await urlToBase64(url)
    set((state) => state.settings ? { settings: { ...state.settings, logoUrl: url, logoBase64: base64 } } : state)
    return { url, error: null }
  },
  clearLogo: async () => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is required to remove the logo' }
    }
    const { error } = await supabase.from('store_settings').update({ logo_url: null, updated_at: new Date().toISOString() }).eq('id', 1)
    if (error) return { error: error.message }
    set((state) => state.settings ? { settings: { ...state.settings, logoUrl: null, logoBase64: null } } : state)
    return { error: null }
  },
  changePassword: async (role, newPassword) => {
    if (!isSupabaseConfigured) {
      return { error: 'Supabase is required to change the password' }
    }
    const column = role === 'admin' ? 'admin_password' : 'staff_password'
    const { error } = await supabase.from('store_settings').update({ [column]: newPassword, updated_at: new Date().toISOString() }).eq('id', 1)
    if (error) return { error: error.message }
    return { error: null }
  },
}))

// --- Admin Auth Store ---
export type AdminRole = 'admin' | 'staff' | null

/**
 * Opens the shop's Supabase login through the shop-session Edge Function (the passcode is checked
 * again on the server). Returns a message when the POS cannot work without it, else null.
 */
async function openShopSession(login: string, passcode: string): Promise<string | null> {
  if (!isSupabaseConfigured) return null
  try {
    const { data, error } = await supabase.functions.invoke('shop-session', { body: { login, passcode } })
    const r = (data || {}) as { access_token?: string; refresh_token?: string; error?: string }
    if (!error && r.access_token && r.refresh_token) {
      const { error: setErr } = await supabase.auth.setSession({ access_token: r.access_token, refresh_token: r.refresh_token })
      if (!setErr) return null
    }
    let message = r.error || ''
    if (!message && error && 'context' in error) {
      try { message = String(((await (error as { context: Response }).context.json()) as { error?: string }).error || '') } catch { /* no body */ }
    }
    // Only a problem once the database is locked down; before that the POS works without it.
    const { data: profile } = await supabase.rpc('get_public_shop_profile')
    const locked = Boolean((profile as { portal_locked?: boolean } | null)?.portal_locked)
    return locked ? (message || 'The shop sign-in service is not reachable. Check the shop-session Edge Function.') : null
  } catch {
    return null
  }
}

/** Panels a staff login opens when none are saved yet (the shared staff default). */
export const DEFAULT_STAFF_PANELS = ['billing', 'inventory', 'metal_rates', 'schemes', 'sales_desk', 'advance_orders', 'history', 'customers', 'customer_events']

/** The passcode the app uses for admin until one is saved in Settings. */
export const builtinAdminPasscode = () => String(import.meta.env.VITE_ADMIN_PASSWORD || import.meta.env.VITE_PORTAL_PASSWORD || 'admin123').trim()

interface AdminAuthState {
  isLoggedIn: boolean
  role: AdminRole
  adminId: string | null
  /** Staff: the panels this login may open (null = default list) */
  panels: string[] | null
  /** Staff member's name for a personal login */
  staffName: string | null
  login: (portalId: string, password: string) => Promise<AdminRole | false>
  /** Why the last sign-in failed (shown on the login screen) */
  lastError: string
  logout: () => void
}

export const useAdminAuthStore = create<AdminAuthState>()(
  persist(
    (set) => ({
      isLoggedIn: false,
      role: null,
      adminId: null,
      panels: null,
      staffName: null,
      lastError: '',
      login: async (portalId: string, password: string) => {
        const trimmedId = String(portalId || '').trim()
        const trimmedPass = String(password || '').trim()
        set({ lastError: '' })
        // After the passcode is accepted, the shop's database login is opened (needed once the lock-down is on).
        const accept = async (state: { role: 'admin' | 'staff'; panels: string[] | null; staffName: string | null }) => {
          const problem = await openShopSession(trimmedId, trimmedPass)
          if (problem) { set({ lastError: problem }); return false as const }
          set({ isLoggedIn: true, role: state.role, adminId: trimmedId, panels: state.panels, staffName: state.staffName })
          void useSettingsStore.getState().fetchSettings()
          return state.role
        }

        // Passcodes saved in Settings are checked in the database (personal staff passcodes are hashed there).
        let sharedPanels: string[] | null = null
        if (isSupabaseConfigured) {
          const { data, error } = await supabase.rpc('pos_login', { p_login: trimmedId, p_pass: trimmedPass })
          if (!error && data && typeof data === 'object') {
            const r = data as { role?: string | null; name?: string; panels?: unknown; use_builtin?: boolean }
            const panels = Array.isArray(r.panels) ? r.panels.map(String) : null
            if (r.role === 'admin') return accept({ role: 'admin', panels: null, staffName: null })
            if (r.role === 'staff') return accept({ role: 'staff', panels, staffName: r.name || null })
            if (!r.use_builtin) return false
            sharedPanels = panels
          }
        }

        // DB-stored credentials (set via Store Settings > Change Password) take priority
        // over .env when present, so a password change actually takes effect.
        let dbRow: { admin_id?: string | null; admin_password?: string | null; staff_id?: string | null; staff_password?: string | null } | null = null
        if (isSupabaseConfigured) {
          const { data } = await supabase.from('store_settings').select('admin_id, admin_password, staff_id, staff_password').eq('id', 1).maybeSingle()
          dbRow = data
        }

        // 1. Check Admin Credentials (DB override, else VITE_ADMIN_ID/VITE_PORTAL_ID, else 'admin')
        const adminId = String(dbRow?.admin_id || import.meta.env.VITE_ADMIN_ID || import.meta.env.VITE_PORTAL_ID || 'admin').trim()
        const adminPass = String(dbRow?.admin_password || import.meta.env.VITE_ADMIN_PASSWORD || import.meta.env.VITE_PORTAL_PASSWORD || 'admin123').trim()

        if (trimmedId === adminId && trimmedPass === adminPass) {
          return accept({ role: 'admin', panels: null, staffName: null })
        }

        // 2. Check Staff Credentials (DB override, else VITE_STAFF_ID, else 'staff')
        const staffId = String(dbRow?.staff_id || import.meta.env.VITE_STAFF_ID || 'staff').trim()
        const staffPass = String(dbRow?.staff_password || import.meta.env.VITE_STAFF_PASSWORD || 'staff123').trim()

        if (trimmedId === staffId && trimmedPass === staffPass) {
          return accept({ role: 'staff', panels: sharedPanels, staffName: null })
        }

        return false
      },
      logout: () => {
        void supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
        set({ isLoggedIn: false, role: null, adminId: null, panels: null, staffName: null, lastError: '' })
      },
    }),
    {
      name: 'jewellery-pos-admin-session',
      // Using sessionStorage so the session is cleared when the tab is closed
      storage: {
        getItem: (name) => {
          const str = sessionStorage.getItem(name)
          if (!str) return null
          return JSON.parse(str)
        },
        setItem: (name, value) => {
          sessionStorage.setItem(name, JSON.stringify(value))
        },
        removeItem: (name) => {
          sessionStorage.removeItem(name)
        }
      }
    }
  )
)
