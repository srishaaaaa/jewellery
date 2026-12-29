import { readJewellerySnapshot, type JewellerySnapshot } from './jewellery'

export type UnitType = 'unit' | 'weight' | 'volume' | 'bundle'

export type QuantityOption = {
  quantity: number
  unit: string
  label: string
}

export type StructuredOrderItem = {
  product_id:   string | null   // products.id (UUID or numeric string)
  variant_id:   string | null   // product_variants.id (UUID) — null for non-variant items
  variant_name: string | null   // snapshot of variant name at order time
  name: string
  quantity: number
  unit: string
  unit_type: UnitType
  base_quantity: number
  base_price: number
  line_total: number
  image_url: string | null
  source?: 'catalogue' | 'manual'
  is_manual?: boolean
  category?: string | null
  note?: string | null
  /** Special offer / free gift given with this line item at billing time, e.g. "Free gift: sample sachet". */
  special_offer_note?: string | null
  /** Store's cost of giving away that free gift/offer, separate from the note text. */
  special_offer_cost?: number | null
  /** Jewellery pricing snapshot (rate, weights, charges) frozen at billing time. */
  jewellery?: JewellerySnapshot | null
  /** This line's GST (product-wise GST); absent on bills saved before it */
  gst_rate?: number
  tax_mode?: 'inclusive' | 'exclusive'
  taxable_value?: number
  gst_amount?: number
}

type UnitFactors = Record<string, number>

const WEIGHT_FACTORS: UnitFactors = {
  mg: 0.001,
  g: 1,
  kg: 1000,
}

const VOLUME_FACTORS: UnitFactors = {
  ml: 1,
  l: 1000,
}

const DISPLAY_NO_SPACE_UNITS = new Set(['mg', 'g', 'kg', 'ml', 'l'])

const DEFAULT_UNIT_LABEL: Record<UnitType, string> = {
  unit: 'piece',
  weight: 'g',
  volume: 'ml',
  bundle: 'bundle',
}

const INR_CURRENCY = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  currencyDisplay: 'symbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const clampTo = (value: number, min = 0) => (value < min ? min : value)

export const roundTo = (value: number, places = 2) => {
  const factor = 10 ** places
  return Math.round((value + Number.EPSILON) * factor) / factor
}

export const toNumber = (value: unknown, fallback = 0) => {
  if (value === null || value === undefined) return fallback
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export const safeId = (id: unknown): number | null => {
  const n = Number(id)
  return Number.isFinite(n) && n !== 0 ? n : null
}

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

export const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Cash', qr: 'UPI', upi: 'UPI', card: 'Card', bank: 'Bank Transfer', cheque: 'Cheque',
  credit: 'Credit', online: 'Online', advance: 'Advance', exchange: 'Exchange Credit', old_gold: 'Old Gold',
}

/** Payment methods offered at the counter (keys stored on the bill). */
export const COUNTER_PAYMENT_METHODS = ['cash', 'qr', 'card', 'bank', 'cheque'] as const
export type CounterPaymentMethod = typeof COUNTER_PAYMENT_METHODS[number]

/**
 * Key in a bill's split_details holding the UPI / card / bank / cheque reference number.
 * Kept there so every invoice view that already passes split_details shows it.
 */
export const PAYMENT_REFERENCE_KEY = 'reference'

/** The method → amount entries of a bill's split_details (without the reference number). */
export const splitPaymentParts = (splitDetails: unknown): Array<[string, number]> =>
  splitDetails && typeof splitDetails === 'object'
    ? Object.entries(splitDetails as Record<string, unknown>)
      .filter(([k, v]) => k !== PAYMENT_REFERENCE_KEY && Number(v) > 0)
      .map(([k, v]) => [k, Number(v)])
    : []

/** Payment split rows for the bill ([label, amount] per method), empty unless it was a mixed payment. */
export const paymentSplitRows = (splitDetails: unknown): Array<[string, number]> =>
  splitPaymentParts(splitDetails).map(([k, v]) => [PAYMENT_LABELS[k] || k, v])

