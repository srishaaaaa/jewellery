import { jsPDF } from 'jspdf'
import { BRAND_ACCENT, BRAND_EN, BRAND_PHONE_DISPLAY } from './brand'
import { getActiveLogo } from './activeLogo'
import { formatCurrency } from './retail'
import { normalizePhone } from './phone'
import { publicSiteOrigin } from './whatsappMessage'
import { isSupabaseConfigured, supabase } from './supabase'
import { useSettingsStore } from '../store/store'

export type ShareableCoupon = {
  id: number
  code: string
  percentage: number
  expiry_date: string | null
  min_order_value: number
  allowed_phones?: string[] | null
}

/** Phones are stored as 10 digits so "+91 81229 21906" and "8122921906" match. */
export const couponPhoneKey = (phone: string) => {
  const n = normalizePhone(phone)
  return n ? n.slice(2) : phone.replace(/\D/g, '').slice(-10)
}

/** A coupon with a phone list only works for those phones. An empty list means anyone. */
export const couponAllowsPhone = (allowed: unknown, phone: string) => {
  const list = Array.isArray(allowed) ? allowed.map(String).filter(Boolean) : []
  if (!list.length) return true
  const key = couponPhoneKey(phone || '')
  return Boolean(key) && list.some((p) => couponPhoneKey(p) === key)
}

export const publicCouponUrl = (code: string) => `${publicSiteOrigin()}/coupon/${encodeURIComponent(code.trim().toUpperCase())}`

const shopInfo = () => {
  const s = useSettingsStore.getState().settings
  return {
    name: s?.name || BRAND_EN,
    phone: s?.shopContactNumber || s?.phone || BRAND_PHONE_DISPLAY,
    address: s?.address || '',
    accent: s?.accentColor || BRAND_ACCENT,
  }
}

