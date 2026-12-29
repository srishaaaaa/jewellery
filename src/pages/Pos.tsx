import { UpiQr } from '../components/UpiQr'
import { useUpiConfig } from '../lib/upiConfig'
import { LooseStonePicker } from '../components/pos/LooseStonePicker'
import { looseStoneService, type LooseStone } from '../services/stoneRateService'
import { couponAllowsPhone } from '../lib/couponShare'
import { useEffect, useMemo, useRef, useState, useCallback, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import {
  PackageSearch, Trash2, Plus, Receipt, Printer,
  ShoppingBag, MessageCircle,
  X, ChevronDown, Power, Calculator, Check, Clock, Loader2, ArrowLeft, Copy,
  SlidersHorizontal, UserRound, RotateCcw, Scale,
} from 'lucide-react'
import { toolbarBtn, toolbarBtnDark } from '../components/invoice/invoiceStyle'
import { PrintSettingsModal } from '../components/invoice/PrintSettingsModal'
import { printSheet, thermalWidth } from '../lib/printPrefs'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { getErrorMessage } from '../lib/errorMessage'
import { useProductStore, useVariantStore, useAdminAuthStore, type Product } from '../store/store'
import { useNavigationStore } from '../store/navigationStore'
import { barcodeService } from '../services/barcodeService'
import { normalizeBarcode } from '../lib/barcode'
import { Invoice } from '../components/Invoice'
import CatalogModal from '../components/CatalogModal'
import { createOrderWithStock } from '../services/orderService'
import { ModalPortal } from '../components/ModalPortal'
import SalesDesk from './SalesDesk'
import { createAdvanceOrder, type AdvanceOrder, type AdvancePaymentMethod } from '../services/advanceOrderService'
import { printAdvanceReceipt } from '../lib/advanceReceipt'
import { printThermalReceipt } from '../lib/thermalPrint'
import { formatPaymentMode,
  buildStructuredOrderItem,
  normalizeStructuredOrderItem,
  calculateLineTotal,
  formatCurrency,
  formatInvoiceNo,
  roundTo,
} from '../lib/retail'
import { buildProfessionalWhatsAppMessage, buildAdvanceDepositWhatsAppMessage, publicInvoiceUrl } from '../lib/whatsappMessage'
import { normalizePhone, toWhatsAppUrl } from '../lib/phone'
import { fetchVariantsByProduct, type ProductVariant } from '../services/variantService'
import { BarcodeScannerInput, type ScannedItemPayload } from '../components/pos/BarcodeScannerInput'
import { QuickAddScannedProductModal } from '../components/pos/QuickAddScannedProductModal'
import { JewelleryCalculatorModal } from '../components/pos/JewelleryCalculatorModal'
import { AddUnregisteredItemModal } from '../components/pos/AddUnregisteredItemModal'
import { getOrCreateUnregisteredProduct } from '../services/productService'
import { customerService, isValidAadhaar, isValidPan, normalizeAadhaar } from '../services/customerService'
import { DateInputDDMMYYYY } from '../components/DateInputDDMMYYYY'
import { toLocalDateStr } from '../lib/dateRanges'
import { useMetalRateStore } from '../store/metalRateStore'
import { priceProduct } from '../lib/jewelleryProduct'
import {
  calculateSchemeBenefit,
  checkRedemptionEligibility,
  describeSchemeBenefit,
  deriveSchemeStatus,
  formatWeight,
  gramRedemptionAllowed,
  metalLabel,
  normalizeSchemeRules,
  rateKey,
  schemeBalance,
  schemeGramsLeft,
  SCHEME_STATUS_LABELS,
  type CurrentRates,
  type JewelleryScheme,
  type JewellerySnapshot,
  type SchemeRules,
} from '../lib/jewellery'
import { schemeService } from '../services/schemeService'
import { advanceService, oldGoldService, quotationService, type CustomerAdvance, type OldGoldEntry, type Quotation } from '../services/salesDeskService'
import { auditService } from '../services/auditService'
import { cashLimitCheck, gstCashBlocked, useSettingsStore } from '../store/store'
import { breakdownFromLines, calcLineTaxBill, normalizeTaxMode, productTax, type TaxMode } from '../lib/gst'
import { GstSummary, LineGstControl } from '../components/billing/LineGstControl'
import { COUNTER_PAYMENT_METHODS, PAYMENT_REFERENCE_KEY, type CounterPaymentMethod } from '../lib/retail'
import { calculateNetWeight, calculateOldGoldValue, normalizeMetalType, suggestOldGoldRate, STANDARD_PURITY, GOLD_PURITIES, ITEM_STATUS_LABELS, pieceLabel, samePiece, stoneTotals, type JewelleryPiece } from '../lib/jewellery'
import { useCustomMetals } from '../lib/customMetals'

// ── Types ──────────────────────────────────────────────────────────────────
type PosItem = Product & {
  qty: number
  selectedUnit: string
  basePrice: number | string
  lineTotal: number
  source?: 'catalogue' | 'manual'
  note?: string | null
  variantId?: string         // product_variants.id
  variantName?: string       // snapshot
  parentProductId?: string   // products.id (before synthetic override)
  /** Jewellery pricing snapshot at the current rate (null for regular items). */
  jewellery?: JewellerySnapshot | null
  /** Set when a jewellery item cannot be priced (e.g. today's rate is missing). */
  jewelleryError?: string | null
  /** The numbered piece this line sells (serial / HUID); the line is always 1 piece */
  piece?: JewelleryPiece | null
  /** Given free: on the bill at ₹0, still taken out of stock */
  isFree?: boolean
  /** A loose stone sold on this line: marked sold in Loose Stones when the bill is completed */
  looseStone?: { id: string; code: string; quantity: number; carat: number } | null
  /** GST chosen on this bill line (overrides the product's rate / the shop default) */
  gstRate?: number
  taxMode?: TaxMode
  /** The GST worked out for this line when the bill was saved (for the invoice preview) */
  savedGst?: { rate: number; mode: TaxMode; taxable: number; amount: number } | null
}

type InvoiceSnap = {
  id: string
  invoiceNo: string
  orderType: 'online_request' | 'pos_sale' | 'manual_sale'
  date: string
  items: PosItem[]
  subtotal: number
  shipping: number
  couponCode?: string
  couponDiscount: number
  manualDiscountAmount: number
  manualDiscountType: 'flat' | 'percent'
  manualDiscountValue: number
  gstAmount: number
  total: number
  customerName: string
  phone: string
  address: string
  amountReceived: number
  balanceReturned: number
  paymentMode: string
  paymentMethod?: string
  isCredit?: boolean
  creditDueDate?: string
  schemeNumber?: string
  schemeDiscount?: number
  schemeAmountUsed?: number
  schemeBalanceAfter?: number
  /** Amount collected at the counter (total minus scheme, advance and old gold). */
  payable?: number
  advanceAmountUsed?: number
  exchangeAmount?: number
  customerGstin?: string
  customerPan?: string
  /** Mixed payment amounts per method (and the payment reference), as stored on the bill */
  splitDetails?: Record<string, number | string>
  schemeGramsUsed?: number | null
  schemeGoldRate?: number | null
}

type MixedPart = { method: CounterPaymentMethod; amount: string }
/** One look for every field on the billing panel. */
const posLabel = 'mb-1.5 block text-[10px] font-black uppercase tracking-[0.14em] text-[#000000]/70'
const posField = 'h-10 w-full min-w-0 rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] shadow-sm transition-colors placeholder:font-normal placeholder:text-black/35 hover:border-black/20 focus:border-[var(--accent)] focus:outline-none'
const PAYMENT_BUTTON_LABELS: Record<string, string> = { cash: 'Cash', qr: 'UPI', card: 'Card', bank: 'Bank', cheque: 'Cheque', split: 'Split' }
const EMPTY_OLD_GOLD = { description: '', metalType: 'gold', purity: '22K', testedPurity: '', grossWeight: '', stoneWeight: '', meltingDeduction: '', exchangeRate: '', otherDeduction: '' }

// ── Helpers ────────────────────────────────────────────────────────────────
// Returns the product ID if it looks like a real DB identifier (UUID or numeric),
// or null for synthetic/manual IDs like "manual-<timestamp>".
const toProductId = (v: string | number): string | null => {
  const s = String(v ?? '').trim()
  if (!s) return null
  // Accept pure-numeric strings (BIGINT products.id)
  if (/^\d+$/.test(s)) return s
  // Accept UUID format (product_variants.id and UUID-keyed products)
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s)) return s
  // Anything else (e.g. "manual-1786182383886") is a client-side synthetic ID — not a real DB row
  return null
}

// Products explicitly marked "sold loose by weight" (allowDecimalQuantity) accept an exact
// weighed amount like 2.3 (kg); everything else stays whole-pack, same as before.
const normalizeQty = (qty: number, allowDecimal: boolean): number =>
  allowDecimal ? Math.max(0.001, roundTo(qty, 3)) : Math.max(1, Math.round(qty))

// Jewellery items are priced from the current metal rate every time they are
// added (and again if the rate changes while the bill is open).
const priceJewellery = (p: Product, rates: CurrentRates) => {
  const priced = priceProduct(p, rates)
  if (!priced) return null
  return priced.ok
    ? { basePrice: priced.snapshot.unit_price, jewellery: priced.snapshot, jewelleryError: null }
    : { basePrice: 0, jewellery: null, jewelleryError: priced.error }
}

const makePosItem = (p: Product, qty?: number): PosItem => {
  const jewelleryPricing = priceJewellery(p, useMetalRateStore.getState().rates)
  const basePrice = jewelleryPricing ? jewelleryPricing.basePrice : (p.offerPrice || p.price)
  const q = normalizeQty(qty ?? 1, p.allowDecimalQuantity)
  const packLabel = p.predefinedOptions[0]?.label ?? p.unitLabel
  const isUnregistered = p.category === 'Unregistered'
  return {
    ...p,
    qty: q,
    selectedUnit: packLabel,
    basePrice,
    lineTotal: calculateLineTotal(q, p.unitType, p.baseQuantity, basePrice),
    source: isUnregistered ? 'manual' : (p.barcode ? 'catalogue' : 'catalogue'),
    stock: isUnregistered ? 999999 : p.stock,
    stockQuantity: isUnregistered ? 999999 : p.stockQuantity,
    ...(jewelleryPricing ? { jewellery: jewelleryPricing.jewellery, jewelleryError: jewelleryPricing.jewelleryError } : {}),
  }
}

/** Why a jewellery piece cannot go on the bill with this quantity (not available, or not enough stock), else null. */
const pieceSaleBlock = (p: Product, qty: number): string | null => {
  if (!p.metalType) return null
  const status = p.itemStatus || 'available'
  if (status !== 'available') return `${p.name} is marked ${ITEM_STATUS_LABELS[status]} and cannot be sold. Change its status in Jewellery Stock first.`
  const stock = Number(p.stockQuantity ?? p.stock) || 0
  if (stock < qty) return stock <= 0 ? `${p.name} is out of stock (it may already be sold).` : `${p.name}: only ${stock} in stock.`
  return null
}

/** How many of this product are on the bill, across its normal, piece and free lines. */
const qtyOnBill = (items: PosItem[], productId: string | number) =>
  items.filter(i => !i.variantId && (String(i.id) === String(productId) || String(i.parentProductId) === String(productId)))
    .reduce((s, i) => s + i.qty, 0)

/** Numbered pieces of a product that are not on the bill yet. */
const piecesLeft = (items: PosItem[], p: Product) =>
  (p.pieces || []).filter(pc => !items.some(i => i.piece && String(i.parentProductId) === String(p.id) && samePiece(i.piece, pc)))

/** A bill line for one numbered piece: its own HUID and serial go on the bill. */
const makePieceItem = (p: Product, pc: JewelleryPiece): PosItem => ({
  ...makePosItem({ ...p, huid: pc.huid || '', serialNo: pc.serial || '' }, 1),
  id: `${p.id}__pc__${pc.huid || pc.serial}`,
  parentProductId: String(p.id),
  piece: pc,
})

/** Turns a line into a free one: ₹0 on the bill, still taken out of stock. */
const makeFreeItem = (item: PosItem): PosItem => ({
  ...item,
  id: `${item.id}__free`,
  parentProductId: item.parentProductId ?? String(item.id),
  name: `${item.name}${item.piece ? ` (${pieceLabel(item.piece)})` : ''} (Free)`,
  isFree: true,
  basePrice: 0,
  lineTotal: 0,
  jewellery: null,
  jewelleryError: null,
})

const MANUAL_JEWELLERY_ID = 'manual-jewellery-entry'
const roundMoney = (n: number) => Math.round(Math.max(0, n) * 100) / 100

/**
 * Amounts typed into the Gold Value / Making & Wastage / Stone Charges rows of the
 * order summary become one bill line ("Gold (manual entry)") with a jewellery snapshot,
 * so invoices, receipts, reports and scheme benefits treat it like any jewellery item.
 */
const buildManualJewelleryItem = (gold: number, making: number, stone: number): PosItem | null => {
  const g = roundMoney(gold)
  const m = roundMoney(making)
  const st = roundMoney(stone)
  const total = roundMoney(g + m + st)
  if (total <= 0) return null
  const base = makePosItem({
    id: MANUAL_JEWELLERY_ID, name: 'Gold (manual entry)', category: 'Unregistered', remedy: [],
    price: total, offerPrice: null, stock: 999999, stockQuantity: 999999, hasVariants: false,
    unitType: 'unit', unitLabel: 'pcs', baseQuantity: 1, stockUnit: 'pcs', allowDecimalQuantity: false,
    predefinedOptions: [], isActive: true, sortOrder: 999, unit: 'pcs', rating: 5, description: '', benefits: '',
    image: '/product-placeholder.svg', imageUrl: '/product-placeholder.svg',
  }, 1)
  const snapshot: JewellerySnapshot = {
    metal_type: 'gold', purity: '', rate_per_gram: 0, rate_source: 'fixed', rate_id: null, rate_effective_from: null,
    gross_weight: 0, stone_weight: 0, net_weight: 0,
    making_charge: m, making_charge_type: 'fixed', making_amount: m,
    wastage: 0, wastage_type: 'percentage', wastage_weight: 0, wastage_amount: 0,
    stone_charge: st, other_charge: 0, metal_value: g, unit_price: total,
    huid: null, sku: null, barcode: null, design_number: null, priced_at: new Date().toISOString(),
  }
  return { ...base, source: 'manual', jewellery: snapshot, jewelleryError: null }
}

const repriceJewelleryItem = (item: PosItem, rates: CurrentRates): PosItem => {
  if (!item.metalType || item.isFree) return item
  const pricing = priceJewellery(item, rates)
  if (!pricing) return item
  return {
    ...item,
    basePrice: pricing.basePrice,
    jewellery: pricing.jewellery,
    jewelleryError: pricing.jewelleryError,
    lineTotal: calculateLineTotal(item.qty, item.unitType, item.baseQuantity, pricing.basePrice),
  }
}

const recalc = (item: PosItem, nextQty: number): PosItem => {
  const q = item.piece ? 1 : normalizeQty(nextQty, item.allowDecimalQuantity)
  return { ...item, qty: q, lineTotal: calculateLineTotal(q, item.unitType, item.baseQuantity, item.basePrice) }
}