// ── Money taken, by payment method ──────────────────────────────────────────
/** Boxes in display order: counter methods, then money settled from the customer's scheme / advance / old gold. */
export const PAYMENT_BOXES = [
  ['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank'], ['cheque', 'Cheque'],
  ['scheme', 'Scheme'], ['advance', 'Advance'], ['exchange', 'Old Gold'], ['other', 'Other'],
] as const
export type PaymentBoxKey = typeof PAYMENT_BOXES[number][0]
export type PaymentTotals = Record<PaymentBoxKey, { amount: number; bills: number }>

export const paymentBoxKey = (method: unknown): PaymentBoxKey => {
  const m = String(method || '').trim().toLowerCase()
  if (m === 'qr' || m === 'upi' || m === 'online') return 'upi'
  if (m === 'cash' || m === 'card' || m === 'bank' || m === 'cheque') return m
  return 'other'
}

export const emptyPaymentTotals = (): PaymentTotals =>
  Object.fromEntries(PAYMENT_BOXES.map(([k]) => [k, { amount: 0, bills: 0 }])) as PaymentTotals

type PaymentBill = {
  total: unknown; payment_mode?: unknown; payment_method?: unknown; split_details?: unknown
  scheme_amount_used?: unknown; advance_amount_used?: unknown; exchange_amount?: unknown
}

/**
 * Adds one bill to the totals. A mixed payment counts each part under its own method (₹200 cash + ₹300 UPI ->
 * ₹200 in Cash, ₹300 in UPI). Money from a scheme, an advance or old gold goes to its own box. For a credit bill
 * paid later, pass its payments (each part payment under the method it was paid by).
 */
export const addBillPayments = (totals: PaymentTotals, bill: PaymentBill, laterPayments?: Array<{ amount: unknown; method: unknown }>) => {
  const used = new Set<PaymentBoxKey>()
  const put = (key: PaymentBoxKey, amount: number) => {
    if (!(amount > 0)) return
    totals[key].amount = Math.round((totals[key].amount + amount) * 100) / 100
    used.add(key)
  }
  const total = Number(bill.total) || 0
  const scheme = Number(bill.scheme_amount_used) || 0
  const advance = Number(bill.advance_amount_used) || 0
  const exchange = Number(bill.exchange_amount) || 0
  put('scheme', scheme); put('advance', advance); put('exchange', exchange)
  const counter = Math.max(0, Math.round((total - scheme - advance - exchange) * 100) / 100)
  const mode = String(bill.payment_mode || bill.payment_method || '').trim().toLowerCase()
  const parts = splitPaymentParts(bill.split_details)
  if (laterPayments && laterPayments.length) {
    for (const p of laterPayments) put(paymentBoxKey(p.method), Number(p.amount) || 0)
  } else if (mode === 'split' && parts.length) {
    for (const [k, v] of parts) put(paymentBoxKey(k), v)
  } else {
    put(paymentBoxKey(mode), counter)
  }
  used.forEach((k) => { totals[k].bills += 1 })
}

/** "Paid from Scheme (SCH000001 · 1.000 g @ ₹7,000/g)" */
export const schemePaidLabel = (schemeNumber?: string | null, gramsUsed?: number | null, goldRate?: number | null) => {
  const grams = gramsUsed && gramsUsed > 0 && goldRate && goldRate > 0 ? ` · ${gramsUsed.toFixed(3)} g @ ${formatCurrency(goldRate)}/g` : ''
  return `Paid from Scheme${schemeNumber || grams ? ` (${[schemeNumber, grams.replace(/^ · /, '')].filter(Boolean).join(' · ')})` : ''}`
}

/** "split" + { cash: 300, qr: 200 } -> "Split (Cash ₹300 + QR ₹200)"; other modes -> "Cash", "QR", ...; plus " · Ref 1234" when recorded. */
export const formatPaymentMode = (mode: unknown, splitDetails?: unknown): string => {
  const m = String(mode || '').trim().toLowerCase()
  const ref = splitDetails && typeof splitDetails === 'object' ? String((splitDetails as Record<string, unknown>)[PAYMENT_REFERENCE_KEY] || '').trim() : ''
  const suffix = ref ? ` · Ref ${ref}` : ''
  if (m === 'split') {
    const parts = splitPaymentParts(splitDetails)
      .map(([k, v]) => `${PAYMENT_LABELS[k] || k} ₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`)
    if (parts.length) return `Split (${parts.join(' + ')})${suffix}`
  }
  return `${PAYMENT_LABELS[m] || String(mode || '')}${suffix}`
}