const expiryText = (c: ShareableCoupon) =>
  c.expiry_date ? new Date(c.expiry_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : ''

/** Conditions printed on the coupon and in the message. */
export const couponTerms = (c: ShareableCoupon, onlyForCustomer: boolean) => [
  c.min_order_value > 0 ? `Valid on purchases of ${formatCurrency(c.min_order_value)} or more` : '',
  c.expiry_date ? `Valid till ${expiryText(c)}` : '',
  onlyForCustomer ? 'Only for the mobile number it was sent to' : '',
  'Show this code at billing. Discount applies to the item value only.',
].filter(Boolean)

export const buildCouponWhatsAppMessage = (c: ShareableCoupon, customerName: string, onlyForCustomer: boolean) => {
  const shop = shopInfo()
  return [
    `Hello ${customerName.trim() || 'there'},`,
    '',
    `🎁 Here is a coupon from *${shop.name}*`,
    '',
    `Code: *${c.code}*`,
    `Offer: *${c.percentage}% OFF*`,
    ...couponTerms(c, onlyForCustomer).map((t) => `• ${t}`),
    '',
    `Download your coupon: ${publicCouponUrl(c.code)}`,
    '',
    shop.phone ? `📞 ${shop.phone}` : '',
  ].filter((line, i, all) => line !== '' || (i > 0 && all[i - 1] !== '')).join('\n').trim()
}

/** Coupon palette: ivory card, ruby-to-plum offer panel, three golds. */
const GOLD = '#D4AF37'
const GOLD_DEEP = '#A88426'
const GOLD_PALE = '#F3E5AB'
const INK = '#0B0B0B'
/** A faceted brilliant-cut diamond in gold line art, centred on (cx, cy), w wide. */
function drawDiamond(doc: jsPDF, cx: number, cy: number, w: number) {
  const k = w / 22
  const P = (x: number, y: number): [number, number] => [cx + x * k, cy + y * k]
  const tl = P(-6, -8), tr = P(6, -8), gl = P(-11, -3), gr = P(11, -3), cu = P(0, 11)
  const g1 = P(-4, -3), g2 = P(4, -3), t = P(0, -8)
  doc.setDrawColor(GOLD)
  doc.setLineWidth(0.45 * k)
  const seg = (a: [number, number], b: [number, number]) => doc.line(a[0], a[1], b[0], b[1])
  // outline
  seg(tl, tr); seg(tr, gr); seg(gr, cu); seg(cu, gl); seg(gl, tl)
  // girdle and facets
  doc.setLineWidth(0.3 * k)
  seg(gl, gr)
  seg(tl, g1); seg(t, g1); seg(t, g2); seg(tr, g2)
  seg(g1, cu); seg(g2, cu); seg(gl, P(-5.5, -3)); seg(P(-5.5, -3), cu); seg(P(5.5, -3), cu)
}

/** A small four-point sparkle. */
function drawSparkle(doc: jsPDF, x: number, y: number, r: number, color = GOLD_PALE) {
  doc.setFillColor(color)
  doc.lines([[r * 0.25, r * 0.75], [r * 0.75, r * 0.25], [-r * 0.75, r * 0.25], [-r * 0.25, r * 0.75], [-r * 0.25, -r * 0.75], [-r * 0.75, -r * 0.25], [r * 0.75, -r * 0.25]], x, y - r, [1, 1], 'F', true)
}

/** The PDF fonts have no rupee glyph. */
const pdfSafe = (t: string) => t.replace(/₹\s?/g, 'Rs. ')

/**
 * One-page premium coupon PDF (A6 landscape): a black ticket with gold borders and corner
 * ornaments, the offer on the left and a perforated tear-off stub with the code on the right.
 */
export function createCouponPdf(c: ShareableCoupon, customerName = '', onlyForCustomer = false): File {
  const shop = shopInfo()
  const doc = new jsPDF({ unit: 'mm', format: 'a6', orientation: 'landscape' })
  const W = 148
  const H = 105
  const STUB = 104

  // Card: ivory, with the offer side in a ruby-to-plum gradient (drawn as thin bands)
  doc.setFillColor('#FFFBF2')
  doc.rect(0, 0, W, H, 'F')
  const from = [155, 33, 82], to = [62, 29, 110]
  for (let x = 0; x < STUB; x += 0.6) {
    const t = x / STUB
    doc.setFillColor(Math.round(from[0] + (to[0] - from[0]) * t), Math.round(from[1] + (to[1] - from[1]) * t), Math.round(from[2] + (to[2] - from[2]) * t))
    doc.rect(x, 0, 0.7, H, 'F')
  }
  // Soft light panel behind the offer
  doc.setFillColor('#7A1F5C')
  doc.roundedRect(10, 31, 90, 38, 3, 3, 'F')

  // Double gold frame
  doc.setDrawColor(GOLD)
  doc.setLineWidth(0.9)
  doc.roundedRect(4, 4, W - 8, H - 8, 3, 3)
  doc.setDrawColor(GOLD_DEEP)
  doc.setLineWidth(0.25)
  doc.roundedRect(6.5, 6.5, W - 13, H - 13, 2, 2)
  // Corner ornaments
  doc.setDrawColor(GOLD)
  doc.setLineWidth(0.6)
  for (const [x, y, dx, dy] of [[9, 9, 1, 1], [W - 9, 9, -1, 1], [9, H - 9, 1, -1], [W - 9, H - 9, -1, -1]] as const) {
    doc.line(x, y, x + 7 * dx, y); doc.line(x, y, x, y + 7 * dy)
    doc.setFillColor(GOLD)
    doc.circle(x + 2.2 * dx, y + 2.2 * dy, 0.6, 'F')
  }

  // Perforation and ticket notches
  doc.setDrawColor(GOLD_DEEP)
  doc.setLineWidth(0.3)
  doc.setLineDashPattern([1.2, 1.2], 0)
  doc.line(STUB, 10, STUB, H - 10)
  doc.setLineDashPattern([], 0)
  doc.setFillColor('#FBEFE6')
  doc.circle(STUB, 0, 5, 'F')
  doc.circle(STUB, H, 5, 'F')

  // Header: logo, shop name, label
  const logo = getActiveLogo()
  let nameX = 14
  if (logo) {
    try {
      doc.setDrawColor(GOLD); doc.setLineWidth(0.5)
      doc.roundedRect(13, 12.5, 13, 13, 2, 2)
      doc.addImage(logo.base64, logo.format, 13.6, 13.1, 11.8, 11.8)
      nameX = 30
    } catch { /* text only */ }
  }
  doc.setFont('times', 'bold')
  doc.setFontSize(14)
  doc.setTextColor(GOLD_PALE)
  doc.text(shop.name.toUpperCase(), nameX, 19, { charSpace: 0.6 })
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.2)
  doc.setTextColor(GOLD)
  doc.text('JEWELLERY PRIVILEGE COUPON', nameX, 24, { charSpace: 0.45 })

  // Offer
  const pct = `${c.percentage}%`
  doc.setFont('times', 'bold')
  doc.setFontSize(54)
  doc.setTextColor(GOLD)
  doc.text(pct, 14, 60)
  const pctW = doc.getTextWidth(pct)
  doc.setFontSize(20)
  doc.setTextColor(GOLD_PALE)
  doc.text('OFF', 16 + pctW, 60)
  doc.setFont('times', 'italic')
  doc.setFontSize(9)
  doc.setTextColor('#F6E7C8')
  doc.text('on your next gold, diamond or silver jewellery', 14, 66.5)

  // Jewellery motif: a gold diamond with sparkles on the offer panel
  drawDiamond(doc, 86, 47, 20)
  drawSparkle(doc, 76, 36.5, 1.8)
  drawSparkle(doc, 97, 38, 1.3, GOLD)
  drawSparkle(doc, 95.5, 60, 1.1)

  // Divider with a diamond
  doc.setDrawColor(GOLD_DEEP)
  doc.setLineWidth(0.3)
  doc.line(14, 71, 52, 71); doc.line(60, 71, 96, 71)
  doc.setFillColor(GOLD)
  doc.lines([[2, -2], [2, 2], [-2, 2], [-2, -2]], 54, 71, [1, 1], 'F', true)

  let y = 77
  if (customerName.trim()) {
    doc.setFont('times', 'bolditalic')
    doc.setFontSize(10)
    doc.setTextColor(GOLD_PALE)
    doc.text(`Specially for ${customerName.trim()}`, 14, y)
    y += 5
  }
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(6.4)
  doc.setTextColor('#F1DCE8')
  const terms = couponTerms(c, onlyForCustomer).filter((t) => !/^Valid till/.test(t)).map(pdfSafe)
  for (const t of terms) { doc.text(`•  ${t}`, 14, y, { maxWidth: 84 }); y += 3.6 }
  doc.setFontSize(5.8)
  doc.setTextColor('#E3C7D8')
  doc.text(pdfSafe([shop.address, shop.phone].filter(Boolean).join('   ·   ')).slice(0, 95), 14, H - 11)

  // Stub: code, validity, minimum
  const cx = (STUB + W - 4) / 2
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(5.8)
  doc.setTextColor('#9B2152')
  doc.text('COUPON CODE', cx, 24, { align: 'center' })
  doc.setFont('courier', 'bold')
  let size = 13
  doc.setFontSize(size)
  while (doc.getTextWidth(c.code) > 30 && size > 8) { size -= 0.5; doc.setFontSize(size) }
  doc.setFillColor(GOLD)
  doc.roundedRect(cx - 17, 28, 34, 11, 1.5, 1.5, 'F')
  doc.setDrawColor(GOLD_PALE); doc.setLineWidth(0.3)
  doc.roundedRect(cx - 16, 29, 32, 9, 1, 1)
  doc.setTextColor(INK)
  doc.text(c.code, cx, 35.4, { align: 'center' })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(5.8)
  doc.setTextColor(GOLD_DEEP)
  doc.text('VALID TILL', cx, 52, { align: 'center' })
  doc.setFont('times', 'bold')
  doc.setFontSize(11)
  doc.setTextColor('#3A2C0C')
  doc.text(c.expiry_date ? expiryText(c) : 'No expiry', cx, 58, { align: 'center' })
  if (c.min_order_value > 0) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5.8)
    doc.setTextColor(GOLD_DEEP)
    doc.text('MIN. PURCHASE', cx, 70, { align: 'center' })
    doc.setFont('times', 'bold')
    doc.setFontSize(11)
    doc.setTextColor('#3A2C0C')
    doc.text(pdfSafe(formatCurrency(c.min_order_value)), cx, 76, { align: 'center' })
  }
  drawDiamond(doc, cx, 86, 8)
  doc.setFont('times', 'italic')
  doc.setFontSize(7)
  doc.setTextColor('#8C836F')
  doc.text('Gold · Diamond · Silver', cx, H - 11.5, { align: 'center' })

  const blob = doc.output('blob')
  return new File([blob], `Coupon-${c.code}.pdf`, { type: 'application/pdf' })
}

/**
 * Called once the WhatsApp chat or share sheet has been used. Saves the send
 * and, for "only for this customer", adds the phone to the coupon's phone list.
 */
export async function recordCouponSend(
  c: ShareableCoupon,
  phone: string,
  customerName: string,
  channel: 'whatsapp' | 'pdf',
  onlyForCustomer: boolean,
): Promise<string[] | null> {
  if (!isSupabaseConfigured) return null
  const key = couponPhoneKey(phone)
  let allowed: string[] | null = null
  if (onlyForCustomer && key) {
    const current = Array.isArray(c.allowed_phones) ? c.allowed_phones : []
    allowed = current.includes(key) ? current : [...current, key]
    const { error } = await supabase.from('coupons').update({ allowed_phones: allowed }).eq('id', c.id)
    if (error) throw new Error('Could not lock the coupon to this phone. Run supabase/migrations/coupon_sends.sql in Supabase first.')
  }
  // The history row is a record only: never block sending if it fails.
  await supabase.from('coupon_sends').insert({
    coupon_id: c.id,
    code: c.code,
    phone: key,
    customer_name: customerName.trim() || null,
    channel,
    only_for_customer: onlyForCustomer,
  }).then(() => undefined, () => undefined)
  return allowed
}