/** Metal / weight / rate line under a jewellery item in the cart, with an expandable price breakdown. */
function JewelleryCartDetails({ item, expanded, onToggle, className = '' }: {
  item: PosItem
  expanded: boolean
  onToggle: () => void
  className?: string
}) {
  if (item.jewelleryError) {
    return (
      <p className={`px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900 break-words ${className}`}>
        ⚠ {item.jewelleryError}
      </p>
    )
  }
  const j = item.jewellery
  if (!j) return null
  const rows: Array<[string, string]> = [
    ['Gross / Stone / Net', `${formatWeight(j.gross_weight)} / ${formatWeight(j.stone_weight)} / ${formatWeight(j.net_weight)}`],
    [`Metal value @ ${formatCurrency(j.rate_per_gram)}/g${j.rate_source === 'derived' ? ' (from 24K)' : ''}`, formatCurrency(j.metal_value)],
    ['Making charge', formatCurrency(j.making_amount)],
    [`Wastage (${formatWeight(j.wastage_weight)})`, formatCurrency(j.wastage_amount)],
  ]
  if (j.stone_charge > 0) rows.push(['Stone charge', formatCurrency(j.stone_charge)])
  if (j.other_charge > 0) rows.push(['Other charge', formatCurrency(j.other_charge)])
  return (
    <div className={className}>
      <button
        type="button"
        onClick={onToggle}
        className="w-full text-left px-2.5 py-1 rounded-md bg-[var(--accent-a10)] border border-[var(--accent-a30)] text-[11px] font-bold text-[var(--accent-dark)] break-words flex items-center gap-1.5"
      >
        <span className="min-w-0 flex-1">
          {metalLabel(j.metal_type, j.purity, j.metal_name)} · Net {formatWeight(j.net_weight)}{j.rate_per_gram > 0 ? ` @ ${formatCurrency(j.rate_per_gram)}/g` : ''}{j.huid ? ` · HUID ${j.huid}` : ''}{j.serial_no ? ` · Sr ${j.serial_no}` : ''}
        </span>
        <ChevronDown size={12} className={`shrink-0 transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>
      {expanded && (
        <div className="mt-1 rounded-md border border-black/10 bg-white px-2.5 py-1.5 space-y-0.5 text-[11px] font-bold text-[#000000]">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3"><span>{label}</span><span className="text-[#000000]">{value}</span></div>
          ))}
          <div className="flex justify-between gap-3 pt-0.5 border-t border-black/10 text-[#000000]"><span>Price per piece</span><span>{formatCurrency(j.unit_price)}</span></div>
        </div>
      )}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════
type PosProps = {
  isEmbedded?: boolean
  externalScannedCode?: string | null
  onCodeProcessed?: () => void
  /** Opened from Quotations to make or change a quotation; onQuotationDone runs once it is saved. */
  quotationEditor?: boolean
  onQuotationDone?: () => void
}

export default function Pos(props: PosProps = {}) {
  const customMetals = useCustomMetals()
  const embeddedMode = Boolean(props.isEmbedded)
  // Slot in the dashboard top bar that holds the online / offline toggle (IGMOLS layout).
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const [linkCopied, setLinkCopied] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  useEffect(() => { setHeaderSlot(document.getElementById('dashboard-header-actions')) }, [])
  const { products, fetchProducts } = useProductStore()
  const { getVariants, fetchVariants } = useVariantStore()
  const navigate = useNavigate()
  /** Returns & Exchanges / Old Gold desk, opened from the Billing Panel header. */
  const [deskOpen, setDeskOpen] = useState<'returns' | 'old_gold' | null>(null)
  const { logout, role } = useAdminAuthStore()
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [billingAdjOpen, setBillingAdjOpen] = useState(false)

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [search, setSearch] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [activeCategory, setActiveCategory] = useState('All')
  const [items, setItems] = useState<PosItem[]>([])
  // Latest cart for handlers that outlive a render (the hardware scanner callback is memoised once).
  const itemsRef = useRef<PosItem[]>([])
  useEffect(() => { itemsRef.current = items }, [items])
  const [editingOfferId, setEditingOfferId] = useState<string | number | null>(null)
  const [quickAddBarcode, setQuickAddBarcode] = useState('')
  const [scanResetTick, setScanResetTick] = useState(0)
  const [customer, setCustomer] = useState({ name: '', phone: '', address: '', email: '' })
  const [customerBirthday, setCustomerBirthday] = useState('')
  const [customerAnniversary, setCustomerAnniversary] = useState('')
  // The rarely used customer fields stay folded away until opened (or until something in them is filled)
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false)

  // Look up a previously-saved customer by phone so returning customers
  // don't need to re-enter their name/address/birthday/anniversary.
  const loadCustomerSchemes = async (phone: string) => {
    setSchemesLoading(true)
    try {
      const list = await schemeService.listByPhone(phone)
      setCustomerSchemes(list)
      setAppliedScheme((current) => (current && !list.some((sch) => sch.id === current.id) ? null : current))
    } catch (err) {
      console.warn('Could not load customer schemes:', err)
      setCustomerSchemes([])
    } finally {
      setSchemesLoading(false)
    }
  }

  const handlePhoneLookup = async () => {
    const normalized = normalizePhone(customer.phone || '')
    if (!normalized) {
      setCustomerSchemes([])
      setAppliedScheme(null)
      setCustomerAdvances([])
      setAppliedAdvance(null)
      return
    }
    void loadCustomerSchemes(normalized)
    advanceService.listActiveByPhone(normalized).then((list) => {
      setCustomerAdvances(list)
      setAppliedAdvance((cur) => (cur && !list.some((a) => a.id === cur.id) ? null : cur))
    }).catch(() => setCustomerAdvances([]))
    const found = await customerService.findByPhone(normalized)
    if (!found) return
    setCustomer((prev) => ({
      ...prev,
      name: prev.name.trim() || found.name || prev.name,
      address: prev.address.trim() || found.address || prev.address,
      email: prev.email.trim() || found.email || prev.email,
    }))
    if (found.birthday) setCustomerBirthday((prev) => prev || found.birthday || '')
    if (found.anniversary) setCustomerAnniversary((prev) => prev || found.anniversary || '')
    if (found.aadhaar) setCustomerAadhaar((prev) => prev || found.aadhaar || '')
    if (found.pan) setCustomerPan((prev) => prev || found.pan || '')
  }
  const [remarks, setRemarks] = useState('')
  const [referenceNumber, setReferenceNumber] = useState('')
  const [billingDate, setBillingDate] = useState('') // '' = use current date/time
  const [paymentType, setPaymentType] = useState<CounterPaymentMethod | 'split' | 'credit'>('cash')
  // Mixed payment: any number of different methods, each with its amount (stored per method on the bill)
  const [mixedParts, setMixedParts] = useState<MixedPart[]>([{ method: 'cash', amount: '' }, { method: 'qr', amount: '' }])
  // Customer GSTIN (business customers), old gold taken in part-payment, customer advance adjusted
  const [customerGstin, setCustomerGstin] = useState('')
  // Saved on the customer the first time they are given and filled in again on later bills.
  const [customerAadhaar, setCustomerAadhaar] = useState('')
  const [customerPan, setCustomerPan] = useState('')
  /** How the applied scheme is redeemed; grams is admin only. */
  const [schemeMode, setSchemeMode] = useState<'value' | 'grams'>('value')
  /** UPI / card / bank / cheque transaction or cheque number */
  const [paymentRef, setPaymentRef] = useState('')
  const [oldGoldEntries, setOldGoldEntries] = useState<OldGoldEntry[]>([])
  const [oldGoldOpen, setOldGoldOpen] = useState(false)
  const [oldGoldForm, setOldGoldForm] = useState(EMPTY_OLD_GOLD)
  const [customerAdvances, setCustomerAdvances] = useState<CustomerAdvance[]>([])
  const [appliedAdvance, setAppliedAdvance] = useState<CustomerAdvance | null>(null)
  const [advanceUseAmount, setAdvanceUseAmount] = useState('')
  // Quotation
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [quoteValidUntil, setQuoteValidUntil] = useState('')
  const [quoteNotes, setQuoteNotes] = useState('')
  const [quoteSaved, setQuoteSaved] = useState('')
  const posPermissions = useSettingsStore((st) => st.settings?.posPermissions)
  const shopGstRate = useSettingsStore((st) => st.settings?.defaultGstRate ?? 3)
  const shopGstMode = useSettingsStore((st) => st.settings?.defaultGstMode ?? 'exclusive')
  const [creditDueDate, setCreditDueDate] = useState('')
  const [saving, setSaving] = useState(false)
  const [shipping, setShipping] = useState<string>('0')
  const [couponInput, setCouponInput] = useState('')
  const [couponLoading, setCouponLoading] = useState(false)
  const [couponError, setCouponError] = useState('')
  const [availableCoupons, setAvailableCoupons] = useState<{code: string}[]>([])
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; percentage: number; minOrderValue: number; discount?: number } | null>(null)
  const [manualDiscountType, setManualDiscountType] = useState<'flat' | 'percent'>('flat')
  const [manualDiscountValue, setManualDiscountValue] = useState('')
  const [error, setError] = useState('')
  const [invoice, setInvoice] = useState<InvoiceSnap | null>(null)
  const [cashReceived, setCashReceived] = useState<string>('')
  const [mobilePanelView, setMobilePanelView] = useState<'catalogue' | 'bill'>('catalogue')
  const [ordermode, setOrdermode] = useState<'online' | 'offline'>('offline')
  const [variantPickerProduct, setVariantPickerProduct] = useState<Product | null>(null)
  /** Choosing which numbered piece is sold (and whether it is free) */
  const [piecePicker, setPiecePicker] = useState<{ product: Product; free: boolean } | null>(null)
  const [availableVariants, setAvailableVariants] = useState<ProductVariant[]>([])
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null)
  const [variantPickerQty, setVariantPickerQty] = useState(1)
  const [billGstEnabled, setBillGstEnabled] = useState(false)
  const [catalogOpen, setCatalogOpen] = useState(false)
  const [calculatorOpen, setCalculatorOpen] = useState(false)
  const [addUnregisteredOpen, setAddUnregisteredOpen] = useState(false)
  const [loosePickerOpen, setLoosePickerOpen] = useState(false)
  const upiConfig = useUpiConfig()
  const [depositOpen, setDepositOpen] = useState(false)
  const [depositCreated, setDepositCreated] = useState<AdvanceOrder | null>(null)
  const [depositForm, setDepositForm] = useState({ amount: '', expectedDeliveryDate: '', paymentMethod: 'cash' as AdvancePaymentMethod, address: '', remarks: '', referenceNumber: '' })
  const [dbCategories, setDbCategories] = useState<string[]>([])
  const searchRef = useRef<HTMLInputElement>(null)

  // Jewellery: live metal rates and the customer's savings schemes
  const rates = useMetalRateStore((s) => s.rates)
  // Header chips: today's gold (24K / 22K / 18K) and silver rates, where the shop has set them
  const todayRates = useMemo(() => ([['gold', '24K', 'Gold 24K'], ['gold', '22K', 'Gold 22K'], ['gold', '18K', 'Gold 18K'], ['silver', '999', 'Silver']] as const)
    .map(([metal, purity, label]) => ({ label, silver: metal === 'silver', rate: Number(rates[`${metal}:${purity}`]?.ratePerGram || 0) || Number(Object.values(rates).find((r) => r.metalType === metal && (metal === 'silver' || r.purity === purity))?.ratePerGram || 0) }))
    .filter((r) => r.rate > 0), [rates])
  const [expandedJewelleryId, setExpandedJewelleryId] = useState<string | number | null>(null)
  const [schemeRules, setSchemeRules] = useState<SchemeRules>(() => normalizeSchemeRules(null))
  const [customerSchemes, setCustomerSchemes] = useState<JewelleryScheme[]>([])
  const [schemesLoading, setSchemesLoading] = useState(false)
  const [appliedScheme, setAppliedScheme] = useState<JewelleryScheme | null>(null)
  const [schemeUseAmount, setSchemeUseAmount] = useState('')
  const [schemeUseBenefit, setSchemeUseBenefit] = useState(true)
  // Amounts typed straight into the order summary (Gold Value / Making & Wastage / Stone Charges)
  const [manualGold, setManualGold] = useState('')
  const [manualMaking, setManualMaking] = useState('')
  const [manualStone, setManualStone] = useState('')

  useEffect(() => {
    void fetchProducts()
    void fetchVariants()
    if (!isSupabaseConfigured) return

    supabase.from('coupons').select('code').eq('is_active', true).order('created_at', { ascending: false }).limit(20)
      .then(({ data, error }) => {
        if (error) console.error('Failed to fetch coupons', error)
        else if (data) setAvailableCoupons(data)
      })

    const productChannel = supabase.channel('pos-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => void fetchProducts())
      .subscribe()

    // Load active categories in sort_order
    const loadCategories = async () => {
      const { data, error } = await supabase.from('categories').select('name_en').eq('is_active', true).order('sort_order')
      if (error) {
        console.error('Failed to load categories:', error.message)
        return
      }
      if (data) setDbCategories(data.map(c => c.name_en as string))
    }
    void loadCategories()
    schemeService.fetchRules().then(setSchemeRules).catch(() => undefined)

    return () => { void supabase.removeChannel(productChannel) }
  }, [fetchProducts, fetchVariants])

  // A new metal rate re-prices jewellery already in the cart, so the bill always uses the current rate.
  useEffect(() => {
    setItems((cur) => (cur.some((item) => item.metalType) ? cur.map((item) => repriceJewelleryItem(item, rates)) : cur))
  }, [rates])

  // ── Derived data ──────────────────────────────────────────────────────
  const categories = useMemo(() => {
    // Use DB active categories in sort_order; fall back to product categories if DB returns nothing
    if (dbCategories.length > 0) return ['All', ...dbCategories]
    const cats = Array.from(new Set(products.filter(p => p.isActive).map(p => p.category))).filter(Boolean)
    return ['All', ...cats]
  }, [dbCategories, products])

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let src = products.filter(p => p.isActive)
    if (activeCategory !== 'All') src = src.filter(p => p.category === activeCategory)
    if (q) src = src.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q)
    )
    return src.slice(0, 120)
  }, [products, search, activeCategory])

  const manualJewelleryItem = buildManualJewelleryItem(Number(manualGold) || 0, Number(manualMaking) || 0, Number(manualStone) || 0)
  /** Everything on the bill: cart items plus the manually typed jewellery amounts (if any). */
  const billItems = manualJewelleryItem ? [...items, manualJewelleryItem] : items
  const subtotal = billItems.reduce((s, i) => s + i.lineTotal, 0)

  // Jewellery price breakdown for the order summary (from each item's pricing snapshot × qty)
  const jewelleryBreakdown = items.reduce((acc, i) => {
    const j = i.jewellery
    if (!j) return acc
    acc.metal += j.metal_value * i.qty
    acc.makingWastage += (j.making_amount + j.wastage_amount) * i.qty
    acc.stone += j.stone_charge * i.qty
    acc.other += j.other_charge * i.qty
    if (j.metal_type !== 'gold') acc.allGold = false
    return acc
  }, { metal: 0, makingWastage: 0, stone: 0, other: 0, allGold: true })
  const isValidCoupon = appliedCoupon && subtotal >= (appliedCoupon.minOrderValue || 0)
  const couponDiscount = isValidCoupon
    ? ((appliedCoupon.percentage || 0) > 0
        ? Math.round((subtotal * (appliedCoupon.percentage || 0) / 100) * 100) / 100
        : (appliedCoupon.discount || 0))
    : 0
  const manualDiscountNumeric = Math.max(0, Number(manualDiscountValue) || 0)
  const manualDiscountAmount = manualDiscountType === 'percent'
    ? Math.max(0, Math.round((subtotal * manualDiscountNumeric / 100) * 100) / 100)
    : manualDiscountNumeric

  // Scheme benefit: a discount on making charges and/or wastage only — never on the metal value.
  const appliedSchemeBenefit = appliedScheme && schemeUseBenefit && !appliedScheme.benefitUsed && !appliedScheme.benefitForfeited
    ? calculateSchemeBenefit(appliedScheme, billItems
        .filter((item) => item.jewellery)
        .map((item) => ({ makingAmount: item.jewellery!.making_amount, wastageAmount: item.jewellery!.wastage_amount, qty: item.qty })))
    : null
  const schemeDiscount = appliedSchemeBenefit?.total || 0

  const discountedSubtotal = Math.max(0, subtotal - couponDiscount - manualDiscountAmount - schemeDiscount)

  // Product-wise GST: each line's own rate (the product's, else the shop default), discounts shared out before GST.
  const lineGst = (item: PosItem): { rate: number; mode: TaxMode } => item.gstRate != null
    ? { rate: item.gstRate, mode: item.taxMode || shopGstMode }
    : productTax(item, { rate: shopGstRate, mode: shopGstMode })
  const taxBill = calcLineTaxBill(billItems.map((i) => ({ amount: i.lineTotal, ...lineGst(i) })), subtotal - discountedSubtotal)
  const lineGstFor = (idx: number) => billGstEnabled && taxBill.lines[idx]
    ? { rate: taxBill.lines[idx].rate, mode: taxBill.lines[idx].mode, taxable: taxBill.lines[idx].taxable, amount: taxBill.lines[idx].gst }
    : null
  const setLineGst = (id: PosItem['id'], next: { rate: number; mode: TaxMode }) =>
    setItems((cur) => cur.map((i) => (i.id === id ? { ...i, gstRate: next.rate, taxMode: next.mode } : i)))
  const totalGst = billGstEnabled ? taxBill.gst : 0
  // Inclusive GST is already inside the prices; only exclusive GST is added on top.
  const total = Math.max(0, Math.round((discountedSubtotal + (Number(shipping || 0) || 0) + (billGstEnabled ? taxBill.addedGst : 0)) * 100) / 100)

  // Scheme by grams (admin only): the grams saved, at today's rate for the scheme's purity.
  const schemeGoldRate = appliedScheme ? rates[rateKey('gold', appliedScheme.goldPurity)]?.ratePerGram || 0 : 0
  const schemeGramCheck = appliedScheme ? gramRedemptionAllowed(appliedScheme, schemeRules) : { allowed: false, reason: '' }
  const canRedeemByGrams = role === 'admin' && schemeGramCheck.allowed && schemeGoldRate > 0
  const redeemByGrams = canRedeemByGrams && schemeMode === 'grams'
  const schemeGramValue = appliedScheme ? Math.round(schemeGramsLeft(appliedScheme) * schemeGoldRate * 100) / 100 : 0
  // Scheme balance works like an earlier payment: it reduces what is collected now, not the invoice value.
  const appliedSchemeBalance = appliedScheme ? (redeemByGrams ? schemeGramValue : schemeBalance(appliedScheme)) : 0
  const schemeAmountUsed = appliedScheme
    ? Math.round(Math.max(0, Math.min(
        appliedSchemeBalance,
        total,
        schemeRules.allowPartialRedemption ? (Number(schemeUseAmount) || 0) : appliedSchemeBalance,
      )) * 100) / 100
    : 0
  // Customer advance and old gold work like earlier payments too.
  const exchangeTotal = Math.round(oldGoldEntries.reduce((sum, e) => sum + e.netValue, 0) * 100) / 100
  const remainingAfterScheme = Math.max(0, total - schemeAmountUsed)
  const advanceAmountUsed = appliedAdvance
    ? Math.round(Math.max(0, Math.min(appliedAdvance.balance, remainingAfterScheme, Number(advanceUseAmount) || 0)) * 100) / 100
    : 0
  const adjustmentsTotal = Math.round((schemeAmountUsed + advanceAmountUsed + exchangeTotal) * 100) / 100
  const payable = Math.max(0, Math.round((total - adjustmentsTotal) * 100) / 100)
  const isStaff = role === 'staff'
  const staffDiscountLimit = posPermissions?.staffMaxDiscountPercent ?? 5
  const discountOverLimit = isStaff && manualDiscountAmount > 0 && manualDiscountAmount > Math.round(subtotal * staffDiscountLimit) / 100 + 0.009

  const suggestedOldGoldRate = suggestOldGoldRate(oldGoldForm.metalType, oldGoldForm.purity, Number(oldGoldForm.testedPurity), rates)
  const oldGoldNet = calculateNetWeight(Number(oldGoldForm.grossWeight) || 0, Number(oldGoldForm.stoneWeight) || 0)
  const oldGoldRate = oldGoldForm.exchangeRate.trim() === '' ? suggestedOldGoldRate : Number(oldGoldForm.exchangeRate) || 0
  const oldGoldPreview = calculateOldGoldValue({
    netWeight: oldGoldNet, meltingDeductionPercent: Number(oldGoldForm.meltingDeduction) || 0,
    exchangeRate: oldGoldRate, otherDeduction: Number(oldGoldForm.otherDeduction) || 0,
  })

  const addOldGold = () => {
    if (oldGoldNet <= 0) { setError('Enter the old gold weight.'); return }
    if (oldGoldRate <= 0) { setError("Enter the exchange rate (no metal rate set for today)."); return }
    if (oldGoldPreview.value <= 0) { setError('The old gold value must be more than zero.'); return }
    setOldGoldEntries((cur) => [...cur, {
      description: oldGoldForm.description.trim(), metalType: oldGoldForm.metalType, purity: oldGoldForm.metalType === 'gold' ? oldGoldForm.purity : STANDARD_PURITY,
      testedPurity: oldGoldForm.testedPurity.trim() === '' ? null : Number(oldGoldForm.testedPurity),
      grossWeight: Number(oldGoldForm.grossWeight) || 0, stoneWeight: Number(oldGoldForm.stoneWeight) || 0, netWeight: oldGoldNet,
      meltingDeductionPercent: Number(oldGoldForm.meltingDeduction) || 0, exchangeRate: oldGoldRate,
      otherDeduction: Number(oldGoldForm.otherDeduction) || 0, netValue: oldGoldPreview.value,
    }])
    setOldGoldForm(EMPTY_OLD_GOLD)
    setOldGoldOpen(false)
    setError('')
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const itemQtyMap = useMemo(() => {
    const m: Record<string | number, number> = {}
    items.forEach(i => { m[i.id] = i.qty })
    return m
  }, [items])

  // ── Cart actions ──────────────────────────────────────────────────────
  /** Takes the pieces just sold off their items, so they cannot be picked again. */
  const removeSoldPieces = async (sold: PosItem[]) => {
    const byProduct = new Map<string, JewelleryPiece[]>()
    for (const it of sold) {
      if (!it.piece || !it.parentProductId) continue
      byProduct.set(it.parentProductId, [...(byProduct.get(it.parentProductId) || []), it.piece])
    }
    for (const [productId, gone] of byProduct) {
      const product = useProductStore.getState().products.find(p => String(p.id) === productId)
      if (!product?.pieces?.length) continue
      const remaining = product.pieces.filter(pc => !gone.some(g => samePiece(g, pc)))
      const { error: pieceErr } = await supabase.from('products')
        .update({ pieces: remaining, huid: remaining.find(pc => pc.huid)?.huid || null })
        .eq('id', productId)
      if (pieceErr) console.error('Bill saved, but the sold piece was not removed from the item:', pieceErr)
    }
  }

  /** Adds one numbered piece (normal or free). */
  const addPiece = (product: Product, pc: JewelleryPiece, free: boolean) => {
    setError('')
    const blocked = pieceSaleBlock(product, qtyOnBill(itemsRef.current, product.id) + 1)
    if (blocked) { setError(blocked); return }
    const line = makePieceItem(product, pc)
    setItems(cur => [free ? makeFreeItem(line) : line, ...cur])
  }

  /** Adds a catalogue item at ₹0 (a free gift). It still leaves stock. */
  const addFreeItem = (product: Product) => {
    setError('')
    setMobilePanelView('catalogue')
    if (product.hasVariants) { setError(`${product.name} has sizes. Add the size you are giving, then use its free gift note.`); return }
    if (product.metalType && piecesLeft(itemsRef.current, product).length) {
      const left = piecesLeft(itemsRef.current, product)
      if (left.length === 1) addPiece(product, left[0], true)
      else setPiecePicker({ product, free: true })
      return
    }
    const blocked = pieceSaleBlock(product, qtyOnBill(itemsRef.current, product.id) + 1)
    if (blocked) { setError(blocked); return }
    const freeId = `${product.id}__free`
    setItems(cur => {
      const ex = cur.find(i => String(i.id) === freeId)
      if (ex) return cur.map(i => String(i.id) === freeId ? recalc(i, i.qty + 1) : i)
      return [makeFreeItem(makePosItem(product)), ...cur]
    })
  }

  const addItem = async (product: Product, specificVariant?: ProductVariant) => {
    // Stones with no price (no list rate and nothing entered) are flagged, never guessed
    const unpriced = stoneTotals(product.stoneDetails).unpriced
    setError(unpriced ? `Check ${product.name}: ${unpriced} stone line${unpriced === 1 ? ' has' : 's have'} no price. Set a price-list rate or a negotiated price in Inventory before billing.` : '')
    setMobilePanelView('catalogue')

    // Pieces with their own serial / HUID: pick which one is sold.
    if (!specificVariant && product.metalType && piecesLeft(itemsRef.current, product).length) {
      const left = piecesLeft(itemsRef.current, product)
      if (left.length === 1) addPiece(product, left[0], false)
      else setPiecePicker({ product, free: false })
      return
    }

    if (specificVariant) {
      const variantProduct: Product = {
        ...product,
        id: specificVariant.id,
        name: `${product.name} - ${specificVariant.variantName}`,
        price: specificVariant.price,
        offerPrice: null,
        stock: specificVariant.stock,
        stockQuantity: specificVariant.stock,
        hasVariants: false,
        unitType: 'unit',
        baseQuantity: 1,
        unitLabel: specificVariant.sizeLabel || specificVariant.variantName || 'piece',
        metalType: null,
      }
      setItems(cur => {
        const ex = cur.find(i => (i.variantId === specificVariant.id || String(i.id) === String(specificVariant.id)))
        if (!ex) {
          const item = makePosItem(variantProduct, 1)
          item.variantId = specificVariant.id
          item.variantName = specificVariant.variantName
          item.parentProductId = String(product.id)
          return [item, ...cur]
        }
        return cur.map(i => (i.variantId === specificVariant.id || String(i.id) === String(specificVariant.id)) ? recalc(i, i.qty + 1) : i)
      })
      return
    }

    // If product has variants, check its variants from DB or store
    if (product.hasVariants) {
      try {
        let vars = getVariants(String(product.id))
        if (!vars || vars.length === 0) {
          vars = await fetchVariantsByProduct(String(product.id))
        }

        if (vars && vars.length > 1) {
          // Multiple variants: open variant picker
          setAvailableVariants(vars)
          setVariantPickerProduct(product)
          setSelectedVariant(vars[0])
          setVariantPickerQty(1)
          return
        } else if (vars && vars.length === 1) {
          // Only 1 variant: add it directly
          void addItem(product, vars[0])
          return
        }
      } catch (err) {
        console.warn('Failed to load variants for product:', err)
      }
    }

    // Standard non-variant product
    const blocked = pieceSaleBlock(product, qtyOnBill(itemsRef.current, product.id) + 1)
    if (blocked) { setError(blocked); return }
    setItems(cur => {
      const ex = cur.find(i => String(i.id) === String(product.id))
      if (!ex) return [makePosItem(product), ...cur]
      return cur.map(i => String(i.id) === String(product.id) ? recalc(i, i.qty + 1) : i)
    })
  }

  const addVariantToItems = () => {
    if (!variantPickerProduct || !selectedVariant) return
    setError('')
    const variantProduct: Product = {
      ...variantPickerProduct,
      id: selectedVariant.id,
      name: `${variantPickerProduct.name} - ${selectedVariant.variantName}`,
      price: selectedVariant.price,
      offerPrice: null,
      stock: selectedVariant.stock,
      stockQuantity: selectedVariant.stock,
      hasVariants: false,
      unitType: 'unit',
      baseQuantity: 1,
      unitLabel: selectedVariant.sizeLabel || variantPickerProduct.unitLabel || 'piece',
      metalType: null,
    }
    const addQty = Math.max(1, variantPickerQty)
    setItems(cur => {
      const ex = cur.find(i => (i.variantId === selectedVariant.id || String(i.id) === String(selectedVariant.id)))
      if (!ex) {
        const item = makePosItem(variantProduct, addQty)
        item.variantId = selectedVariant.id
        item.variantName = selectedVariant.variantName
        item.parentProductId = String(variantPickerProduct.id)
        return [item, ...cur]
      }
      return cur.map(i => (i.variantId === selectedVariant.id || String(i.id) === String(selectedVariant.id)) ? recalc(i, i.qty + addQty) : i)
    })
    setVariantPickerProduct(null)
    setSelectedVariant(null)
    setVariantPickerQty(1)
    setAvailableVariants([])
    setMobilePanelView('catalogue')
  }

  // Barcode scanner item handler (Consecutive scan increments cart quantity)
  const handleScannedItem = (scanned: ScannedItemPayload) => {
    setError('')
    const targetId = scanned.variant_id ? scanned.variant_id : scanned.product_id

    // Barcode lookup is unchanged; for a jewellery item we take its full catalogue
    // record so the weight, purity and charges are priced with today's rate.
    const catalogueProduct = !scanned.variant_id
      ? useProductStore.getState().products.find((p) => String(p.id) === String(scanned.product_id))
      : undefined
    const scannedPieces = catalogueProduct?.metalType ? piecesLeft(itemsRef.current, catalogueProduct) : []
    if (catalogueProduct && scannedPieces.length > 1) {
      setPiecePicker({ product: catalogueProduct, free: false })
      return
    }
    if (catalogueProduct && scannedPieces.length === 1) {
      const blocked = pieceSaleBlock(catalogueProduct, qtyOnBill(itemsRef.current, catalogueProduct.id) + 1)
      if (blocked) { setError(blocked); return }
      setItems(cur => [makePieceItem(catalogueProduct, scannedPieces[0]), ...cur])
      return
    }
    if (catalogueProduct?.metalType) {
      const blocked = pieceSaleBlock(catalogueProduct, qtyOnBill(itemsRef.current, catalogueProduct.id) + 1)
      if (blocked) { setError(blocked); return }
      setItems(cur => {
        const ex = cur.find(i => !i.variantId && String(i.id) === String(catalogueProduct.id))
        if (!ex) return [...cur, { ...makePosItem(catalogueProduct, 1), barcode: scanned.barcode || catalogueProduct.barcode }]
        return cur.map(i => (!i.variantId && String(i.id) === String(catalogueProduct.id)) ? recalc(i, i.qty + 1) : i)
      })
      return
    }

    setItems(cur => {
      const ex = cur.find(i => (scanned.variant_id ? i.variantId === scanned.variant_id : i.id === scanned.product_id))
      if (!ex) {
        const item = makePosItem({
          id: targetId,
          name: scanned.product_name,
          category: scanned.category || 'General',
          remedy: [],
          price: scanned.price,
          offerPrice: scanned.offer_price || null,
          stock: scanned.stock,
          stockQuantity: scanned.stock,
          hasVariants: false,
          unitType: 'unit',
          unitLabel: scanned.variant_name || 'piece',
          baseQuantity: 1,
          stockUnit: 'piece',
          allowDecimalQuantity: false,
          predefinedOptions: [],
          isActive: true,
          sortOrder: 0,
          unit: '1pc',
          rating: 5,
          description: '',
          benefits: '',
          image: scanned.image_url || '/product-placeholder.svg',
          imageUrl: scanned.image_url || '/product-placeholder.svg',
          barcode: scanned.barcode,
        }, 1)
        item.variantId = scanned.variant_id || undefined
        item.variantName = scanned.variant_name || undefined
        item.parentProductId = String(scanned.product_id)
        return [...cur, item]
      }

      // Existing item: increment quantity by 1
      return cur.map(i => {
        if ((scanned.variant_id && i.variantId === scanned.variant_id) || (!scanned.variant_id && i.id === scanned.product_id)) {
          return recalc(i, i.qty + 1)
        }
        return i
      })
    })
  }

  const externalCodeFromStore = useNavigationStore((s) => s.externalScannedCode)
  const setExternalScannedCode = useNavigationStore((s) => s.setExternalScannedCode)

  const processIncomingCode = useCallback(async (codeToProcess: string) => {
    const clean = normalizeBarcode(codeToProcess)
    if (!clean) return
    try {
      const record = await barcodeService.lookupBarcode(clean)
      if (!record || !record.product) {
        setQuickAddBarcode(clean)
        return
      }
      const prod = record.product
      const varnt = record.variant
      if (!prod.name) throw new Error('Product missing name field')
      const effectiveStock = varnt ? (Number(varnt.stock) || 0) : 999
      const price = varnt?.price ? Number(varnt.price) : Number(prod.price)

      const payload: ScannedItemPayload = {
        product_id: record.product_id,
        variant_id: record.variant_id || null,
        product_name: prod.name,
        name_ta: prod.name_ta,
        variant_name: varnt?.variant_name,
        price: price,
        offer_price: prod.offer_price ? Number(prod.offer_price) : undefined,
        stock: effectiveStock,
        barcode: clean,
        image_url: prod.image_url,
        category: prod.category,
      }
      handleScannedItem(payload)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || 'Unknown error')
      console.error('Failed to process barcode:', msg)
      setError(`Barcode error: ${msg}`)
    }
  }, [])

  useEffect(() => {
    const code = props.externalScannedCode || externalCodeFromStore
    if (code) {
      void processIncomingCode(code)
      setExternalScannedCode(null)
      props.onCodeProcessed?.()
    }
  }, [props.externalScannedCode, externalCodeFromStore, processIncomingCode, setExternalScannedCode, props])



  /** Adds a loose stone (or part of a lot) as its own bill line. */
  const addLooseStone = async (stone: LooseStone, quantity: number, carat: number, price: number) => {
    try {
      const name = `${stone.name}${stone.variety ? ` ${stone.variety}` : ''} (${stone.stoneCode})`
      const product = await getOrCreateUnregisteredProduct(name, price)
      const base = makePosItem({
        id: `${product.id}-loose-${stone.id}`, name, category: 'Unregistered', remedy: [],
        price, offerPrice: null, stock: 999999, stockQuantity: 999999, hasVariants: false,
        unitType: 'unit', unitLabel: 'pcs', baseQuantity: 1, stockUnit: 'pcs', allowDecimalQuantity: false,
        predefinedOptions: [], isActive: true, sortOrder: 999, unit: 'pcs', rating: 5, description: '', benefits: '',
        image: '/product-placeholder.svg', imageUrl: '/product-placeholder.svg',
      }, 1)
      const note = [carat ? `${carat.toFixed(3)} ct` : '', quantity ? `${quantity} pc` : '', ...Object.values(stone.specs), stone.certificateNo ? `Cert ${stone.lab} ${stone.certificateNo}` : ''].filter(Boolean).join(' · ')
      setItems((cur) => [{ ...base, source: 'manual', note, parentProductId: String(product.id), looseStone: { id: stone.id, code: stone.stoneCode, quantity, carat } }, ...cur])
      setLoosePickerOpen(false)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to add the stone'))
    }
  }

  const handleAddUnregisteredItem = async (input: {
    name: string
    price: number
    quantity: number
    note?: string
    unit?: string
    unitType?: 'unit' | 'weight' | 'volume' | 'bundle'
    jewellery?: JewellerySnapshot | null
  }) => {
    try {
      const product = await getOrCreateUnregisteredProduct(input.name, input.price)
      if (input.jewellery) {
        // A weighed jewellery piece is its own bill line (two pieces of the same name differ in weight).
        const base = makePosItem({
          id: `${product.id}-${Date.now()}`, name: input.name, category: 'Unregistered', remedy: [],
          price: input.price, offerPrice: null, stock: 999999, stockQuantity: 999999, hasVariants: false,
          unitType: 'unit', unitLabel: 'pcs', baseQuantity: 1, stockUnit: 'pcs', allowDecimalQuantity: false,
          predefinedOptions: [], isActive: true, sortOrder: 999, unit: 'pcs', rating: 5, description: '', benefits: '',
          image: '/product-placeholder.svg', imageUrl: '/product-placeholder.svg',
        }, input.quantity)
        setItems((cur) => [{ ...base, source: 'manual', note: input.note || null, parentProductId: String(product.id), jewellery: input.jewellery, jewelleryError: null }, ...cur])
        return
      }
      const unitType = input.unitType || 'unit'
      const unitLabel = input.unit || 'piece'
      const allowDecimal = unitType === 'weight' || unitType === 'volume'
      const newItem: PosItem = {
        id: product.id,
        name: input.name,
        category: 'Unregistered',
        categoryId: undefined,
        remedy: [],
        price: input.price,
        offerPrice: null,
        stock: 999999,
        stockQuantity: 999999,
        hasVariants: false,
        unitType,
        unitLabel,
        baseQuantity: 1,
        stockUnit: unitLabel,
        allowDecimalQuantity: allowDecimal,
        predefinedOptions: [],
        isActive: true,
        sortOrder: 999,
        unit: unitLabel,
        rating: 5,
        description: '',
        benefits: '',
        image: '/product-placeholder.svg',
        imageUrl: '/product-placeholder.svg',
        qty: input.quantity,
        selectedUnit: unitLabel,
        basePrice: input.price,
        lineTotal: calculateLineTotal(input.quantity, unitType, 1, input.price),
        source: 'manual',
        note: input.note || null,
      }

      setItems((cur) => {
        const ex = cur.find((i) => i.id === product.id && (i.source === 'manual' || i.category === 'Unregistered'))
        if (!ex) return [newItem, ...cur]
        return cur.map((i) => {
          if (i.id === product.id && (i.source === 'manual' || i.category === 'Unregistered')) {
            const updatedQty = i.qty + input.quantity
            return {
              ...i,
              qty: updatedQty,
              basePrice: input.price,
              lineTotal: calculateLineTotal(updatedQty, unitType, 1, input.price),
              note: input.note || i.note,
            }
          }
          return i
        })
      })
    } catch (err: unknown) {
      console.error('Failed to add unregistered item:', err)
      throw err
    }
  }

  const removeItem = (id: string | number) => setItems(cur => cur.filter(i => i.id !== id))

  const updateItem = (id: string | number, field: 'name' | 'basePrice' | 'qty', value: string | number) => {
    setItems(cur => cur.map((item) => {
      if (item.id !== id) return item
      let safeVal = value
      if (field === 'basePrice') {
        safeVal = Math.max(0, Number(value) || 0)
      } else if (field === 'qty') {
        safeVal = item.allowDecimalQuantity
          ? Math.max(0.001, Number(value) || 0.001)
          : Math.max(1, Number(value) || 1)
      }
      const nextItem = { ...item, [field]: safeVal } as PosItem
      return field === 'basePrice' || field === 'qty' ? recalc(nextItem, nextItem.qty) : nextItem
    }))
  }

  const updateItemOffer = (id: string | number, note: string) => {
    setItems(cur => cur.map((item) => item.id === id ? { ...item, specialOfferNote: note } : item))
  }

  const updateItemOfferCost = (id: string | number, cost: string) => {
    const parsed = cost.trim() === '' ? null : Math.max(0, Number(cost) || 0)
    setItems(cur => cur.map((item) => item.id === id ? { ...item, specialOfferCost: parsed } : item))
  }

  const bumpQty = (id: string | number, delta: number) => {
    setItems(cur => {
      const ex = cur.find(i => i.id === id)
      if (!ex) return cur
      const next = ex.qty + delta
      if (next <= 0) return cur.filter(i => i.id !== id)
      return cur.map(i => i.id === id ? recalc(i, next) : i)
    })
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const setQty = (id: string | number, val: number) => {
    if (val <= 0) { removeItem(id); return }
    setItems(cur => cur.map(i => i.id === id ? recalc(i, val) : i))
  }

  // ── Bill a quotation sent from Sales Desk ──
  // While it is valid the quoted prices (and their rate snapshot) are kept; once expired,
  // catalogue items are priced again at today's rate.
  const [billingQuotation, setBillingQuotation] = useState<{ id: string; number: string } | null>(null)
  // Quotation opened for editing: Save Quotation updates it instead of making a new one.
  const [editingQuotation, setEditingQuotation] = useState<{ id: string; number: string } | null>(null)
  const pendingQuotation = useNavigationStore((s) => s.pendingQuotation)
  const setPendingQuotation = useNavigationStore((s) => s.setPendingQuotation)
  useEffect(() => {
    if (!pendingQuotation) return
    const q: Quotation = pendingQuotation
    const editing = useNavigationStore.getState().pendingQuotationMode === 'edit'
    setPendingQuotation(null)
    const valid = editing || !q.validUntil || q.validUntil >= toLocalDateStr(new Date())
    const catalogue = useProductStore.getState().products
    const loaded = q.items.map((raw, idx): PosItem => {
      const it = normalizeStructuredOrderItem(raw)
      const product = it.product_id && it.source !== 'manual' ? catalogue.find((p) => String(p.id) === String(it.product_id)) : undefined
      if (product && !valid && !it.variant_id) return makePosItem(product, it.quantity)
      // Quoted line, kept at the quoted price: no metal type, so a rate change does not reprice it.
      const base = makePosItem({
        id: it.variant_id || (product ? product.id : `quote-${q.id}-${idx}`), name: it.name, category: product?.category || 'Unregistered', remedy: [],
        price: it.base_price, offerPrice: null, stock: product ? product.stock : 999999, stockQuantity: product ? product.stockQuantity : 999999,
        hasVariants: false, unitType: it.unit_type, unitLabel: it.unit, baseQuantity: it.base_quantity, stockUnit: it.unit,
        allowDecimalQuantity: it.unit_type === 'weight' || it.unit_type === 'volume', predefinedOptions: [], isActive: true, sortOrder: 0,
        unit: it.unit, rating: 5, description: '', benefits: '',
        image: it.image_url || '/product-placeholder.svg', imageUrl: it.image_url || '/product-placeholder.svg',
      }, it.quantity)
      return {
        ...base, lineTotal: it.line_total, source: product ? 'catalogue' : 'manual', jewellery: it.jewellery || null, jewelleryError: null,
        // Keep the GST the quotation gave this line; older quotes fall back to the product / shop default.
        ...(it.gst_rate != null ? { gstRate: Number(it.gst_rate) || 0, taxMode: normalizeTaxMode(it.tax_mode) } : product ? { gstPercent: product.gstPercent ?? null, gstMode: product.gstMode } : {}),
        ...(it.variant_id ? { variantId: it.variant_id, variantName: it.variant_name || undefined, parentProductId: it.product_id || undefined } : {}),
      }
    })
    setItems(loaded)
    setCustomer({ name: q.customerName, phone: q.phone, address: '', email: '' })
    setBillingQuotation({ id: q.id, number: q.quotationNumber })
    setEditingQuotation(editing ? { id: q.id, number: q.quotationNumber } : null)
    if (editing) {
      setManualDiscountType('flat')
      setManualDiscountValue(q.discount > 0 ? String(q.discount) : '')
      setBillGstEnabled(q.gst > 0)
      setQuoteValidUntil(q.validUntil || '')
      setQuoteNotes(q.notes || '')
    }
    setQuoteSaved(editing
      ? `Editing ${q.quotationNumber}: change items, weights, making, stones, GST or discount here, then press Update Quote.`
      : valid
      ? `Billing ${q.quotationNumber} at the quoted prices.`
      : `${q.quotationNumber} expired on ${q.validUntil}. Catalogue items are priced at today's rate.`)
    setError('')
  }, [pendingQuotation, setPendingQuotation])

  const clearAll = () => {
    setBillingQuotation(null)
    setEditingQuotation(null)
    setQuoteSaved('')
    setItems([])
    setCustomer({ name: '', phone: '', address: '', email: '' })
    setCustomerBirthday('')
    setCustomerAnniversary('')
    setInvoice(null)
    setCashReceived('')
    setCreditDueDate('')
    setCouponInput('')
    setAppliedCoupon(null)
    setCouponError('')
    setManualDiscountValue('')
    setManualDiscountType('flat')
    setError('')
    setShipping('0')
    setRemarks('')
    setReferenceNumber('')
    setBillingDate('')
    setBillGstEnabled(false)
    setOrdermode('offline')
    setMobilePanelView('catalogue')
    setCustomerSchemes([])
    setAppliedScheme(null)
    setSchemeUseAmount('')
    setSchemeUseBenefit(true)
    setExpandedJewelleryId(null)
    setManualGold('')
    setManualMaking('')
    setManualStone('')
    setOldGoldEntries([])
    setCustomerAdvances([])
    setAppliedAdvance(null)
    setAdvanceUseAmount('')
    setCustomerGstin('')
    setCustomerAadhaar('')
    setCustomerPan('')
    setSchemeMode('value')
    setPaymentRef('')
    setMixedParts([{ method: 'cash', amount: '' }, { method: 'qr', amount: '' }])
    searchRef.current?.focus()
  }

  const applyAdvance = (adv: CustomerAdvance) => {
    if (paymentType === 'credit') { setError('An advance cannot be adjusted on a credit bill. Turn off "Bill on Credit" first.'); return }
    setError('')
    setAppliedAdvance(adv)
    setAdvanceUseAmount(String(Math.min(adv.balance, Math.max(0, total - schemeAmountUsed))))
  }

  // ── Quotation: today's prices for the current items, not an invoice ──
  const saveQuotation = async () => {
    if (!billItems.length) { setError('Add at least one item to quote.'); return }
    const unpricedQ = billItems.find((item) => item.jewelleryError)
    if (unpricedQ) { setError(`${unpricedQ.name}: ${unpricedQ.jewelleryError}`); return }
    setSaving(true)
    setError('')
    try {
      const quoteInput = {
        customerName: customer.name.trim(), phone: normalizePhone(customer.phone || '') || customer.phone.trim(),
        items: billItems.map((item, idx) => buildStructuredOrderItem({
          productId: item.parentProductId ? item.parentProductId : toProductId(item.id), variantId: item.variantId ?? null, variantName: item.variantName ?? null,
          name: item.name, quantity: item.qty, unit: item.selectedUnit, unitType: item.unitType, baseQuantity: item.baseQuantity,
          basePrice: Number(item.basePrice) || 0, imageUrl: item.imageUrl || item.image || null, source: item.source || 'catalogue',
          category: item.category || null, note: item.note || null, jewellery: item.jewellery || null, gst: lineGstFor(idx),
        })) as unknown as Array<Record<string, unknown>>,
        subtotal, discount: Math.round((couponDiscount + manualDiscountAmount) * 100) / 100, gst: totalGst, total,
        validUntil: quoteValidUntil || null, notes: quoteNotes.trim(),
      }
      if (editingQuotation) {
        await quotationService.update(editingQuotation.id, quoteInput)
        void auditService.log({ action: 'record_edited', entityType: 'quotations', entityId: editingQuotation.number, newValue: { total, items: billItems.length } })
        setQuoteOpen(false)
        setQuoteSaved(`${editingQuotation.number} updated for ${formatCurrency(total)}. Find it in Quotations to view or send it.`)
        setEditingQuotation(null)
        setBillingQuotation(null)
        props.onQuotationDone?.()
        return
      }
      const quote = await quotationService.create(quoteInput)
      setQuoteOpen(false)
      setQuoteSaved(`${quote.quotationNumber} saved for ${formatCurrency(quote.total)}. Find it in Sales Desk → Quotations to download or send it.`)
      props.onQuotationDone?.()
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to save the quotation'))
    } finally {
      setSaving(false)
    }
  }

  const applyScheme = (scheme: JewelleryScheme) => {
    const eligibility = checkRedemptionEligibility(scheme, schemeRules)
    if (!eligibility.eligible) { setError(eligibility.reason); return }
    if (paymentType === 'credit') { setError('A scheme cannot be redeemed on a credit bill. Turn off "Bill on Credit" first.'); return }
    setError('')
    setAppliedScheme(scheme)
    setSchemeMode('value')
    setSchemeUseBenefit(!scheme.benefitUsed && !scheme.benefitForfeited)
    // Default: use as much of the balance as the bill needs.
    setSchemeUseAmount(String(Math.min(schemeBalance(scheme), Math.max(0, total))))
  }

  const removeScheme = () => {
    setAppliedScheme(null)
    setSchemeUseAmount('')
    setSchemeUseBenefit(true)
  }

  const applyCoupon = async (overrideCode?: string) => {
    const code = (typeof overrideCode === 'string' ? overrideCode : couponInput).trim().toUpperCase()
    if (!code) { setCouponError('Enter a coupon code'); return }

    setCouponLoading(true)
    setCouponError('')
    setAppliedCoupon(null)

    try {
      if (!isSupabaseConfigured) {
        setCouponError('Coupon validation requires a live connection')
        return
      }

      const { data, error: dbErr } = await supabase
        .from('coupons')
        .select('*')
        .eq('is_active', true)
        .ilike('code', code)
        .single()

      if (dbErr || !data) {
        setCouponError('Invalid or expired coupon code')
        return
      }

      if (data.expiry_date && new Date(data.expiry_date) < new Date()) {
        setCouponError('This coupon has expired')
        return
      }

      if (data.usage_limit && data.usage_count >= data.usage_limit) {
        setCouponError('Coupon usage limit has been reached')
        return
      }

      if (data.min_order_value && subtotal < Number(data.min_order_value)) {
        setCouponError(`Minimum order of ${formatCurrency(Number(data.min_order_value))} required`)
        return
      }

      // Coupons sent "only for this customer" work only for the phones they were sent to.
      if (!couponAllowsPhone(data.allowed_phones, customer.phone)) {
        setCouponError(customer.phone.trim()
          ? 'This coupon is only for the customer it was sent to'
          : 'This coupon is for a specific customer. Enter their mobile number first')
        return
      }

      setAppliedCoupon({ code: String(data.code), percentage: Number(data.percentage), minOrderValue: Number(data.min_order_value || 0), discount: Number(data.discount || 0) })
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error'
      console.error('Coupon validation error:', msg)
      setCouponError('Coupon validation failed. Check your connection.')
    } finally {
      setCouponLoading(false)
    }
  }

  const removeCoupon = () => {
    setAppliedCoupon(null)
    setCouponInput('')
    setCouponError('')
  }

  // "More details" in the customer card: how many of its fields are filled, and whether PAN is needed
  const extraFilled = [customerBirthday, customerAnniversary, customer.email, billingDate, referenceNumber, remarks, customerGstin, customerAadhaar, customerPan].filter((v) => String(v || '').trim()).length
  const needsPan = total >= 200000 && !customerPan && !customerAadhaar
  const showMoreDetails = moreDetailsOpen || needsPan

  const getOrderType = (): 'pos_sale' | 'manual_sale' => (billItems.length > 0 && billItems.every((item) => item.source === 'manual') ? 'manual_sale' : 'pos_sale')

  const openDepositOrder = () => {
    if (!billItems.length) { setError('Add at least one product before creating a deposit order.'); return }
    if (!customer.name.trim()) { setError('Enter the customer name for the deposit order.'); return }
    if (!customer.phone.trim()) { setError('Enter the customer phone number for the deposit order.'); return }
    if (total <= 0) { setError('The order total must be greater than zero.'); return }
    if (appliedScheme) { setError('Remove the applied scheme to save this as a deposit order. Schemes are redeemed on a completed sale.'); return }
    const enteredAmount = Number(cashReceived) || 0
    const suggestedDeposit = enteredAmount > 0 && enteredAmount < total ? String(enteredAmount) : ''
    setDepositForm({ amount: suggestedDeposit, expectedDeliveryDate: '', paymentMethod: 'cash', address: customer.address || '', remarks: '', referenceNumber: '' })
    setError('')
    setDepositOpen(true)
  }

  const saveDepositOrder = async (event: FormEvent) => {
    event.preventDefault()
    const depositAmount = Number(depositForm.amount)
    if (!Number.isFinite(depositAmount) || depositAmount <= 0 || depositAmount >= total) { setError(`Deposit must be greater than ${formatCurrency(0)} and less than ${formatCurrency(total)}.`); return }
    if (!depositForm.expectedDeliveryDate) { setError('Select the expected delivery date.'); return }
    // GST invoice: the government cash limit, always. Non-GST bill: the shop's own cash limit from Settings.
    if (depositForm.paymentMethod === 'cash' && billGstEnabled) {
      const gstBlock = gstCashBlocked(depositAmount)
      if (gstBlock) { setError(gstBlock); return }
    }
    if (depositForm.paymentMethod === 'cash' && !billGstEnabled) {
      const depositCash = cashLimitCheck(depositAmount, role, posPermissions)
      if (depositCash.blocked) { setError(depositCash.blocked); return }
      if (depositCash.needsConfirm && !window.confirm(`Accept ${formatCurrency(depositAmount)} in cash? This is above the cash limit.`)) return
    }
    setSaving(true); setError('')
    try {
      const allocationBase = billItems.reduce((sum, item) => sum + item.lineTotal, 0)
      let allocated = 0
      const productsSnapshot = billItems.map((item, index) => {
        const lineTotal = index === billItems.length - 1
          ? Math.max(0, Math.round((total - allocated) * 100) / 100)
          : Math.max(0, Math.round((allocationBase > 0 ? total * item.lineTotal / allocationBase : total / billItems.length) * 100) / 100)
        allocated += lineTotal
        return {
          product_id: item.parentProductId || toProductId(item.id), variant_id: item.variantId || null,
          variant_name: item.variantName || null, name: item.name, category: item.category,
          description: item.note || '', quantity: item.qty, unit: item.selectedUnit, unit_type: item.unitType,
          base_quantity: item.baseQuantity, base_price: Number(item.basePrice) || 0, line_total: lineTotal,
          source: 'advance_order', note: item.note || null,
          gst_bill: billGstEnabled,
          ...(index === 0 ? { deposit_cash: depositForm.paymentMethod === 'cash' ? depositAmount : 0 } : {}),
          ...(item.jewellery ? { jewellery: item.jewellery } : {}),
        }
      })
      const created = await createAdvanceOrder({
        customerName: customer.name.trim(), phone: customer.phone.trim(), address: depositForm.address.trim(),
        productName: billItems.map(item => `${item.qty}× ${item.name}`).join(', '),
        category: Array.from(new Set(billItems.map(item => item.category).filter(Boolean))).join(', '),
        description: billItems.map(item => `${item.qty}× ${item.name}${item.note ? ` — ${item.note}` : ''}`).join('\n'),
        totalAmount: total, depositAmount, expectedDeliveryDate: depositForm.expectedDeliveryDate,
        remarks: depositForm.remarks, referenceNumber: depositForm.referenceNumber, paymentMethod: depositForm.paymentMethod, createdByName: role || 'Staff',
        products: productsSnapshot,
      })
      // New customers land in the Customers list, with any birthday / ID details typed on the bill
      void customerService.upsertFromSale({
        phone: created.phone, name: created.customer_name, address: created.address, email: customer.email,
        birthday: customerBirthday || null, anniversary: customerAnniversary || null,
        aadhaar: customerAadhaar || null, pan: customerPan || null,
      }).catch(() => undefined)
      setDepositCreated(created)
      setDepositOpen(false)
      clearAll()
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to create deposit order'))
    } finally {
      setSaving(false)
    }
  }

  // ── Generate bill ─────────────────────────────────────────────────────
  const generateBill = async () => {
    if (!billItems.length) { setError('Add at least one item, or enter Gold Value / Making & Wastage / Stone Charges.'); return }
    // Validate required phone
    const normalizedPhone = normalizePhone(customer.phone || '')
    if (!normalizedPhone) { setError('Please enter a valid Indian mobile number (e.g. 9876543210 or +91 9876543210)'); return }
    // Jewellery items must be priced with a current metal rate
    const unpriced = items.find((item) => item.jewelleryError)
    if (unpriced) { setError(`${unpriced.name}: ${unpriced.jewelleryError}`); return }
    // Scheme redemption checks
    if (appliedScheme) {
      if (paymentType === 'credit') { setError('A scheme cannot be redeemed on a credit bill. Turn off "Bill on Credit" or remove the scheme.'); return }
      const eligibility = checkRedemptionEligibility(appliedScheme, schemeRules)
      if (!eligibility.eligible) { setError(eligibility.reason); return }
      if (!schemeRules.allowPartialRedemption && total < appliedSchemeBalance) {
        setError(`Partial redemption is not allowed: the bill must be at least the scheme balance of ${formatCurrency(appliedSchemeBalance)}.`)
        return
      }
      if (schemeAmountUsed <= 0 && schemeDiscount <= 0) { setError('Enter the scheme amount to use, or remove the scheme.'); return }
    }
    if (adjustmentsTotal > total + 0.009) {
      setError(`Scheme, advance and old gold (${formatCurrency(adjustmentsTotal)}) are more than the bill total. Reduce one of them, or record the extra as an advance in Sales Desk.`)
      return
    }
    if (paymentType === 'credit' && (advanceAmountUsed > 0 || exchangeTotal > 0)) { setError('Advance or old gold cannot be adjusted on a credit bill. Turn off "Bill on Credit".'); return }
    if (discountOverLimit) { setError(`Staff can give at most ${staffDiscountLimit}% discount (${formatCurrency(Math.round(subtotal * staffDiscountLimit) / 100)}). Ask the admin to log in for a larger discount.`); return }
    if (customerGstin.trim() && !/^[0-9]{2}[A-Z0-9]{13}$/i.test(customerGstin.trim())) { setError('Customer GSTIN must be 15 characters, starting with the 2-digit state code.'); return }
    // Validate payment amount (only required for cash, and only when something is left to pay)
    if (paymentType === 'cash' && payable > 0 && !cashReceived.trim()) { setError('Enter the amount received from customer'); return }
    if (paymentType === 'cash' && cashReceivedNum < payable) { setError(`Insufficient payment. Customer still owes ${formatCurrency(payable - cashReceivedNum)}`); return }
    // Validate split payment: both parts entered and together equal the grand total
    if (paymentType === 'split' && mixedParts.some((part) => !(Number(part.amount) > 0))) { setError('Enter an amount for every payment in the mixed payment (or remove the empty one).'); return }
    if (paymentType === 'split' && new Set(mixedParts.map((part) => part.method)).size !== mixedParts.length) { setError('Each payment method can be used only once in a mixed payment.'); return }
    if (paymentType === 'split' && splitDiff !== 0) { setError(splitDiff > 0 ? `Split amounts are short by ${formatCurrency(splitDiff)}` : `Split amounts exceed the total by ${formatCurrency(-splitDiff)}`); return }
    // Validate credit due date
    if (paymentType === 'credit' && !creditDueDate.trim()) { setError('Select a due date for this credit sale'); return }
    // Validate online mode availability
    if (ordermode === 'online' && !isSupabaseConfigured) { setError('Cannot place online orders while offline'); return }
    if (customerAadhaar.trim() && !isValidAadhaar(customerAadhaar)) { setError('Aadhaar number must be 12 digits.'); return }
    if (customerPan.trim() && !isValidPan(customerPan)) { setError('PAN must be like ABCDE1234F (5 letters, 4 digits, 1 letter).'); return }
    if (redeemByGrams && !(schemeGoldRate > 0)) { setError(`No ${appliedScheme?.goldPurity} gold rate is set for today, so the scheme cannot be redeemed by grams.`); return }
    // Cash above the limit (Income Tax s.269ST): refused, or admin confirms when allowed in Store Settings.
    const cashTaken = paymentType === 'cash' ? payable : paymentType === 'split' ? (Number(mixedParts.find((part) => part.method === 'cash')?.amount) || 0) : 0
    const cashRule = cashLimitCheck(cashTaken, role, posPermissions)
    if (cashRule.blocked) { setError(cashRule.blocked); return }
    if (cashRule.needsConfirm && !window.confirm(`Accept ${formatCurrency(cashTaken)} in cash? This is above the cash limit of ${formatCurrency(posPermissions?.cashLimit ?? 199500)}.`)) return
    setSaving(true); setError('')
    // Scheme balance/benefit is reserved first (row-locked in the database) so it can never be
    // used twice; if the bill then fails, the reservation is released again.
    let schemeReservation: Awaited<ReturnType<typeof schemeService.reserveRedemption>> | null = null
    let advanceReservation: Awaited<ReturnType<typeof advanceService.reserve>> | null = null
    let orderCreated = false
    try {
      if (appliedScheme) {
        schemeReservation = await schemeService.reserveRedemption({
          schemeId: appliedScheme.id,
          amount: schemeAmountUsed,
          benefitAmount: schemeDiscount,
          rules: schemeRules,
          createdBy: role || 'Staff',
          mode: redeemByGrams ? 'grams' : 'value',
        })
      }
      if (appliedAdvance && advanceAmountUsed > 0) {
        advanceReservation = await advanceService.reserve(appliedAdvance.id, advanceAmountUsed)
      }
      const paymentMode = ordermode === 'online' ? 'online' : paymentType
      const splitPaymentDetails: Record<string, number | string> = paymentMode === 'split'
        ? Object.fromEntries(mixedParts.map((part) => [part.method, Math.round((Number(part.amount) || 0) * 100) / 100]))
        : {}
      if (paymentRef.trim() && paymentMode !== 'cash' && paymentMode !== 'credit' && paymentMode !== 'online') {
        splitPaymentDetails[PAYMENT_REFERENCE_KEY] = paymentRef.trim()
      }
      const created = await createOrderWithStock({
        customerName: customer.name.trim() || 'Walk-in Customer',
        phone: normalizedPhone,
        address: customer.address.trim() || 'POS Counter',
        items: billItems.map((item, idx) => buildStructuredOrderItem({
          gst: lineGstFor(idx),
          productId:    item.parentProductId ? item.parentProductId : toProductId(item.id),
          variantId:    item.variantId   ?? null,
          variantName:  item.variantName ?? null,
          name: item.name,
          quantity: item.qty,
          unit: item.selectedUnit,
          unitType: item.unitType,
          baseQuantity: item.baseQuantity,
          basePrice: Number(item.basePrice) || 0,
          imageUrl: item.imageUrl || item.image || null,
          source: item.source || 'catalogue',
          isManual: item.source === 'manual' || item.category === 'Unregistered',
          category: item.category || null,
          note: item.note || null,
          specialOfferNote: item.specialOfferNote || null,
          specialOfferCost: item.specialOfferCost ?? null,
          jewellery: item.jewellery || null,
        })),
        shipping: Number(shipping || 0),
        status: 'completed',
        orderMode: ordermode,
        orderType: getOrderType(),
        deliveryCharge: Number(shipping || 0),
        discountAmount: couponDiscount,
        manualDiscountAmount,
        manualDiscountType,
        manualDiscountValue: manualDiscountNumeric,
        couponCode: appliedCoupon?.code,
        couponPercentage: appliedCoupon?.percentage,
        totalGst,
        gstEnabled: billGstEnabled,
        paymentMethod: paymentMode,
        splitDetails: splitPaymentDetails,
        isCredit: paymentType === 'credit',
        creditDueDate: paymentType === 'credit' ? creditDueDate : undefined,
      })
      orderCreated = true

      // ── CRITICAL: immediately fix totals in DB, independent of PDF upload ──
      // The RPC may store an incorrect total if items JSONB parsing differs.
      // This guarantees the correct client-computed values are always saved.
      // Determine the effective billing date/time
      const effectiveBillingDate = billingDate.trim()
        ? new Date(billingDate).toISOString()
        : new Date().toISOString()
      await supabase.from('orders').update({
        subtotal,
        total,
        total_gst: totalGst,
        gst_amount: totalGst,
        payment_mode: paymentMode,
        payment_method: paymentMode,
        discount_amount: couponDiscount,
        manual_discount_amount: manualDiscountAmount,
        delivery_charge: Number(shipping || 0),
        remarks: remarks.trim(),
        reference_number: referenceNumber.trim(),
        billing_date: effectiveBillingDate,
        credit_due_date: paymentType === 'credit' ? creditDueDate : null,
        credit_status: paymentType === 'credit' ? 'outstanding' : null,
      }).eq('id', created.orderId)

      if (schemeReservation && appliedScheme) {
        // The bill already exists at this point, so a failure here must not look like a failed sale.
        try {
          const { error: schemeColsError } = await supabase.from('orders').update({
            scheme_id: appliedScheme.id,
            scheme_number: appliedScheme.schemeNumber,
            scheme_amount_used: schemeAmountUsed,
            scheme_discount: schemeDiscount,
            scheme_balance_after: schemeReservation.redemption.balanceAfter,
            ...(schemeReservation.redemption.mode === 'grams' ? {
              scheme_redemption_mode: 'grams', scheme_grams_used: schemeReservation.redemption.gramsUsed, scheme_gold_rate: schemeReservation.redemption.goldRate,
            } : {}),
          }).eq('id', created.orderId)
          if (schemeColsError) throw schemeColsError
        } catch (colsErr) {
          console.error('Scheme details were not saved on the invoice:', colsErr)
        }
        // Linking is what makes the redemption permanent, so it never depends on the step above.
        await schemeService.linkRedemption(schemeReservation.redemption.id, created.orderId, created.invoiceNo)
          .catch((linkErr) => console.error('Scheme redemption saved but not linked to the invoice:', linkErr))
      }
      // Cash received and change given back (for the "Subtract change returned" setting)
      if (balanceToReturn > 0) {
        void Promise.resolve(supabase.from('orders').update({ cash_received: cashReceivedNum, change_returned: balanceToReturn }).eq('id', created.orderId))
          .then(({ error: chErr }) => { if (chErr) console.error('Bill saved, but the change returned was not recorded:', chErr) })
      }
      // Jewellery bill details (separate update: these columns come with the jewellery database update)
      if (advanceAmountUsed > 0 || exchangeTotal > 0 || customerGstin.trim() || adjustmentsTotal > 0) {
        try {
          const { error: extraErr } = await supabase.from('orders').update({
            exchange_amount: exchangeTotal, advance_amount_used: advanceAmountUsed,
            customer_gstin: customerGstin.trim().toUpperCase() || null, amount_paid: payable,
          }).eq('id', created.orderId)
          if (extraErr) throw extraErr
        } catch (extraErr) {
          console.error('Bill saved, but its exchange / advance totals were not recorded:', extraErr)
        }
        if (advanceReservation) {
          await advanceService.link(advanceReservation.id, created.orderId, created.invoiceNo)
            .catch((linkErr) => console.error('Advance used but not linked to the invoice:', linkErr))
        }
      }
      if (customerPan.trim()) {
        const { error: panErr } = await supabase.from('orders').update({ customer_pan: customerPan.trim().toUpperCase() }).eq('id', created.orderId)
        if (panErr) console.error('Bill saved, but the PAN was not stored on it:', panErr)
      }
      // Old gold goes to Sales Desk → Old Gold Exchange (tagged "Billing"); a failure here must not go unnoticed.
      let oldGoldWarning = ''
      if (oldGoldEntries.length) {
        try {
          await oldGoldService.recordForOrder(oldGoldEntries, { orderId: created.orderId, invoiceNo: created.invoiceNo, customerName: customer.name.trim() || 'Walk-in Customer', phone: normalizedPhone })
        } catch (ogErr) {
          console.error('Bill saved, but old gold was not recorded:', ogErr)
          oldGoldWarning = `Bill ${formatInvoiceNo(created.invoiceNo)} saved, but the old gold was NOT recorded in Sales Desk: ${getErrorMessage(ogErr, 'unknown error')}`
        }
      }
      if (manualDiscountAmount > 0) {
        void auditService.log({ action: 'bill_discount', entityType: 'invoice', entityId: created.invoiceNo, newValue: { discount: manualDiscountAmount, subtotal }, note: `${manualDiscountType === 'percent' ? `${manualDiscountNumeric}%` : 'Flat'} discount` })
      }
      const createdInvoice: InvoiceSnap = {
        id: created.orderId,
        invoiceNo: created.invoiceNo,
        orderType: getOrderType(),
        date: billingDate.trim() ? new Date(billingDate).toISOString() : created.createdAt,
        items: billItems.map((it, idx) => ({ ...it, savedGst: lineGstFor(idx) })),
        subtotal,
        shipping: Number(shipping || 0),
        couponCode: appliedCoupon?.code,
        couponDiscount,
        manualDiscountAmount,
        manualDiscountType,
        manualDiscountValue: manualDiscountNumeric,
        gstAmount: totalGst,
        total,
        customerName: customer.name.trim() || 'Walk-in Customer',
        phone: normalizedPhone,
        address: customer.address.trim() || 'POS Counter',
        amountReceived: cashReceivedNum,
        balanceReturned: balanceToReturn,
        paymentMode: ordermode === 'online' ? 'Online' : formatPaymentMode(paymentType, splitPaymentDetails),
        paymentMethod: paymentMode,
        isCredit: paymentType === 'credit',
        creditDueDate: paymentType === 'credit' ? creditDueDate : undefined,
        ...(appliedScheme && schemeReservation ? {
          schemeNumber: appliedScheme.schemeNumber,
          schemeDiscount,
          schemeAmountUsed,
          schemeBalanceAfter: schemeReservation.redemption.balanceAfter,
          ...(schemeReservation.redemption.mode === 'grams' ? { schemeGramsUsed: schemeReservation.redemption.gramsUsed, schemeGoldRate: schemeReservation.redemption.goldRate } : {}),
        } : {}),
        splitDetails: splitPaymentDetails,
        customerPan: customerPan.trim().toUpperCase() || undefined,
        payable,
        advanceAmountUsed,
        exchangeAmount: exchangeTotal,
        customerGstin: customerGstin.trim().toUpperCase() || undefined,
      }
      setInvoice(createdInvoice)
      // Loose stones sold on this bill leave the loose stock (logged against the invoice)
      for (const it of billItems) {
        if (!it.looseStone) continue
        const ls = it.looseStone
        looseStoneService.move(ls.id, 'sell', { quantity: ls.quantity, carat: ls.carat, reference: createdInvoice.invoiceNo, note: createdInvoice.customerName })
          .catch((err) => setError(`Bill saved, but ${ls.code} could not be marked sold in Loose Stones: ${getErrorMessage(err, 'error')}. Mark it sold there.`))
      }
      void customerService.upsertFromSale({
        phone: normalizedPhone,
        name: customer.name,
        address: customer.address,
        email: customer.email,
        birthday: customerBirthday,
        anniversary: customerAnniversary,
        aadhaar: normalizeAadhaar(customerAadhaar) || null,
        pan: customerPan.trim().toUpperCase() || null,
      })

      setItems([])
      setCustomer({ name: '', phone: '', address: '', email: '' })
      setCreditDueDate('')
      setCustomerBirthday('')
      setCustomerAnniversary('')
      setCustomerSchemes([])
      setAppliedScheme(null)
      setSchemeUseAmount('')
      setManualGold('')
      setManualMaking('')
      setManualStone('')
      setOldGoldEntries([])
      setCustomerAdvances([])
      setAppliedAdvance(null)
      setAdvanceUseAmount('')
      setCustomerGstin('')
      setCustomerAadhaar('')
      setCustomerPan('')
      setSchemeMode('value')
      setPaymentRef('')
      if (billingQuotation) {
        const quoteRef = billingQuotation
        void quotationService.setStatus(quoteRef.id, 'converted')
          .then(() => auditService.log({ action: 'quotation_converted', entityType: 'quotation', entityId: quoteRef.number, newValue: { invoice: created.invoiceNo } }))
          .catch((quoteErr) => console.error('Bill saved, but the quotation was not marked as billed:', quoteErr))
        setBillingQuotation(null)
        setEditingQuotation(null)
        setQuoteSaved('')
      }
      setMixedParts([{ method: 'cash', amount: '' }, { method: 'qr', amount: '' }])
      void removeSoldPieces(billItems).finally(() => void fetchProducts())
      if (oldGoldWarning) {
        setError(oldGoldWarning)
        window.alert(oldGoldWarning)
      }
    } catch (err: unknown) {
      if (schemeReservation && !orderCreated) {
        await schemeService.reverseRedemption(schemeReservation.redemption.id).catch((reverseErr) =>
          console.error('Failed to release scheme reservation:', reverseErr))
      }
      if (advanceReservation && !orderCreated) {
        await advanceService.reverse(advanceReservation.id).catch((reverseErr) =>
          console.error('Failed to release advance reservation:', reverseErr))
      }
      setError(getErrorMessage(err, 'Failed to generate bill'))
    } finally {
      setSaving(false)
    }
  }

  const cashReceivedNum = Number(cashReceived) || 0
  const mixedTotal = mixedParts.reduce((sum, part) => sum + Math.max(0, Number(part.amount) || 0), 0)
  // What is still to collect (negative = entered more than the total)
  const splitDiff = Math.round((payable - mixedTotal) * 100) / 100
  const balanceToReturn = cashReceivedNum > 0 && cashReceivedNum >= payable ? cashReceivedNum - payable : 0
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const isInsufficientPayment = cashReceived !== '' && cashReceivedNum > 0 && cashReceivedNum < total
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const change = cashReceived && Number(cashReceived) >= total
    ? Number(cashReceived) - total : null

  const sendPosWhatsApp = (inv: InvoiceSnap) => {
    const invoiceUrl = publicInvoiceUrl(inv.id)
    const message = buildProfessionalWhatsAppMessage({
      customerName: inv.customerName,
      phone: inv.phone,
      invoiceNumber: inv.invoiceNo,
      orderId: inv.id,
      invoiceUrl,
      paymentMode: inv.paymentMode || 'POS',
      items: inv.items.map((item) => ({
        name: item.name,
        qty: item.qty,
        unit: item.selectedUnit,
        unitType: item.unitType,
        rate: Number(item.basePrice) || 0,
        lineTotal: item.lineTotal,
        giftNote: item.specialOfferNote,
        giftValue: item.specialOfferCost,
        jewellery: item.jewellery,
      })),
      subtotal: inv.subtotal,
      couponDiscount: inv.couponDiscount,
      manualDiscountAmount: inv.manualDiscountAmount,
      shipping: inv.shipping,
      gstAmount: inv.gstAmount,
      total: inv.total,
      isCredit: inv.isCredit,
      creditDueDate: inv.creditDueDate,
      schemeNumber: inv.schemeNumber,
      schemeDiscount: inv.schemeDiscount,
      schemeAmountUsed: inv.schemeAmountUsed,
      schemeBalanceAfter: inv.schemeBalanceAfter,
      advanceAmountUsed: inv.advanceAmountUsed,
      exchangeAmount: inv.exchangeAmount,
    })
    window.open(toWhatsAppUrl(inv.phone || customer.phone || '', message), '_blank', 'noopener,noreferrer')
  }

  const printReceipt = (inv: InvoiceSnap, paperWidth: 58 | 80 = 80) => {
    // Print a Bluetooth/thermal receipt directly
    printThermalReceipt({
      paperWidth,
      paymentMode: inv.paymentMode,
      invoiceNo: inv.invoiceNo,
      date: inv.date,
      customerName: inv.customerName,
      phone: inv.phone,
      items: inv.items.map(item => ({ name: item.name, qty: item.qty, unit: item.selectedUnit, price: Number(item.basePrice) || 0, line_total: item.lineTotal, special_offer_note: item.specialOfferNote, special_offer_cost: item.specialOfferCost, jewellery: item.jewellery || null })),
      subtotal: inv.subtotal,
      shipping: inv.shipping,
      schemeNumber: inv.schemeNumber,
      schemeDiscount: inv.schemeDiscount,
      schemeAmountUsed: inv.schemeAmountUsed,
      schemeBalanceAfter: inv.schemeBalanceAfter,
      advanceAmountUsed: inv.advanceAmountUsed,
      exchangeAmount: inv.exchangeAmount,
      customerGstin: inv.customerGstin,
      customerPan: inv.customerPan,
      splitDetails: inv.splitDetails,
      schemeGramsUsed: inv.schemeGramsUsed,
      schemeGoldRate: inv.schemeGoldRate,
      couponDiscount: inv.couponDiscount,
      manualDiscount: inv.manualDiscountAmount,
      totalGst: inv.gstAmount,
      gstBreakdown: breakdownFromLines(inv.items.map((i) => (i.savedGst ? { gst_rate: i.savedGst.rate, tax_mode: i.savedGst.mode, taxable_value: i.savedGst.taxable, gst_amount: i.savedGst.amount } : {}))),
      total: inv.total,
      isCredit: inv.isCredit,
      creditDueDate: inv.creditDueDate,
    })
  }

  const copyInvoiceLink = async (orderId: string) => {
    try {
      await navigator.clipboard.writeText(publicInvoiceUrl(orderId))
      setLinkCopied(true)
      window.setTimeout(() => setLinkCopied(false), 1800)
    } catch { /* clipboard blocked */ }
  }

  // ══ INVOICE SCREEN ════════════════════════════════════════════════════
  if (invoice) {
    const invoiceItems = invoice.items.map(item => ({
      id: item.id,
      name: item.name,
      qty: item.qty,
      quantity: item.qty,
      unit: item.selectedUnit,
      unit_type: item.unitType,
      base_quantity: item.baseQuantity,
      base_price: Number(item.basePrice) || 0,
      line_total: item.lineTotal,
      price: item.price,
      offerPrice: item.offerPrice,
      special_offer_note: item.specialOfferNote,
      special_offer_cost: item.specialOfferCost,
      jewellery: item.jewellery || null,
      ...(item.savedGst ? { gst_rate: item.savedGst.rate, tax_mode: item.savedGst.mode, taxable_value: item.savedGst.taxable, gst_amount: item.savedGst.amount } : {}),
    }))

    return (
      <div className="mobile-page-shell h-full overflow-y-auto print:bg-white print:min-h-0 print:h-auto print:overflow-visible">
        {/* Toolbar (IGMOLS full-page invoice) */}
        <div className="mx-auto max-w-[776px] px-3 sm:px-0 pt-2 print:hidden">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-white p-3 shadow-sm">
            <button type="button" onClick={clearAll} className={toolbarBtn}>
              <ArrowLeft className="w-4 h-4" /> Return to POS
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => sendPosWhatsApp(invoice)} className={toolbarBtn}><MessageCircle className="w-4 h-4" /> Share WhatsApp</button>
              <button type="button" onClick={() => void copyInvoiceLink(invoice.id)} className={toolbarBtn}>
                {linkCopied ? <><Check className="w-4 h-4" /> Copied</> : <><Copy className="w-4 h-4" /> Copy Link</>}
              </button>
              <button type="button" onClick={() => setPrintOpen(true)} className={toolbarBtnDark}><Printer className="w-4 h-4" /> Print</button>
            </div>
          </div>
        </div>

        {printOpen && (
          <PrintSettingsModal
            onClose={() => setPrintOpen(false)}
            onPrint={(prefs) => prefs.paper === 'thermal' ? printReceipt(invoice, thermalWidth(prefs)) : printSheet(prefs.size === 'a5' ? 'a5' : 'a4')}
          />
        )}

        {/* Full A4 invoice — on screen and in print */}
        <div className="mx-auto max-w-[776px] px-3 sm:px-0 pb-8 print:p-0 print:max-w-full">
        <div className="rounded-xl border border-black/10 bg-white shadow-sm print:rounded-none print:border-none print:shadow-none">
          <Invoice
            invoiceNo={invoice.invoiceNo}
            date={invoice.date}
            customerName={invoice.customerName}
            phone={invoice.phone}
            address={invoice.address}
            items={invoiceItems}
            subtotal={invoice.subtotal}
            shipping={invoice.shipping}
            total={invoice.total}
            status="Completed"
            discountAmount={invoice.couponDiscount || 0}
            manualDiscountAmount={invoice.manualDiscountAmount || 0}
            gstAmount={invoice.gstAmount || 0}
            couponCode={invoice.couponCode}
            isCredit={invoice.isCredit}
            creditDueDate={invoice.creditDueDate}
            schemeNumber={invoice.schemeNumber}
            schemeDiscount={invoice.schemeDiscount || 0}
            schemeAmountUsed={invoice.schemeAmountUsed || 0}
            schemeBalanceAfter={invoice.schemeBalanceAfter}
            advanceAmountUsed={invoice.advanceAmountUsed || 0}
            exchangeAmount={invoice.exchangeAmount || 0}
            customerGstin={invoice.customerGstin}
            customerPan={invoice.customerPan}
            splitDetails={invoice.splitDetails}
            schemeGramsUsed={invoice.schemeGramsUsed}
            schemeGoldRate={invoice.schemeGoldRate}
            paymentMode={invoice.paymentMode || undefined}
            amountReceived={invoice.amountReceived}
            changeReturned={invoice.balanceReturned}
            channel={ordermode}
          />
        </div>
        </div>
      </div>
    )
  }

  // ══ MAIN POS SCREEN ══════════════════════════════════════════════════
  return (
    <div data-embedded={embeddedMode} data-panel={mobilePanelView} className={`flex flex-col h-full bg-white print:hidden overflow-y-auto overflow-x-hidden hide-scrollbar ${embeddedMode ? '' : 'p-4 sm:p-6'}`}>
      {/* Online / offline toggle: shown in the dashboard top bar when embedded, like IGMOLS */}
      {embeddedMode && headerSlot && createPortal(
        <div className="flex items-center bg-[#FFFFFF]/60 border border-black/10 rounded-full p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setOrdermode('offline')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${ordermode === 'offline' ? 'bg-[var(--accent)] text-[#FFFFFF] shadow-sm' : 'text-[#000000]'}`}
            >
              <span className="w-2 h-2 rounded-full bg-[var(--accent)]"></span>
              Offline (POS)
            </button>
            <button
              type="button"
              onClick={() => setOrdermode('online')}
              className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${ordermode === 'online' ? 'bg-[#00A86B] text-[#FFFFFF] shadow-sm' : 'text-[#000000]'}`}
            >
              <span className="w-2 h-2 rounded-full bg-[#00A86B]"></span>
              Online Order
            </button>
          </div>,
        headerSlot,
      )}

      {deskOpen && (
        <ModalPortal>
          <div className="fixed inset-0 z-[996] flex items-center justify-center bg-black/55 p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setDeskOpen(null) }}>
            <div className="flex w-full max-w-6xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
              <div className="shrink-0 flex items-center justify-between gap-3 mb-modal-head px-6 py-4">
                <h3 className="text-xl font-black text-[#111111]">Returns &amp; Old Gold</h3>
                <button type="button" onClick={() => setDeskOpen(null)} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-black/5 cursor-pointer"><X size={18} /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                <SalesDesk sections={['returns', 'old_gold']} initialTab={deskOpen} embedded />
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Subheader accent bar and title */}
      <div className="shrink-0 mb-6">
        <div className="flex flex-wrap justify-between items-center gap-3 w-full py-2 border-b border-black/10">
          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
            <div>
              <h2 className="flex items-center gap-2.5 text-[28px] md:text-3xl font-black text-[#111111] tracking-tight leading-tight">
                <span className="w-1.5 h-8 rounded-full bg-[#A88426] flex-shrink-0 inline-block" />
                <span>{props.quotationEditor ? (editingQuotation ? `Edit ${editingQuotation.number}` : 'New Quotation') : 'POS Billing Panel'}</span>
              </h2>
              <div>
                <p className="text-sm font-medium text-gray-500 leading-snug mt-1 ml-4">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' })}{role ? ` · ${role === 'admin' ? 'Admin' : 'Staff'}` : ''}</p>
              </div>
            </div>
            {todayRates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" aria-label="Today's rates">
                {todayRates.map((r) => (
                  <span key={r.label} className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 py-1.5 text-[11px] shadow-sm">
                    <span className={`h-2 w-2 rounded-full ${r.silver ? 'bg-slate-400' : 'bg-amber-400'}`} />
                    <span className="font-bold text-black/55">{r.label}</span>
                    <span className="font-black text-[#000000]">{formatCurrency(r.rate)}<span className="font-semibold text-black/45">/g</span></span>
                  </span>
                ))}
              </div>
            )}
          </div>
          {!embeddedMode && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setDeskOpen('returns')}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-[10px] font-black uppercase tracking-wider text-[#111111] shadow-sm hover:border-[#A88426] hover:text-[#8A6A1E] cursor-pointer">
                <RotateCcw size={13} /> Returns &amp; Exchange
              </button>
              <button type="button" onClick={() => setDeskOpen('old_gold')}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/10 bg-white px-4 text-[10px] font-black uppercase tracking-wider text-[#111111] shadow-sm hover:border-[#A88426] hover:text-[#8A6A1E] cursor-pointer">
                <Scale size={13} /> Old Gold
              </button>
              <div className="flex items-center bg-[#FFFFFF]/60 border border-black/10 rounded-full p-1 shadow-sm">
                <button
                  type="button"
                  onClick={() => setOrdermode('offline')}
                  className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${ordermode === 'offline' ? 'bg-[var(--accent)] text-[#FFFFFF] shadow-sm' : 'text-[#000000]'}`}
                >
                  <span className="w-2 h-2 rounded-full bg-[var(--accent)]"></span>
                  Offline (POS)
                </button>
                <button
                  type="button"
                  onClick={() => setOrdermode('online')}
                  className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-[10px] font-bold tracking-wider transition-all uppercase cursor-pointer ${ordermode === 'online' ? 'bg-[#00A86B] text-[#FFFFFF] shadow-sm' : 'text-[#000000]'}`}
                >
                  <span className="w-2 h-2 rounded-full bg-[#00A86B]"></span>
                  Online Order
                </button>
              </div>
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="text-[10px] font-bold uppercase tracking-wider px-4 py-2 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 bg-[var(--accent)] text-white hover:bg-[var(--accent-dark)]"
              >
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => { logout(); navigate('/admin-login', { replace: true }) }}
                title="Logout"
                className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20 transition-colors cursor-pointer"
              >
                <Power size={16} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Split */}
      <div className="flex flex-col gap-5 pb-6 lg:h-[calc(100dvh-120px)] lg:flex-row lg:overflow-hidden">

        {/* LEFT COLUMN (approx 68%) */}
        <div className="flex w-full min-w-0 flex-col gap-5 lg:flex-1 lg:overflow-y-auto lg:pb-4 hide-scrollbar">

          {/* Customer Details Card */}
          <div className="flex-shrink-0 relative rounded-2xl border border-black/10 bg-white p-4 shadow-sm sm:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2.5 text-[15px] font-black tracking-tight text-[#000000]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-a10)] text-[var(--accent)]"><UserRound className="h-4 w-4" /></span>
                Customer
              </h3>
              <p className="text-[11px] font-semibold text-black/50">Type the mobile number first: a returning customer's details fill in.</p>
            </div>
            <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 2xl:grid-cols-[1fr_1fr_1.4fr]">
              <label className="block min-w-0">
                <span className={posLabel}>Mobile (WhatsApp) *</span>
                <input
                  type="text" inputMode="tel"
                  value={customer.phone}
                  onChange={e => setCustomer({...customer, phone: e.target.value})}
                  onBlur={() => void handlePhoneLookup()}
                  placeholder="98765 43210"
                  className={`${posField} ${customer.phone && !normalizePhone(customer.phone) ? '!border-red-400 !bg-red-50' : ''}`}
                />
              </label>
              <label className="block min-w-0">
                <span className={posLabel}>Customer name *</span>
                <input type="text" value={customer.name} onChange={e => setCustomer({...customer, name: e.target.value})} placeholder="Full name" className={posField} />
              </label>
              <label className="block min-w-0 sm:col-span-2 2xl:col-span-1">
                <span className={posLabel}>Address</span>
                <input type="text" value={customer.address} onChange={e => setCustomer({...customer, address: e.target.value})} placeholder="Door no., street, area, city" className={posField} />
              </label>
            </div>

            {/* Everything else, tucked away until needed */}
            <button
              type="button"
              onClick={() => setMoreDetailsOpen(v => !v)}
              aria-expanded={showMoreDetails}
              className="mt-4 flex w-full items-center justify-between gap-2 rounded-xl border border-dashed border-black/15 bg-[#FAFAFA] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--accent)] cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2 text-[11px] font-black uppercase tracking-wider text-[#000000]">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                <span className="whitespace-nowrap">More details</span>
                <span className={`truncate font-semibold normal-case tracking-normal text-black/50 ${extraFilled > 0 ? '' : 'hidden md:inline'}`}>
                  {extraFilled > 0 ? `${extraFilled} filled` : 'Birthday, email, bill date, GSTIN, Aadhaar, PAN…'}
                </span>
                {needsPan && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-black text-amber-800">PAN needed</span>}
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${showMoreDetails ? 'rotate-180' : ''}`} />
            </button>

            {showMoreDetails && (
              <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
                <fieldset className="min-w-0 space-y-3 rounded-xl border border-black/10 p-3">
                  <legend className="px-1 text-[10px] font-black uppercase tracking-wider text-[var(--accent)]">Personal</legend>
                  <div className="min-w-0"><span className={posLabel}>Birthday</span><DateInputDDMMYYYY value={customerBirthday} onChange={setCustomerBirthday} placeholder="DD/MM/YYYY" className="!h-10 !rounded-lg !px-3 !py-0" /></div>
                  <div className="min-w-0"><span className={posLabel}>Anniversary</span><DateInputDDMMYYYY value={customerAnniversary} onChange={setCustomerAnniversary} placeholder="DD/MM/YYYY" className="!h-10 !rounded-lg !px-3 !py-0" /></div>
                  <label className="block min-w-0">
                    <span className={posLabel}>Email</span>
                    <input type="email" value={customer.email} onChange={e => setCustomer({...customer, email: e.target.value})} placeholder="customer@email.com" className={posField} />
                  </label>
                </fieldset>
                <fieldset className="min-w-0 space-y-3 rounded-xl border border-black/10 p-3">
                  <legend className="px-1 text-[10px] font-black uppercase tracking-wider text-[var(--accent)]">Bill</legend>
                  <label className="block min-w-0">
                    <span className={posLabel}>Billing date &amp; time</span>
                    <input id="pos-billing-date" type="datetime-local" value={billingDate} onChange={e => setBillingDate(e.target.value)} className={`${posField} cursor-pointer`} title="Leave blank for now" />
                    <span className="mt-1 block text-[10px] font-semibold text-black/45">Blank = now. Past dates allowed.</span>
                  </label>
                  <label className="block min-w-0">
                    <span className={posLabel}>Reference no.</span>
                    <input type="text" value={referenceNumber} onChange={e => setReferenceNumber(e.target.value)} placeholder="Optional" className={posField} />
                  </label>
                  <label className="block min-w-0">
                    <span className={posLabel}>Remarks (internal)</span>
                    <input type="text" value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="Not printed on the bill" className={posField} />
                  </label>
                </fieldset>
                <fieldset className="min-w-0 space-y-3 rounded-xl border border-black/10 p-3">
                  <legend className="px-1 text-[10px] font-black uppercase tracking-wider text-[var(--accent)]">ID &amp; tax</legend>
                  <label className="block min-w-0">
                    <span className={posLabel}>Customer GSTIN</span>
                    <input type="text" value={customerGstin} maxLength={15} onChange={e => setCustomerGstin(e.target.value.toUpperCase())} placeholder="For business customers" className={posField} />
                  </label>
                  <label className="block min-w-0">
                    <span className={posLabel}>Aadhaar no.</span>
                    <input type="text" inputMode="numeric" value={customerAadhaar} maxLength={14} onChange={e => setCustomerAadhaar(e.target.value.replace(/[^0-9 ]/g, ''))} placeholder="12 digits, saved for next time" className={posField} />
                  </label>
                  <label className="block min-w-0">
                    <span className={posLabel}>PAN{total >= 200000 ? ' (needed for ₹2 lakh+)' : ''}</span>
                    <input type="text" value={customerPan} maxLength={10} onChange={e => setCustomerPan(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="ABCDE1234F" className={`${posField} ${needsPan ? '!border-amber-400' : ''}`} />
                  </label>
                </fieldset>
              </div>
            )}
          </div>

          {/* Order Items Card */}
          <div className="flex-1 flex min-h-[400px] flex-col overflow-visible relative rounded-2xl border border-black/10 bg-white shadow-sm">
            {/* Card Header & Barcode Scanner */}
            <div className="flex flex-col gap-3 border-b border-black/10 px-4 pb-4 pt-4 sm:px-5 sm:pt-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h3 className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-base font-black tracking-tight text-[#000000]">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-a10)] text-[var(--accent)]"><Receipt className="h-4 w-4" /></span>
                  Order Items
                  <span className="rounded-full bg-black/5 px-2 py-0.5 text-[11px] font-black">{items.length}</span>
                  {items.length > 0 && <span className="ml-1 hidden text-sm font-black font-mono text-[#000000] 2xl:inline">{formatCurrency(subtotal)}</span>}
                </h3>
                <div className="flex flex-wrap xl:flex-nowrap items-center gap-1 sm:justify-end">
                  <button type="button" onClick={() => setCalculatorOpen(true)} title="Calculator" aria-label="Calculator" className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-black/10 bg-white text-[#000000] transition-colors hover:bg-black/5 cursor-pointer"><Calculator className="h-4 w-4" /></button>
                  <button type="button" onClick={clearAll} disabled={items.length === 0} className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer border-black/10 bg-white text-[#000000] hover:bg-black/[0.03] disabled:text-black/30 disabled:cursor-not-allowed"><Trash2 className="h-3.5 w-3.5" /> Clear Order</button>
                  <button type="button" onClick={() => setCatalogOpen(true)} className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer border-black/10 bg-white text-[#000000] hover:bg-black/[0.03]"><PackageSearch className="h-3.5 w-3.5 text-[#A88426]" /> Search Catalog</button>
                  <button type="button" onClick={() => setAddUnregisteredOpen(true)} className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer border-[#D4AF37]/30 bg-[#FBF3DE]/60 text-[#000000] hover:bg-[#FBF3DE]"><Plus className="h-3.5 w-3.5" /> Add Custom Item</button>
                </div>
              </div>

              {/* Barcode Scanner Bar */}
              <div className="w-full">
                <BarcodeScannerInput onItemScanned={handleScannedItem} onNotFound={setQuickAddBarcode} clearSignal={scanResetTick} />
              </div>

            </div>

            {/* Table Header */}
            <div className={`hidden md:grid ${billGstEnabled ? 'grid-cols-[1fr_100px_92px_120px_40px]' : 'grid-cols-[1fr_100px_120px_40px]'} gap-4 mx-4 sm:mx-6 pb-3 pt-4 border-b border-black/10 text-[9px] font-black text-[#000000] uppercase tracking-wider`}>
              <span className="pl-2">Item Name / Jewellery Details</span>
              <span className="text-center">Price (₹)</span>
              {billGstEnabled && <span className="text-center">GST</span>}
              <span className="text-center">Qty</span>
              <span></span>
            </div>

            {/* Table Body */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3 md:space-y-2">
              {items.length === 0 && (
                <div className="flex h-full min-h-[260px] flex-col items-center justify-center px-4 py-10 text-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-a10)] text-[var(--accent)]"><ShoppingBag className="h-6 w-6" /></span>
                  <p className="mt-4 text-[15px] font-black text-[#000000]">No items yet</p>
                  <p className="mt-1 max-w-xs text-[12px] font-semibold leading-relaxed text-black/50">Scan a tag above, or use Search Catalog or Add Custom Item.</p>
                </div>
              )}

              {items.map(item => (
                <div key={item.id}>
                  <div className="md:hidden border border-black/10 rounded-2xl p-4 bg-[#FFFDFC] space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-black uppercase tracking-wider text-[#000000] mb-1">Item Name</p>
                        {item.source === 'manual' ? (
                          <input
                            type="text"
                            value={item.name}
                            onChange={e => updateItem(item.id, 'name', e.target.value)}
                            placeholder="Item name"
                            className="w-full h-12 px-3 bg-white border border-black/10 rounded-xl text-[16px] font-bold text-[#000000] focus:outline-none focus:border-[var(--accent)]"
                          />
                        ) : (
                          <div className="rounded-xl border border-black/10 bg-white px-3 py-3">
                            <p className="text-[16px] font-bold text-[#000000] break-words">{item.name} {item.variantName ? `- ${item.variantName}` : ''}</p>
                          </div>
                        )}
                        {Boolean(item.hasSpecialOffer || item.specialOfferNote || item.specialOfferCost) && (
                          <div className="mt-2">
                            {editingOfferId === item.id ? (
                              <div className="flex flex-col gap-1.5">
                                <input
                                  autoFocus
                                  type="text"
                                  value={item.specialOfferNote || ''}
                                  onChange={e => updateItemOffer(item.id, e.target.value)}
                                  placeholder="e.g. Free gift: sample sachet"
                                  className="w-full h-10 px-3 bg-white border border-[var(--accent)] rounded-lg text-[13px] font-bold text-[#000000] focus:outline-none"
                                />
                                <div className="flex items-center gap-2 rounded-lg border border-[var(--accent)] bg-white px-3 h-10">
                                  <span className="text-[11px] font-black text-amber-800 shrink-0">Gift Cost ₹</span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={item.specialOfferCost ?? ''}
                                    onChange={e => updateItemOfferCost(item.id, e.target.value)}
                                    onBlur={() => setEditingOfferId(null)}
                                    placeholder="0"
                                    className="flex-1 min-w-0 text-[13px] font-bold text-[#000000] focus:outline-none"
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-stretch gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingOfferId(item.id)}
                                  className="flex-1 min-w-0 text-left px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[12px] font-bold text-amber-900 break-words"
                                >
                                  🎁 {item.specialOfferNote || 'Tap to apply free gifts and offers'}
                                </button>
                                {item.specialOfferCost != null && item.specialOfferCost > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setEditingOfferId(item.id)}
                                    className="shrink-0 px-2.5 py-2 rounded-lg bg-amber-100 border border-amber-200 text-[11px] font-black text-amber-900 whitespace-nowrap"
                                  >
                                    Cost ₹{item.specialOfferCost}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        {(item.jewellery || item.jewelleryError) && (
                          <JewelleryCartDetails
                            item={item}
                            expanded={expandedJewelleryId === item.id}
                            onToggle={() => setExpandedJewelleryId(cur => cur === item.id ? null : item.id)}
                            className="mt-2"
                          />
                        )}
                      </div>
                      <button
                        onClick={() => removeItem(item.id)}
                        className="w-11 h-11 shrink-0 flex items-center justify-center rounded-xl border border-black/10 text-[#000000] hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors"
                        aria-label={`Delete ${item.name}`}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="text-[12px] font-black uppercase tracking-wider text-[#000000] mb-1">Unit Price</p>
                        <div className="h-11 rounded-xl border border-black/10 bg-white px-3 flex items-center justify-end font-mono text-[14px] font-black text-[#000000]">
                          ₹{Number(item.basePrice || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </div>
                      </div>
                      <div>
                        <p className="text-[12px] font-black uppercase tracking-wider text-[#000000] mb-1">Total</p>
                        <div className="h-11 rounded-xl border border-black/10 bg-white px-3 flex items-center justify-end font-mono text-[15px] font-black text-[#000000]">
                          {formatCurrency(item.lineTotal)}
                        </div>
                      </div>
                    </div>

                    {billGstEnabled && (
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-[12px] font-black uppercase tracking-wider text-[#000000]">GST</p>
                        <div className="w-32"><LineGstControl idPrefix={`m-line-${item.id}`} rate={lineGst(item).rate} mode={lineGst(item).mode} onChange={(next) => setLineGst(item.id, next)} /></div>
                      </div>
                    )}

                    <div>
                      <p className="text-[13px] font-black uppercase tracking-wider text-[#000000] mb-1">
                        Quantity {item.allowDecimalQuantity ? `(${item.unitLabel})` : ''}
                      </p>
                      <div className="grid grid-cols-[48px_1fr_48px] items-center gap-2 border border-black/10 rounded-xl px-2 py-2 bg-white">
                        <button
                          onClick={() => bumpQty(item.id, item.allowDecimalQuantity ? -0.1 : -1)}
                          className="w-11 h-11 rounded-xl hover:bg-black/[0.03] flex items-center justify-center text-[#000000] font-bold text-[20px]"
                        >-</button>
                        {item.allowDecimalQuantity ? (
                          <input
                            type="number"
                            min="0.001"
                            step="0.001"
                            inputMode="decimal"
                            value={item.qty}
                            onChange={e => updateItem(item.id, 'qty', e.target.value)}
                            className="w-full text-[18px] font-black text-[#000000] text-center bg-transparent outline-none"
                          />
                        ) : (
                          <span className="text-[18px] font-black text-[#000000] text-center">{item.qty}</span>
                        )}
                        <button
                          onClick={() => bumpQty(item.id, item.allowDecimalQuantity ? 0.1 : 1)}
                          className="w-11 h-11 rounded-xl hover:bg-black/[0.03] flex items-center justify-center text-[#000000] font-bold text-[20px]"
                        >+</button>
                      </div>
                    </div>
                  </div>

                  <div className={`hidden md:grid ${billGstEnabled ? 'grid-cols-[1fr_100px_92px_120px_40px]' : 'grid-cols-[1fr_100px_120px_40px]'} items-center gap-3 p-2 bg-white border border-black/10 rounded-xl hover:border-[var(--accent-a50)] transition-colors`}>
                    {/* Item Name */}
                    <div className="min-w-0 flex flex-col gap-1 py-1">
                      <div className="flex items-center gap-2">
                        {item.source === 'manual' ? (
                          <input
                            type="text"
                            value={item.name}
                            onChange={e => updateItem(item.id, 'name', e.target.value)}
                            placeholder="Item name"
                            className="w-full px-3 py-2 bg-white border border-black/10 rounded-lg text-[13px] font-bold text-[#000000] focus:outline-none focus:border-[var(--accent)]"
                          />
                        ) : (
                          <div className="px-3 py-1 w-full border border-transparent flex items-center gap-2">
                            <span className="text-[13px] font-bold text-[#000000] break-words">{item.name} {item.variantName ? `- ${item.variantName}` : ''}</span>
                          </div>
                        )}
                        {item.source !== 'manual' && (
                          <span className="hidden sm:inline-flex px-2 py-0.5 rounded border border-[var(--accent-a30)] text-[var(--accent-dark)] text-[9px] font-black tracking-wider uppercase shrink-0 bg-[var(--accent-a10)]">
                            CATALOG
                          </span>
                        )}
                      </div>
                      {Boolean(item.hasSpecialOffer || item.specialOfferNote || item.specialOfferCost) && (
                        editingOfferId === item.id ? (
                          <div className="flex items-center gap-1.5 mx-3">
                            <input
                              autoFocus
                              type="text"
                              value={item.specialOfferNote || ''}
                              onChange={e => updateItemOffer(item.id, e.target.value)}
                              placeholder="e.g. Free gift: sample sachet"
                              className="flex-1 min-w-0 h-8 px-2.5 bg-white border border-[var(--accent)] rounded-md text-[12px] font-bold text-[#000000] focus:outline-none"
                            />
                            <div className="flex items-center gap-1 shrink-0 rounded-md border border-[var(--accent)] bg-white px-2 h-8">
                              <span className="text-[10px] font-black text-amber-800">₹</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={item.specialOfferCost ?? ''}
                                onChange={e => updateItemOfferCost(item.id, e.target.value)}
                                onBlur={() => setEditingOfferId(null)}
                                placeholder="0"
                                className="w-16 text-[12px] font-bold text-[#000000] focus:outline-none"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 mx-3 w-fit max-w-[calc(100%-1.5rem)]">
                            <button
                              type="button"
                              onClick={() => setEditingOfferId(item.id)}
                              className="min-w-0 text-left px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900 break-words"
                            >
                              🎁 {item.specialOfferNote || 'Tap to apply free gifts and offers'}
                            </button>
                            {item.specialOfferCost != null && item.specialOfferCost > 0 && (
                              <button
                                type="button"
                                onClick={() => setEditingOfferId(item.id)}
                                className="shrink-0 px-2 py-1 rounded-md bg-amber-100 border border-amber-200 text-[10px] font-black text-amber-900 whitespace-nowrap"
                              >
                                Cost ₹{item.specialOfferCost}
                              </button>
                            )}
                          </div>
                        )
                      )}
                      {(item.jewellery || item.jewelleryError) && (
                        <JewelleryCartDetails
                          item={item}
                          expanded={expandedJewelleryId === item.id}
                          onToggle={() => setExpandedJewelleryId(cur => cur === item.id ? null : item.id)}
                          className="mx-3"
                        />
                      )}
                    </div>

                    {/* Price */}
                    <div className="flex items-center justify-end px-3 py-2 text-right">
                      <span className="text-[13px] font-black text-[#000000] tracking-tight">
                        ₹{Number(item.basePrice || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </span>
                    </div>

                    {billGstEnabled && (
                      <LineGstControl idPrefix={`line-${item.id}`} rate={lineGst(item).rate} mode={lineGst(item).mode} onChange={(next) => setLineGst(item.id, next)} />
                    )}

                    {/* Quantity Controls */}
                    <div className="flex items-center justify-between border border-black/10 rounded-lg px-2 py-1 bg-white">
                      <button
                        onClick={() => bumpQty(item.id, item.allowDecimalQuantity ? -0.1 : -1)}
                        className="w-6 h-6 rounded-md hover:bg-black/[0.03] flex items-center justify-center text-[#000000] font-bold"
                      >-</button>
                      {item.allowDecimalQuantity ? (
                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          inputMode="decimal"
                          value={item.qty}
                          onChange={e => updateItem(item.id, 'qty', e.target.value)}
                          title={`Quantity in ${item.unitLabel}`}
                          className="w-14 text-[13px] font-black text-[#000000] text-center bg-transparent outline-none"
                        />
                      ) : (
                        <span className="text-[13px] font-black text-[#000000] min-w-[20px] text-center">{item.qty}</span>
                      )}
                      <button
                        onClick={() => bumpQty(item.id, item.allowDecimalQuantity ? 0.1 : 1)}
                        className="w-6 h-6 rounded-md hover:bg-black/[0.03] flex items-center justify-center text-[#000000] font-bold"
                      >+</button>
                    </div>

                    {/* Delete */}
                    <button
                      onClick={() => removeItem(item.id)}
                      className="w-9 h-9 flex items-center justify-center rounded-lg border border-black/10 text-[#000000] hover:bg-red-50 hover:text-red-500 hover:border-red-200 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (approx 32%) */}
        <div className="flex h-[calc(100dvh-140px)] max-h-[calc(100dvh-140px)] min-h-0 w-full min-w-0 flex-col gap-5 max-lg:min-h-[420px] lg:sticky lg:top-4 lg:w-[380px] lg:shrink-0 xl:w-[420px] 2xl:w-[460px]">
          <div className="flex min-h-0 h-full max-h-full flex-col overflow-hidden relative rounded-2xl border border-black/10 bg-white shadow-sm">

            {/* Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-black/10 bg-white px-4 py-4 sm:px-5">
              <h3 className="flex items-center gap-2.5 text-[15px] font-black tracking-tight text-[#000000]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-a10)] text-[var(--accent)]"><ShoppingBag className="h-4 w-4" /></span>
                Current Order
              </h3>
              <span className="px-3 py-1 rounded-full border border-black/10 bg-white text-[9px] font-bold tracking-wider uppercase flex items-center gap-1.5 shadow-sm">
                <div className={`w-1.5 h-1.5 rounded-full ${ordermode === 'offline' ? 'bg-[var(--accent)]' : 'bg-[#00A86B]'}`}></div>
                {ordermode} (POS)
              </span>
            </div>

            {/* Content body */}
            <div className="min-h-0 flex-1 overflow-y-auto bg-white px-4 py-4 hide-scrollbar sm:px-5 [&>*+*]:mt-4 [&>*+*]:border-t [&>*+*]:border-black/[0.06] [&>*+*]:pt-4">

              {/* Who and what (the customer is typed on the left) */}
              <div className="overflow-hidden rounded-xl border border-black/10">
                <div className="flex items-center gap-3 bg-[#FAFAFA] px-3 py-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-a10)] text-[12px] font-black text-[var(--accent)]">
                    {(customer.name.trim() || '?').split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase()).join('')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-black text-[#000000]">{customer.name.trim() || 'No customer yet'}</p>
                    <p className={`truncate text-[11px] font-semibold ${customer.phone && !normalizePhone(customer.phone) ? 'text-red-600' : 'text-black/55'}`}>
                      {customer.phone.trim() ? (normalizePhone(customer.phone) ? `+91 ${customer.phone.replace(/\D/g, '').slice(-10)}` : 'Check the mobile number') : 'Enter name and mobile on the left'}
                    </p>
                  </div>
                </div>
                {items.length > 0 && (
                  <div className="max-h-[96px] space-y-1 overflow-y-auto border-t border-black/10 bg-white px-3 py-2">
                    {items.map(item => (
                      <div key={item.id} className="flex justify-between gap-2 text-[11px] text-[#000000]">
                        <span className="min-w-0 break-words">{item.qty}× {item.name}</span>
                        <span className="shrink-0 font-bold font-mono">{formatCurrency(item.lineTotal)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Bill type: Non-GST bill or GST invoice */}
              <div>
              <span className={posLabel}>Bill type</span>
              <div className="flex items-center bg-[#FFFFFF] border border-black/10 rounded-full p-1 w-full">
                {([[false, 'Non-GST Bill'], [true, 'GST Invoice']] as const).map(([gst, label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setBillGstEnabled(gst)}
                    className={`flex-1 py-1.5 rounded-full text-[10px] font-bold tracking-wider uppercase transition-all cursor-pointer ${billGstEnabled === gst ? 'bg-[#A88426] text-white shadow-sm' : 'text-[#000000]'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {billGstEnabled && (
                <p className="mt-2 text-[11px] font-semibold text-black/60">GST is set per item in Order Items (products without their own rate use {shopGstRate}% {shopGstMode === 'inclusive' ? 'incl.' : 'excl.'}).</p>
              )}
              </div>

              {/* Coupon Code */}
              <div>
                <label className={posLabel}>Coupon Code</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={e => {
                      const val = e.target.value.toUpperCase()
                      setCouponInput(val)
                      if (availableCoupons.some(c => c.code.toUpperCase() === val)) {
                        void applyCoupon(val)
                      }
                    }}
                    placeholder="Enter code"
                    disabled={appliedCoupon !== null}
                    list="pos-coupons"
                    className="w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[12px] font-bold text-[#000000] focus:outline-none focus:border-[var(--accent)] uppercase disabled:bg-gray-100"
                  />
                  <datalist id="pos-coupons">
                    {availableCoupons.map(c => (
                      <option key={c.code} value={c.code} />
                    ))}
                  </datalist>
                  {appliedCoupon ? (
                    <button
                      onClick={removeCoupon}
                      className="h-10 px-3 bg-red-100 text-red-600 hover:bg-red-200 rounded-lg text-[11px] font-black transition-colors shrink-0"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      onClick={() => void applyCoupon()}
                      disabled={couponLoading || !couponInput.trim()}
                      className="h-10 px-4 bg-[var(--accent)] text-white border border-[var(--accent)] hover:brightness-110 rounded-lg text-[11px] font-black transition-colors disabled:opacity-50 shrink-0"
                    >
                      Apply
                    </button>
                  )}
                </div>
                {couponError && <p className="text-[10px] font-bold text-red-500 mt-0.5">{couponError}</p>}
                {appliedCoupon && (
                  <p className="text-[10px] font-bold text-green-600 mt-0.5">Applied: -{formatCurrency(couponDiscount)}</p>
                )}
              </div>

              {/* Discount */}
              <div>
                <label className={posLabel}>Manual Discount</label>
                <div className="flex gap-2">
                  <div className="relative shrink-0 z-20">
                    <select
                      value={manualDiscountType}
                      onChange={e => setManualDiscountType(e.target.value as 'flat'|'percent')}
                      className="appearance-none h-10 bg-white border border-black/10 rounded-lg pl-2 pr-7 text-[12px] font-black text-[#000000] focus:outline-none focus:border-[var(--accent)] touch-manipulation"
                    >
                      <option value="flat">₹</option>
                      <option value="percent">%</option>
                    </select>
                    <ChevronDown size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#000000] pointer-events-none" />
                  </div>
                  <input
                    type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                    value={manualDiscountValue}
                    onChange={e => setManualDiscountValue(e.target.value)}
                    placeholder="0"
                    className="w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#000000] text-right focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              {isStaff && (
                <p className={`-mt-1 text-[10px] font-bold ${discountOverLimit ? 'text-red-600' : 'text-[#000000]'}`}>
                  Staff discount limit: {staffDiscountLimit}% ({formatCurrency(Math.round(subtotal * staffDiscountLimit) / 100)}){discountOverLimit ? ' — admin login needed for more' : ''}
                </p>
              )}

              {/* Savings Scheme (Schema) redemption */}
              <div>
                <label className={posLabel}>Savings Scheme</label>
                {appliedScheme ? (
                  <div className="rounded-xl border border-[var(--accent-a30)] bg-[var(--accent-a10)] p-2.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[12px] font-black text-[#000000] break-words">{appliedScheme.schemeNumber} · {appliedScheme.schemeName}</p>
                        <p className="text-[10px] font-bold text-[var(--accent-dark)]">Balance {formatCurrency(appliedSchemeBalance)} · {describeSchemeBenefit(appliedScheme, formatCurrency)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={removeScheme}
                        className="h-7 px-2.5 bg-red-100 text-red-600 hover:bg-red-200 rounded-lg text-[10px] font-black transition-colors shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                    {role === 'admin' && appliedScheme.totalGrams > 0 && (
                      <div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(['value', 'grams'] as const).map((m) => (
                            <button key={m} type="button" disabled={m === 'grams' && !canRedeemByGrams}
                              onClick={() => { setSchemeMode(m); setSchemeUseAmount(String(Math.min(m === 'grams' ? schemeGramValue : schemeBalance(appliedScheme), Math.max(0, total)))) }}
                              className={`h-8 rounded-lg border-2 text-[10px] font-bold uppercase tracking-wider transition-colors disabled:opacity-40 ${schemeMode === m && (m === 'value' || canRedeemByGrams) ? 'bg-[var(--accent)] text-white border-[var(--accent)]' : 'bg-white text-[#000000] border-black/10'}`}>
                              {m === 'value' ? `By value ${formatCurrency(schemeBalance(appliedScheme))}` : `By grams ${schemeGramsLeft(appliedScheme).toFixed(3)} g`}
                            </button>
                          ))}
                        </div>
                        <p className="mt-1 text-[10px] font-bold text-[#000000]">
                          {canRedeemByGrams
                            ? `Grams at today's ${appliedScheme.goldPurity} rate ${formatCurrency(schemeGoldRate)}/g = ${formatCurrency(schemeGramValue)} (admin only).`
                            : schemeGramCheck.allowed ? `No ${appliedScheme.goldPurity} rate set today for gram redemption.` : schemeGramCheck.reason}
                        </p>
                      </div>
                    )}
                    {appliedScheme.benefitUsed || appliedScheme.benefitForfeited ? (
                      <p className="text-[11px] font-semibold text-black/50">{appliedScheme.benefitForfeited ? 'Scheme closed early: its benefit does not apply.' : 'Scheme benefit already used on an earlier bill.'}</p>
                    ) : (
                      <label className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#000000] cursor-pointer">
                        <span className="flex items-center gap-1.5">
                          <input type="checkbox" checked={schemeUseBenefit} onChange={e => setSchemeUseBenefit(e.target.checked)} className="accent-[var(--accent)]" />
                          Apply benefit (making / wastage only)
                        </span>
                        <span className="font-mono text-[#000000]">−{formatCurrency(schemeDiscount)}</span>
                      </label>
                    )}
                    <div>
                      <span className="block text-[10px] font-bold text-[#000000] mb-0.5">
                        Use from scheme balance (₹){!schemeRules.allowPartialRedemption ? ' — full balance' : ''}
                      </span>
                      <input
                        type="number" min="0" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                        value={schemeRules.allowPartialRedemption ? schemeUseAmount : String(appliedSchemeBalance)}
                        disabled={!schemeRules.allowPartialRedemption}
                        onChange={e => setSchemeUseAmount(e.target.value)}
                        className="w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#000000] text-right focus:outline-none focus:border-[var(--accent)] disabled:bg-gray-100"
                      />
                      {schemeAmountUsed < (Number(schemeUseAmount) || 0) && schemeRules.allowPartialRedemption && (
                        <p className="text-[10px] font-bold text-amber-700 mt-0.5">Limited to {formatCurrency(schemeAmountUsed)} (balance / bill total).</p>
                      )}
                    </div>
                  </div>
                ) : !normalizePhone(customer.phone || '') ? (
                  <p className="text-[11px] font-semibold text-black/50">Enter the customer's mobile number to check for savings schemes.</p>
                ) : schemesLoading ? (
                  <p className="text-[11px] font-semibold text-black/50">Checking schemes…</p>
                ) : customerSchemes.filter(sch => sch.status !== 'cancelled' && sch.status !== 'redeemed').length === 0 ? (
                  <p className="text-[11px] font-semibold text-black/50">No open savings scheme for this customer.</p>
                ) : (
                  <div className="space-y-1.5">
                    {customerSchemes.filter(sch => sch.status !== 'cancelled' && sch.status !== 'redeemed').map(sch => {
                      const eligibility = checkRedemptionEligibility(sch, schemeRules)
                      return (
                        <div key={sch.id} className="flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-2.5 py-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-black text-[#000000] break-words">{sch.schemeNumber} · {SCHEME_STATUS_LABELS[deriveSchemeStatus(sch)]}</p>
                            <p className="text-[10px] font-bold text-[#000000] break-words">
                              Balance {formatCurrency(schemeBalance(sch))}{eligibility.eligible ? '' : ` · ${eligibility.reason}`}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => applyScheme(sch)}
                            disabled={!eligibility.eligible}
                            className="h-8 px-3 bg-[var(--accent-a5)] text-[var(--accent)] border border-[var(--accent-a30)] hover:bg-[var(--accent-a10)] rounded-xl text-[11px] font-black transition-colors disabled:opacity-40 shrink-0"
                          >
                            Apply
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Customer advance (incl. exchange credit) */}
              {(appliedAdvance || customerAdvances.length > 0) && (
                <div>
                  <label className={posLabel}>Customer Advance</label>
                  {appliedAdvance ? (
                    <div className="rounded-xl border border-[var(--accent-a30)] bg-[var(--accent-a10)] p-2.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[12px] font-black text-[#000000] break-words">{appliedAdvance.receiptNumber}{appliedAdvance.source === 'exchange' ? ' · Exchange credit' : ''}</p>
                          <p className="text-[10px] font-bold text-[var(--accent-dark)]">Available {formatCurrency(appliedAdvance.balance)}</p>
                        </div>
                        <button type="button" onClick={() => { setAppliedAdvance(null); setAdvanceUseAmount('') }} className="h-7 px-2.5 bg-red-100 text-red-600 hover:bg-red-200 rounded-lg text-[10px] font-black transition-colors shrink-0">Remove</button>
                      </div>
                      <input
                        type="number" min="0" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                        value={advanceUseAmount}
                        onChange={e => setAdvanceUseAmount(e.target.value)}
                        aria-label="Advance amount to adjust"
                        className="w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#000000] text-right focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {customerAdvances.map(adv => (
                        <div key={adv.id} className="flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-2.5 py-2">
                          <div className="min-w-0">
                            <p className="text-[11px] font-black text-[#000000] break-words">{adv.receiptNumber}{adv.source === 'exchange' ? ' · Exchange credit' : ''}</p>
                            <p className="text-[11px] font-semibold text-black/50">Balance {formatCurrency(adv.balance)}{adv.purpose ? ` · ${adv.purpose}` : ''}</p>
                          </div>
                          <button type="button" onClick={() => applyAdvance(adv)} className="h-8 px-3 bg-[var(--accent-a5)] text-[var(--accent)] border border-[var(--accent-a30)] hover:bg-[var(--accent-a10)] rounded-xl text-[11px] font-black transition-colors shrink-0">Use</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Old gold taken in exchange */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[9px] font-black uppercase tracking-[0.14em] text-black/70">Old Gold Exchange</label>
                  <button type="button" onClick={() => { setOldGoldForm(EMPTY_OLD_GOLD); setOldGoldOpen(true) }} className="h-7 px-2.5 bg-[var(--accent-a5)] text-[var(--accent)] border border-[var(--accent-a30)] hover:bg-[var(--accent-a10)] rounded-lg text-[10px] font-black">+ Add</button>
                </div>
                {oldGoldEntries.length === 0 ? (
                  <p className="text-[11px] font-semibold text-black/50">Customer giving old gold / silver in part-payment? Add it here.</p>
                ) : (
                  <div className="space-y-1.5">
                    {oldGoldEntries.map((e, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-2.5 py-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-black text-[#000000] break-words">{e.description || metalLabel(normalizeMetalType(e.metalType), e.purity)}{e.testedPurity != null ? ` · tested ${e.testedPurity}%` : ''}</p>
                          <p className="text-[11px] font-semibold text-black/50">Net {formatWeight(e.netWeight)} @ {formatCurrency(e.exchangeRate)}/g{e.meltingDeductionPercent ? ` − ${e.meltingDeductionPercent}% melting` : ''}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[12px] font-black text-[var(--accent-dark)] font-mono">{formatCurrency(e.netValue)}</span>
                          <button type="button" onClick={() => setOldGoldEntries((cur) => cur.filter((_, i) => i !== idx))} className="w-7 h-7 rounded-lg text-red-500 hover:bg-red-50 flex items-center justify-center" aria-label="Remove old gold"><X size={13} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Summary calculations */}
              <div className="space-y-2 rounded-xl border border-black/10 bg-[#FAFAFA] p-3">
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-[#000000]/70">Price breakdown</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-black/65">{jewelleryBreakdown.allGold ? 'Gold Value' : 'Metal Value'}</span>
                  <div className="flex items-center gap-1.5">
                    {jewelleryBreakdown.metal > 0 && <span className="text-[12px] font-black text-[#000000] whitespace-nowrap font-mono">{formatCurrency(jewelleryBreakdown.metal)} +</span>}
                    <input
                      type="number" min="0" step="0.01" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                      value={manualGold}
                      onChange={e => setManualGold(e.target.value)}
                      placeholder="0"
                      aria-label="Gold Value (enter manually)"
                      className="w-28 h-9 px-2 bg-white border border-black/10 rounded-lg text-[12px] font-black font-mono text-[#000000] text-right focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-black/65">Making &amp; Wastage</span>
                  <div className="flex items-center gap-1.5">
                    {jewelleryBreakdown.makingWastage > 0 && <span className="text-[12px] font-black text-[#000000] whitespace-nowrap font-mono">{formatCurrency(jewelleryBreakdown.makingWastage)} +</span>}
                    <input
                      type="number" min="0" step="0.01" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                      value={manualMaking}
                      onChange={e => setManualMaking(e.target.value)}
                      placeholder="0"
                      aria-label="Making &amp; Wastage (enter manually)"
                      className="w-28 h-9 px-2 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#000000] text-right focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-black/65">Stone Charges</span>
                  <div className="flex items-center gap-1.5">
                    {jewelleryBreakdown.stone > 0 && <span className="text-[12px] font-black text-[#000000] whitespace-nowrap font-mono">{formatCurrency(jewelleryBreakdown.stone)} +</span>}
                    <input
                      type="number" min="0" step="0.01" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                      value={manualStone}
                      onChange={e => setManualStone(e.target.value)}
                      placeholder="0"
                      aria-label="Stone Charges (enter manually)"
                      className="w-28 h-9 px-2 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#000000] text-right focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                </div>
                {jewelleryBreakdown.other > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-black/65">Other Charges</span>
                    <span className="text-[12px] font-black text-[#000000] font-mono">{formatCurrency(jewelleryBreakdown.other)}</span>
                  </div>
                )}
                <div className="h-px bg-black/10"></div>
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-black/65">Subtotal ({billItems.length} items)</span>
                  <span className="text-[12px] font-black text-[#000000] font-mono">{formatCurrency(subtotal)}</span>
                </div>

                {schemeDiscount > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-black/65">Scheme Benefit</span>
                    <span className="text-[12px] font-black text-[var(--accent-dark)] font-mono">−{formatCurrency(schemeDiscount)}</span>
                  </div>
                )}

                {billGstEnabled && <GstSummary breakdown={taxBill.breakdown} />}

                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-black/65">Delivery</span>
                  <input
                    type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                    value={shipping}
                    onChange={e => setShipping(e.target.value)}
                    className="w-28 h-9 px-2 bg-white border border-black/10 rounded-lg text-[12px] font-black text-[#000000] text-right focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div className="h-px bg-black/10"></div>

                {/* Grand Total */}
                <div className="flex items-center justify-between pt-0.5">
                  <span className="text-[12px] font-black text-[#000000] uppercase tracking-wider">Grand Total</span>
                  <span className="text-[20px] font-black text-[#000000] tracking-tight font-mono">{formatCurrency(total)}</span>
                </div>
                {adjustmentsTotal > 0 && (
                  <>
                    {schemeAmountUsed > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-black/65">Paid from Scheme</span>
                        <span className="text-[12px] font-black text-[var(--accent-dark)] font-mono">−{formatCurrency(schemeAmountUsed)}</span>
                      </div>
                    )}
                    {advanceAmountUsed > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-black/65">Advance Adjusted</span>
                        <span className="text-[12px] font-black text-[var(--accent-dark)] font-mono">−{formatCurrency(advanceAmountUsed)}</span>
                      </div>
                    )}
                    {exchangeTotal > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-black/65">Old Gold Exchange</span>
                        <span className="text-[12px] font-black text-[var(--accent-dark)] font-mono">−{formatCurrency(exchangeTotal)}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-black text-[#000000] uppercase tracking-wider">To Collect</span>
                      <span className="text-[16px] font-black text-[#000000] tracking-tight font-mono">{formatCurrency(payable)}</span>
                    </div>
                  </>
                )}
              </div>

              {/* Payment Mode Selector — only applies when the customer is paying now */}
              {paymentType !== 'credit' && (
                <div>
                  <label className={posLabel}>Payment Mode</label>
                  <div className="grid grid-cols-3 gap-2">
                    {([...COUNTER_PAYMENT_METHODS, 'split'] as const).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setPaymentType(mode)}
                        className={`h-10 rounded-lg text-[10px] font-black uppercase tracking-[0.12em] border transition-colors cursor-pointer ${
                          paymentType === mode
                            ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow-sm'
                            : 'bg-white text-[#000000] border-black/10 hover:border-black/30'
                        }`}
                      >
                        {PAYMENT_BUTTON_LABELS[mode]}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Counter UPI QR for the amount to pay (Settings -> Guests Paying by UPI) */}
              {(paymentType === 'qr' || (paymentType === 'split' && mixedParts.some((part) => part.method === 'qr' && Number(part.amount) > 0))) && (() => {
                const qrAmount = paymentType === 'qr' ? payable : Number(mixedParts.find((part) => part.method === 'qr')?.amount) || 0
                if (!upiConfig) return <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-800">Add the shop UPI ID in Settings → Guests Paying by UPI to show a payment QR here.</p>
                if (!(qrAmount > 0)) return null
                return (
                  <div className="rounded-xl border border-black/10 bg-white p-3">
                    <p className="mb-2 text-center text-[10px] font-black uppercase tracking-wider text-[#000000]">Customer scans to pay {formatCurrency(qrAmount)}</p>
                    <UpiQr upiId={upiConfig.upiId} name={upiConfig.upiName} amount={qrAmount} invoiceNo="POS" rotateMinutes={upiConfig.rotateMinutes} size={170} showOpenButton={false} />
                    <p className="mt-2 text-center text-[10px] font-semibold text-[#000000]/60">Complete the sale after you see the money in your UPI app.</p>
                  </div>
                )
              })()}

              {/* Credit is a billing type, not a payment mode — kept as its own toggle */}
              <button
                type="button"
                onClick={() => {
                  if (paymentType !== 'credit' && (appliedScheme || appliedAdvance || oldGoldEntries.length)) { setError('A scheme, advance or old gold cannot be used on a credit bill. Remove them first.'); return }
                  setPaymentType(prev => prev === 'credit' ? 'cash' : 'credit')
                }}
                className={`w-full flex h-11 items-center justify-between gap-2 rounded-lg border px-3 transition-colors cursor-pointer ${
                  paymentType === 'credit'
                    ? 'bg-amber-600 border-amber-600 text-white'
                    : 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                }`}
              >
                <span className="text-[10px] font-bold uppercase tracking-wider">Bill on Credit (Pay Later)</span>
                <span className={`text-[9px] font-black px-2 py-0.5 rounded-full ${paymentType === 'credit' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-700'}`}>
                  {paymentType === 'credit' ? 'ON' : 'OFF'}
                </span>
              </button>

              {/* Amount Received (cash / QR / card) or Due Date (credit) */}
              {ordermode !== 'online' && (
              <div>
                {paymentType === 'credit' ? (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
                    <label className="block text-[9px] font-black text-amber-900 tracking-wider uppercase mb-0.5">
                      Credit Sale — Due Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={creditDueDate}
                      onChange={e => setCreditDueDate(e.target.value)}
                      min={toLocalDateStr(new Date())}
                      className="w-full h-9 px-3 bg-white border border-amber-300 rounded-xl text-[13px] font-black text-[#000000] focus:outline-none focus:border-amber-600"
                    />
                    <p className="mt-1.5 text-[10px] font-bold text-amber-800">
                      This sale is billed on credit. It shows as outstanding until marked paid, and you'll get an alert when the due date arrives.
                    </p>
                  </div>
                ) : paymentType === 'split' ? (
                <div className="space-y-2 rounded-xl border border-black/10 bg-[#FAFAFA] p-3">
                  <label className="block text-[9px] font-black uppercase tracking-[0.14em] text-black/70">
                    Split Payment (₹)
                  </label>
                  {mixedParts.map((part, idx) => (
                    <div key={idx} className="grid grid-cols-[1fr_1fr_28px] gap-2 items-center">
                      <select
                        value={part.method}
                        onChange={e => setMixedParts((cur) => cur.map((p2, i) => (i === idx ? { ...p2, method: e.target.value as CounterPaymentMethod } : p2)))}
                        aria-label={`Payment ${idx + 1} method`}
                        className="h-10 rounded-lg border border-black/10 bg-white px-2 text-[11px] font-black text-[#000000] focus:outline-none focus:border-[var(--accent)]"
                      >
                        {COUNTER_PAYMENT_METHODS.map(m => (
                          <option key={m} value={m} disabled={m !== part.method && mixedParts.some((p2) => p2.method === m)}>{formatPaymentMode(m)}</option>
                        ))}
                      </select>
                      <input
                        type="number" min="0" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                        value={part.amount}
                        onChange={e => {
                          const v = e.target.value
                          setMixedParts((cur) => {
                            const next = cur.map((p2, i) => (i === idx ? { ...p2, amount: v } : p2))
                            // With two parts, fill the other one with whatever is left to collect
                            if (next.length === 2 && idx === 0) next[1] = { ...next[1], amount: v === '' ? '' : String(Math.max(0, Math.round((payable - (Number(v) || 0)) * 100) / 100)) }
                            return next
                          })
                        }}
                        placeholder="0.00"
                        aria-label={`Payment ${idx + 1} amount`}
                        className="w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[13px] font-black text-[#000000] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        disabled={mixedParts.length <= 2}
                        onClick={() => setMixedParts((cur) => cur.filter((_, i) => i !== idx))}
                        className="w-7 h-7 rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-30 flex items-center justify-center"
                        aria-label={`Remove payment ${idx + 1}`}
                      ><X size={13} /></button>
                    </div>
                  ))}
                  {mixedParts.length < COUNTER_PAYMENT_METHODS.length && (
                    <button
                      type="button"
                      onClick={() => {
                        const unused = COUNTER_PAYMENT_METHODS.find((m) => !mixedParts.some((p2) => p2.method === m))
                        if (unused) setMixedParts((cur) => [...cur, { method: unused, amount: splitDiff > 0 ? String(splitDiff) : '' }])
                      }}
                      className="text-[10px] font-black text-[var(--accent-dark)] hover:underline"
                    >+ Add another payment</button>
                  )}
                  {mixedParts.some((part) => part.amount !== '') && (
                    <div className={`flex justify-between items-center px-3 py-1.5 rounded-lg border text-[10px] font-bold ${
                      splitDiff === 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'
                    }`}>
                      <span>{splitDiff === 0 ? 'Matches amount to collect' : splitDiff > 0 ? 'Still to collect' : 'More than amount to collect by'}</span>
                      <span className="text-[12px] font-black font-mono">{splitDiff === 0 ? '✓' : formatCurrency(Math.abs(splitDiff))}</span>
                    </div>
                  )}
                </div>
                ) : (
                <div className="rounded-xl border border-black/10 bg-[#FAFAFA] p-3">
                  <label className={posLabel}>
                    {PAYMENT_BUTTON_LABELS[paymentType] || 'Cash'} — Amount Received (₹)
                  </label>
                  <input
                    type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()}
                    value={cashReceived}
                    onChange={e => setCashReceived(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[13px] font-black text-[#000000] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {cashReceivedNum > 0 && (
                    <div className="mt-2 flex justify-between items-center bg-white px-3 py-1.5 rounded-lg border border-black/10">
                      <span className="text-[10px] font-bold text-[#000000]">Return Balance:</span>
                      <span className="text-[12px] font-black text-[#000000] font-mono">{formatCurrency(balanceToReturn)}</span>
                    </div>
                  )}
                </div>
                )}
                {paymentType !== 'cash' && paymentType !== 'credit' && (
                  <input
                    value={paymentRef}
                    onChange={e => setPaymentRef(e.target.value)}
                    placeholder={paymentType === 'cheque' ? 'Cheque number' : 'Reference / Txn no. (optional)'}
                    aria-label="Payment reference number"
                    className="mt-2 w-full h-10 px-3 bg-white border border-black/10 rounded-lg text-[12px] font-bold text-[#000000] focus:outline-none focus:border-[var(--accent)]"
                  />
                )}
              </div>
              )}

              {error && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-600 text-[11px] font-bold">
                  {error}
                </div>
              )}
            </div>

            {/* Action Buttons Fixed Footer */}
            <div className="shrink-0 border-t border-black/10 bg-white px-4 pb-4 pt-3 shadow-[0_-8px_20px_rgba(0,0,0,0.04)] sm:px-5">
              {quoteSaved && <p className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[10px] font-bold text-emerald-800">{quoteSaved}</p>}
              <div className="mb-3 flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.14em] text-black/50">{adjustmentsTotal > 0 ? 'To collect' : 'Grand total'}</p>
                  <p className="truncate font-mono text-[26px] font-black leading-tight tracking-tight text-[#000000]">{formatCurrency(adjustmentsTotal > 0 ? payable : total)}</p>
                </div>
                <p className="shrink-0 pb-1 text-right text-[11px] font-semibold text-black/50">
                  {billItems.length} item{billItems.length === 1 ? '' : 's'}{billGstEnabled ? ' · GST invoice' : ''}{paymentType === 'credit' ? ' · on credit' : ''}
                </p>
              </div>
              {/* Complete Sale — saves the bill */}
              <button
                type="button"
                onClick={generateBill}
                disabled={saving}
                className={`flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-[11px] font-black uppercase tracking-[0.1em] text-white shadow-sm transition-all hover:brightness-110 active:scale-[0.99] ${saving ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
              >
                {saving ? (
                  <><Loader2 className="h-4 w-4 animate-spin" /><span>Processing Sale...</span></>
                ) : (
                  <><Check className="h-4 w-4" /><span>Complete Sale</span></>
                )}
              </button>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => { if (!editingQuotation) { setQuoteSaved(''); setQuoteValidUntil(toLocalDateStr(new Date())); setQuoteNotes('') } setQuoteOpen(true) }}
                  disabled={saving || billItems.length === 0}
                  className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-black/15 bg-white text-[10px] font-black uppercase tracking-[0.1em] text-[#000000] transition-colors hover:border-black/40 disabled:opacity-40 cursor-pointer"
                >
                  <Receipt className="h-3.5 w-3.5" /> {editingQuotation ? 'Update Quote' : 'Quotation'}
                </button>
                {/* Save as Advance Order — partial payment hold, not counted as revenue */}
                <button
                  type="button"
                  onClick={openDepositOrder}
                  disabled={saving || billItems.length === 0}
                  className={`flex h-10 items-center justify-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 text-[10px] font-black uppercase tracking-[0.1em] text-amber-800 transition-colors hover:bg-amber-100 disabled:opacity-40 ${saving ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  <Clock className="h-3.5 w-3.5" /> Advance Order
                </button>
              </div>
            </div>
          </div>
        </div>

      </div>

      {oldGoldOpen && (<ModalPortal>
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 p-3 sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget) setOldGoldOpen(false) }}>
          <div className="flex w-full max-w-3xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="shrink-0 flex items-start justify-between gap-3 mb-modal-head px-6 pt-5 pb-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[.2em] text-[#A88426]">Part-payment</p>
                <h3 className="text-xl font-black text-[#111111]">Old Gold Exchange</h3>
                <p className="mt-0.5 text-xs font-semibold text-black/55">Recorded separately and linked to this bill.</p>
              </div>
              <button type="button" onClick={() => setOldGoldOpen(false)} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/10 bg-white hover:bg-black/5 cursor-pointer"><X size={18} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 grid gap-5 md:grid-cols-[minmax(0,1fr)_240px]">
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <label className="block col-span-2 sm:col-span-3"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Description</span><input value={oldGoldForm.description} onChange={e => setOldGoldForm(f => ({ ...f, description: e.target.value }))} placeholder="e.g. Old chain, 2 bangles" className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                  <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Metal</span>
                    <select value={oldGoldForm.metalType} onChange={e => setOldGoldForm(f => ({ ...f, metalType: e.target.value }))} className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal cursor-pointer">
                      <option value="gold">Gold</option><option value="silver">Silver</option><option value="platinum">Platinum</option>
                      {customMetals.map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </label>
                  <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Stated purity</span>
                    {oldGoldForm.metalType === 'gold' ? (
                      <select value={oldGoldForm.purity} onChange={e => setOldGoldForm(f => ({ ...f, purity: e.target.value }))} className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal cursor-pointer">
                        {GOLD_PURITIES.map(pu => <option key={pu} value={pu}>{pu}</option>)}
                      </select>
                    ) : <div className="flex h-10 items-center rounded-lg border border-black/10 bg-black/[0.03] px-3 text-sm text-black/50">Standard</div>}
                  </label>
                  <label className="block col-span-2 sm:col-span-1"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Tested purity %</span><input type="number" min="0" max="100" step="0.01" value={oldGoldForm.testedPurity} onChange={e => setOldGoldForm(f => ({ ...f, testedPurity: e.target.value }))} placeholder="e.g. 91.6" className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                </div>
                <div>
                  <p className="mb-2 text-[11px] font-black uppercase tracking-wider text-[#A88426]">Weight</p>
                  <div className="grid grid-cols-3 gap-3">
                    <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Gross (g) *</span><input type="number" min="0" step="0.001" value={oldGoldForm.grossWeight} onChange={e => setOldGoldForm(f => ({ ...f, grossWeight: e.target.value }))} placeholder="0.000" className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                    <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Stone (g)</span><input type="number" min="0" step="0.001" value={oldGoldForm.stoneWeight} onChange={e => setOldGoldForm(f => ({ ...f, stoneWeight: e.target.value }))} placeholder="0.000" className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                    <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Net (g)</span><div className="flex h-10 items-center rounded-lg border border-[#A88426]/30 bg-[#FBF3DE]/60 px-3 text-sm font-black">{oldGoldNet.toFixed(3)}</div></label>
                  </div>
                </div>
                <div>
                  <p className="mb-2 text-[11px] font-black uppercase tracking-wider text-[#A88426]">Value</p>
                  <div className="grid grid-cols-3 gap-3">
                    <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Melting %</span><input type="number" min="0" max="100" step="0.01" value={oldGoldForm.meltingDeduction} onChange={e => setOldGoldForm(f => ({ ...f, meltingDeduction: e.target.value }))} placeholder="0" className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                    <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Rate ₹/g</span><input type="number" min="0" step="0.01" value={oldGoldForm.exchangeRate} onChange={e => setOldGoldForm(f => ({ ...f, exchangeRate: e.target.value }))} placeholder={suggestedOldGoldRate ? String(suggestedOldGoldRate) : 'Rate'} className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                    <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Deduction ₹</span><input type="number" min="0" step="0.01" value={oldGoldForm.otherDeduction} onChange={e => setOldGoldForm(f => ({ ...f, otherDeduction: e.target.value }))} placeholder="0" className="h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] placeholder:text-black/35 placeholder:font-normal" /></label>
                  </div>
                </div>
                {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-600">{error}</div>}
              </div>
              {/* Live calculation */}
              <div className="h-fit rounded-xl border border-[#D4AF37]/50 bg-gradient-to-br from-[#FBF3DE] via-[#FFFBF0] to-[#F6E7BF] p-4 text-black md:sticky md:top-0">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#8A6A1E]">Exchange Value</p>
                <p className="mt-1 font-mono text-3xl font-black text-[#0B0B0B]">{formatCurrency(oldGoldPreview.value)}</p>
                <div className="mt-4 space-y-2 border-t border-[#D4AF37]/40 pt-3 text-xs">
                  <div className="flex justify-between gap-2"><span className="text-black/60">Net weight</span><span className="font-bold">{oldGoldNet.toFixed(3)} g</span></div>
                  <div className="flex justify-between gap-2"><span className="text-black/60">After melting</span><span className="font-bold">{oldGoldPreview.effectiveWeight.toFixed(3)} g</span></div>
                  <div className="flex justify-between gap-2"><span className="text-black/60">Rate{oldGoldForm.exchangeRate.trim() === '' && suggestedOldGoldRate ? ' (today)' : ''}</span><span className="font-bold">{formatCurrency(oldGoldRate)}/g</span></div>
                  <div className="flex justify-between gap-2"><span className="text-black/60">Metal value</span><span className="font-bold">{formatCurrency(oldGoldPreview.grossValue)}</span></div>
                </div>
              </div>
            </div>
            <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-6 py-3"><button type="button" onClick={() => setOldGoldOpen(false)} className="flex-1 rounded-xl border border-black/10 py-3 text-sm font-black hover:bg-black/5 cursor-pointer">Cancel</button><button type="button" onClick={addOldGold} className="flex-[1.5] rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] py-3 text-sm font-black text-white cursor-pointer">Add to Bill</button></div>
          </div>
        </div>
      </ModalPortal>)}

      {quoteOpen && (<ModalPortal>
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 p-3 sm:p-4">
          <div className="w-full max-w-md rounded-2xl sm:rounded-3xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[.16em] text-[var(--accent-dark)]">Not an invoice</p>
                <h3 className="text-lg sm:text-xl font-black text-[#000000]">{editingQuotation ? `Update ${editingQuotation.number}` : 'Save as Quotation'}</h3>
                <p className="mt-0.5 text-xs font-semibold text-[#000000]">{billItems.length} item(s) at today's metal rate · Estimated total {formatCurrency(total)}</p>
              </div>
              <button type="button" onClick={() => setQuoteOpen(false)} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 shrink-0"><X size={20} /></button>
            </div>
            <p className="text-xs font-semibold text-[#000000]">Customer: {customer.name || '—'} {customer.phone ? `• ${customer.phone}` : ''}</p>
            <label className="block"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Valid until</span><input type="date" value={quoteValidUntil} min={editingQuotation ? undefined : toLocalDateStr(new Date())} onChange={e => setQuoteValidUntil(e.target.value)} className="h-[42px] w-full rounded-xl border bg-white px-3 text-sm font-bold outline-none focus:border-[var(--accent)]" /></label>
            <label className="block"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Notes</span><input value={quoteNotes} onChange={e => setQuoteNotes(e.target.value)} className="w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:border-[var(--accent)]" placeholder="Optional" /></label>
            {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-600">{error}</div>}
            <div className="flex gap-3"><button type="button" onClick={() => setQuoteOpen(false)} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button><button type="button" disabled={saving} onClick={() => void saveQuotation()} className="flex-[1.5] rounded-xl bg-[var(--accent)] py-3 text-sm font-black text-white disabled:opacity-50">{saving ? 'Saving…' : editingQuotation ? 'Update Quotation' : 'Save Quotation'}</button></div>
          </div>
        </div>
      </ModalPortal>)}

      {depositOpen && (<ModalPortal>
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 p-3 sm:p-4">
          <form onSubmit={saveDepositOrder} className="flex w-full max-w-lg max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-2xl sm:rounded-3xl bg-white shadow-2xl">
            <div className="shrink-0 flex items-start justify-between gap-3 mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5 sm:pb-4">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[.16em] text-violet-600">Advance payment only</p>
                <h3 className="text-lg sm:text-xl font-black text-[#000000]">Save as Advance Order</h3>
                <p className="mt-0.5 text-[11px] sm:text-xs font-semibold text-amber-700">No sale or tax invoice will be created now.</p>
              </div>
              <button type="button" onClick={() => { setDepositOpen(false); setError('') }} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 shrink-0"><X size={20}/></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4">
            <div className="mb-3 sm:mb-4 rounded-2xl bg-violet-50 p-3 sm:p-4">
              <div className="flex justify-between text-sm"><span className="font-bold text-violet-700">Order total</span><span className="font-black font-mono text-violet-900">{formatCurrency(total)}</span></div>
              <div className="mt-2 max-h-16 sm:max-h-24 space-y-1 overflow-y-auto border-t border-violet-200 pt-2">{billItems.map(item => <div key={item.id} className="flex justify-between gap-3 text-xs"><span className="break-words">{item.qty}× {item.name}</span><span className="font-bold">{formatCurrency(item.lineTotal)}</span></div>)}</div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <label className="block min-w-0"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Deposit received *</span><input required autoFocus type="number" onWheel={(e) => (e.target as HTMLInputElement).blur()} min="0.01" max={Math.max(0, total - 0.01)} step="0.01" value={depositForm.amount} onChange={e => setDepositForm({...depositForm, amount:e.target.value})} className="w-full rounded-xl border px-3 py-2.5 text-sm font-bold outline-none focus:border-violet-600"/></label>
              <label className="block min-w-0"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Remaining balance</span><div className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-black text-red-700 font-mono">{formatCurrency(Math.max(0,total-Number(depositForm.amount||0)))}</div></label>
              <label className="block min-w-0"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Expected delivery *</span><input required type="date" value={depositForm.expectedDeliveryDate} onChange={e => setDepositForm({...depositForm, expectedDeliveryDate:e.target.value})} className="block h-[42px] w-full min-w-0 max-w-full appearance-none rounded-xl border bg-white px-3 py-2.5 text-left text-sm font-bold outline-none focus:border-violet-600"/></label>
              <label className="block min-w-0"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Payment method *</span><select value={depositForm.paymentMethod} onChange={e => setDepositForm({...depositForm,paymentMethod:e.target.value as AdvancePaymentMethod})} className="h-[42px] w-full rounded-xl border bg-white px-3 py-2.5 text-sm font-bold outline-none focus:border-violet-600 touch-manipulation"><option value="cash">Cash</option><option value="upi">QR</option><option value="card">Card</option></select></label>
              <label className="block col-span-2"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Delivery address</span><textarea value={depositForm.address} onChange={e => setDepositForm({...depositForm,address:e.target.value})} className="w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:border-violet-600" rows={2}/></label>
              <label className="block col-span-2"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Reference Number</span><input value={depositForm.referenceNumber} onChange={e => setDepositForm({...depositForm,referenceNumber:e.target.value})} className="w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:border-violet-600" placeholder="e.g. PO-001, booking ref (optional)"/></label>
              <label className="block col-span-2"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Remarks</span><textarea value={depositForm.remarks} onChange={e => setDepositForm({...depositForm,remarks:e.target.value})} className="w-full rounded-xl border px-3 py-2.5 text-sm outline-none focus:border-violet-600" rows={2}/></label>
            </div>
            {error && <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-600">{error}</div>}
            </div>
            <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6"><button type="button" onClick={() => { setDepositOpen(false); setError('') }} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button><button disabled={saving} className="flex-[1.5] py-3 rounded-lg font-black text-[11px] uppercase tracking-[0.1em] flex items-center justify-center gap-2 bg-[#F59E0B] hover:bg-[#D97706] text-white shadow-md transition-all disabled:opacity-60 cursor-pointer">{saving ? <><Loader2 className="w-4 h-4 animate-spin" /><span>Saving...</span></> : <><Clock className="w-4 h-4" /><span>Confirm Advance Order</span></>}</button></div>
          </form>
        </div>
      </ModalPortal>)}

      {quickAddBarcode && (
        <QuickAddScannedProductModal
          barcode={quickAddBarcode}
          categories={categories.filter(c => c !== 'All')}
          onClose={() => { setQuickAddBarcode(''); setScanResetTick(t => t + 1) }}
          onCreated={(item) => {
            handleScannedItem(item)
            setQuickAddBarcode('')
            setScanResetTick(t => t + 1)
            void fetchProducts()
          }}
        />
      )}

      {depositCreated && (
        <ModalPortal><div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-6 text-center shadow-2xl">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl">✓</div>
            <p className="mt-4 text-[11px] font-black uppercase tracking-[.16em] text-violet-600">Deposit order saved</p>
            <h3 className="mt-1 text-2xl font-black text-[#000000]">{depositCreated.deposit_id}</h3>
            <p className="mt-2 text-sm text-[#000000]">Deposit {formatCurrency(depositCreated.deposit_amount)} · Balance {formatCurrency(depositCreated.remaining_balance)}</p>
            <div className="mt-5 grid grid-cols-2 gap-2"><button onClick={() => printAdvanceReceipt(depositCreated)} className="rounded-xl border border-violet-200 py-3 text-sm font-black text-violet-700"><Printer size={16} className="mr-1 inline"/>Print Receipt</button><button onClick={() => { const msg = buildAdvanceDepositWhatsAppMessage({ customerName: depositCreated.customer_name, depositId: depositCreated.deposit_id, productName: depositCreated.product_name, totalAmount: depositCreated.total_amount, depositAmount: depositCreated.deposit_amount, remainingBalance: depositCreated.remaining_balance, expectedDeliveryDate: depositCreated.expected_delivery_date }); window.open(toWhatsAppUrl(depositCreated.phone, msg), '_blank', 'noopener,noreferrer') }} className="rounded-xl bg-[#25D366] py-3 text-sm font-black text-white"><MessageCircle size={16} className="mr-1 inline -mt-0.5"/>WhatsApp</button></div>
            <button onClick={() => { setDepositCreated(null); searchRef.current?.focus() }} className="mt-3 w-full rounded-xl bg-[var(--accent)] py-3 text-sm font-black text-white">Start New Order</button>
          </div>
        </div></ModalPortal>
      )}

      {calculatorOpen && <JewelleryCalculatorModal onClose={() => setCalculatorOpen(false)} />}

      {catalogOpen && (
        <CatalogModal
          isOpen={catalogOpen}
          onClose={() => setCatalogOpen(false)}
          onAdd={(p) => {
            void addItem(p)
            setCatalogOpen(false)
          }}
          onAddFree={(p) => {
            addFreeItem(p)
            setCatalogOpen(false)
          }}
        />
      )}

      {piecePicker && (
        <ModalPortal><div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4" onClick={() => setPiecePicker(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-black text-[#000000] break-words">Which piece{piecePicker.free ? ' is given free' : ' is sold'}?</h3>
                <p className="text-xs font-semibold text-[#000000]/70 break-words">{piecePicker.product.name}</p>
              </div>
              <button type="button" onClick={() => setPiecePicker(null)} aria-label="Close" className="rounded-xl border border-black/10 p-2 hover:bg-black/5 cursor-pointer"><X size={16} /></button>
            </div>
            <div className="mt-4 max-h-80 overflow-y-auto space-y-2">
              {piecesLeft(items, piecePicker.product).map((pc) => (
                <button key={`${pc.huid}|${pc.serial}`} type="button"
                  onClick={() => { addPiece(piecePicker.product, pc, piecePicker.free); setPiecePicker(null) }}
                  className="w-full flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/10 px-4 py-3 text-left hover:border-[var(--accent)] hover:bg-black/[0.02] cursor-pointer">
                  <span className="text-sm font-black text-[#000000]">{pc.huid ? `HUID ${pc.huid}` : 'No HUID'}</span>
                  <span className="text-xs font-bold text-[#000000]/70">{pc.serial ? `Serial ${pc.serial}` : ''}</span>
                </button>
              ))}
            </div>
          </div>
        </div></ModalPortal>
      )}

      {loosePickerOpen && (
        <LooseStonePicker onClose={() => setLoosePickerOpen(false)} onAdd={(st, q, c, pr) => void addLooseStone(st, q, c, pr)}
          alreadyOnBill={items.filter((i) => i.looseStone).map((i) => i.looseStone!.id)} />
      )}
      {addUnregisteredOpen && (
        <AddUnregisteredItemModal
          isOpen={addUnregisteredOpen}
          onClose={() => setAddUnregisteredOpen(false)}
          onSubmit={handleAddUnregisteredItem}
        />
      )}

      {/* Variant Picker Modal for Multi-Variant Products */}
      {variantPickerProduct && (
        <ModalPortal><div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
          <div className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] border border-[var(--accent-a40)] shadow-2xl overflow-y-auto flex flex-col animate-in zoom-in-95 duration-150">
            <div className="p-4 mb-modal-head flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-[#000000]">
                  Select Variant / Size
                </h3>
                <p className="text-xs text-gray-500 font-bold">
                  {variantPickerProduct.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setVariantPickerProduct(null)
                  setAvailableVariants([])
                }}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <label className="block text-[11px] font-black uppercase tracking-wider text-gray-600">
                  Available Sizes &amp; Options ({availableVariants.length})
                </label>
                <div className="grid grid-cols-2 gap-2.5 max-h-52 overflow-y-auto pr-1">
                  {availableVariants.map((v) => (
                    <div
                      key={v.id}
                      onClick={() => setSelectedVariant(v)}
                      className={`p-3 rounded-2xl border-2 cursor-pointer transition-all flex flex-col justify-between ${
                        selectedVariant?.id === v.id
                          ? 'border-[#0A0A0A] bg-[#FFF9E6] shadow-xs'
                          : 'border-black/10 bg-white hover:border-gray-300'
                      }`}
                    >
                      <div className="font-black text-xs text-gray-900">
                        {v.variantName}
                      </div>
                      <div className="flex items-center justify-between mt-2 pt-1 border-t border-black/10 text-[11px]">
                        <span className="font-black text-black">₹{v.price}</span>
                        <span className="text-[10px] text-emerald-700 font-bold">Stock: {v.stock}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quantity Stepper */}
              <div className="flex items-center justify-between p-3 rounded-2xl bg-white border border-black/10">
                <span className="text-xs font-black uppercase tracking-wider text-gray-700">Quantity</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setVariantPickerQty((q) => Math.max(1, q - 1))}
                    className="w-8 h-8 rounded-xl border border-gray-300 bg-white font-black text-sm flex items-center justify-center hover:bg-gray-100 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="font-black text-sm text-black min-w-[20px] text-center">
                    {variantPickerQty}
                  </span>
                  <button
                    type="button"
                    onClick={() => setVariantPickerQty((q) => q + 1)}
                    className="w-8 h-8 rounded-xl border border-gray-300 bg-white font-black text-sm flex items-center justify-center hover:bg-gray-100 cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Add Button */}
              <button
                type="button"
                onClick={addVariantToItems}
                className="w-full py-3 rounded-2xl bg-[var(--accent)] border border-[var(--accent)] text-white text-xs font-black uppercase tracking-wider hover:bg-[var(--accent-dark)] transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer"
              >
                Add to Order (₹{((selectedVariant?.price || variantPickerProduct.price || 0) * variantPickerQty).toFixed(2)})
              </button>
            </div>
          </div>
        </div></ModalPortal>
      )}
    </div>
  )
}
