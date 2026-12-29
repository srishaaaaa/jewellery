/**
 * GST split for bills: CGST and SGST are each half of the GST.
 * Bills store only the GST amount, so the rate is worked out from the taxable value
 * (subtotal after discounts). It is shown only when it comes to a normal rate such as 3%, 5% or 18%.
 */
export const gstSplit = (gstAmount: number, taxableValue: number) => {
  const gst = Math.max(0, Number(gstAmount) || 0)
  const base = Math.max(0, Number(taxableValue) || 0)
  const cgst = Math.round((gst / 2) * 100) / 100
  const sgst = Math.round((gst - cgst) * 100) / 100
  let rate: number | null = null
  if (gst > 0 && base > 0) {
    const raw = (gst / base) * 100
    // Nearest quarter percent; GST amounts are rounded to paise, so allow a small difference.
    const nice = Math.round(raw * 4) / 4
    if (nice > 0 && Math.abs(raw - nice) <= 0.02) rate = nice
  }
  const pct = (n: number) => `${Number(n.toFixed(3))}%`
  return {
    cgst,
    sgst,
    rate,
    cgstLabel: rate ? `CGST (${pct(rate / 2)})` : 'CGST',
    sgstLabel: rate ? `SGST (${pct(rate / 2)})` : 'SGST',
    totalLabel: rate ? `Total GST (${pct(rate)})` : 'Total GST',
  }
}

// ── Product-wise GST (as in RNR Trading) ──────────────────────────────────────
// Each bill line carries its own GST rate and Inclusive / Exclusive mode. Bill discounts
// (coupon, manual, scheme benefit) come off before GST, shared over the lines by their amounts.
// Exclusive: GST = taxable × rate.  Inclusive: taxable = amount ÷ (1 + rate), GST = amount − taxable.
// Each rate's GST is split CGST / SGST 50:50 to the paisa. All money is worked in whole paise.

export type TaxMode = 'inclusive' | 'exclusive'
/** Rates offered in the lists; any other rate from 0 to 100 can be typed. */
export const GST_PRESETS = [0, 3, 5, 12, 18, 28] as const
export const MAX_GST_RATE = 100

export const normalizeTaxMode = (m: unknown, fallback: TaxMode = 'exclusive'): TaxMode => {
  const v = String(m || '').toLowerCase()
  return v === 'inclusive' ? 'inclusive' : v === 'exclusive' ? 'exclusive' : fallback
}

/** A typed GST rate (0 – 100, 2 decimals), else null. */
export const parseGstRate = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > MAX_GST_RATE) return null
  return Math.round(n * 100) / 100
}

export const fmtRate = (r: number) => `${Number.isInteger(r) ? r : Number(r.toFixed(2))}%`

export interface ShopGstDefault { rate: number; mode: TaxMode }

/** The GST a product brings to a bill line: its own rate, or the shop default when it has none. */
export const productTax = (
  product: { gstPercent?: number | null; gstMode?: string | null } | null | undefined,
  shop: ShopGstDefault,
): { rate: number; mode: TaxMode; fromDefault: boolean } => {
  const r = product?.gstPercent
  if (r !== null && r !== undefined && Number.isFinite(Number(r))) return { rate: Number(r), mode: normalizeTaxMode(product?.gstMode, shop.mode), fromDefault: false }
  return { rate: Number(shop.rate) || 0, mode: shop.mode, fromDefault: true }
}

export interface TaxLineInput { amount: number; rate: number; mode: TaxMode }
export interface TaxLineResult { amount: number; discount: number; net: number; taxable: number; gst: number; total: number; rate: number; mode: TaxMode }
export interface RateBreakdown { rate: number; taxable: number; gst: number; cgst: number; sgst: number; inclusive: number; exclusive: number }
export interface LineTaxBill {
  lines: TaxLineResult[]
  discount: number
  net: number
  taxable: number
  gst: number
  /** GST added on top of the prices (exclusive lines); inclusive GST is already inside them. */
  addedGst: number
  breakdown: RateBreakdown[]
}