export const formatInvoiceNo = (invNo: unknown): string => {
  const raw = String(invNo || '').trim()
  if (/^DEP-/i.test(raw)) return raw // advance order numbers keep their own format
  const base = raw.replace(/^INV/i, '').replace(/[^\d]/g, '')
  if (!base) return 'INV10000001'

  // Sequential bills stored with 16 digits (INV0000000000000025) are shown in the
  // 8-digit style new bills use (INV10000025) - same counter, same number space.
  if (/^\d{16}$/.test(base) && Number(base) < 90000000) return `INV${10000000 + Number(base)}`

  // If already has full timestamp (15+ digits), just use it as-is
  if (base.length >= 15) return `INV${base}`

  if (/^\d{8}$/.test(base)) return `INV${base}`

  const matchDigits = base.match(/\d+/g)
  if (matchDigits) {
    const joined = matchDigits.join('')
    if (joined.length >= 8) return `INV${joined.slice(-8)}`
    return `INV${joined.padStart(8, '0')}`
  }

  let hash = 0
  for (let i = 0; i < base.length; i++) {
    hash = (hash << 5) - hash + base.charCodeAt(i)
    hash |= 0
  }
  return `INV${String(Math.abs(hash) % 89999999 + 10000000)}`
}



export const normalizeUnitType = (value: unknown, fallback: UnitType = 'unit'): UnitType => {
  const raw = String(value || '').trim().toLowerCase()
  if (raw === 'unit' || raw === 'weight' || raw === 'volume' || raw === 'bundle') {
    return raw
  }
  return fallback
}

export const normalizeOrderMode = (value: unknown): 'online' | 'offline' => {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '')

  if (raw === 'offline') return 'offline'
  return 'online'
}

const normalizeUnitToken = (value: string) => {
  const token = value.trim().toLowerCase()
  if (!token) return ''
  if (token === 'liter' || token === 'litre' || token === 'liters' || token === 'litres') return 'l'
  if (token === 'milliliter' || token === 'millilitre' || token === 'milliliters' || token === 'millilitres') return 'ml'
  if (token === 'piece' || token === 'pieces' || token === 'pcs' || token === 'pc') return 'piece'
  if (token === 'bundles') return 'bundle'
  return token
}

export const inferUnitTypeFromLabel = (label: unknown): UnitType => {
  const unit = normalizeUnitToken(String(label || ''))
  if (unit in WEIGHT_FACTORS) return 'weight'
  if (unit in VOLUME_FACTORS) return 'volume'
  if (unit === 'bundle') return 'bundle'
  return 'unit'
}

export const normalizeUnitLabel = (label: unknown, unitType: UnitType) => {
  const token = normalizeUnitToken(String(label || ''))
  if (!token) return DEFAULT_UNIT_LABEL[unitType]
  return token
}

export const normalizeBaseQuantity = (value: unknown, unitType: UnitType) => {
  const parsed = toNumber(value, unitType === 'unit' || unitType === 'bundle' ? 1 : 0)
  if (parsed <= 0) {
    return unitType === 'unit' || unitType === 'bundle' ? 1 : 100
  }
  return roundTo(parsed, 3)
}

export const parseLegacyUnit = (rawUnit: unknown) => {
  const unitRaw = String(rawUnit || '').trim().toLowerCase()
  if (!unitRaw) {
    return {
      unitType: 'unit' as UnitType,
      unitLabel: 'piece',
      baseQuantity: 1,
    }
  }

  const match = unitRaw.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-z]+)$/i)
  if (match) {
    const unitLabel = normalizeUnitToken(match[2])
    const unitType = inferUnitTypeFromLabel(unitLabel)
    return {
      unitType,
      unitLabel: normalizeUnitLabel(unitLabel, unitType),
      baseQuantity: normalizeBaseQuantity(Number(match[1]), unitType),
    }
  }

  const inferredType = inferUnitTypeFromLabel(unitRaw)
  return {
    unitType: inferredType,
    unitLabel: normalizeUnitLabel(unitRaw, inferredType),
    baseQuantity: inferredType === 'unit' || inferredType === 'bundle' ? 1 : 100,
  }
}

