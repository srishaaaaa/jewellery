import { useEffect, useMemo, useState } from 'react'
import { Check, FileText, Loader2, Minus, Plus, Search, Trash2, X } from 'lucide-react'
import { ModalPortal } from '../ModalPortal'
import { GstSummary, LineGstControl } from '../billing/LineGstControl'
import { AddUnregisteredItemModal } from '../pos/AddUnregisteredItemModal'
import { useProductStore, useSettingsStore, type Product } from '../../store/store'
import { useMetalRateStore } from '../../store/metalRateStore'
import { priceProduct } from '../../lib/jewelleryProduct'
import { formatWeight, metalLabel, type JewellerySnapshot } from '../../lib/jewellery'
import { calcLineTaxBill, normalizeTaxMode, productTax, type TaxMode } from '../../lib/gst'
import { buildStructuredOrderItem, formatCurrency, normalizeStructuredOrderItem } from '../../lib/retail'
import { normalizePhone } from '../../lib/phone'
import { toLocalDateStr } from '../../lib/dateRanges'
import { getErrorMessage } from '../../lib/errorMessage'
import { quotationService, type Quotation } from '../../services/salesDeskService'
import { auditService } from '../../services/auditService'

/** Days a new quotation stays valid unless changed. */
export const QUOTATION_VALID_DAYS = 7

type Line = {
  key: string
  productId: string | null
  name: string
  qty: number
  rate: string
  unit: string
  imageUrl: string | null
  source: 'catalogue' | 'manual'
  category: string | null
  note: string | null
  jewellery: JewellerySnapshot | null
  gstRate: number
  taxMode: TaxMode
}

const newKey = () => Math.random().toString(36).slice(2)
const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + days); return toLocalDateStr(d) }
const label = 'mb-1.5 flex h-4 items-center whitespace-nowrap text-[10px] font-black uppercase tracking-[0.15em] text-black'
const box = 'h-10 w-full rounded-lg border border-black/15 bg-white px-3 text-sm font-semibold text-black placeholder:font-normal placeholder:text-black/50 outline-none focus:border-[#A88426]'
const cell = 'h-9 w-full rounded-md border border-black/15 bg-white px-2 text-xs font-semibold text-black outline-none focus:border-[#A88426] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none'

const jewelleryDetail = (j: JewellerySnapshot | null) => j
  ? [metalLabel(j.metal_type, j.purity, j.metal_name), j.net_weight ? `Net ${formatWeight(j.net_weight)}` : '', j.rate_per_gram ? `@ ${formatCurrency(j.rate_per_gram)}/g` : '', j.huid ? `HUID ${j.huid}` : ''].filter(Boolean).join(' · ')
  : ''

/**
 * New / edit quotation window (as in Akshaya): customer, validity, items from the catalogue priced at today's metal
 * rate or typed as custom jewellery, GST per item, discount, notes, and the total always in view. Saving never touches stock.
 */