const toP = (rupees: number) => Math.round((Number(rupees) || 0) * 100)
const toR = (p: number) => p / 100
/** round(a / b), half up, for a >= 0 and b > 0. */
const rdiv = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b))

export function calcLineTaxBill(items: TaxLineInput[], billDiscount = 0): LineTaxBill {
  const gross = items.map((it) => Math.max(0, toP(it.amount)))
  const subtotal = gross.reduce((a, b) => a + b, 0)
  const discount = Math.min(subtotal, Math.max(0, toP(billDiscount)))
  let cumGross = 0
  let cumShare = 0
  const byRate = new Map<number, RateBreakdown & { cgstP?: number }>()
  const lines = items.map((it, i) => {
    cumGross += gross[i]
    const cum = subtotal > 0 ? rdiv(discount * cumGross, subtotal) : 0
    const d = cum - cumShare
    cumShare = cum
    const net = gross[i] - d
    const bp = Math.max(0, Math.round((Number(it.rate) || 0) * 100)) // hundredths of a percent
    const mode = normalizeTaxMode(it.mode)
    let taxable = net
    let gst = 0
    if (bp > 0 && net > 0) {
      if (mode === 'inclusive') { taxable = rdiv(net * 10000, 10000 + bp); gst = net - taxable }
      else gst = rdiv(net * bp, 10000)
    }
    if (bp > 0) {
      const row = byRate.get(bp) || { rate: bp / 100, taxable: 0, gst: 0, cgst: 0, sgst: 0, inclusive: 0, exclusive: 0 }
      row.taxable += taxable; row.gst += gst
      if (mode === 'inclusive') row.inclusive += gst; else row.exclusive += gst
      byRate.set(bp, row)
    }
    return { amount: toR(gross[i]), discount: toR(d), net: toR(net), taxable: toR(taxable), gst: toR(gst), total: toR(taxable + gst), rate: bp / 100, mode }
  })
  const breakdown = [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => {
    const cg = Math.floor(r.gst / 2)
    return { rate: r.rate, taxable: toR(r.taxable), gst: toR(r.gst), cgst: toR(cg), sgst: toR(r.gst - cg), inclusive: toR(r.inclusive), exclusive: toR(r.exclusive) }
  })
  const gstP = lines.reduce((s, l) => s + toP(l.gst), 0)
  const addedP = lines.reduce((s, l) => s + (l.mode === 'exclusive' ? toP(l.gst) : 0), 0)
  return {
    lines,
    discount: toR(discount),
    net: toR(subtotal - discount),
    taxable: toR(lines.reduce((s, l) => s + toP(l.taxable), 0)),
    gst: toR(gstP),
    addedGst: toR(addedP),
    breakdown,
  }
}

/** Per-rate GST of a saved bill, from the GST its lines carry; null for bills saved before line GST. */
export type LineGstFields = Array<{ gst_rate?: number | null; tax_mode?: string | null; taxable_value?: number | null; gst_amount?: number | null }>
export const breakdownFromLines = (items: LineGstFields | null | undefined): RateBreakdown[] | null => {
  if (!Array.isArray(items) || !items.some((it) => it && it.gst_rate != null && it.gst_amount != null)) return null
  const byRate = new Map<number, { taxable: number; gst: number; inclusive: number; exclusive: number }>()
  for (const it of items) {
    const rate = Number(it?.gst_rate) || 0
    const gst = toP(Number(it?.gst_amount) || 0)
    if (!(rate > 0) || gst <= 0) continue
    const row = byRate.get(rate) || { taxable: 0, gst: 0, inclusive: 0, exclusive: 0 }
    row.taxable += toP(Number(it?.taxable_value) || 0); row.gst += gst
    if (normalizeTaxMode(it?.tax_mode) === 'inclusive') row.inclusive += gst; else row.exclusive += gst
    byRate.set(rate, row)
  }
  return [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, r]) => {
    const cg = Math.floor(r.gst / 2)
    return { rate, taxable: toR(r.taxable), gst: toR(r.gst), cgst: toR(cg), sgst: toR(r.gst - cg), inclusive: toR(r.inclusive), exclusive: toR(r.exclusive) }
  })
}