const formatNumber = (value: number) => {
  const rounded = roundTo(value, 3)
  if (Number.isInteger(rounded)) {
    return String(rounded)
  }
  return String(rounded).replace(/\.0+$/, '').replace(/(\.[0-9]*?)0+$/, '$1')
}

const factorsForType = (unitType: UnitType): UnitFactors | null => {
  if (unitType === 'weight') return WEIGHT_FACTORS
  if (unitType === 'volume') return VOLUME_FACTORS
  return null
}

export const convertQuantityByUnitType = (
  quantity: number,
  fromUnit: unknown,
  toUnit: unknown,
  unitType: UnitType,
) => {
  const qty = toNumber(quantity, 0)
  const from = normalizeUnitToken(String(fromUnit || ''))
  const to = normalizeUnitToken(String(toUnit || ''))

  if (!Number.isFinite(qty)) return 0
  if (!from || !to || from === to) return qty

  const factors = factorsForType(unitType)
  if (!factors) {
    return qty
  }

  const fromFactor = factors[from]
  const toFactor = factors[to]
  if (!fromFactor || !toFactor) {
    return qty
  }

  return roundTo((qty * fromFactor) / toFactor, 6)
}

const parseOptionFromString = (
  value: string,
  unitType: UnitType,
  unitLabel: string,
): QuantityOption | null => {
  const raw = value.trim()
  if (!raw) return null

  const match = raw.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]+)?$/)
  if (!match) return null

  const quantity = toNumber(match[1], 0)
  if (quantity <= 0) return null

  const parsedUnit = match[2] ? normalizeUnitToken(match[2]) : unitLabel
  const normalizedQty = convertQuantityByUnitType(quantity, parsedUnit, unitLabel, unitType)

  return {
    quantity: normalizeSelectedQuantity(normalizedQty, unitType, true, 0.001),
    unit: unitLabel,
    label: formatCompactQuantity(normalizedQty, unitLabel),
  }
}

export const normalizePredefinedOptions = (
  raw: unknown,
  unitType: UnitType,
  unitLabel: string,
): QuantityOption[] => {
  if (!Array.isArray(raw)) {
    return []
  }

  const options: QuantityOption[] = []
  raw.forEach((entry) => {
    if (typeof entry === 'number') {
      if (entry > 0) {
        options.push({
          quantity: normalizeSelectedQuantity(entry, unitType, true, 0.001),
          unit: unitLabel,
          label: formatCompactQuantity(entry, unitLabel),
        })
      }
      return
    }

    if (typeof entry === 'string') {
      const parsed = parseOptionFromString(entry, unitType, unitLabel)
      if (parsed) options.push(parsed)
      return
    }

    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      const value = toNumber(obj.quantity ?? obj.value, 0)
      if (value <= 0) return

      const inputUnit = normalizeUnitToken(String(obj.unit || unitLabel))
      const normalizedQty = convertQuantityByUnitType(value, inputUnit, unitLabel, unitType)
      const label = String(obj.label || '').trim() || formatCompactQuantity(normalizedQty, unitLabel)

      options.push({
        quantity: normalizeSelectedQuantity(normalizedQty, unitType, true, 0.001),
        unit: unitLabel,
        label,
      })
    }
  })

  const deduped = options.filter((option, index, arr) =>
    arr.findIndex((item) => item.quantity === option.quantity && item.unit === option.unit) === index,
  )

  return deduped.sort((a, b) => a.quantity - b.quantity)
}

export const normalizeSelectedQuantity = (
  value: unknown,
  unitType: UnitType,
  allowDecimalQuantity: boolean,
  fallback: number,
) => {
  const parsed = toNumber(value, fallback)
  if (parsed <= 0) return fallback

  if (unitType === 'unit' || unitType === 'bundle') {
    return Math.max(1, Math.round(parsed))
  }

  if (!allowDecimalQuantity) {
    return Math.max(1, Math.round(parsed))
  }

  return Math.max(0.001, roundTo(parsed, 3))
}