export function QuotationEditor({ initial, onSaved, onClose }: {
  initial: Quotation | null
  onSaved: (q: Quotation, isNew: boolean) => void
  onClose: () => void
}) {
  const products = useProductStore((s) => s.products)
  const fetchProducts = useProductStore((s) => s.fetchProducts)
  const rates = useMetalRateStore((s) => s.rates)
  const settings = useSettingsStore((s) => s.settings)
  const shop = useMemo(() => ({ rate: Number(settings?.defaultGstRate ?? 3) || 0, mode: normalizeTaxMode(settings?.defaultGstMode) }), [settings?.defaultGstRate, settings?.defaultGstMode])
  useEffect(() => { if (!products.length) void fetchProducts() }, [products.length, fetchProducts])

  const isEdit = Boolean(initial)
  const today = toLocalDateStr(new Date())
  const [name, setName] = useState(initial?.customerName || '')
  const [phone, setPhone] = useState(initial?.phone || '')
  const [validUntil, setValidUntil] = useState(initial?.validUntil || addDays(today, QUOTATION_VALID_DAYS))
  const [notes, setNotes] = useState(initial?.notes || '')
  const [discountType, setDiscountType] = useState<'flat' | 'percent'>('flat')
  const [discountValue, setDiscountValue] = useState(initial?.discount ? String(initial.discount) : '')
  const [lines, setLines] = useState<Line[]>(() => (initial?.items || []).map((raw) => {
    const it = normalizeStructuredOrderItem(raw)
    // Quotes saved before line GST carry one bill-wide rate.
    const taxable = (initial?.subtotal || 0) - (initial?.discount || 0)
    const inclusive = (initial?.gst || 0) > 0 && Math.abs(taxable - (initial?.total || 0)) < 1
    const base = inclusive ? taxable - (initial?.gst || 0) : taxable
    const oldRate = (initial?.gst || 0) > 0 && base > 0 ? Math.round(((initial?.gst || 0) / base) * 10000) / 100 : 0
    return {
      key: newKey(), productId: it.product_id || null, name: it.name, qty: it.quantity || 1,
      rate: String(Math.round((it.base_price || (it.line_total || 0) / (it.quantity || 1)) * 100) / 100), unit: it.unit || 'pcs',
      imageUrl: it.image_url || null, source: it.source === 'manual' ? 'manual' : 'catalogue', category: it.category || null, note: it.note || null,
      jewellery: it.jewellery || null,
      gstRate: it.gst_rate != null ? Number(it.gst_rate) || 0 : oldRate,
      taxMode: it.gst_rate != null ? normalizeTaxMode(it.tax_mode) : inclusive ? 'inclusive' : 'exclusive',
    }
  }))
  const [query, setQuery] = useState('')
  const [customOpen, setCustomOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const patch = (key: string, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)))
  const onQuote = (p: Product) => lines.some((l) => l.productId === String(p.id) && l.source === 'catalogue')

  /** Catalogue: active items, searched by name, HUID, barcode or design number. */
  const catalogue = useMemo(() => {
    const q = query.trim().toLowerCase()
    return products.filter((p) => p.isActive !== false && p.category !== 'Unregistered')
      .filter((p) => !q || [p.name, p.huid, p.barcode, p.designNumber, p.category].some((v) => String(v || '').toLowerCase().includes(q)))
      .slice(0, 60)
  }, [products, query])

  const priceOf = (p: Product) => {
    const priced = priceProduct(p, rates)
    if (!priced) return { price: Number(p.offerPrice || p.price) || 0, jewellery: null as JewellerySnapshot | null, error: '' }
    return priced.ok ? { price: priced.snapshot.unit_price, jewellery: priced.snapshot, error: '' } : { price: 0, jewellery: null, error: priced.error }
  }

  const toggleProduct = (p: Product) => {
    if (onQuote(p)) { setLines((ls) => ls.filter((l) => !(l.productId === String(p.id) && l.source === 'catalogue'))); return }
    const pr = priceOf(p)
    if (pr.error) { setError(`${p.name}: ${pr.error}`); return }
    const tax = productTax(p, shop)
    setError('')
    setLines((ls) => [...ls, {
      key: newKey(), productId: String(p.id), name: p.name, qty: 1, rate: String(pr.price), unit: p.unitLabel || 'pcs',
      imageUrl: p.imageUrl || p.image || null, source: 'catalogue', category: p.category || null, note: null,
      jewellery: pr.jewellery, gstRate: tax.rate, taxMode: tax.mode,
    }])
  }

  const subtotal = lines.reduce((s, l) => s + l.qty * (Number(l.rate) || 0), 0)
  const discountAmount = Math.min(subtotal, discountType === 'percent' ? (subtotal * (Number(discountValue) || 0)) / 100 : Number(discountValue) || 0)
  const bill = calcLineTaxBill(lines.map((l) => ({ amount: l.qty * (Number(l.rate) || 0), rate: l.gstRate, mode: l.taxMode })), discountAmount)
  const grandTotal = Math.round((bill.net + bill.addedGst) * 100) / 100

  const save = async () => {
    setError('')
    if (!name.trim() && !phone.trim()) { setError('Enter the customer name or mobile number.'); return }
    const digits = phone.replace(/\D/g, '')
    if (digits && digits.length < 10) { setError('The mobile number must have 10 digits (or leave it empty).'); return }
    if (!lines.length) { setError('Add at least one item.'); return }
    const bad = lines.find((l) => !l.name.trim() || !(l.qty > 0) || !(Number(l.rate) >= 0) || l.rate === '')
    if (bad) { setError(`Check "${bad.name || 'the empty line'}": it needs a name, a quantity and a rate.`); return }
    setSaving(true)
    try {
      const items = lines.map((l, i) => {
        const g = bill.lines[i]
        const rate = Math.round((Number(l.rate) || 0) * 100) / 100
        return buildStructuredOrderItem({
          productId: l.productId, name: l.name.trim(), quantity: l.qty, unit: l.unit || 'pcs', unitType: 'unit', baseQuantity: 1,
          basePrice: rate, imageUrl: l.imageUrl, source: l.source, category: l.category, note: l.note,
          jewellery: l.jewellery ? { ...l.jewellery, unit_price: rate } : null,
          gst: { rate: g.rate, mode: g.mode, taxable: g.taxable, amount: g.gst },
        }) as unknown as Record<string, unknown>
      })
      const input = {
        customerName: name.trim(), phone: normalizePhone(phone) || phone.trim(), items,
        subtotal: Math.round(subtotal * 100) / 100, discount: bill.discount, gst: bill.gst, total: grandTotal,
        validUntil: validUntil || null, notes: notes.trim(),
      }
      if (initial) {
        await quotationService.update(initial.id, input)
        void auditService.log({ action: 'record_edited', entityType: 'quotations', entityId: initial.quotationNumber, newValue: { total: grandTotal, items: items.length } })
        onSaved({ ...initial, ...input }, false)
      } else {
        const q = await quotationService.create(input)
        onSaved(q, true)
      }
    } catch (err) {
      setError(getErrorMessage(err, 'The quotation could not be saved'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={isEdit ? 'Edit quotation' : 'New quotation'}>
        <div className="flex h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:h-[min(90dvh,900px)] sm:rounded-2xl">
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 bg-gradient-to-r from-[#FBF3DE] to-white px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <h3 className="text-base font-black leading-tight text-black">
                <span className="mr-2 text-[10px] font-black uppercase tracking-[0.2em] text-[#8A6A1E]">Quotation</span>
                {isEdit ? `Edit ${initial?.quotationNumber}` : 'New'}
              </h3>
              <p className="truncate text-[11px] font-semibold text-black/65">A price offer at today's metal rate, not a bill: no stock is taken. Valid {QUOTATION_VALID_DAYS} days unless changed.</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-black/15 bg-white text-black hover:bg-black/5 cursor-pointer"><X className="h-4 w-4" /></button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p>}

            {/* Customer + validity */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div><label className={label}>Customer</label><input className={box} value={name} placeholder="Customer name" onChange={(e) => setName(e.target.value)} /></div>
              <div><label className={label}>Mobile</label><input className={box} inputMode="tel" value={phone} placeholder="10-digit mobile (optional)" onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s]/g, '').slice(0, 15))} /></div>
              <div><label className={label}>Valid until</label><input type="date" className={box} value={validUntil} min={isEdit ? undefined : today} onChange={(e) => setValidUntil(e.target.value)} /></div>
            </div>

            {/* Items */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-black text-black">Items <span className="text-black/50">({lines.length})</span></h4>
                <p className="text-[11px] font-semibold text-black/65">Tick catalogue items (priced at today's rate) or add a custom jewellery item. GST is per item; change it here if needed.</p>
              </div>
              <button type="button" onClick={() => setCustomOpen(true)} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border-2 border-[#A88426] bg-white px-3 text-[10px] font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426] hover:text-white cursor-pointer"><Plus className="h-3.5 w-3.5" /> Custom item</button>
            </div>

            {/* Catalogue picker */}
            <div className="mt-2 overflow-hidden rounded-xl border border-black/10">
              <div className="relative border-b border-black/10 bg-[#F9FAFB] p-2">
                <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-black/45" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search item, HUID, barcode, design no…" className={`${box} h-9 pl-9`} />
              </div>
              <div className="max-h-56 divide-y divide-black/5 overflow-y-auto">
                {catalogue.length === 0 && <p className="p-4 text-center text-xs font-semibold text-black/50">{products.length ? 'No items match.' : 'Loading items…'}</p>}
                {catalogue.map((p) => {
                  const picked = onQuote(p)
                  const pr = priceOf(p)
                  return (
                    <button key={p.id} type="button" onClick={() => toggleProduct(p)} className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors cursor-pointer ${picked ? 'bg-[#FBF3DE]' : 'hover:bg-black/[0.02]'}`}>
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${picked ? 'border-[#A88426] bg-[#A88426] text-white' : 'border-black/25 bg-white'}`}>{picked && <Check className="h-3.5 w-3.5" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-black text-black">{p.name}</span>
                        <span className="block truncate text-[10px] font-semibold text-[#8A6A1E]">{jewelleryDetail(pr.jewellery) || p.category}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block font-mono text-xs font-black text-black">{pr.error ? '—' : formatCurrency(pr.price)}</span>
                        <span className={`block text-[10px] font-semibold ${pr.error ? 'text-red-600' : 'text-black/45'}`}>{pr.error ? 'No rate today' : `${Number(p.stockQuantity ?? p.stock) || 0} in stock`}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Lines on the quotation */}
            {lines.length > 0 && (
              <div className="mt-3 overflow-x-auto rounded-xl border border-black/10">
                <table className="w-full min-w-[720px] table-fixed text-left text-xs">
                  <thead>
                    <tr className="bg-[#F9FAFB] text-[10px] font-black uppercase tracking-wider text-black">
                      <th className="w-[36%] px-3 py-2.5">Item</th>
                      <th className="w-[14%] px-2 py-2.5 text-center">Qty</th>
                      <th className="w-[15%] px-2 py-2.5 text-right">Rate ₹</th>
                      <th className="w-[13%] px-2 py-2.5 text-center">GST</th>
                      <th className="w-[15%] px-2 py-2.5 text-right">Amount</th>
                      <th className="w-[7%] px-2 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5">
                    {lines.map((l) => (
                      <tr key={l.key} className="align-top">
                        <td className="px-3 py-2">
                          <input className={cell} value={l.name} placeholder="Item name" aria-label="Item name" onChange={(e) => patch(l.key, { name: e.target.value })} />
                          {l.jewellery && <p className="mt-1 truncate text-[10px] font-semibold text-[#8A6A1E]">{jewelleryDetail(l.jewellery)}</p>}
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex h-9 items-center justify-center overflow-hidden rounded-md border border-black/15">
                            <button type="button" aria-label="Less" onClick={() => patch(l.key, { qty: Math.max(1, l.qty - 1) })} className="flex h-full w-8 items-center justify-center hover:bg-black/5 cursor-pointer"><Minus className="h-3 w-3" /></button>
                            <span className="w-8 text-center text-xs font-black">{l.qty}</span>
                            <button type="button" aria-label="More" onClick={() => patch(l.key, { qty: l.qty + 1 })} className="flex h-full w-8 items-center justify-center hover:bg-black/5 cursor-pointer"><Plus className="h-3 w-3" /></button>
                          </div>
                        </td>
                        <td className="px-2 py-2"><input className={`${cell} text-right`} type="number" min="0" step="0.01" inputMode="decimal" value={l.rate} aria-label={`Rate of ${l.name}`} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => patch(l.key, { rate: e.target.value })} /></td>
                        <td className="px-2 py-2"><LineGstControl idPrefix={`qe-${l.key}`} rate={l.gstRate} mode={l.taxMode} onChange={(g) => patch(l.key, { gstRate: g.rate, taxMode: g.mode })} /></td>
                        <td className="px-2 py-2"><span className="flex h-9 items-center justify-end font-mono text-xs font-black text-black">{formatCurrency(l.qty * (Number(l.rate) || 0))}</span></td>
                        <td className="px-2 py-2 text-right"><button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Remove ${l.name}`} title="Remove" className="ml-auto flex h-9 w-8 items-center justify-center rounded-md text-[#DC2626] hover:bg-red-50 cursor-pointer"><Trash2 className="h-4 w-4" /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Discount, notes + GST and totals */}
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
              <div className="space-y-3">
                <div className="w-full sm:w-[220px]">
                  <label className={label}>Discount</label>
                  <div className="flex gap-1.5">
                    <select className={`${box} h-9 w-16 cursor-pointer px-2`} value={discountType} onChange={(e) => setDiscountType(e.target.value as 'flat' | 'percent')} aria-label="Discount type">
                      <option value="flat">₹</option>
                      <option value="percent">%</option>
                    </select>
                    <input className={`${box} h-9 text-right`} type="number" min="0" step="any" value={discountValue} placeholder="0" aria-label="Discount" onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setDiscountValue(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className={label}>Notes (optional)</label>
                  <textarea className={`${box} h-16 resize-y py-2`} value={notes} maxLength={2000} placeholder="Making time, design notes, anything the customer should know" onChange={(e) => setNotes(e.target.value)} />
                </div>
              </div>
              <div className="h-fit space-y-2 rounded-xl border border-black/10 bg-white p-3 text-xs">
                <div className="flex justify-between"><span className="font-semibold text-black/75">Subtotal ({lines.length} item{lines.length === 1 ? '' : 's'})</span><span className="font-mono font-bold">{formatCurrency(subtotal)}</span></div>
                {bill.discount > 0 && <div className="flex justify-between"><span className="font-semibold text-black/75">Discount</span><span className="font-mono font-bold">− {formatCurrency(bill.discount)}</span></div>}
                <GstSummary breakdown={bill.breakdown} />
              </div>
            </div>
          </div>

          {/* Footer: always visible */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/10 bg-[#FBF3DE]/60 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-black/65">Total</p>
              <p className="font-mono text-lg font-black leading-tight text-[#8A6A1E]">{formatCurrency(grandTotal)}</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-lg border border-black/15 bg-white px-4 text-xs font-black uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer">Cancel</button>
              <button type="button" onClick={() => void save()} disabled={saving} className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-lg border-2 border-[#A88426] bg-[#A88426] px-4 text-xs font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:opacity-60 cursor-pointer">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                {isEdit ? 'Save changes' : 'Create quotation'}
              </button>
            </div>
          </div>
        </div>
      </div>
      {customOpen && (
        <AddUnregisteredItemModal
          isOpen={customOpen}
          onClose={() => setCustomOpen(false)}
          onSubmit={async (input) => {
            const tax = shop
            setLines((ls) => [...ls, {
              key: newKey(), productId: null, name: input.name, qty: Math.max(1, Math.round(input.quantity || 1)), rate: String(input.price),
              unit: input.unit || 'pcs', imageUrl: null, source: 'manual', category: 'Unregistered', note: input.note || null,
              jewellery: input.jewellery || null, gstRate: tax.rate, taxMode: tax.mode,
            }])
          }}
        />
      )}
    </ModalPortal>
  )
}
