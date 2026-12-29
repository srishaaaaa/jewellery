import { looseStoneService, type MaterialCategory } from '../services/stoneRateService'
import { Fragment, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, BadgeCheck, Check, ChevronDown, Edit2, FileText, Package, Search, IndianRupee, PackagePlus, Plus, RefreshCw, Trash2, Truck, Users, X } from 'lucide-react'
import { getErrorMessage } from '../lib/errorMessage'
import { formatCurrency, formatPaymentMode } from '../lib/retail'
import { csvDate, csvPhone, downloadCsv } from '../lib/csv'
import { formatWeight, GOLD_PURITIES, metalLabel, normalizeMetalType } from '../lib/jewellery'
import { ModalPortal } from '../components/ModalPortal'
import { useAdminAuthStore, useProductStore, useSettingsStore } from '../store/store'
import { BRAND_EN } from '../lib/brand'
import { PaymentModePicker } from '../components/PaymentModePicker'
import { splitError, splitSummary, type PaymentMode, type SplitAmounts } from '../lib/paymentModes'
import { EyeIcon, WhatsAppIcon, actionBtn } from '../components/ActionIcons'
import { filterInput, filterLabel, inRange, periodRange, type PeriodPreset } from '../components/filters/filterStyles'
import { FilterCard, FilterField, PeriodBar } from '../components/filters/PageFilters'
import { RowActions } from '../components/RowActions'
import { toWhatsAppUrl } from '../lib/phone'
import { sharePurchaseWhatsApp } from '../lib/purchaseDocs'
import { auditService } from '../services/auditService'
import {
  purchaseService, supplierService,
  type Purchase, type Supplier, type SupplierInput, type SupplierPayment,
} from '../services/purchaseService'
import { useCustomMetals } from '../lib/customMetals'

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">{label}</span>{children}</label> }
const inputClass = 'w-full bg-white border border-black/10 focus:border-[var(--accent)] rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-normal shadow-sm'
const cellInput = 'w-full h-[38px] rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37] disabled:bg-black/[0.03] placeholder:text-black/35 placeholder:font-normal'
const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}
const today = () => new Date().toISOString().slice(0, 10)

type LineForm = { productId: string; description: string; metalType: string; purity: string; gross: string; stone: string; rate: string; making: string; other: string; stones: string; qty: string; amount: string }
const emptyLine = (): LineForm => ({ productId: '', description: '', metalType: 'gold', purity: '22K', gross: '', stone: '', rate: '', making: '', other: '', stones: '', qty: '1', amount: '' })
const n = (v: string) => Math.max(0, Number(v) || 0)
/** Purchase lines of loose stones are entered in carats and go into Loose Stones, never metal stock. */
const STONE_MATERIALS: Record<string, MaterialCategory> = { diamond: 'diamond', gemstone: 'gemstone', pearl: 'pearl', traditional: 'traditional' }
const isStoneLine = (l: { metalType: string }) => l.metalType in STONE_MATERIALS
/** Same rule as the database: weighed metal = net × rate + making + other, else the amount typed. */
const lineNet = (l: LineForm) => Math.max(0, Math.round((n(l.gross) - n(l.stone)) * 1000) / 1000)
const lineAmount = (l: LineForm) => (lineNet(l) > 0 && n(l.rate) > 0
  ? Math.round((lineNet(l) * n(l.rate) + n(l.making) + n(l.other)) * 100) / 100
  : Math.round(n(l.amount) * 100) / 100)

const emptySupplier: SupplierInput = { code: '', name: '', phone: '', gstin: '', address: '', notes: '' }