// qty = number of packs/units the customer is buying (or, for a product explicitly marked
// "sold loose by weight/volume", the exact weighed amount — e.g. 2.3 for 2.3kg of rice).
// basePrice is the admin-entered price for ONE pack/unit (or one kg/L for a loose item).
// Rounding to a whole pack only applies to 'unit'/'bundle' items — the same rule
// normalizeSelectedQuantity and buildStructuredOrderItem already use, so a quantity that
// was allowed through as a decimal upstream isn't silently floored back to an integer here.
export const calculateLineTotal = (
  quantity: number | string,
  unitType: UnitType,
  _baseQuantity: number | string,
  basePrice: number | string,
) => {
  const safeQuantity = toNumber(quantity, 0)
  const safePrice = clampTo(toNumber(basePrice, 0), 0)
  const qty = unitType === 'unit' || unitType === 'bundle'
    ? Math.max(0, Math.round(safeQuantity))
    : Math.max(0, roundTo(safeQuantity, 3))
  return roundTo(safePrice * qty, 2)
}

// Single source of truth for variant product pricing.
// Variant = independent SKU: price is the flat price for that size; qty is number of units.
// NEVER multiply by weight/volume/baseQuantity.
export const variantLineTotal = (price: number, cartQty: number): number =>
  roundTo(price * Math.max(0, Math.round(cartQty)), 2)

export const formatCurrency = (value: number) => INR_CURRENCY.format(roundTo(value, 2)).replace(/\u00a0/g, ' ')

export const formatCompactQuantity = (quantity: number, unitLabel: string) => {
  const q = formatNumber(quantity)
  const unit = normalizeUnitToken(unitLabel)
  if (!unit) return q
  if (DISPLAY_NO_SPACE_UNITS.has(unit)) return `${q}${unit}`
  return `${q} ${unit}`
}

export const formatQuantityDisplay = (
  quantity: number,
  unitLabel: string,
  unitType: UnitType,
) => {
  const q = formatNumber(quantity)
  const unit = normalizeUnitToken(unitLabel)

  if (unitType === 'unit' && unit === 'piece') {
    return `${q} ${Number(q) === 1 ? 'piece' : 'pieces'}`
  }

  if (unitType === 'bundle' && unit === 'bundle') {
    return `${q} ${Number(q) === 1 ? 'bundle' : 'bundles'}`
  }

  return `${q} ${unit || DEFAULT_UNIT_LABEL[unitType]}`
}

// qty always means "how many packs/units" — always starts at 1.
export const getDefaultQuantityForProduct = (
  _input: { unitType: UnitType; baseQuantity: number; predefinedOptions?: QuantityOption[] },
) => 1

// Step is always 1 pack/unit — weight/volume labels are display-only.
export const getQuantityStepForProduct = (
  _input: { unitType: UnitType; baseQuantity: number; allowDecimalQuantity: boolean },
) => 1

export const calculateStockDeduction = (input: {
  quantity: number
  selectedUnit: string
  stockUnit: string
  unitType: UnitType
}) => {
  const converted = convertQuantityByUnitType(
    input.quantity,
    input.selectedUnit,
    input.stockUnit,
    input.unitType,
  )

  if (input.unitType === 'unit' || input.unitType === 'bundle') {
    return Math.max(0, Math.round(converted))
  }

  return Math.max(0, roundTo(converted, 3))
}

export const buildStructuredOrderItem = (input: {
  productId:   string | null   // products.id UUID — for variant items pass parentProductId
  variantId?:  string | null   // product_variants.id UUID
  variantName?: string | null  // snapshot for order history
  name: string
  quantity: number
  unit: string
  unitType: UnitType
  baseQuantity: number
  basePrice: number
  imageUrl?: string | null
  source?: 'catalogue' | 'manual'
  isManual?: boolean
  is_manual?: boolean
  category?: string | null
  note?: string | null
  specialOfferNote?: string | null
  specialOfferCost?: number | null
  jewellery?: JewellerySnapshot | null
  gst?: { rate: number; mode: 'inclusive' | 'exclusive'; taxable: number; amount: number } | null
}): StructuredOrderItem => {
  const safeQuantity = normalizeSelectedQuantity(
    input.quantity,
    input.unitType,
    input.unitType !== 'unit' && input.unitType !== 'bundle',
    input.unitType === 'unit' || input.unitType === 'bundle' ? 1 : normalizeBaseQuantity(input.baseQuantity, input.unitType),
  )

  const safeBaseQuantity = normalizeBaseQuantity(input.baseQuantity, input.unitType)
  const safeBasePrice = clampTo(toNumber(input.basePrice, 0), 0)
  const isManual = Boolean(input.isManual || input.is_manual || input.source === 'manual' || input.category === 'Unregistered')

  return {
    product_id:   input.productId,
    variant_id:   input.variantId   ? String(input.variantId)   : null,
    variant_name: input.variantName ? String(input.variantName) : null,
    name: String(input.name || 'Product'),
    quantity: safeQuantity,
    unit: normalizeUnitLabel(input.unit, input.unitType),
    unit_type: input.unitType,
    base_quantity: safeBaseQuantity,
    base_price: safeBasePrice,
    line_total: calculateLineTotal(safeQuantity, input.unitType, safeBaseQuantity, safeBasePrice),
    image_url: input.imageUrl ? String(input.imageUrl) : null,
    source: isManual ? 'manual' : (input.source || 'catalogue'),
    is_manual: isManual,
    category: input.category || null,
    note: input.note ? String(input.note) : null,
    special_offer_note: input.specialOfferNote ? String(input.specialOfferNote) : null,
    special_offer_cost: input.specialOfferCost != null ? clampTo(toNumber(input.specialOfferCost, 0), 0) : null,
    ...(input.jewellery ? { jewellery: input.jewellery } : {}),
    ...(input.gst ? { gst_rate: input.gst.rate, tax_mode: input.gst.mode, taxable_value: input.gst.taxable, gst_amount: input.gst.amount } : {}),
  }
}

export const normalizeStructuredOrderItem = (raw: Record<string, unknown>): StructuredOrderItem => {
  const unitType = normalizeUnitType(
    raw.unit_type || raw.unitType || inferUnitTypeFromLabel(raw.unit),
    'unit',
  )

  const unit = normalizeUnitLabel(raw.unit || raw.unit_label || raw.unitLabel, unitType)
  const basePrice = toNumber(raw.base_price ?? raw.basePrice ?? raw.offerPrice ?? raw.price, 0)
  const quantity = normalizeSelectedQuantity(
    raw.quantity ?? raw.qty,
    unitType,
    unitType !== 'unit' && unitType !== 'bundle',
    unitType === 'unit' || unitType === 'bundle' ? 1 : 0.001,
  )
  const baseQuantity = normalizeBaseQuantity(raw.base_quantity ?? raw.baseQuantity ?? 1, unitType)

  const lineTotalRaw = toNumber(raw.line_total ?? raw.lineTotal, 0)
  const lineTotal = Number.isFinite(lineTotalRaw)
    ? roundTo(lineTotalRaw, 2)
    : calculateLineTotal(quantity, unitType, baseQuantity, basePrice)

  // products.id is UUID in Supabase — return as string, not number
  const productIdValue = raw.product_id ?? raw.productId ?? raw.id
  const productId: string | null =
    productIdValue !== null && productIdValue !== undefined && String(productIdValue).trim()
      ? String(productIdValue).trim()
      : null

  return {
    product_id:   productId,
    variant_id:   raw.variant_id   ? String(raw.variant_id)   : null,
    variant_name: raw.variant_name ? String(raw.variant_name) : null,
    name: String(raw.name || 'Product'),
    quantity,
    unit,
    unit_type: unitType,
    base_quantity: baseQuantity,
    base_price: basePrice,
    line_total: lineTotal,
    image_url: raw.image_url ? String(raw.image_url) : (raw.image ? String(raw.image) : null),
    source: raw.source === 'manual' || raw.is_manual === true ? 'manual' : 'catalogue',
    note: raw.note ? String(raw.note) : (raw.manual_note ? String(raw.manual_note) : null),
    special_offer_note: raw.special_offer_note ? String(raw.special_offer_note) : null,
    special_offer_cost: raw.special_offer_cost != null ? toNumber(raw.special_offer_cost, 0) : null,
    jewellery: readJewellerySnapshot(raw.jewellery),
    ...(raw.gst_rate != null && raw.gst_rate !== '' && Number.isFinite(Number(raw.gst_rate)) ? {
      gst_rate: Number(raw.gst_rate),
      tax_mode: raw.tax_mode === 'inclusive' ? 'inclusive' as const : 'exclusive' as const,
      taxable_value: toNumber(raw.taxable_value, 0),
      gst_amount: toNumber(raw.gst_amount, 0),
    } : {}),
  }
}