/** A numbered section of the purchase form. */
function Step({ num, title, hint, children }: { num: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-xs sm:p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#A88426]/15 text-xs font-black text-[#8A6A1E]">{num}</span>
        <div className="min-w-0">
          <h4 className="text-[15px] font-black text-[#000000]">{title}</h4>
          {hint && <p className="mt-0.5 text-xs text-black/55">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}
/** Next free code in the V-001, V-002 … series */
const nextSupplierCode = (list: Supplier[]) => {
  const n = Math.max(0, ...list.map((s) => Number(/^V-(\d+)$/i.exec(s.code)?.[1])).filter(Number.isFinite))
  return `V-${String(n + 1).padStart(3, '0')}`
}
const sumRow = (k: string, v: string, tone = 'text-[#000000]') => <div className="flex items-baseline justify-between gap-3"><dt className="text-black/60">{k}</dt><dd className={`font-black tabular-nums ${tone}`}>{v}</dd></div>

export default function Purchases() {
  const customMetals = useCustomMetals()
  const products = useProductStore((s) => s.products)
  const [tab, setTab] = useState<'purchases' | 'suppliers'>('purchases')
  const [billView, setBillView] = useState<'bills' | 'vendors'>('bills')
  const [vendorQ, setVendorQ] = useState('')
  const [owedOnly, setOwedOnly] = useState(false)
  const [period, setPeriod] = useState<PeriodPreset>('all')
  const [periodFrom, setPeriodFrom] = useState('')
  const [periodTo, setPeriodTo] = useState('')
  const [payFilter, setPayFilter] = useState<'all' | 'owed' | 'paid'>('all')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [sort, setSort] = useState<'newest' | 'oldest' | 'balance' | 'amount'>('newest')
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'inactive'>('all')
  const [searchDraft, setSearchDraft] = useState('')
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modalError, setModalError] = useState('')
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [s, p] = await Promise.all([supplierService.list(), purchaseService.list()])
      setSuppliers(s)
      setPurchases(p)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load purchases'))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const supplierById = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers])
  const owedBySupplier = useMemo(() => {
    const m = new Map<string, { total: number; due: number; count: number }>()
    for (const p of purchases) {
      const cur = m.get(p.supplierId) || { total: 0, due: 0, count: 0 }
      m.set(p.supplierId, { total: cur.total + p.totalAmount, due: cur.due + p.due, count: cur.count + 1 })
    }
    return m
  }, [purchases])

  const q = search.trim().toLowerCase()
  const matches = (...vals: Array<string | null | undefined>) => !q || vals.some((v) => String(v || '').toLowerCase().includes(q))
  const range = periodRange(period, periodFrom, periodTo)
  const visiblePurchases = purchases.filter((p) =>
    matches(p.purchaseNumber, p.supplierInvoiceNo, supplierById.get(p.supplierId)?.name, ...p.items.map((i) => i.description))
    && inRange(p.purchaseDate, range.from, range.to)
    && (payFilter === 'all' || (payFilter === 'owed' ? p.due > 0 : p.due <= 0))
    && (!supplierFilter || p.supplierId === supplierFilter))
  const visibleSuppliers = suppliers.filter((s) => matches(s.name, s.code, s.phone, s.gstin) && (activeFilter === 'all' || (activeFilter === 'active') === s.isActive))

  // ── Supplier form ──────────────────────────────────────────────────────────
  const [supplierEdit, setSupplierEdit] = useState<{ id?: string; form: SupplierInput } | null>(null)
  const submitSupplier = async (event: FormEvent) => {
    event.preventDefault()
    if (!supplierEdit) return
    if (!supplierEdit.form.name.trim()) { setModalError('Enter the supplier name.'); return }
    if (supplierEdit.form.gstin.trim() && !/^[0-9]{2}[A-Z0-9]{13}$/i.test(supplierEdit.form.gstin.trim())) { setModalError('GSTIN must be 15 characters, starting with the 2-digit state code.'); return }
    setSaving(true)
    setModalError('')
    try {
      const saved = await supplierService.save({ ...supplierEdit.form, code: supplierEdit.form.code.trim() || nextSupplierCode(suppliers) }, supplierEdit.id)
      setSuppliers((rows) => (supplierEdit.id ? rows.map((r) => (r.id === saved.id ? saved : r)) : [...rows, saved]).sort((a, b) => a.name.localeCompare(b.name)))
      void auditService.log({ action: supplierEdit.id ? 'supplier_updated' : 'supplier_created', entityType: 'supplier', entityId: saved.name })
      setSupplierEdit(null)
      setNotice(`Supplier ${saved.name} saved.`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to save the supplier'))
    } finally {
      setSaving(false)
    }
  }
  const toggleSupplier = async (s: Supplier) => {
    try {
      await supplierService.setActive(s.id, !s.isActive)
      setSuppliers((rows) => rows.map((r) => (r.id === s.id ? { ...r, isActive: !s.isActive } : r)))
    } catch (err) { setError(getErrorMessage(err, 'Unable to update the supplier')) }
  }

  // ── New purchase ───────────────────────────────────────────────────────────
  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [pForm, setPForm] = useState({ supplierId: '', invoiceNo: '', date: today(), dueDate: '', paid: '', method: 'bank', reference: '', notes: '', gstRate: '' })
  const [pSplit, setPSplit] = useState<SplitAmounts>({})
  const [lines, setLines] = useState<LineForm[]>([emptyLine()])
  const purchaseTaxable = Math.round(lines.reduce((s, l) => s + lineAmount(l), 0) * 100) / 100
  const purchaseGstRate = Math.min(100, Math.max(0, Number(pForm.gstRate) || 0))
  const purchaseGst = Math.round(purchaseTaxable * purchaseGstRate) / 100
  const purchaseTotal = Math.round((purchaseTaxable + purchaseGst) * 100) / 100
  const setLine = (idx: number, patch: Partial<LineForm>) => setLines((cur) => cur.map((l, i) => (i === idx ? { ...l, ...patch } : l)))
  const pickProduct = (idx: number, productId: string) => {
    const p = products.find((x) => String(x.id) === productId)
    setLine(idx, p ? {
      productId, description: p.name, metalType: p.metalType || 'other', purity: p.purity || '',
      gross: p.grossWeight ? String(p.grossWeight) : '', stone: p.stoneWeight ? String(p.stoneWeight) : '',
    } : { productId: '' })
  }
  const openPurchase = () => {
    setPForm({ supplierId: suppliers.find((s) => s.isActive)?.id || '', invoiceNo: '', date: today(), dueDate: '', paid: '', method: 'bank', reference: '', notes: '', gstRate: '' })
    setPSplit({})
    setLines([emptyLine()])
    setModalError('')
    setPurchaseOpen(true)
  }
  const submitPurchase = async (event: FormEvent) => {
    event.preventDefault()
    if (!pForm.supplierId) { setModalError('Choose the supplier (add one under Suppliers first).'); return }
    for (const [i, l] of lines.entries()) {
      if (!l.description.trim() && !l.productId) { setModalError(`Line ${i + 1}: enter a description or pick a catalogue item.`); return }
      if (n(l.stone) > n(l.gross) && n(l.gross) > 0) { setModalError(`Line ${i + 1}: stone weight is more than the gross weight.`); return }
      if (!(n(l.qty) > 0)) { setModalError(`Line ${i + 1}: quantity must be more than zero.`); return }
      if (lineAmount(l) <= 0) { setModalError(`Line ${i + 1}: enter the weight and rate, or the amount.`); return }
    }
    const paid = n(pForm.paid)
    if (paid > purchaseTotal) { setModalError(`Amount paid is more than the total (${formatCurrency(purchaseTotal)}).`); return }
    if (paid > 0) { const se = splitError(pForm.method as PaymentMode, pSplit, paid); if (se) { setModalError(se); return } }
    const purchaseNotes = paid > 0 && pForm.method === 'mixed' ? [pForm.notes.trim(), `Split: ${splitSummary(pSplit)}`].filter(Boolean).join(' • ') : pForm.notes.trim()
    setSaving(true)
    setModalError('')
    try {
      const created = await purchaseService.create({
        supplierId: pForm.supplierId, supplierInvoiceNo: pForm.invoiceNo.trim(), purchaseDate: pForm.date || today(),
        items: lines.map((l) => ({
          product_id: l.productId || null, description: l.description.trim(), metal_type: l.metalType, purity: l.metalType === 'gold' ? l.purity : l.purity.trim(),
          gross_weight: n(l.gross), stone_weight: n(l.stone), rate: n(l.rate), making_cost: n(l.making), other_cost: n(l.other),
          stone_details: l.stones.trim(), quantity: n(l.qty), amount: lineAmount(l),
        })),
        amountPaid: paid, paymentMethod: pForm.method, reference: pForm.reference.trim(), notes: purchaseNotes, gstRate: purchaseGstRate,
      })
      let saved = created
      // Loose stones bought on this bill go into Loose Stones stock (one lot per line)
      const stoneLines = lines.map((l, i) => ({ l, i })).filter(({ l }) => isStoneLine(l))
      let stoneNote = ''
      if (stoneLines.length) {
        const supplierName = supplierById.get(created.supplierId)?.name || ''
        const results = await Promise.allSettled(stoneLines.map(({ l, i }) => looseStoneService.create({
          stoneCode: `${created.purchaseNumber}-${i + 1}`, category: STONE_MATERIALS[l.metalType], name: l.description.trim() || (l.metalType === 'diamond' ? 'Diamond' : 'Stone'),
          variety: '', originType: l.metalType === 'diamond' ? 'natural' : '', specs: l.purity.trim() ? { quality: l.purity.trim() } : {}, isLot: n(l.qty) > 1,
          quantity: Math.round(n(l.qty)) || 1, carat: n(l.gross), costPrice: lineAmount(l), sellingPrice: 0, supplier: supplierName,
          purchaseDate: pForm.date || today(), lab: '', certificateNo: '', notes: [l.stones.trim(), `Purchase ${created.purchaseNumber}`].filter(Boolean).join(' · '),
        })))
        const failed = results.filter((r) => r.status === 'rejected').length
        stoneNote = failed ? ` ${failed} stone line${failed > 1 ? 's' : ''} could not be added to Loose Stones (run the database update, then add them in Inventory → Loose Stones).` : ` ${stoneLines.length} stone lot${stoneLines.length > 1 ? 's' : ''} added to Loose Stones.`
      }
      if (pForm.dueDate && created.due > 0) {
        try { saved = await purchaseService.setDueDate(created.id, pForm.dueDate) } catch (err) { setError(getErrorMessage(err, 'Purchase saved, but the due date could not be saved')) }
      }
      void auditService.log({ action: 'purchase_recorded', entityType: 'purchase', entityId: created.purchaseNumber, newValue: { supplier: supplierById.get(created.supplierId)?.name, total: created.totalAmount, paid: created.amountPaid } })
      setPurchases((rows) => [saved, ...rows])
      setPurchaseOpen(false)
      const restocked = created.items.filter((i) => i.product_id).length
      setNotice(`${created.purchaseNumber} recorded for ${formatCurrency(created.totalAmount)}${created.due > 0 ? `, ${formatCurrency(created.due)} still owed` : ''}.${restocked ? ` Stock added to ${restocked} catalogue item${restocked > 1 ? 's' : ''}.` : ''}${stoneNote}`)
      if (restocked) void useProductStore.getState().fetchProducts()
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to record the purchase'))
    } finally {
      setSaving(false)
    }
  }

  // ── Detail + pay ───────────────────────────────────────────────────────────
  const [detail, setDetail] = useState<Purchase | null>(null)
  const [detailPayments, setDetailPayments] = useState<SupplierPayment[]>([])
  const isAdmin = useAdminAuthStore((s) => s.role) === 'admin'
  const deletePurchase = async (p: Purchase) => {
    if (!window.confirm(`Delete purchase ${p.purchaseNumber} (${formatCurrency(p.totalAmount)})?\n\nStock it added to catalogue items is taken back and its supplier payments are removed. Loose stones it added stay in Loose Stones. This cannot be undone.`)) return
    try {
      await purchaseService.remove(p.id)
      void auditService.log({ action: 'purchase_deleted', entityType: 'purchase', entityId: p.purchaseNumber, oldValue: { total: p.totalAmount, paid: p.amountPaid } })
      setPurchases((rows) => rows.filter((r) => r.id !== p.id))
      if (detail?.id === p.id) setDetail(null)
      setNotice(`${p.purchaseNumber} deleted.`)
      if (p.items.some((i) => i.product_id)) void useProductStore.getState().fetchProducts()
    } catch (err) { setError(getErrorMessage(err, 'Unable to delete the purchase')) }
  }
  const deletePayment = async (paymentId: string, amount: number) => {
    if (!window.confirm(`Delete this payment of ${formatCurrency(amount)}? The amount owed goes back up.`)) return
    try {
      const updated = await purchaseService.removePayment(paymentId)
      setDetailPayments((rows) => rows.filter((r) => r.id !== paymentId))
      if (updated) { setPurchases((rows) => rows.map((r) => (r.id === updated.id ? updated : r))); setDetail((d) => (d && d.id === updated.id ? updated : d)) }
      void auditService.log({ action: 'supplier_payment_deleted', entityType: 'purchase', entityId: updated?.purchaseNumber || paymentId, oldValue: { amount } })
    } catch (err) { setModalError(getErrorMessage(err, 'Unable to delete the payment')) }
  }
  const deleteSupplier = async (s: Supplier) => {
    if (!window.confirm(`Delete supplier ${s.name}? Only a supplier with no purchases can be deleted.`)) return
    try {
      await supplierService.remove(s.id)
      setSuppliers((rows) => rows.filter((r) => r.id !== s.id))
      setNotice(`${s.name} deleted.`)
    } catch (err) { setError(getErrorMessage(err, 'Unable to delete the supplier')) }
  }
  const [payForm, setPayForm] = useState({ amount: '', method: 'bank', reference: '' })
  const [payMode, setPayMode] = useState<PaymentMode>('bank')
  const [paySplit, setPaySplit] = useState<SplitAmounts>({})
  const shopName = useSettingsStore(s => s.settings?.name) || BRAND_EN
  const openDetail = async (p: Purchase) => {
    setDetail(p)
    setDetailPayments([])
    setPayForm({ amount: p.due > 0 ? String(p.due) : '', method: 'bank', reference: '' })
    setPayMode('bank'); setPaySplit({})
    setModalError('')
    try { setDetailPayments(await purchaseService.payments(p.id)) } catch (err) { setModalError(getErrorMessage(err, 'Unable to load payments')) }
  }
  const submitPay = async (event: FormEvent) => {
    event.preventDefault()
    if (!detail) return
    const amount = n(payForm.amount)
    if (!(amount > 0)) { setModalError('Enter the amount paid.'); return }
    if (amount > detail.due + 0.009) { setModalError(`Only ${formatCurrency(detail.due)} is still owed.`); return }
    setSaving(true)
    setModalError('')
    try {
      const mixError = splitError(payMode, paySplit, amount)
      if (mixError) { setModalError(mixError); setSaving(false); return }
      const updated = await purchaseService.pay(detail.id, amount, payMode, payForm.reference.trim(), payMode === 'mixed' ? `Split: ${splitSummary(paySplit)}` : '')
      void auditService.log({ action: 'supplier_paid', entityType: 'purchase', entityId: updated.purchaseNumber, newValue: { amount, method: payMode } })
      setPurchases((rows) => rows.map((r) => (r.id === updated.id ? updated : r)))
      setDetail(updated)
      setDetailPayments(await purchaseService.payments(updated.id))
      setPayForm({ amount: updated.due > 0 ? String(updated.due) : '', method: payForm.method, reference: '' })
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to record the payment'))
    } finally {
      setSaving(false)
    }
  }

  const exportCsv = () => {
    const d = today()
    if (tab === 'purchases') downloadCsv(`purchases_${d}.csv`, [['No', 'Date', 'Supplier', 'Supplier Invoice', 'Items', 'Net Weight (g)', 'Total (INR)', 'Paid (INR)', 'Owed (INR)', 'By'],
      ...visiblePurchases.map((p) => [p.purchaseNumber, csvDate(p.purchaseDate), supplierById.get(p.supplierId)?.name || '', p.supplierInvoiceNo, p.items.map((i) => i.description).join('; '),
        p.items.reduce((s, i) => s + i.net_weight * i.quantity, 0).toFixed(3), p.totalAmount.toFixed(2), p.amountPaid.toFixed(2), p.due.toFixed(2), p.createdBy])])
    else downloadCsv(`suppliers_${d}.csv`, [['Code', 'Supplier', 'Phone', 'GSTIN', 'Address', 'Purchases', 'Total (INR)', 'Owed (INR)', 'Active'],
      ...visibleSuppliers.map((s) => { const o = owedBySupplier.get(s.id); return [s.code, s.name, csvPhone(s.phone), s.gstin, s.address, o?.count || 0, (o?.total || 0).toFixed(2), (o?.due || 0).toFixed(2), s.isActive ? 'Yes' : 'No'] })])
  }

  const hasFilter = Boolean(search || supplierFilter || payFilter !== 'all' || range.from || range.to)
  const clearFilters = () => { setSearch(''); setSearchDraft(''); setSupplierFilter(''); setPayFilter('all'); setPeriod('all'); setPeriodFrom(''); setPeriodTo('') }
  const bills = [...visiblePurchases].sort((a, b) => sort === 'oldest' ? a.purchaseDate.localeCompare(b.purchaseDate)
    : sort === 'balance' ? b.due - a.due : sort === 'amount' ? b.totalAmount - a.totalAmount : b.purchaseDate.localeCompare(a.purchaseDate))
  const billSum = bills.reduce((a, p) => ({ bought: a.bought + p.totalAmount, paid: a.paid + p.amountPaid, left: a.left + p.due }), { bought: 0, paid: 0, left: 0 })
  const goldNet = bills.reduce((a, p) => a + p.items.reduce((s, i) => s + (normalizeMetalType(i.metal_type) === 'gold' ? i.net_weight * i.quantity : 0), 0), 0)
  /** Net weight bought per metal / purity on one bill (stones show as pieces). */
  const metalChips = (p: Purchase) => {
    const m = new Map<string, { w: number; pcs: number }>()
    for (const i of p.items) {
      const t = normalizeMetalType(i.metal_type)
      const label = t ? metalLabel(t, i.purity) : (i.metal_type ? i.metal_type.charAt(0).toUpperCase() + i.metal_type.slice(1) : 'Other')
      const cur = m.get(label) || { w: 0, pcs: 0 }
      m.set(label, { w: cur.w + (t ? i.net_weight * i.quantity : 0), pcs: cur.pcs + i.quantity })
    }
    return [...m]
  }
  const seg = (active: boolean) => `flex-1 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap transition-all cursor-pointer ${active ? 'bg-white font-black text-[#111111] shadow-xs' : 'font-bold text-black/55 hover:text-black'}`
  const statCard = (label: string, value: string, hint: string, Icon: typeof FileText, tone: string) => (
    <div className="bg-white border border-black/10 rounded-2xl px-4 py-4 shadow-sm flex justify-between items-center gap-3 min-w-0">
      <div className="min-w-0">
        <p className="truncate text-[10px] font-black uppercase tracking-wider text-[#A88426]">{label}</p>
        <p className="mt-1.5 truncate text-xl font-black text-black">{value}</p>
        <p className="mt-0.5 truncate text-[10px] font-semibold text-black/60">{hint}</p>
      </div>
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-black/5 ${tone}`}><Icon className="h-5 w-5" /></span>
    </div>
  )

  return <div className="space-y-5">
    {/* Header */}
    <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0 xl:shrink-0">
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">{tab === 'purchases' ? 'Purchase Bills' : 'Suppliers'}</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">{tab === 'suppliers' ? 'Bullion dealers, manufacturers and stone suppliers you buy from.' : billView === 'vendors' ? 'What you bought from each supplier, and what you still owe.' : 'Every supplier bill is one line: open it to see the gold, silver and stones bought, and the payments.'}</p>
        </div>
      </div>
      <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
        <button onClick={() => void load()} className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer" title="Refresh"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
        <button onClick={() => openPurchase()} className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-[#A88426] px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:bg-[#8A6A1E] hover:border-[#8A6A1E] active:scale-95 disabled:opacity-50 cursor-pointer">
          <Plus size={14} /> New Purchase
        </button>
      </div>
    </div>

    <div className="flex flex-col items-start gap-3">
    <div className="inline-flex w-fit items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
      {([['bills', 'Bills', FileText], ['vendors', 'By vendor', Truck], ['suppliers', 'Suppliers', Users]] as const).map(([key, label, Icon]) => {
        const active = key === 'suppliers' ? tab === 'suppliers' : tab === 'purchases' && billView === key
        return (
          <button key={key} type="button" onClick={() => { if (key === 'suppliers') { setTab('suppliers'); setSearch(''); setSearchDraft('') } else { if (tab !== 'purchases') { setTab('purchases'); setSearch(''); setSearchDraft('') } setBillView(key) } setNotice(''); setModalError(''); setSupplierEdit(null) }}
            className={`${seg(active)} flex items-center gap-1.5 px-4`}><Icon size={14} /> {label}</button>
        )
      })}
    </div>
      {tab === 'purchases' && billView === 'bills' && (
        <PeriodBar preset={period} from={range.from} to={range.to}
          onPreset={(p) => setPeriod(p)}
          onFrom={(v) => { setPeriodFrom(v); setPeriodTo(range.to); setPeriod('custom') }}
          onTo={(v) => { setPeriodTo(v); setPeriodFrom(range.from); setPeriod('custom') }}
          onExport={exportCsv} exportDisabled={bills.length === 0} fill />
      )}
    </div>

    {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}
    {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</div>}

    {tab === 'purchases' && billView === 'vendors' && (() => {
      const vq = vendorQ.trim().toLowerCase()
      const all = suppliers.map((s) => {
        const ps = purchases.filter((p) => p.supplierId === s.id)
        const unpaid = ps.filter((p) => p.due > 0).sort((a, b) => a.purchaseDate.localeCompare(b.purchaseDate))
        return {
          s, bills: ps.length, unpaid,
          bought: ps.reduce((a, p) => a + p.totalAmount, 0),
          paid: ps.reduce((a, p) => a + p.amountPaid, 0),
          left: ps.reduce((a, p) => a + p.due, 0),
          last: ps.reduce((a, p) => (p.purchaseDate > a ? p.purchaseDate : a), ''),
        }
      }).filter((r) => r.bills > 0)
      const rows = all.filter((r) => (!vq || [r.s.name, r.s.code, r.s.phone].some((v) => v.toLowerCase().includes(vq))) && (!owedOnly || r.left > 0))
        .sort((a, b) => b.left - a.left || a.s.name.localeCompare(b.s.name))
      const tot = rows.reduce((a, r) => ({ bought: a.bought + r.bought, paid: a.paid + r.paid, left: a.left + r.left }), { bought: 0, paid: 0, left: 0 })
      return <>
        <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
          {statCard('Suppliers', String(rows.length), vq || owedOnly ? 'Matching the filters' : 'With at least one bill', Truck, 'bg-black/5 text-[#000000]')}
          {statCard('Bought', formatCurrency(tot.bought), 'Bill totals incl. GST', Package, 'bg-[#FBF3DE] text-[#A88426]')}
          {statCard('Paid', formatCurrency(tot.paid), 'At purchase + later payments', BadgeCheck, 'bg-emerald-50 text-emerald-700')}
          {statCard('You owe', formatCurrency(tot.left), tot.left > 0 ? `To ${rows.filter((r) => r.left > 0).length} supplier${rows.filter((r) => r.left > 0).length === 1 ? '' : 's'}` : 'Nothing owed', AlertCircle, tot.left > 0 ? 'bg-red-50 text-red-600' : 'bg-black/5 text-[#000000]')}
        </div>

        <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <label className="block min-w-0 flex-1">
              <span className={filterLabel}>Search</span>
              <span className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-black/40" />
                <input value={vendorQ} onChange={(e) => setVendorQ(e.target.value)} placeholder="Supplier name, code or phone…" className={`${filterInput} pl-9`} />
              </span>
            </label>
            <label className="flex h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-black/10 bg-white px-3 text-xs font-bold text-black">
              <input type="checkbox" checked={owedOnly} onChange={(e) => setOwedOnly(e.target.checked)} className="h-3.5 w-3.5 accent-[#A88426]" /> Only suppliers I owe
            </label>
          </div>
        </div>

        <div className="space-y-2.5">
          {loading && purchases.length === 0 ? <p className="rounded-2xl border border-black/10 bg-white py-14 text-center text-sm font-semibold text-black/50">Loading suppliers…</p>
            : rows.length === 0 ? (
              <div className="grid place-items-center rounded-2xl border border-dashed border-black/15 bg-white px-4 py-14 text-center">
                <Truck className="h-6 w-6 text-black/25" />
                <p className="mt-2 text-sm font-bold text-black/60">{vq || owedOnly ? 'No suppliers match.' : 'No supplier bills yet.'}</p>
              </div>
            ) : (
            <div className="overflow-x-auto rounded-xl border border-black/10 bg-white">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-white border-b border-black/10 select-none">
                    {['Code', 'Supplier', 'Last Bill'].map((h) => <th key={h} className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">{h}</th>)}
                    {['Bills', 'Bought', 'Paid', 'Owed'].map((h) => <th key={h} className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">{h}</th>)}
                    <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 bg-white">
                  {rows.map((r) => (
                    <tr key={r.s.id} className="text-left hover:bg-black/[0.03]">
                      <td className="whitespace-nowrap px-4 py-4 text-xs font-semibold text-[#000000]">{r.s.code || '—'}</td>
                      <td className="max-w-[220px] px-4 py-4">
                        <p className="truncate text-xs font-bold text-[#000000]">{r.s.name}</p>
                        {r.unpaid.length > 0 && <p className="text-[10px] font-semibold text-red-600">{r.unpaid.length} bill{r.unpaid.length === 1 ? '' : 's'} to pay</p>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 text-xs font-bold text-[#000000]">{r.last ? fmtDate(r.last) : '—'}</td>
                      <td className="whitespace-nowrap px-4 py-4 text-right text-xs font-bold text-[#000000]">{r.bills}</td>
                      <td className="whitespace-nowrap px-4 py-4 text-right text-sm font-black text-[#000000]">{formatCurrency(r.bought)}</td>
                      <td className="whitespace-nowrap px-4 py-4 text-right text-sm font-black text-emerald-700">{formatCurrency(r.paid)}</td>
                      <td className={`whitespace-nowrap px-4 py-4 text-right text-sm font-black ${r.left > 0 ? 'text-red-600' : 'text-black/30'}`}>{r.left > 0 ? formatCurrency(r.left) : '—'}</td>
                      <td className="whitespace-nowrap px-4 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <button type="button" onClick={() => { setSupplierFilter(r.s.id); setBillView('bills') }} className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#A88426] bg-white px-3 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:text-white cursor-pointer"><FileText className="h-3.5 w-3.5" /> View bills</button>
                          {r.unpaid[0] && <button type="button" onClick={() => void openDetail(r.unpaid[0])} title={`Pay the oldest unpaid bill (${r.unpaid[0].purchaseNumber})`} className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl bg-[#A88426] px-3 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] cursor-pointer"><IndianRupee className="h-3.5 w-3.5" /> Pay</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
        </div>
      </>
    })()}

    {tab === 'purchases' && billView === 'bills' && <>
      {/* Totals for everything the filters match */}
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        {statCard('Bills', String(bills.length), hasFilter ? 'Matching the filters' : 'All supplier bills', FileText, 'bg-black/5 text-[#000000]')}
        {statCard('Bought', formatCurrency(billSum.bought), goldNet > 0 ? `Gold ${formatWeight(goldNet)} net · incl. GST` : 'Bill totals incl. GST', Package, 'bg-[#FBF3DE] text-[#A88426]')}
        {statCard('Paid', formatCurrency(billSum.paid), 'At purchase + later payments', BadgeCheck, 'bg-emerald-50 text-emerald-700')}
        {statCard('Left to pay', formatCurrency(billSum.left), billSum.left > 0 ? 'Still owed to suppliers' : 'Nothing owed', AlertCircle, billSum.left > 0 ? 'bg-red-50 text-red-600' : 'bg-black/5 text-[#000000]')}
      </div>

      {/* Filters, as on Order History */}
      <FilterCard
        tabs={[{ id: 'all' as const, label: 'All Bills' }, { id: 'owed' as const, label: 'To Pay' }, { id: 'paid' as const, label: 'Paid' }]}
        activeTab={payFilter}
        onTab={setPayFilter}
        onSearch={() => setSearch(searchDraft)}
      >
        <FilterField label="Search Bill" search>
          <input value={searchDraft} onChange={(e) => { setSearchDraft(e.target.value); setSearch(e.target.value) }} placeholder="Bill no., purchase no. or item…" className={`${filterInput} pl-9`} />
        </FilterField>
        <FilterField label="Supplier">
          <select value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)} className={`${filterInput} cursor-pointer`}>
            <option value="">All suppliers</option>
            {suppliers.map((su) => <option key={su.id} value={su.id}>{su.code ? `${su.code} · ` : ''}{su.name}</option>)}
          </select>
        </FilterField>
        <FilterField label="Sort By">
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className={`${filterInput} cursor-pointer`}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="balance">Most left to pay</option>
            <option value="amount">Biggest bill</option>
          </select>
        </FilterField>
      </FilterCard>

      {/* One row per purchase bill */}
      {loading && purchases.length === 0 ? <p className="rounded-2xl border border-black/10 bg-white py-14 text-center text-sm font-semibold text-black/50">Loading purchase bills…</p>
        : bills.length === 0 ? (
          <div className="grid place-items-center rounded-2xl border border-dashed border-black/15 bg-white px-4 py-14 text-center">
            <FileText className="h-6 w-6 text-black/25" />
            <p className="mt-2 text-sm font-bold text-black/60">{hasFilter ? 'No bills match these filters' : 'No purchases yet. Add a supplier, then click New Purchase.'}</p>
            {hasFilter && <button type="button" onClick={clearFilters} className="mt-1 text-xs font-black text-[#A88426] hover:underline cursor-pointer">Clear filters</button>}
          </div>
        ) : (
        <div className="overflow-x-auto rounded-xl border border-black/10 bg-white">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-white border-b border-black/10 select-none">
                {['Purchase No', 'Date', 'Supplier', 'Items'].map((h) => <th key={h} className="px-3 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">{h}</th>)}
                {['Total', 'Paid', 'Left'].map((h) => <th key={h} className="px-3 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">{h}</th>)}
                <th className="px-3 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">Status</th>
                <th className="px-3 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5 bg-white">
              {bills.map((p) => {
                const isOpen = open === p.id
                const badge = p.due <= 0 ? ['Paid', 'bg-emerald-50 text-emerald-700 border-emerald-200'] : p.amountPaid > 0 ? ['Part Paid', 'bg-amber-50 text-amber-700 border-amber-200'] : ['Not Paid', 'bg-red-50 text-red-600 border-red-200']
                const overdue = p.due > 0 && p.dueDate && p.dueDate < today()
                const names = p.items.map((i) => i.description).filter(Boolean)
                const sup = supplierById.get(p.supplierId)
                return (
                  <Fragment key={p.id}>
                    <tr className={`text-left cursor-pointer ${isOpen ? 'bg-[#FBF3DE]/40' : 'hover:bg-black/[0.03]'}`} onClick={() => setOpen(isOpen ? null : p.id)}>
                      <td className="whitespace-nowrap px-3 py-4">
                        <p className="flex items-center gap-1 text-xs font-semibold text-[#000000]"><ChevronDown className={`h-3.5 w-3.5 shrink-0 text-black/40 transition-transform ${isOpen ? 'rotate-180' : ''}`} />{p.purchaseNumber}</p>
                        <p className="text-[10px] font-semibold text-black/60">{p.supplierInvoiceNo ? `Bill ${p.supplierInvoiceNo}` : 'No bill no.'}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-4">
                        <p className="text-xs font-bold text-[#000000]">{fmtDate(p.purchaseDate)}</p>
                        {p.dueDate && p.due > 0 && <p className={`text-[10px] font-semibold ${overdue ? 'text-red-600' : 'text-black/60'}`}>Due {fmtDate(p.dueDate)}</p>}
                      </td>
                      <td className="max-w-[180px] px-3 py-4">
                        <p className="truncate text-xs font-bold text-[#000000]">{sup?.name || 'Supplier'}</p>
                        {sup?.code && <p className="text-[10px] font-semibold text-black/60">{sup.code}</p>}
                      </td>
                      <td className="max-w-[200px] px-3 py-4">
                        <p className="truncate text-xs font-semibold text-[#000000]" title={names.join(', ')}>{names.slice(0, 2).join(', ') || '—'}{names.length > 2 ? ` +${names.length - 2}` : ''}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {metalChips(p).map(([label, v]) => (
                            <span key={label} className="whitespace-nowrap rounded-md border border-[#A88426]/30 bg-[#FBF3DE] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#8A6A1E]">{label} {v.w > 0 ? formatWeight(v.w) : `${v.pcs} pcs`}</span>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-4 text-right text-sm font-black text-[#000000]">{formatCurrency(p.totalAmount)}</td>
                      <td className="whitespace-nowrap px-3 py-4 text-right text-sm font-black text-emerald-700">{formatCurrency(p.amountPaid)}</td>
                      <td className={`whitespace-nowrap px-3 py-4 text-right text-sm font-black ${p.due > 0 ? 'text-red-600' : 'text-black/30'}`}>{p.due > 0 ? formatCurrency(p.due) : '—'}</td>
                      <td className="whitespace-nowrap px-3 py-4">
                        <div className="flex flex-col items-start gap-1">
                          <span className={`rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${badge[1]}`}>{badge[0]}</span>
                          {overdue && <span className="rounded-md bg-red-600 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">Overdue</span>}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-4" onClick={(e) => e.stopPropagation()}>
                        <RowActions main={<>
                          {p.due > 0 && <button type="button" onClick={() => void openDetail(p)} title="Pay supplier" className="inline-flex h-9 items-center gap-1 rounded-xl bg-[#A88426] px-3 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] cursor-pointer"><IndianRupee className="h-3.5 w-3.5" /> Pay</button>}
                          <button type="button" className={`${actionBtn} bg-black/5 hover:bg-black/10 text-[#000000]`} title="Payments" onClick={() => void openDetail(p)}><EyeIcon className="w-4 h-4" /></button>
                        </>} more={<>
                          <button type="button" className={`${actionBtn} bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981]`} title="Send to supplier on WhatsApp" onClick={() => sharePurchaseWhatsApp(p, sup, shopName, `${window.location.origin}/purchase/${p.id}`)}><WhatsAppIcon className="w-4 h-4" /></button>
                          <button type="button" className={`${actionBtn} bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626] disabled:opacity-30 disabled:cursor-not-allowed`} disabled={!isAdmin} title={isAdmin ? 'Delete purchase' : 'Only the admin can delete'} onClick={() => void deletePurchase(p)}><Trash2 className="w-4 h-4" /></button>
                        </>} />
                      </td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={9} className="p-0">
                  <div className="space-y-3 bg-[#FAFAF7] px-3 py-4">
                    <div className="overflow-x-auto rounded-xl border border-black/10 bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-white text-[11px] font-black uppercase tracking-wider text-black"><tr>{['Item', 'Metal / Purity', 'Gross', 'Net', 'Rate', 'Making + Other', 'Pcs', 'Amount'].map((h, k) => <th key={h} className={`px-3 py-2.5 whitespace-nowrap ${k >= 2 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                        <tbody className="divide-y divide-black/5">
                          {p.items.map((i, k) => {
                            const t = normalizeMetalType(i.metal_type)
                            return (
                              <tr key={k}>
                                <td className="px-3 py-2.5"><p className="font-bold">{i.description || '—'}</p>{i.product_id && <p className="text-[10px] font-bold text-emerald-700">Stock added</p>}{i.stone_details && <p className="text-[10px] text-black/55">{i.stone_details}</p>}</td>
                                <td className="px-3 py-2.5 whitespace-nowrap">{t ? metalLabel(t, i.purity) : i.metal_type}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{t ? formatWeight(i.gross_weight) : `${i.gross_weight} ct`}</td>
                                <td className="px-3 py-2.5 text-right font-black tabular-nums whitespace-nowrap">{t ? formatWeight(i.net_weight) : '—'}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{i.rate ? `${formatCurrency(i.rate)}/${t ? 'g' : 'ct'}` : '—'}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">{formatCurrency(i.making_cost + i.other_cost)}</td>
                                <td className="px-3 py-2.5 text-right tabular-nums">{i.quantity}</td>
                                <td className="px-3 py-2.5 text-right font-black tabular-nums whitespace-nowrap">{formatCurrency(i.amount)}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-[11px] font-semibold text-black/55">
                        {p.gstRate > 0 ? `GST ${p.gstRate}% ${formatCurrency(p.gstAmount)} included` : 'Non-GST bill'}
                        {p.dueDate ? ` · Balance due ${fmtDate(p.dueDate)}` : ''}{p.createdBy ? ` · By ${p.createdBy}` : ''}{p.notes ? ` · ${p.notes}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {p.due > 0 && <button type="button" onClick={() => void openDetail(p)} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#A88426] px-4 text-[11px] font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] cursor-pointer"><IndianRupee className="h-3.5 w-3.5" /> Pay supplier</button>}
                        <button type="button" onClick={() => void openDetail(p)} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#A88426] bg-white px-3 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:text-white cursor-pointer"><EyeIcon className="h-3.5 w-3.5" /> Payments</button>
                        <button type="button" className={`${actionBtn} bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981]`} title="Send to supplier on WhatsApp" onClick={() => sharePurchaseWhatsApp(p, supplierById.get(p.supplierId), shopName, `${window.location.origin}/purchase/${p.id}`)}><WhatsAppIcon className="w-4 h-4" /></button>
                        <button type="button" className={`${actionBtn} bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626] disabled:opacity-30 disabled:cursor-not-allowed`} disabled={!isAdmin} title={isAdmin ? 'Delete purchase' : 'Only the admin can delete'} onClick={() => void deletePurchase(p)}><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </div>
                  </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
        )}
    </>}

    {tab === 'suppliers' && (() => {
      const sForm = supplierEdit ?? { form: emptySupplier }
      const setSField = (key: keyof SupplierInput, v: string) => setSupplierEdit((cur) => ({ ...(cur ?? {}), form: { ...(cur?.form ?? emptySupplier), [key]: v } }))
      const sField = 'w-full h-10 rounded-xl border border-black/10 bg-[#FAFAF7] px-3 text-sm font-semibold text-[#000000] outline-none transition-colors focus:border-[#D4AF37] focus:bg-white focus:ring-2 focus:ring-[#D4AF37]/20 placeholder:font-normal placeholder:text-black/35'
      const sLabel = 'mb-1.5 block text-[10px] font-black uppercase tracking-wider text-black/55'
      return (
        <div className="grid items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* Add / edit supplier */}
          <form onSubmit={submitSupplier} className="rounded-2xl border border-black/10 bg-white p-5 shadow-sm lg:sticky lg:top-4">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-[#A88426]">{sForm.id ? <Edit2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {sForm.id ? 'Edit Supplier' : 'Add Supplier'}</h3>
              {sForm.id && <button type="button" onClick={() => { setSupplierEdit(null); setModalError('') }} className="text-[10px] font-black uppercase tracking-wider text-black/50 hover:text-black cursor-pointer">Cancel edit</button>}
            </div>
            {modalError && <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
            <div className="space-y-3.5">
              <div><label className={sLabel}>Supplier Name *</label><input className={sField} value={sForm.form.name} onChange={(e) => setSField('name', e.target.value)} placeholder="e.g. Sri Lakshmi Bullion" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className={sLabel}>Supplier Code</label><input className={`${sField} uppercase`} value={sForm.form.code} onChange={(e) => setSField('code', e.target.value.toUpperCase())} placeholder={sForm.id ? 'auto' : `auto (${nextSupplierCode(suppliers)})`} /></div>
                <div><label className={sLabel}>Phone</label><input className={sField} inputMode="numeric" value={sForm.form.phone} onChange={(e) => setSField('phone', e.target.value)} /></div>
              </div>
              <div><label className={sLabel}>GSTIN (optional)</label><input className={`${sField} font-mono uppercase`} value={sForm.form.gstin} onChange={(e) => setSField('gstin', e.target.value.toUpperCase())} /></div>
              <div><label className={sLabel}>Address / Location</label><textarea rows={2} className={`${sField} h-auto resize-none py-2`} value={sForm.form.address} onChange={(e) => setSField('address', e.target.value)} /></div>
              <div><label className={sLabel}>Notes</label><input className={sField} value={sForm.form.notes} onChange={(e) => setSField('notes', e.target.value)} placeholder="Optional" /></div>
              <button disabled={saving} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#A88426] text-xs font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:opacity-50 cursor-pointer">
                {saving ? 'Saving…' : sForm.id ? 'Save Changes' : 'Add Supplier'}
              </button>
            </div>
          </form>

          {/* Supplier list */}
          <section className="min-w-0 space-y-3">
            <div className="flex flex-col gap-3 rounded-2xl border border-black/10 bg-white p-3 shadow-sm sm:flex-row sm:items-center">
              <input className={`${filterInput} flex-1`} placeholder="Search supplier, code, phone or GSTIN…" value={searchDraft} onChange={(e) => { setSearchDraft(e.target.value); setSearch(e.target.value) }} />
              <div className="flex shrink-0 items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
                {([['all', 'All'], ['active', 'Active'], ['inactive', 'Inactive']] as const).map(([id, l]) => (
                  <button key={id} type="button" onClick={() => setActiveFilter(id)} className={`flex-1 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap cursor-pointer ${activeFilter === id ? 'bg-white font-black text-[#111111] shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>{l}</button>
                ))}
              </div>
            </div>
            {loading ? <p className="rounded-2xl border border-black/10 bg-white py-12 text-center text-sm text-black/50">Loading…</p>
              : visibleSuppliers.length === 0 ? <p className="rounded-2xl border border-dashed border-black/15 bg-white py-12 text-center text-sm text-black/50">{suppliers.length ? 'No suppliers match.' : 'No suppliers yet. Add your first supplier.'}</p> : (
              <div className="overflow-x-auto rounded-xl border border-black/10 bg-white">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-white border-b border-black/10 select-none">
                      {['Code', 'Supplier', 'Phone'].map((h) => <th key={h} className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">{h}</th>)}
                      {['Purchased', 'You Owe'].map((h) => <th key={h} className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">{h}</th>)}
                      <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/5 bg-white">
                    {visibleSuppliers.map((s) => {
                      const o = owedBySupplier.get(s.id)
                      const due = o?.due || 0
                      return (
                        <tr key={s.id} className={`text-left ${sForm.id === s.id ? 'bg-[#FBF3DE]/50' : 'hover:bg-black/[0.03]'} ${s.isActive ? '' : 'opacity-60'}`}>
                          <td className="whitespace-nowrap px-4 py-4 text-xs font-semibold text-[#000000]">{s.code || '—'}</td>
                          <td className="max-w-[200px] px-4 py-4">
                            <p className="truncate text-xs font-bold text-[#000000]">{s.name}</p>
                            {s.gstin && <p className="font-mono text-[10px] text-black/60">{s.gstin}</p>}
                            {s.address && <p className="truncate text-[10px] font-semibold text-black/60" title={s.address}>{s.address}</p>}
                            {!s.isActive && <span className="mt-1 inline-block rounded-md bg-black/10 px-1.5 py-0.5 text-[9px] font-black uppercase text-black/60">Inactive</span>}
                          </td>
                          <td className="whitespace-nowrap px-4 py-4 text-xs font-semibold text-[#000000]">{s.phone || '—'}</td>
                          <td className="whitespace-nowrap px-4 py-4 text-right">
                            <p className="text-sm font-black text-[#000000]">{formatCurrency(o?.total || 0)}</p>
                            <p className="text-[10px] font-semibold text-black/60">{o?.count || 0} bill{(o?.count || 0) === 1 ? '' : 's'}</p>
                          </td>
                          <td className={`whitespace-nowrap px-4 py-4 text-right text-sm font-black ${due > 0 ? 'text-red-600' : 'text-emerald-700'}`}>{due > 0 ? formatCurrency(due) : 'Nothing'}</td>
                          <td className="whitespace-nowrap px-4 py-4">
                            <RowActions main={<>
                              <button type="button" className={`${actionBtn} bg-[#A88426]/10 hover:bg-[#A88426]/20 text-[#8A6A1E]`} title="View bills" onClick={() => { setSupplierFilter(s.id); setTab('purchases'); setBillView('bills'); setSupplierEdit(null) }}><FileText className="w-4 h-4" /></button>
                              <button className={`${actionBtn} bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981] disabled:opacity-30 disabled:cursor-not-allowed`} disabled={!s.phone} title={s.phone ? 'Chat on WhatsApp' : 'No phone number'} onClick={() => window.open(toWhatsAppUrl(s.phone, `Hello ${s.name},`), '_blank', 'noopener,noreferrer')}><WhatsAppIcon className="w-4 h-4" /></button>
                            </>} more={<>
                              <button className={`${actionBtn} bg-[#2563EB]/10 hover:bg-[#2563EB]/20 text-[#2563EB]`} title="Edit supplier" onClick={() => { setModalError(''); setSupplierEdit({ id: s.id, form: { code: s.code, name: s.name, phone: s.phone, gstin: s.gstin, address: s.address, notes: s.notes } }) }}><Edit2 className="w-4 h-4" /></button>
                              <button className={`${actionBtn} ${s.isActive ? 'bg-[#F59E0B]/10 hover:bg-[#F59E0B]/20 text-[#D97706]' : 'bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981]'}`} title={s.isActive ? 'Deactivate supplier' : 'Activate supplier'} onClick={() => void toggleSupplier(s)}>{s.isActive ? <X className="w-4 h-4" /> : <Check className="w-4 h-4" />}</button>
                              <button className={`${actionBtn} bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626] disabled:opacity-30 disabled:cursor-not-allowed`} disabled={!isAdmin} title={isAdmin ? 'Delete supplier' : 'Only the admin can delete'} onClick={() => void deleteSupplier(s)}><Trash2 className="w-4 h-4" /></button>
                            </>} />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )
    })()}


    {/* ── New purchase ── */}
    {purchaseOpen && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitPurchase} className="flex w-full max-w-6xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-center justify-between gap-3 mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#FBF3DE] text-[#A88426]"><PackagePlus className="h-5 w-5" /></span>
            <div className="min-w-0"><h3 className="text-xl font-black text-[#000000]">New Purchase</h3><p className="text-xs text-black/60">Record a supplier bill: the goods, the GST and anything paid now. Linked catalogue items get the stock.</p></div>
          </div>
          <button type="button" onClick={() => setPurchaseOpen(false)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto bg-[#FAFAF7] px-4 py-4 sm:px-6 sm:py-5">
          {modalError && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-5">
          <Step num={1} title="Bill details" hint="Who sent the goods, their bill number and when the balance is due.">
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <Field label="Supplier *">
              <select className={inputClass} value={pForm.supplierId} onChange={(e) => setPForm((f) => ({ ...f, supplierId: e.target.value }))}>
                <option value="">Choose…</option>
                {suppliers.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Supplier Bill No."><input className={inputClass} value={pForm.invoiceNo} onChange={(e) => setPForm((f) => ({ ...f, invoiceNo: e.target.value }))} /></Field>
            <Field label="Purchase Date"><input type="date" className={inputClass} value={pForm.date} onChange={(e) => setPForm((f) => ({ ...f, date: e.target.value }))} /></Field>
            <Field label="Balance Due Date"><input type="date" className={inputClass} value={pForm.dueDate} min={pForm.date} onChange={(e) => setPForm((f) => ({ ...f, dueDate: e.target.value }))} /></Field>
          </div>
          </Step>

          <Step num={2} title="Items" hint="Weighed metal is costed as net weight × rate + making + other.">
          <div className="space-y-3">
            {lines.map((l, idx) => (
              <div key={idx} className="rounded-xl border border-black/10 bg-[#FAFAF7] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-black uppercase tracking-wider text-[#A88426]">Item {idx + 1}</p>
                  {lines.length > 1 && <button type="button" onClick={() => setLines((cur) => cur.filter((_, i) => i !== idx))} className="text-xs font-black text-red-600">Remove</button>}
                </div>
                <div className="grid gap-x-3 gap-y-3 grid-cols-2 sm:grid-cols-4 items-end">
                  <label className="col-span-2"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Catalogue item (adds stock)</span>
                    <select className={cellInput} value={l.productId} disabled={isStoneLine(l)} onChange={(e) => pickProduct(idx, e.target.value)}>
                      <option value="">Not linked</option>
                      {products.filter((p) => p.category !== 'Unregistered').map((p) => <option key={p.id} value={String(p.id)}>{p.name}{p.huid ? ` (${p.huid})` : p.sku ? ` (${p.sku})` : ''}</option>)}
                    </select>
                  </label>
                  <label className="col-span-2"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Description</span><input className={cellInput} value={l.description} onChange={(e) => setLine(idx, { description: e.target.value })} placeholder="e.g. 22K chains, 24K bar" /></label>
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Material</span>
                    <select className={cellInput} value={l.metalType} onChange={(e) => setLine(idx, { metalType: e.target.value, purity: e.target.value === 'gold' ? '22K' : '', ...(e.target.value in STONE_MATERIALS ? { productId: '', stone: '' } : {}) })}>
                      <optgroup label="Metal"><option value="gold">Gold</option><option value="silver">Silver</option><option value="platinum">Platinum</option>{customMetals.filter((m) => !/^diamonds?$/i.test(m)).map((m) => <option key={m} value={m}>{m}</option>)}<option value="other">Other</option></optgroup>
                      <optgroup label="Loose stones (to Loose Stones stock)"><option value="diamond">Diamonds</option><option value="gemstone">Gemstones</option><option value="pearl">Pearls</option><option value="traditional">Polki / Kundan / other</option></optgroup>
                    </select>
                  </label>
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">{isStoneLine(l) ? 'Grade / quality' : 'Purity'}</span>
                    {l.metalType === 'gold'
                      ? <select className={cellInput} value={l.purity} onChange={(e) => setLine(idx, { purity: e.target.value })}>{GOLD_PURITIES.map((p) => <option key={p} value={p}>{p}</option>)}</select>
                      : <input className={cellInput} value={l.purity} onChange={(e) => setLine(idx, { purity: e.target.value })} placeholder="e.g. 925" />}
                  </label>
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">{isStoneLine(l) ? 'Total carat' : 'Gross (g)'}</span><input type="number" min="0" step="0.001" className={cellInput} value={l.gross} onChange={(e) => setLine(idx, { gross: e.target.value })} /></label>
                  {isStoneLine(l) ? <div className="hidden sm:block" /> : <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Stone (g)</span><input type="number" min="0" step="0.001" className={cellInput} value={l.stone} onChange={(e) => setLine(idx, { stone: e.target.value })} /></label>}
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">{isStoneLine(l) ? 'Rate ₹/carat' : 'Rate ₹/g (net)'}</span><input type="number" min="0" step="0.01" className={cellInput} value={l.rate} onChange={(e) => setLine(idx, { rate: e.target.value })} /></label>
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Making ₹</span><input type="number" min="0" step="0.01" className={cellInput} value={l.making} onChange={(e) => setLine(idx, { making: e.target.value })} /></label>
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Other cost ₹</span><input type="number" min="0" step="0.01" className={cellInput} value={l.other} onChange={(e) => setLine(idx, { other: e.target.value })} /></label>
                  <label><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Pieces</span><input type="number" min="1" step="1" className={cellInput} value={l.qty} onChange={(e) => setLine(idx, { qty: e.target.value })} /></label>
                  <label className="col-span-2"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Stone details</span><input className={cellInput} value={l.stones} onChange={(e) => setLine(idx, { stones: e.target.value })} placeholder="e.g. 12 CZ, 0.30 ct diamond, cert. no." /></label>
                  {lineNet(l) > 0 && n(l.rate) > 0
                    ? <div className="col-span-2 flex h-[38px] items-center rounded-lg border border-[#A88426]/30 bg-[#FBF3DE]/60 px-3 text-xs font-bold text-[#000000]">Net {lineNet(l).toFixed(3)} g → <b>{formatCurrency(lineAmount(l))}</b></div>
                    : <label className="col-span-2"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.12em] text-[#000000]">Amount ₹ (no weight/rate)</span><input type="number" min="0" step="0.01" className={cellInput} value={l.amount} onChange={(e) => setLine(idx, { amount: e.target.value })} /></label>}
                </div>
              </div>
            ))}
            <button type="button" onClick={() => setLines((cur) => [...cur, emptyLine()])} className="rounded-lg border border-dashed border-[#A88426]/60 px-4 py-2 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] cursor-pointer">+ Add another item</button>
          </div>
          </Step>

          <Step num={3} title="GST & payment" hint="GST on the supplier bill and anything you paid now.">

          <div className="grid gap-4 sm:grid-cols-3 items-start">
            <Field label="GST on bill %">
              <select className={inputClass} value={pForm.gstRate} onChange={(e) => setPForm((f) => ({ ...f, gstRate: e.target.value }))}>
                <option value="">No GST (non-GST bill)</option>
                {['3', '5', '12', '18'].map((r) => <option key={r} value={r}>{r}% (CGST {Number(r) / 2}% + SGST {Number(r) / 2}%)</option>)}
              </select>
            </Field>
            <Field label="Paid now ₹"><input type="number" min="0" step="0.01" className={inputClass} value={pForm.paid} onChange={(e) => setPForm((f) => ({ ...f, paid: e.target.value }))} placeholder="0" /></Field>
            <div><Field label="Reference"><input className={inputClass} value={pForm.reference} onChange={(e) => setPForm((f) => ({ ...f, reference: e.target.value }))} placeholder="UTR / cheque no." /></Field></div>
            <div className="sm:col-span-3"><PaymentModePicker label="Paid by" mode={pForm.method as PaymentMode} onMode={(m) => setPForm((f) => ({ ...f, method: m }))} split={pSplit} onSplit={setPSplit} total={n(pForm.paid)} /></div>
          </div>
          </Step>
          </div>

          {/* Summary */}
          <aside className="xl:sticky xl:top-0">
            <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-xs">
              <div className="h-1 bg-gradient-to-r from-[#A88426] to-[#F3E5AB]" />
              <div className="p-5">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#A88426]">Summary</p>
                <p className="mt-1 truncate text-sm font-black text-[#000000]">{supplierById.get(pForm.supplierId)?.name || <span className="font-semibold text-black/40">No supplier chosen</span>}</p>
                <dl className="mt-4 space-y-2 text-sm">
                  {sumRow(`Items (${lines.length})`, formatCurrency(purchaseTaxable))}
                  {purchaseGst > 0 && <>
                    {sumRow(`CGST ${purchaseGstRate / 2}%`, formatCurrency(purchaseGst / 2))}
                    {sumRow(`SGST ${purchaseGstRate / 2}%`, formatCurrency(purchaseGst - Math.round(purchaseGst * 50) / 100))}
                  </>}
                  <div className="flex items-baseline justify-between border-t border-black/10 pt-3">
                    <dt className="font-black text-[#000000]">Grand total</dt>
                    <dd className="text-2xl font-black tabular-nums text-[#000000]">{formatCurrency(purchaseTotal)}</dd>
                  </div>
                  {sumRow('Paid now', formatCurrency(n(pForm.paid)), 'text-emerald-700')}
                  <div className={`flex items-baseline justify-between rounded-lg px-3 py-2 ${purchaseTotal - n(pForm.paid) > 0 ? 'bg-red-50' : 'bg-emerald-50'}`}>
                    <dt className="text-xs font-black uppercase tracking-wider text-black/60">Balance</dt>
                    <dd className={`text-lg font-black tabular-nums ${purchaseTotal - n(pForm.paid) > 0 ? 'text-red-600' : 'text-emerald-700'}`}>{formatCurrency(Math.max(0, purchaseTotal - n(pForm.paid)))}</dd>
                  </div>
                </dl>
                <label className="mt-5 block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-[#000000]">Notes</span>
                  <textarea rows={2} className={`${inputClass} resize-none`} value={pForm.notes} onChange={(e) => setPForm((f) => ({ ...f, notes: e.target.value }))} placeholder="Any remarks…" />
                </label>
                <button disabled={saving} className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#A88426] text-xs font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:opacity-50 cursor-pointer">
                  <PackagePlus className="h-4 w-4" /> {saving ? 'Saving…' : 'Record Purchase'}
                </button>
                <button type="button" onClick={() => setPurchaseOpen(false)} className="mt-2 h-10 w-full rounded-xl border border-black/10 text-xs font-black uppercase tracking-wider text-black/60 hover:text-black cursor-pointer">Cancel</button>
              </div>
            </div>
          </aside>
          </div>
        </div>
      </form>
    </div></ModalPortal>}

    {/* ── Purchase detail / pay supplier ── */}
    {detail && <ModalPortal><div className="fixed inset-0 z-[997] flex justify-end bg-black/45">
      <div className="h-full w-full max-w-2xl overflow-y-auto bg-white p-5 sm:p-6 shadow-2xl">
        <div className="flex items-start justify-between">
          <div><p className="text-xs font-black text-[var(--accent-dark)]">{detail.purchaseNumber} • {fmtDate(detail.purchaseDate)}</p><h3 className="text-2xl font-black">{supplierById.get(detail.supplierId)?.name || 'Supplier'}</h3>{detail.supplierInvoiceNo && <p className="text-xs text-[#000000]">Supplier bill {detail.supplierInvoiceNo}</p>}</div>
          <button onClick={() => setDetail(null)}><X /></button>
        </div>
        <div className="mt-4">
          <button type="button" onClick={() => sharePurchaseWhatsApp(detail, supplierById.get(detail.supplierId), shopName, `${window.location.origin}/purchase/${detail.id}`)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#10B981] hover:bg-[#059669] py-3 text-[11px] font-black uppercase tracking-wider text-white cursor-pointer"><WhatsAppIcon className="w-4 h-4" /> WhatsApp</button>
        </div>
        {modalError && <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
        <div className="mt-4 overflow-x-auto rounded-xl border border-black/10">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] font-black uppercase tracking-wider text-black bg-white"><tr>{['Item', 'Metal', 'Gross / Stone / Net', 'Rate', 'Making + Other', 'Pcs', 'Amount'].map((h) => <th key={h} className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-black/5">
              {detail.items.map((i, k) => (
                <tr key={k}>
                  <td className="px-4 py-2"><p className="font-bold">{i.description || '—'}</p>{i.product_id && <p className="text-[10px] text-emerald-700">Stock added</p>}{i.stone_details && <p className="text-[10px] text-[#000000] whitespace-normal">{i.stone_details}</p>}</td>
                  <td className="px-4 py-2">{normalizeMetalType(i.metal_type) ? metalLabel(normalizeMetalType(i.metal_type), i.purity) : i.metal_type}</td>
                  <td className="px-4 py-2">{formatWeight(i.gross_weight)} / {formatWeight(i.stone_weight)} / <b>{formatWeight(i.net_weight)}</b></td>
                  <td className="px-4 py-2">{i.rate ? `${formatCurrency(i.rate)}/g` : '—'}</td>
                  <td className="px-4 py-2">{formatCurrency(i.making_cost + i.other_cost)}</td>
                  <td className="px-4 py-2">{i.quantity}</td>
                  <td className="px-4 py-2 font-black">{formatCurrency(i.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3">
          {[['Total', detail.totalAmount], ['Paid', detail.amountPaid], ['Owed', detail.due]].map(([k, v]) => <div key={k} className="rounded-xl bg-black/[0.03] p-3"><p className="text-[10px] font-bold uppercase text-[#000000]">{k}</p><p className={`mt-1 text-sm font-black ${k === 'Owed' && Number(v) > 0 ? 'text-red-600' : ''}`}>{formatCurrency(Number(v))}</p></div>)}
        </div>
        {detail.notes && <p className="mt-3 rounded-xl border p-3 text-sm">{detail.notes}</p>}
        {detail.due > 0 && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 items-end rounded-xl border border-black/10 p-4">
            <Field label="Balance due date">
              <input type="date" className={inputClass} value={detail.dueDate || ''} onChange={(e) => {
                const value = e.target.value
                purchaseService.setDueDate(detail.id, value || null)
                  .then((updated) => { setDetail(updated); setPurchases((rows) => rows.map((r) => (r.id === updated.id ? updated : r))) })
                  .catch((err) => setModalError(getErrorMessage(err, 'Unable to save the due date')))
              }} />
            </Field>
            <p className="pb-2 text-[11px] font-semibold text-[#000000]/60">{detail.dueDate ? (detail.dueDate < today() ? 'Overdue — pay the supplier.' : 'You will be reminded before this date.') : 'Set a date to get a reminder.'}</p>
          </div>
        )}

        {detail.due > 0 && (
          <form onSubmit={submitPay} className="mt-3 rounded-xl border border-black/10 p-4 space-y-4">
            <h4 className="text-sm font-black uppercase tracking-wider text-[#A88426]">Pay Supplier</h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Amount ₹"><input type="number" min="0" step="0.01" className={inputClass} value={payForm.amount} onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))} /></Field>
              <Field label="Reference"><input className={inputClass} value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} placeholder="UTR / cheque no." /></Field>
            </div>
            <PaymentModePicker label="Paid by" mode={payMode} onMode={setPayMode} split={paySplit} onSplit={setPaySplit} total={n(payForm.amount)} />
            <button disabled={saving} className="w-full rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] py-3 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50 cursor-pointer">{saving ? 'Saving…' : 'Record Payment'}</button>
          </form>
        )}

        <div className="mt-6">
          <h4 className="text-sm font-black uppercase tracking-wider text-[#A88426]">Payments</h4>
          <div className="mt-2 space-y-2">
            {detailPayments.length === 0 ? <p className="text-sm text-[#000000]">No payments yet.</p> : detailPayments.map((pm) => (
              <div key={pm.id} className="flex items-center justify-between gap-3 rounded-xl border border-black/10 bg-white px-4 py-3 text-sm">
                <span><span className="block font-bold">{formatPaymentMode(pm.paymentMethod)}{pm.reference ? <span className="font-semibold text-black/55"> · Ref {pm.reference}</span> : null}</span><span className="block text-[11px] text-black/55">{fmtDate(pm.paidAt)} · {pm.createdBy}</span></span>
                <span className="flex items-center gap-2 font-black">{formatCurrency(pm.amount)}
                  {isAdmin && <button type="button" title="Delete this payment" onClick={() => void deletePayment(pm.id, pm.amount)} className={`${actionBtn} bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626]`}><Trash2 className="w-4 h-4" /></button>}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div></ModalPortal>}
  </div>
}
