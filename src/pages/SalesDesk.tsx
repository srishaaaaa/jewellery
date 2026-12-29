import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  CheckCircle2, Edit2, FileText, Hammer, MessageCircle, MoreHorizontal, Plus, Printer, Receipt, RefreshCw, RotateCcw, Scale, Search, Trash2, Wallet, X, XCircle,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getErrorMessage } from '../lib/errorMessage'
import { formatCurrency, formatInvoiceNo, formatPaymentMode, normalizeStructuredOrderItem } from '../lib/retail'
import { normalizePhone, toWhatsAppUrl, formatPhoneDisplay } from '../lib/phone'
import { csvDate, csvPhone, downloadCsv } from '../lib/csv'
import { calculateNetWeight, calculateOldGoldValue, formatWeight, GOLD_PURITIES, metalLabel, normalizeMetalType, readJewellerySnapshot, STANDARD_PURITY, suggestOldGoldRate } from '../lib/jewellery'
import { useMetalRateStore } from '../store/metalRateStore'
import { ModalPortal } from '../components/ModalPortal'
import { cashLimitCheck, useAdminAuthStore, useSettingsStore } from '../store/store'
import { sheetPdfFile } from '../lib/sheetPdf'
import { deskRows, printDeskReceipt, storeDeskDoc, type DeskReceipt } from '../lib/deskReceipt'
import { useNavigate } from 'react-router-dom'
import { EyeIcon, WhatsAppIcon } from '../components/ActionIcons'
import { PaymentModePicker } from '../components/PaymentModePicker'
import { DetailDrawer, DrawerTable } from '../components/DetailDrawer'
import { parseSplitNote, splitError, splitSummary, stripSplitNote, type PaymentMode, type SplitAmounts } from '../lib/paymentModes'
import { gstSplit } from '../lib/gst'
import { DocumentPreviewModal } from '../components/invoice/InvoiceParts'
import { DeskDocSheet } from '../components/invoice/DeskDocSheet'
import { PrintSettingsModal } from '../components/invoice/PrintSettingsModal'
import { thermalWidth } from '../lib/printPrefs'
import { FilterCard, FilterField, PeriodBar } from '../components/filters/PageFilters'
import { filterInput, inRange, periodRange, type PeriodPreset } from '../components/filters/filterStyles'
import { auditService } from '../services/auditService'
import { deleteDeskRecord, updateDeskRecord, type DeskTable,
  advanceService, oldGoldService, quotationService, repairService, returnService, REPAIR_STATUS_LABELS,
  type CustomerAdvance, type OldGoldRecord, type Quotation, type Repair, type RepairStatus, type ReturnLine, type SalesReturn,
} from '../services/salesDeskService'
import { useCustomMetals } from '../lib/customMetals'

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.15em] text-[#000000]">{label}</span>{children}</label> }
const inputClass = 'w-full bg-white border border-black/10 focus:border-[var(--accent)] rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-normal shadow-sm'

export type DeskTab = 'quotations' | 'returns' | 'old_gold' | 'advances' | 'repairs'
const TABS: Array<{ key: DeskTab; label: string; icon: typeof FileText }> = [
  { key: 'quotations', label: 'Quotations', icon: FileText },
  { key: 'returns', label: 'Returns & Exchanges', icon: RotateCcw },
  { key: 'old_gold', label: 'Old Gold Exchange', icon: Scale },
  { key: 'advances', label: 'Advances', icon: Wallet },
  { key: 'repairs', label: 'Repairs', icon: Hammer },
]

const fmtDate = (iso: string | null | undefined, withTime = false) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  if (isNaN(d.getTime())) return '—'
  return withTime
    ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

const shopName = () => useSettingsStore.getState().settings?.name || 'our store'
const sendWhatsApp = (phone: string, text: string) => window.open(toWhatsAppUrl(phone, text), '_blank', 'noopener,noreferrer')

const TH = 'px-4 py-3.5 whitespace-nowrap'
const thead = (cols: string[]) => (
  <thead className="text-[10px] font-bold uppercase tracking-widest text-[#000000] bg-[#F9FAFB]">
    <tr>{cols.map((h) => <th key={h} className={TH}>{h}</th>)}</tr>
  </thead>
)
const emptyRow = (cols: number, text: string) => <tr><td colSpan={cols} className="px-4 py-12 text-center text-[#000000]">{text}</td></tr>
const iconBtn = 'w-8 h-8 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0'

/**
 * Sales Desk. The page shows Quotations; the Billing Panel opens the same desk with
 * Returns & Exchanges and Old Gold (sections + initialTab, embedded without the page heading).
 */
export default function SalesDesk({ onBillQuotation, sections = ['quotations'], initialTab, embedded = false }: {
  onBillQuotation?: (quotation: Quotation) => void
  sections?: DeskTab[]
  initialTab?: DeskTab
  embedded?: boolean
} = {}) {
  const role = useAdminAuthStore((s) => s.role)
  const isAdmin = role === 'admin'
  const navigate = useNavigate()
  const customMetals = useCustomMetals()
  const [tab, setTab] = useState<DeskTab>(initialTab && sections.includes(initialTab) ? initialTab : sections[0])
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [modalError, setModalError] = useState('')

  const [quotations, setQuotations] = useState<Quotation[]>([])
  const [returns, setReturns] = useState<SalesReturn[]>([])
  const [oldGold, setOldGold] = useState<OldGoldRecord[]>([])
  const [advances, setAdvances] = useState<CustomerAdvance[]>([])
  const [repairs, setRepairs] = useState<Repair[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      if (tab === 'quotations') setQuotations(await quotationService.list())
      if (tab === 'returns') setReturns(await returnService.list())
      if (tab === 'old_gold') setOldGold(await oldGoldService.list())
      if (tab === 'advances') setAdvances(await advanceService.list())
      if (tab === 'repairs') setRepairs(await repairService.list())
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load'))
    } finally {
      setLoading(false)
    }
  }, [tab])

  useEffect(() => { void load() }, [load])
  useEffect(() => { setSearch(''); setNotice(''); setStatusTab('all'); setDraft({ number: '', name: '', phone: '' }); setQuery({ number: '', name: '', phone: '' }) }, [tab])

  const q = search.trim().toLowerCase()
  const [previewDoc, setPreviewDoc] = useState<DeskReceipt | null>(null)
  const [printDoc, setPrintDoc] = useState<DeskReceipt | null>(null)
  const viewDoc = (d: DeskReceipt) => setPreviewDoc(d)
  const [period, setPeriod] = useState<PeriodPreset>('all')
  const [periodFrom, setPeriodFrom] = useState('')
  const [periodTo, setPeriodTo] = useState('')
  const range = periodRange(period, periodFrom, periodTo)
  const [statusTab, setStatusTab] = useState('all')
  const [draft, setDraft] = useState({ number: '', name: '', phone: '' })
  const [query, setQuery] = useState({ number: '', name: '', phone: '' })
  const has = (value: string | null | undefined, needle: string) => !needle.trim() || String(value || '').toLowerCase().includes(needle.trim().toLowerCase())
  /** Date range + number / name / phone search + the tab's status pill. */
  const pass = (date: string | null | undefined, numbers: Array<string | null | undefined>, name: string | null | undefined, phone: string | null | undefined, status: string) =>
    inRange(String(date || '').slice(0, 10), range.from, range.to)
    && (!query.number.trim() || numbers.some((n) => has(n, query.number)))
    && has(name, query.name) && has(phone, query.phone)
    && (statusTab === 'all' || statusTab === status)
  const matches = (...vals: Array<string | null | undefined>) => !q || vals.some((v) => String(v || '').toLowerCase().includes(q))

  // ── Quotations ───────────────────────────────────────────────────────────
  // Same quotation sheet as the preview, saved as a PDF
  const quotationPdf = async (qt: Quotation) => {
    const file = await sheetPdfFile(<DeskDocSheet doc={quotationDoc(qt)} />, `Quotation-${qt.quotationNumber}`)
    const url = URL.createObjectURL(file)
    const a = document.createElement('a'); a.href = url; a.download = file.name; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const quotationWhatsApp = (qt: Quotation) => {
    const lines = qt.items.map((raw) => {
      const it = normalizeStructuredOrderItem(raw)
      const j = it.jewellery
      return `• ${it.name} (x${it.quantity}) - ₹ ${it.line_total.toFixed(2)}${j ? `\n   ${metalLabel(j.metal_type, j.purity, j.metal_name)}${j.net_weight ? ` · Net ${formatWeight(j.net_weight)}` : ''}${j.rate_per_gram ? ` @ ₹ ${j.rate_per_gram}/g` : ''}` : ''}`
    }).join('\n')
    sendWhatsApp(qt.phone, `💎 *Quotation — ${shopName()}*\n\nDear ${qt.customerName || 'Customer'},\n\n📌 *Quotation No:* ${qt.quotationNumber}\n📅 *Date:* ${fmtDate(qt.createdAt)}${qt.validUntil ? `\n⏳ *Valid until:* ${fmtDate(qt.validUntil)}` : ''}\n\n${lines}\n\n💰 *Estimated Total:* ₹ ${qt.total.toFixed(2)}\n\nPrices are at today's metal rate and may change with the rate. This is not an invoice.`)
  }
  // Slip rows for a mixed payment ("Split: Cash ₹2,000 + UPI ₹3,000" kept in the note) and for GST
  const splitRows = (note: string | null | undefined, verb = 'Paid'): Array<[string, string]> =>
    parseSplitNote(note).map(([label, n]): [string, string] => [`${verb} by ${label}`, formatCurrency(n)])
  const gstRows = (gst: number, taxable: number): Array<[string, string]> => {
    if (!(gst > 0)) return []
    const g = gstSplit(gst, taxable)
    return [[g.cgstLabel, formatCurrency(g.cgst)], [g.sgstLabel, formatCurrency(g.sgst)], [g.totalLabel, formatCurrency(gst)]]
  }
  const withSplit = (note: string, split: SplitAmounts, mode: string) =>
    mode === 'mixed' ? [stripSplitNote(note), `Split: ${splitSummary(split)}`].filter(Boolean).join(' • ') : note

  const quotationDoc = (qt: Quotation): DeskReceipt => ({
    title: 'Quotation', number: qt.quotationNumber, date: fmtDate(qt.createdAt, true), customerName: qt.customerName, phone: qt.phone,
    items: qt.items.map((raw) => {
      const it = normalizeStructuredOrderItem(raw)
      const j = it.jewellery
      return {
        name: it.name,
        detail: j ? [metalLabel(j.metal_type, j.purity, j.metal_name), j.net_weight ? `Net ${formatWeight(j.net_weight)}` : '', j.gross_weight ? `Gross ${formatWeight(j.gross_weight)}` : '', j.huid ? `HUID ${j.huid}` : ''].filter(Boolean).join(' · ') : undefined,
        qty: it.quantity,
        rate: j?.rate_per_gram ? `${formatCurrency(j.rate_per_gram)}/g` : formatCurrency(it.base_price),
        amount: formatCurrency(it.line_total),
      }
    }),
    rows: [['Valid until', fmtDate(qt.validUntil)]],
    totals: [['Subtotal', formatCurrency(qt.subtotal)],
      ...(qt.discount > 0 ? [['Discount', `− ${formatCurrency(qt.discount)}`] as [string, string]] : []),
      ...gstRows(qt.gst, qt.subtotal - qt.discount),
      ['Quotation Total', formatCurrency(qt.total)]],
    footer: 'This is an estimate at today\'s metal rate, not an invoice.',
  })

  // ── Edit customer details / notes on any record ──
  const EDIT_NOTE: Record<DeskTable, [string, string]> = {
    quotations: ['notes', 'Notes'], sales_returns: ['reason', 'Reason'], old_gold_exchanges: ['description', 'Description'],
    customer_advances: ['purpose', 'Purpose'], repairs: ['notes', 'Notes'],
  }
  const [editRec, setEditRec] = useState<{ table: DeskTable; id: string; number: string; name: string; phone: string; note: string } | null>(null)
  const saveEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!editRec) return
    setSaving(true); setModalError('')
    try {
      const [noteKey] = EDIT_NOTE[editRec.table]
      const patch = { customer_name: editRec.name.trim(), phone: editRec.phone.trim(), [noteKey]: editRec.note.trim() }
      await updateDeskRecord(editRec.table, editRec.id, patch)
      void auditService.log({ action: 'record_edited', entityType: editRec.table, entityId: editRec.number, newValue: patch })
      setEditRec(null)
      setNotice(`${editRec.number} updated.`)
      void load()
    } catch (err) { setModalError(getErrorMessage(err, 'Unable to save the changes')) } finally { setSaving(false) }
  }
  const editBtn = (table: DeskTable, id: string, number: string, name: string, phone: string, note: string) => (
    <button className={`${iconBtn} bg-[#2563EB]/10 text-[#2563EB] hover:bg-[#2563EB]/20`} title="Edit details" onClick={() => { setModalError(''); setEditRec({ table, id, number, name, phone, note }) }}><Edit2 className="w-4 h-4" /></button>
  )
  // ── Full quotation edit (items, amounts, validity) ──
  type QuoteLine = { raw: Record<string, unknown>; name: string; qty: string; amount: string }
  const [quoteEdit, setQuoteEdit] = useState<{ qt: Quotation; name: string; phone: string; lines: QuoteLine[]; discount: string; gstPct: string; inclusive: boolean; validUntil: string; notes: string } | null>(null)
  const [moreRow, setMoreRow] = useState<string | null>(null)
  const openQuoteEdit = (qt: Quotation) => {
    const taxable = qt.subtotal - qt.discount
    const inclusive = qt.gst > 0 && Math.abs(taxable - qt.total) < 1
    const base = inclusive ? taxable - qt.gst : taxable
    setModalError('')
    setQuoteEdit({
      qt, name: qt.customerName, phone: qt.phone, discount: qt.discount ? String(qt.discount) : '', inclusive,
      gstPct: qt.gst > 0 && base > 0 ? String(Math.round((qt.gst / base) * 10000) / 100) : '0',
      validUntil: qt.validUntil || '', notes: qt.notes || '',
      lines: qt.items.map((raw) => { const it = normalizeStructuredOrderItem(raw); return { raw, name: it.name, qty: String(it.quantity || 1), amount: String(Math.round((it.line_total || 0) * 100) / 100) } }),
    })
  }
  const quoteTotals = (q: NonNullable<typeof quoteEdit>) => {
    const subtotal = q.lines.reduce((a, l) => a + (Number(l.amount) || 0), 0)
    const discount = Math.min(subtotal, Number(q.discount) || 0)
    const taxable = subtotal - discount
    const pct = Number(q.gstPct) || 0
    const gst = q.inclusive ? taxable - taxable / (1 + pct / 100) : taxable * pct / 100
    const total = q.inclusive ? taxable : taxable + gst
    const r2 = (n: number) => Math.round(n * 100) / 100
    return { subtotal: r2(subtotal), discount: r2(discount), gst: r2(gst), total: r2(total) }
  }
  const saveQuoteEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!quoteEdit) return
    const lines = quoteEdit.lines.filter((l) => l.name.trim())
    if (!lines.length) { setModalError('Add at least one item.'); return }
    if (lines.some((l) => !(Number(l.qty) > 0) || !(Number(l.amount) >= 0))) { setModalError('Each item needs a quantity and an amount.'); return }
    setSaving(true); setModalError('')
    try {
      const t = quoteTotals({ ...quoteEdit, lines })
      const items = lines.map((l) => {
        const qty = Number(l.qty); const amount = Math.round(Number(l.amount) * 100) / 100; const rate = Math.round((amount / qty) * 100) / 100
        return { ...l.raw, name: l.name.trim(), qty, quantity: qty, price: rate, base_price: rate, line_total: amount }
      })
      await quotationService.update(quoteEdit.qt.id, { customerName: quoteEdit.name.trim(), phone: quoteEdit.phone.trim(), items, ...t, validUntil: quoteEdit.validUntil || null, notes: quoteEdit.notes.trim() })
      void auditService.log({ action: 'record_edited', entityType: 'quotations', entityId: quoteEdit.qt.quotationNumber, newValue: { ...t, items: items.length } })
      setNotice(`${quoteEdit.qt.quotationNumber} updated.`)
      setQuoteEdit(null)
      void load()
    } catch (err) { setModalError(getErrorMessage(err, 'Unable to save the quotation')) } finally { setSaving(false) }
  }
  // Eye: details drawer (Print / View Bill / WhatsApp), same as the purchase details
  const [drawer, setDrawer] = useState<{ doc: DeskReceipt; send?: () => void } | null>(null)
  const eyeBtn = (d: DeskReceipt, send?: () => void) => (
    <button className={`${iconBtn} bg-black/5 text-[#000000] hover:bg-black/10`} title="View details" onClick={() => setDrawer({ doc: d, send })}><EyeIcon className="w-4 h-4" /></button>
  )
  const slipText = (d: DeskReceipt) => [
    `🧾 *${d.title} — ${shopName()}*`, '', `Dear ${d.customerName || 'Customer'},`, '', `*No:* ${d.number}`, `*Date:* ${d.date}`,
    ...deskRows(d).filter(([, v]) => v).map(([k, v]) => `*${k}:* ${v}`),
    ...(d.totals?.length ? ['', ...d.totals.map(([k, v]) => `*${k}:* ${v}`)] : []),
    '', 'Thank you!',
  ].join('\n')
  const waBtn = (d: DeskReceipt, send?: () => void) => (
    <button className={`${iconBtn} bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20 disabled:opacity-30 disabled:cursor-not-allowed`} title={d.phone ? 'Send on WhatsApp' : 'No phone number'} disabled={!d.phone}
      onClick={() => send ? send() : sendWhatsApp(d.phone || '', slipText(d))}><WhatsAppIcon className="w-4 h-4" /></button>
  )

  // Admin only: permanently remove a record from one of the lists below.
  const deleteRecord = async (table: DeskTable, id: string, number: string, what: string, warning = '') => {
    if (!isAdmin) return
    if (!window.confirm(`Delete ${what} ${number}? This cannot be undone.${warning ? `\n\n${warning}` : ''}`)) return
    try {
      await deleteDeskRecord(table, id)
      void auditService.log({ action: 'record_deleted', entityType: table, entityId: number, note: what })
      const drop = <T extends { id: string }>(rows: T[]) => rows.filter((r) => r.id !== id)
      if (table === 'quotations') setQuotations(drop)
      if (table === 'sales_returns') setReturns(drop)
      if (table === 'old_gold_exchanges') setOldGold(drop)
      if (table === 'customer_advances') setAdvances(drop)
      if (table === 'repairs') setRepairs(drop)
      setNotice(`${number} deleted.`)
    } catch (err) { setError(getErrorMessage(err, 'Unable to delete')) }
  }
  const deleteBtn = (onClick: () => void) => (
    <button className={`${iconBtn} bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20 disabled:opacity-30 disabled:cursor-not-allowed`} disabled={!isAdmin} title={isAdmin ? 'Delete' : 'Only the admin can delete'} onClick={onClick}><Trash2 size={15} /></button>
  )

  const setQuotationStatus = async (qt: Quotation, status: Quotation['status']) => {
    try {
      await quotationService.setStatus(qt.id, status)
      setQuotations((rows) => rows.map((r) => (r.id === qt.id ? { ...r, status } : r)))
    } catch (err) { setError(getErrorMessage(err, 'Unable to update quotation')) }
  }

  // ── Returns & exchanges ──────────────────────────────────────────────────
  type ReturnOrder = { id: string; invoiceNo: string; customerName: string; phone: string; createdAt: string; total: number; items: ReturnType<typeof normalizeStructuredOrderItem>[] }
  const [returnOpen, setReturnOpen] = useState(false)
  const [returnLookup, setReturnLookup] = useState('')
  const [returnOrders, setReturnOrders] = useState<ReturnOrder[]>([])
  const [returnOrder, setReturnOrder] = useState<ReturnOrder | null>(null)
  const [alreadyReturned, setAlreadyReturned] = useState<Record<number, number>>({})
  // Refunds already recorded on the chosen invoice (pending or approved); null until checked.
  const [alreadyRefunded, setAlreadyRefunded] = useState<number | null>(null)
  const [returnQty, setReturnQty] = useState<Record<number, string>>({})
  const [returnAmount, setReturnAmount] = useState('')
  const [returnType, setReturnType] = useState<'refund' | 'exchange'>('refund')
  const [returnMethod, setReturnMethod] = useState<string>('cash')
  const [returnSplit, setReturnSplit] = useState<SplitAmounts>({})
  const [returnReason, setReturnReason] = useState('')
  // Customer on the return (filled from the invoice when one is chosen, editable either way).
  const [returnCustomer, setReturnCustomer] = useState({ phone: '', name: '' })
  // Items typed in when there is no invoice to pick them from.
  const emptyManualLine = { name: '', weight: '', amount: '' }
  const [manualLines, setManualLines] = useState([emptyManualLine])

  const openReturn = () => {
    setReturnOpen(true); setReturnLookup(''); setReturnOrders([]); setReturnOrder(null); setReturnQty({}); setReturnAmount('')
    setReturnType('refund'); setReturnMethod('cash'); setReturnReason(''); setModalError('')
    setReturnCustomer({ phone: '', name: '' }); setManualLines([emptyManualLine])
  }
  const findInvoice = async () => {
    // Characters that would break the search filter are dropped.
    const raw = returnLookup.trim().replace(/[,()%*\\]/g, '')
    if (!raw) return
    setModalError('')
    const digits = raw.replace(/\D/g, '')
    const { data, error: qErr } = await supabase.from('orders')
      .select('id, invoice_no, customer_name, phone, created_at, items, status, total')
      .or(`invoice_no.ilike.%${raw}%${digits && digits !== raw ? `,invoice_no.ilike.%${digits}%` : ''}${digits.length >= 6 ? `,phone.ilike.%${digits}%` : ''}`)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(10)
    if (qErr) { setModalError(qErr.message); return }
    const found = (data || []).map((o) => ({
      id: String(o.id), invoiceNo: String(o.invoice_no), customerName: String(o.customer_name || ''), phone: String(o.phone || ''), createdAt: String(o.created_at), total: Number(o.total) || 0,
      items: (Array.isArray(o.items) ? o.items : []).map((it: Record<string, unknown>) => normalizeStructuredOrderItem(it)),
    }))
    setReturnOrders(found)
    if (!found.length) setModalError('No invoice found for that number or phone.')
    if (found.length === 1) void chooseReturnOrder(found[0])
  }
  const chooseReturnOrder = async (o: ReturnOrder) => {
    setReturnOrder(o)
    setReturnCustomer((c) => ({ phone: c.phone.trim() || o.phone, name: c.name.trim() || o.customerName }))
    setReturnQty({})
    setAlreadyReturned({})
    setAlreadyRefunded(null)
    try {
      const prev = (await returnService.listForOrder(o.id)).filter((r) => r.status !== 'rejected')
      const counts: Record<number, number> = {}
      prev.forEach((r) => r.items.forEach((l) => { counts[l.line] = (counts[l.line] || 0) + Number(l.quantity || 0) }))
      setAlreadyReturned(counts)
      setAlreadyRefunded(prev.reduce((sum, r) => sum + r.refundAmount, 0))
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to check earlier returns'))
    }
  }
  const returnLines: ReturnLine[] = useMemo(() => {
    if (!returnOrder) {
      // No invoice: the typed items (not linked to stock).
      return manualLines.flatMap((l, idx) => {
        const amount = Math.round((Number(l.amount) || 0) * 100) / 100
        if (!l.name.trim() || !(amount > 0)) return []
        const weight = Number(l.weight) || 0
        return [{
          line: idx, name: weight > 0 ? `${l.name.trim()} (${formatWeight(weight)})` : l.name.trim(), quantity: 1, soldQuantity: 1,
          lineTotal: amount, amount, product_id: null, variant_id: null, is_manual: true, jewellery: null,
        }]
      })
    }
    return returnOrder.items.flatMap((it, idx) => {
      const qty = Number(returnQty[idx] || 0)
      if (!(qty > 0)) return []
      const unit = it.quantity > 0 ? it.line_total / it.quantity : it.line_total
      return [{
        line: idx, name: it.name, quantity: qty, soldQuantity: it.quantity, lineTotal: it.line_total,
        amount: Math.round(unit * qty * 100) / 100, product_id: it.product_id, variant_id: it.variant_id,
        is_manual: it.source === 'manual', jewellery: it.jewellery || null,
      }]
    })
  }, [returnOrder, returnQty, manualLines])
  const defaultReturnAmount = returnLines.reduce((s, l) => s + l.amount, 0)

  const submitReturn = async (event: FormEvent) => {
    event.preventDefault()
    const phone = normalizePhone(returnCustomer.phone) || (returnOrder && !returnCustomer.phone.trim() ? returnOrder.phone : '')
    if (!returnOrder && !phone) { setModalError('Enter the customer\'s mobile number.'); return }
    if (returnCustomer.phone.trim() && !normalizePhone(returnCustomer.phone)) { setModalError('Enter a valid mobile number.'); return }
    if (returnOrder && alreadyRefunded === null) { setModalError('Earlier returns on this invoice could not be checked. Choose the invoice again.'); return }
    if (!returnLines.length) { setModalError(returnOrder ? 'Enter the quantity being returned for at least one item.' : 'Enter at least one item with its amount.'); return }
    if (returnOrder) {
      for (const l of returnLines) {
        const left = l.soldQuantity - (alreadyReturned[l.line] || 0)
        if (l.quantity > left) { setModalError(`${l.name}: only ${left} left to return on this invoice.`); return }
      }
    }
    // Never refund more than the customer paid on the invoice, less earlier returns (no invoice: no bill to cap against).
    const refundable = returnOrder ? Math.max(0, Math.round((returnOrder.total - (alreadyRefunded || 0)) * 100) / 100) : Infinity
    const amount = returnAmount.trim() === '' ? Math.min(defaultReturnAmount, refundable) : Number(returnAmount)
    if (!Number.isFinite(amount) || amount < 0) { setModalError('Enter a valid refund / exchange amount.'); return }
    if (returnOrder && amount > refundable + 0.009) { setModalError(`The most that can be refunded on this invoice is ${formatCurrency(refundable)} (bill total ${formatCurrency(returnOrder.total)}${alreadyRefunded ? `, ${formatCurrency(alreadyRefunded)} already returned` : ''}).`); return }
    if (!returnReason.trim()) { setModalError('Enter the reason for the return.'); return }
    if (returnType === 'refund') { const se = splitError(returnMethod as PaymentMode, returnSplit, amount); if (se) { setModalError(se); return } }
    setSaving(true)
    setModalError('')
    try {
      let created = await returnService.create({
        orderId: returnOrder?.id || null, invoiceNo: returnOrder?.invoiceNo || '', customerName: returnCustomer.name.trim() || returnOrder?.customerName || '', phone,
        items: returnLines, returnType, reason: returnType === 'refund' ? withSplit(returnReason, returnSplit, returnMethod) : returnReason, refundAmount: amount, refundMethod: returnMethod,
      })
      void auditService.log({ action: 'return_created', entityType: 'sales_return', entityId: created.returnNumber, newValue: { invoice: returnOrder?.invoiceNo || 'none', type: returnType, amount }, note: returnReason })
      if (isAdmin) {
        created = await returnService.approve(created.id)
        void auditService.log({ action: 'return_approved', entityType: 'sales_return', entityId: created.returnNumber, newValue: { amount: created.refundAmount, type: created.returnType } })
      }
      setReturns((rows) => [created, ...rows])
      setReturnOpen(false)
      setNotice(isAdmin
        ? `${created.returnNumber} recorded and approved.${created.returnType === 'exchange' ? ` ${formatCurrency(created.refundAmount)} added as exchange credit — apply it on the new bill (Advances).` : ''}`
        : `${created.returnNumber} recorded. Waiting for admin approval.`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to record the return'))
    } finally {
      setSaving(false)
    }
  }
  const decideReturn = async (r: SalesReturn, approve: boolean) => {
    if (!window.confirm(`${approve ? 'Approve' : 'Reject'} return ${r.returnNumber} for ${formatCurrency(r.refundAmount)}?`)) return
    try {
      const updated = approve ? await returnService.approve(r.id) : await returnService.reject(r.id)
      void auditService.log({ action: approve ? 'return_approved' : 'return_rejected', entityType: 'sales_return', entityId: r.returnNumber, newValue: { amount: r.refundAmount, type: r.returnType } })
      setReturns((rows) => rows.map((x) => (x.id === r.id ? updated : x)))
    } catch (err) { setError(getErrorMessage(err, 'Unable to update the return')) }
  }
  const returnDoc = (r: SalesReturn): DeskReceipt => ({
    title: r.returnType === 'exchange' ? 'Exchange Slip' : 'Return Slip', number: r.returnNumber, date: fmtDate(r.createdAt, true),
    customerName: r.customerName, phone: r.phone,
    rows: [['Original Invoice', r.invoiceNo ? formatInvoiceNo(r.invoiceNo) : 'Not given'], ...r.items.map((l): [string, string] => {
      const j = readJewellerySnapshot(l.jewellery)
      return [`${l.name} × ${l.quantity}`, `${formatCurrency(l.amount)}${j ? ` (${formatWeight(j.net_weight)} @ ${formatCurrency(j.rate_per_gram)}/g)` : ''}`]
    }), ['Reason', stripSplitNote(r.reason)], ['Status', r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending approval']],
    totals: [...(r.returnType === 'exchange' ? [] : splitRows(r.reason, 'Refunded')), [r.returnType === 'exchange' ? 'Exchange Credit' : `Refund (${formatPaymentMode(r.refundMethod)})`, formatCurrency(r.refundAmount)]],
    footer: 'The original invoice remains unchanged.',
  })

  // ── Old gold ─────────────────────────────────────────────────────────────
  // Billing = taken as part-payment on a bill (recorded from the Billing Panel).
  // Counter = bought here without a bill: paid out now, or kept as store credit (an advance).
  const rates = useMetalRateStore((s) => s.rates)
  const [ogFilter, setOgFilter] = useState<'all' | 'billing' | 'counter'>('all')
  const emptyOldGold = { phone: '', name: '', description: '', metalType: 'gold', purity: '22K', testedPurity: '', grossWeight: '', stoneWeight: '', meltingDeduction: '', exchangeRate: '', otherDeduction: '', settlement: 'paid' as 'paid' | 'credit', payoutMethod: 'cash' }
  const [ogOpen, setOgOpen] = useState(false)
  const [ogForm, setOgForm] = useState(emptyOldGold)
  const [ogSplit, setOgSplit] = useState<SplitAmounts>({})
  const ogSuggestedRate = suggestOldGoldRate(ogForm.metalType, ogForm.purity, Number(ogForm.testedPurity), rates)
  const ogNet = calculateNetWeight(Number(ogForm.grossWeight) || 0, Number(ogForm.stoneWeight) || 0)
  const ogRate = ogForm.exchangeRate.trim() === '' ? ogSuggestedRate : Number(ogForm.exchangeRate) || 0
  const ogPreview = calculateOldGoldValue({ netWeight: ogNet, meltingDeductionPercent: Number(ogForm.meltingDeduction) || 0, exchangeRate: ogRate, otherDeduction: Number(ogForm.otherDeduction) || 0 })
  const ogSourceCounts = { all: oldGold.length, billing: oldGold.filter((x) => x.source === 'billing').length, counter: oldGold.filter((x) => x.source === 'counter').length }
  const visibleOldGold = oldGold.filter((x) => (ogFilter === 'all' || x.source === ogFilter) && matches(x.exchangeNumber, x.invoiceNo, x.customerName, x.phone) && pass(x.createdAt, [x.exchangeNumber, x.invoiceNo], x.customerName, x.phone, x.settlement || 'billing'))

  const oldGoldDoc = (x: OldGoldRecord, creditReceipt?: string): DeskReceipt => ({
    title: x.source === 'counter' ? 'Old Gold Purchase' : 'Old Gold Exchange', number: x.exchangeNumber, date: fmtDate(x.createdAt, true),
    customerName: x.customerName, phone: x.phone,
    rows: [
      ...(x.invoiceNo ? [['Against Invoice', formatInvoiceNo(x.invoiceNo)] as [string, string]] : []),
      ['Metal', `${metalLabel(normalizeMetalType(x.metalType), x.purity)}${x.testedPurity != null ? ` (tested ${x.testedPurity}%)` : ''}`],
      ...(stripSplitNote(x.description) ? [['Item', stripSplitNote(x.description)] as [string, string]] : []),
      ['Gross / Stone', `${formatWeight(x.grossWeight)} / ${formatWeight(x.stoneWeight)}`], ['Net Weight', formatWeight(x.netWeight)],
      ['Melting Loss', `${x.meltingDeductionPercent}%`], ['Rate', `${formatCurrency(x.exchangeRate)}/g`],
      ...(x.otherDeduction ? [['Other Deduction', formatCurrency(x.otherDeduction)] as [string, string]] : []),
    ],
    totals: [...(x.source === 'counter' && x.settlement === 'paid' ? splitRows(x.description) : []), [x.source === 'billing' ? 'Adjusted on bill' : x.settlement === 'credit' ? `Store credit${creditReceipt ? ` (${creditReceipt})` : ''}` : `Paid (${formatPaymentMode(x.payoutMethod)})`, formatCurrency(x.netValue)]],
    footer: x.source === 'billing' ? 'Value adjusted against the invoice above.' : x.settlement === 'credit' ? 'Credit is adjusted against your next purchase.' : 'Old gold purchased by the store.',
  })
  const submitOldGold = async (event: FormEvent) => {
    event.preventDefault()
    const phone = normalizePhone(ogForm.phone)
    if (!phone) { setModalError('Enter a valid mobile number.'); return }
    if (ogNet <= 0) { setModalError('Enter the old gold weight.'); return }
    if (ogRate <= 0) { setModalError('Enter the exchange rate (no metal rate set for today).'); return }
    if (ogPreview.value <= 0) { setModalError('The old gold value must be more than zero.'); return }
    if (ogForm.settlement === 'paid') { const se = splitError(ogForm.payoutMethod as PaymentMode, ogSplit, ogPreview.value); if (se) { setModalError(se); return } }
    setSaving(true)
    setModalError('')
    try {
      const { exchange, advance } = await oldGoldService.recordCounter({
        description: ogForm.settlement === 'paid' ? withSplit(ogForm.description.trim(), ogSplit, ogForm.payoutMethod) : ogForm.description.trim(), metalType: ogForm.metalType, purity: ogForm.metalType === 'gold' ? ogForm.purity : STANDARD_PURITY,
        testedPurity: ogForm.testedPurity.trim() === '' ? null : Number(ogForm.testedPurity),
        grossWeight: Number(ogForm.grossWeight) || 0, stoneWeight: Number(ogForm.stoneWeight) || 0,
        meltingDeductionPercent: Number(ogForm.meltingDeduction) || 0, exchangeRate: ogRate, otherDeduction: Number(ogForm.otherDeduction) || 0,
      }, { customerName: ogForm.name, phone }, ogForm.settlement, ogForm.payoutMethod)
      void auditService.log({ action: 'old_gold_purchased', entityType: 'old_gold_exchange', entityId: exchange.exchangeNumber, newValue: { value: exchange.netValue, settlement: exchange.settlement, credit: advance?.receiptNumber } })
      setOldGold((rows) => [exchange, ...rows])
      setOgOpen(false)
      setNotice(advance
        ? `${exchange.exchangeNumber} recorded. ${formatCurrency(exchange.netValue)} added as store credit ${advance.receiptNumber} — apply it on the customer's next bill (Advances).`
        : `${exchange.exchangeNumber} recorded. Pay the customer ${formatCurrency(exchange.netValue)} by ${formatPaymentMode(exchange.payoutMethod)}.`)
      viewDoc(oldGoldDoc(exchange, advance?.receiptNumber))
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to record the old gold purchase'))
    } finally {
      setSaving(false)
    }
  }

  // ── Advances ─────────────────────────────────────────────────────────────
  const [advanceOpen, setAdvanceOpen] = useState(false)
  const [advanceForm, setAdvanceForm] = useState({ phone: '', name: '', amount: '', method: 'cash', purpose: '', notes: '' })
  const [advanceCreated, setAdvanceCreated] = useState<CustomerAdvance | null>(null)
  const [advanceSplit, setAdvanceSplit] = useState<SplitAmounts>({})
  const submitAdvance = async (event: FormEvent) => {
    event.preventDefault()
    const phone = normalizePhone(advanceForm.phone)
    const amount = Number(advanceForm.amount)
    if (!phone) { setModalError('Enter a valid mobile number.'); return }
    if (!Number.isFinite(amount) || amount <= 0) { setModalError('Enter the advance amount.'); return }
    const advSplitErr = splitError(advanceForm.method as PaymentMode, advanceSplit, amount)
    if (advSplitErr) { setModalError(advSplitErr); return }
    const cashPart = advanceForm.method === 'cash' ? amount : advanceForm.method === 'mixed' ? Number(advanceSplit.cash) || 0 : 0
    if (cashPart > 0) {
      const cashRule = cashLimitCheck(cashPart, role, useSettingsStore.getState().settings?.posPermissions)
      if (cashRule.blocked) { setModalError(cashRule.blocked); return }
      if (cashRule.needsConfirm && !window.confirm(`Accept ${formatCurrency(amount)} in cash? This is above the cash limit.`)) return
    }
    setSaving(true)
    setModalError('')
    try {
      const created = await advanceService.create({ customerName: advanceForm.name, phone, amount, paymentMethod: advanceForm.method, purpose: withSplit(advanceForm.purpose, advanceSplit, advanceForm.method), notes: advanceForm.notes })
      setAdvances((rows) => [created, ...rows])
      setAdvanceOpen(false)
      setAdvanceCreated(created)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to save the advance'))
    } finally {
      setSaving(false)
    }
  }
  const advanceDoc = (a: CustomerAdvance): DeskReceipt => ({
    title: a.source === 'exchange' ? 'Exchange Credit' : a.source === 'old_gold' ? 'Old Gold Credit' : a.source === 'gift_voucher' ? 'Gift Voucher' : 'Advance Receipt', number: a.receiptNumber, date: fmtDate(a.createdAt, true),
    customerName: a.customerName, phone: a.phone,
    rows: [['Purpose', stripSplitNote(a.purpose) || '—'], ['Payment', formatPaymentMode(a.paymentMethod)], ['Used on bills', formatCurrency(a.amountUsed)]],
    totals: [...splitRows(a.purpose), ['Amount', formatCurrency(a.amount)], ['Balance', formatCurrency(a.balance)]],
    footer: 'Adjusted against your next purchase. Not a tax invoice.',
  })
  const whatsappAdvance = (a: CustomerAdvance) => sendWhatsApp(a.phone,
    `💰 *Advance Received — ${shopName()}*\n\nDear ${a.customerName || 'Customer'},\n\n🧾 *Receipt No:* ${a.receiptNumber}\n💵 *Amount:* ₹ ${a.amount.toFixed(2)} (${formatPaymentMode(a.paymentMethod)})\n${a.purpose ? `📌 *Purpose:* ${a.purpose}\n` : ''}📊 *Balance available:* ₹ ${a.balance.toFixed(2)}\n\nThis amount will be adjusted against your purchase. Thank you!`)
  const cancelAdvance = async (a: CustomerAdvance) => {
    const reason = window.prompt(`Cancel advance ${a.receiptNumber} (${formatCurrency(a.amount)})? Enter the reason (e.g. refunded to customer):`)
    if (!reason) return
    try {
      const updated = await advanceService.cancel(a.id, reason)
      void auditService.log({ action: 'advance_cancelled', entityType: 'customer_advance', entityId: a.receiptNumber, oldValue: { amount: a.amount }, note: reason })
      setAdvances((rows) => rows.map((x) => (x.id === a.id ? updated : x)))
    } catch (err) { setError(getErrorMessage(err, 'Unable to cancel the advance')) }
  }

  // ── Repairs ──────────────────────────────────────────────────────────────
  const emptyRepair = { phone: '', name: '', itemName: '', description: '', metalType: 'gold', weight: '', expectedDate: '', charge: '', advance: '', notes: '', assignedTo: '', invoiceNo: '' }
  const [repairOpen, setRepairOpen] = useState(false)
  const [repairForm, setRepairForm] = useState(emptyRepair)
  const [repairEdit, setRepairEdit] = useState<Repair | null>(null)
  const [repairEditForm, setRepairEditForm] = useState({ charge: '', advance: '', expectedDate: '', assignedTo: '' })
  const submitRepair = async (event: FormEvent) => {
    event.preventDefault()
    const phone = normalizePhone(repairForm.phone)
    if (!phone) { setModalError('Enter a valid mobile number.'); return }
    if (!repairForm.itemName.trim()) { setModalError('Enter the item being repaired.'); return }
    const charge = Number(repairForm.charge) || 0
    const advance = Number(repairForm.advance) || 0
    if (charge < 0 || advance < 0) { setModalError('Amounts cannot be negative.'); return }
    setSaving(true)
    setModalError('')
    try {
      const created = await repairService.create({
        customerName: repairForm.name, phone, itemName: repairForm.itemName, description: repairForm.description, metalType: repairForm.metalType,
        weight: Number(repairForm.weight) || 0, expectedDate: repairForm.expectedDate || null, repairCharge: charge, advancePaid: advance, notes: repairForm.notes,
        assignedTo: repairForm.assignedTo, invoiceNo: repairForm.invoiceNo,
      })
      setRepairs((rows) => [created, ...rows])
      setRepairOpen(false)
      setNotice(`${created.repairNumber} received for ${created.customerName || created.phone}.`)
      viewDoc(repairDoc(created))
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to save the repair'))
    } finally {
      setSaving(false)
    }
  }
  const updateRepair = async (r: Repair, patch: Parameters<typeof repairService.update>[1]) => {
    try {
      const updated = await repairService.update(r.id, patch)
      setRepairs((rows) => rows.map((x) => (x.id === r.id ? updated : x)))
      return updated
    } catch (err) { setError(getErrorMessage(err, 'Unable to update the repair')); return null }
  }
  const submitRepairEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!repairEdit) return
    const updated = await updateRepair(repairEdit, {
      repairCharge: Math.max(0, Number(repairEditForm.charge) || 0), advancePaid: Math.max(0, Number(repairEditForm.advance) || 0),
      expectedDate: repairEditForm.expectedDate || null, assignedTo: repairEditForm.assignedTo,
    })
    if (updated) setRepairEdit(null)
  }
  const repairDoc = (r: Repair): DeskReceipt => ({
    title: 'Repair Receipt', number: r.repairNumber, date: fmtDate(r.receivedDate), customerName: r.customerName, phone: r.phone,
    rows: [['Item', r.itemName], ...(r.weight ? [['Weight', formatWeight(r.weight)] as [string, string]] : []), ['Work', r.description || '—'],
      ...(r.invoiceNo ? [['Bought on', formatInvoiceNo(r.invoiceNo)] as [string, string]] : []),
      ['Expected', fmtDate(r.expectedDate)], ['Status', REPAIR_STATUS_LABELS[r.status]]],
    totals: [['Repair Charge', formatCurrency(r.repairCharge)], ['Advance', formatCurrency(r.advancePaid)], ['Balance', formatCurrency(r.balance)]],
    footer: 'Please bring this receipt when collecting your item.',
  })
  const whatsappRepair = (r: Repair) => sendWhatsApp(r.phone, r.status === 'ready'
    ? `✅ *Repair Ready — ${shopName()}*\n\nDear ${r.customerName || 'Customer'}, your ${r.itemName} (${r.repairNumber}) is ready for collection.\n💰 *Balance to pay:* ₹ ${r.balance.toFixed(2)}\n\nThank you!`
    : `🔧 *Repair Received — ${shopName()}*\n\nDear ${r.customerName || 'Customer'},\n\n🧾 *Repair No:* ${r.repairNumber}\n💍 *Item:* ${r.itemName}${r.weight ? ` (${formatWeight(r.weight)})` : ''}\n📅 *Expected:* ${fmtDate(r.expectedDate)}\n💰 *Charge:* ₹ ${r.repairCharge.toFixed(2)} · Advance ₹ ${r.advancePaid.toFixed(2)} · Balance ₹ ${r.balance.toFixed(2)}\n\nWe will message you when it is ready.`)

  // ── Export ───────────────────────────────────────────────────────────────
  const exportCsv = () => {
    const d = new Date().toISOString().slice(0, 10)
    if (tab === 'quotations') downloadCsv(`quotations_${d}.csv`, [['No', 'Date', 'Customer', 'Phone', 'Items', 'Total (INR)', 'Valid Until', 'Status'],
      ...quotations.map((x) => [x.quotationNumber, csvDate(x.createdAt), x.customerName, csvPhone(x.phone), x.items.length, x.total.toFixed(2), csvDate(x.validUntil), x.status])])
    if (tab === 'returns') downloadCsv(`returns_${d}.csv`, [['No', 'Date', 'Invoice', 'Customer', 'Type', 'Amount (INR)', 'Reason', 'Status', 'By', 'Approved By'],
      ...returns.map((x) => [x.returnNumber, csvDate(x.createdAt, true), x.invoiceNo ? formatInvoiceNo(x.invoiceNo) : 'No invoice', x.customerName, x.returnType, x.refundAmount.toFixed(2), x.reason, x.status, x.createdBy, x.approvedBy])])
    if (tab === 'old_gold') downloadCsv(`old_gold_${d}.csv`, [['No', 'Date', 'Source', 'Settlement', 'Invoice', 'Customer', 'Metal', 'Purity', 'Tested %', 'Gross (g)', 'Stone (g)', 'Net (g)', 'Melting %', 'Rate / g', 'Deduction', 'Value (INR)'],
      ...visibleOldGold.map((x) => [x.exchangeNumber, csvDate(x.createdAt, true), x.source === 'billing' ? 'Billing exchange' : 'Counter purchase',
        x.source === 'billing' ? 'On bill' : x.settlement === 'credit' ? 'Store credit' : `Paid ${formatPaymentMode(x.payoutMethod)}`, x.invoiceNo ? formatInvoiceNo(x.invoiceNo) : '', x.customerName, x.metalType, x.purity, x.testedPurity ?? '', x.grossWeight, x.stoneWeight, x.netWeight, x.meltingDeductionPercent, x.exchangeRate, x.otherDeduction, x.netValue.toFixed(2)])])
    if (tab === 'advances') downloadCsv(`advances_${d}.csv`, [['Receipt', 'Date', 'Customer', 'Phone', 'Amount', 'Used', 'Balance', 'Method', 'Purpose', 'Status'],
      ...advances.map((x) => [x.receiptNumber, csvDate(x.createdAt), x.customerName, csvPhone(x.phone), x.amount.toFixed(2), x.amountUsed.toFixed(2), x.balance.toFixed(2), formatPaymentMode(x.paymentMethod), x.purpose, x.status])])
    if (tab === 'repairs') downloadCsv(`repairs_${d}.csv`, [['No', 'Received', 'Customer', 'Phone', 'Item', 'Original Invoice', 'Assigned To', 'Expected', 'Charge', 'Advance', 'Balance', 'Status'],
      ...repairs.map((x) => [x.repairNumber, csvDate(x.receivedDate), x.customerName, csvPhone(x.phone), x.itemName, x.invoiceNo ? formatInvoiceNo(x.invoiceNo) : '', x.assignedTo, csvDate(x.expectedDate), x.repairCharge.toFixed(2), x.advancePaid.toFixed(2), x.balance.toFixed(2), REPAIR_STATUS_LABELS[x.status]])])
  }

  const statusChip = (text: string, tone: 'green' | 'amber' | 'red' | 'gray' | 'blue') => {
    const cls = { green: 'bg-emerald-50 text-emerald-700 border-emerald-200', amber: 'bg-amber-50 text-amber-800 border-amber-200', red: 'bg-red-50 text-red-700 border-red-200', gray: 'bg-gray-100 text-gray-600 border-black/10', blue: 'bg-blue-50 text-blue-700 border-blue-200' }[tone]
    return <span className={`inline-block rounded-xl border px-2.5 py-1 text-xs font-black ${cls}`}>{text}</span>
  }

  const newButton = tab === 'returns' ? { label: 'New Return / Exchange', onClick: openReturn }
    : tab === 'advances' ? { label: 'New Advance', onClick: () => { setAdvanceForm({ phone: '', name: '', amount: '', method: 'cash', purpose: '', notes: '' }); setModalError(''); setAdvanceOpen(true) } }
      : tab === 'old_gold' ? { label: 'New Old Gold Purchase', onClick: () => { setOgForm(emptyOldGold); setModalError(''); setOgOpen(true) } }
      : tab === 'repairs' ? { label: 'New Repair', onClick: () => { setRepairForm(emptyRepair); setModalError(''); setRepairOpen(true) } }
        : null

  const visibleTabs = TABS.filter((t) => sections.includes(t.key))
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {embedded ? (
        visibleTabs.length > 1 ? (
          <div className="inline-flex items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
            {visibleTabs.map(({ key, label, icon: Icon }) => (
              <button key={key} onClick={() => setTab(key)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs whitespace-nowrap transition-all cursor-pointer ${tab === key ? 'bg-white text-[#111111] font-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        ) : <span />
      ) : (
        <div className="min-w-0">
          <h2 className="text-[28px] font-black text-[#000000] tracking-tight">{visibleTabs.length === 1 ? visibleTabs[0].label : 'Sales Desk'}</h2>
          <p className="mt-1 text-xs font-semibold text-black/60">{tab === 'quotations' ? 'Price offers for your customers: share, print and bill them at the quoted gold rate.' : 'Original invoices are never changed.'}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {tab === 'quotations' && !embedded && (
          <PeriodBar preset={period} from={range.from} to={range.to} onPreset={setPeriod}
            onFrom={(v) => { setPeriodFrom(v); setPeriodTo(range.to); setPeriod('custom') }}
            onTo={(v) => { setPeriodTo(v); setPeriodFrom(range.from); setPeriod('custom') }}
            onExport={exportCsv} alignEnd />
        )}
        {newButton && (
          <button onClick={newButton.onClick} className="flex h-10 items-center gap-2 rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] px-4 text-xs font-black uppercase tracking-wider text-white cursor-pointer">
            <Plus size={16} /> {newButton.label}
          </button>
        )}
        <button onClick={() => void load()} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#F3F4F6] hover:bg-[#E5E7EB] px-3 text-xs font-bold text-[#111111] cursor-pointer" title="Refresh">
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>
    </div>

    {!(tab === 'quotations' && !embedded) && <div className="flex flex-wrap items-center justify-between gap-3">
      {!embedded && visibleTabs.length > 1 && (
        <div className="inline-flex items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
          {visibleTabs.map(({ key, label, icon: Icon }) => (
            <button key={key} onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs whitespace-nowrap transition-all cursor-pointer ${tab === key ? 'bg-white text-[#111111] font-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
    )}
      <PeriodBar
        preset={period}
        from={range.from}
        to={range.to}
        onPreset={setPeriod}
        onFrom={(v) => { setPeriodFrom(v); setPeriodTo(range.to); setPeriod('custom') }}
        onTo={(v) => { setPeriodTo(v); setPeriodFrom(range.from); setPeriod('custom') }}
        onExport={exportCsv}
        />
    </div>}

    {/* Summary boxes for the open section (Quotations follows RNR: filters and the list only) */}
    {tab !== 'quotations' && (() => {
      const today = new Date().toISOString().slice(0, 10)
      const sum = (n: number[]) => n.reduce((a, b) => a + b, 0)
      const cards: Array<[string, string, React.ReactNode, string]> =
        tab === 'returns' ? [
          ['Total Returns', String(returns.length), <RotateCcw key="a" className="w-5 h-5 text-[#000000]" />, 'bg-black/5'],
          ['Pending Approval', String(returns.filter((x) => x.status === 'pending').length), <Receipt key="b" className="w-5 h-5 text-[#D97706]" />, 'bg-[#FEF3C7]'],
          ['Refunded', formatCurrency(sum(returns.filter((x) => x.status === 'approved' && x.returnType !== 'exchange').map((x) => x.refundAmount))), <Wallet key="c" className="w-5 h-5 text-[#DC2626]" />, 'bg-[#FEE2E2]'],
          ['Exchange Credit', formatCurrency(sum(returns.filter((x) => x.status === 'approved' && x.returnType === 'exchange').map((x) => x.refundAmount))), <CheckCircle2 key="d" className="w-5 h-5 text-[#16A34A]" />, 'bg-[#DCFCE7]'],
        ] : tab === 'old_gold' ? [
          ['Old Gold Records', String(oldGold.length), <Scale key="a" className="w-5 h-5 text-[#000000]" />, 'bg-black/5'],
          ['Value Taken In', formatCurrency(sum(oldGold.map((x) => x.netValue))), <Wallet key="b" className="w-5 h-5 text-[#B45309]" />, 'bg-[#FEF3C7]'],
          ['Net Weight', formatWeight(sum(oldGold.map((x) => x.netWeight))), <Scale key="c" className="w-5 h-5 text-[#2563EB]" />, 'bg-[#DBEAFE]'],
          ['Paid Out / Credit', `${formatCurrency(sum(oldGold.filter((x) => x.settlement === 'paid').map((x) => x.netValue)))} / ${formatCurrency(sum(oldGold.filter((x) => x.settlement === 'credit').map((x) => x.netValue)))}`, <Receipt key="d" className="w-5 h-5 text-[#16A34A]" />, 'bg-[#DCFCE7]'],
        ] : tab === 'advances' ? [
          ['Available Balance', formatCurrency(sum(advances.filter((x) => x.status === 'active').map((x) => x.balance))), <Wallet key="a" className="w-5 h-5 text-[#16A34A]" />, 'bg-[#DCFCE7]'],
          ['Total Received', formatCurrency(sum(advances.filter((x) => x.status !== 'cancelled').map((x) => x.amount))), <Receipt key="b" className="w-5 h-5 text-[#000000]" />, 'bg-black/5'],
          ['Used on Bills', formatCurrency(sum(advances.map((x) => x.amountUsed))), <CheckCircle2 key="c" className="w-5 h-5 text-[#2563EB]" />, 'bg-[#DBEAFE]'],
          ['Active Advances', String(advances.filter((x) => x.status === 'active').length), <FileText key="d" className="w-5 h-5 text-[#B45309]" />, 'bg-[#FEF3C7]'],
        ] : [
          ['Open Repairs', String(repairs.filter((x) => x.status !== 'delivered' && x.status !== 'cancelled').length), <Hammer key="a" className="w-5 h-5 text-[#000000]" />, 'bg-black/5'],
          ['Ready to Collect', String(repairs.filter((x) => x.status === 'ready').length), <CheckCircle2 key="b" className="w-5 h-5 text-[#16A34A]" />, 'bg-[#DCFCE7]'],
          ['Overdue', String(repairs.filter((x) => x.expectedDate && x.expectedDate < today && x.status !== 'delivered' && x.status !== 'cancelled').length), <XCircle key="c" className="w-5 h-5 text-[#DC2626]" />, 'bg-[#FEE2E2]'],
          ['Charges to Collect', formatCurrency(sum(repairs.filter((x) => x.status !== 'delivered' && x.status !== 'cancelled').map((x) => Math.max(0, x.repairCharge - x.advancePaid)))), <Wallet key="d" className="w-5 h-5 text-[#B45309]" />, 'bg-[#FEF3C7]'],
        ]
      return (
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {cards.map(([label, value, icon, bg]) => (
            <div key={label} className="rounded-xl border border-black/10 bg-white p-4 shadow-xs flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-black/55">{label}</p>
                <p className="mt-1 text-lg sm:text-2xl font-black text-[#111111] break-words">{value}</p>
              </div>
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${bg} shrink-0`}>{icon}</div>
            </div>
          ))}
        </div>
      )
    })()}

    {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}
    {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</div>}

    {tab === 'quotations' ? (() => {
      const todayIso = new Date().toISOString().slice(0, 10)
      const qStatus = (x: Quotation) => x.status === 'open' && x.validUntil && x.validUntil < todayIso ? 'expired' : x.status
      const count = (k: string) => quotations.filter((x) => qStatus(x) === k).length
      const setLive = (patch: Partial<typeof draft>) => { const next = { ...draft, ...patch }; setDraft(next); setQuery(next) }
      const lab = 'mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black/70'
      return (
        <div className="grid grid-cols-2 gap-3 rounded-2xl border border-black/10 bg-white p-4 shadow-sm sm:gap-4 sm:p-5 lg:grid-cols-4">
          <label className="col-span-2 block sm:col-span-1">
            <span className={lab}>Search QT No</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-black/45" />
              <input className={`${filterInput} h-10 pl-9`} placeholder="e.g. QT000001" value={draft.number} onChange={(e) => setLive({ number: e.target.value })} />
            </span>
          </label>
          <label className="block"><span className={lab}>Customer Name</span><input className={`${filterInput} h-10`} placeholder="Search name..." value={draft.name} onChange={(e) => setLive({ name: e.target.value })} /></label>
          <label className="block"><span className={lab}>Customer Phone</span><input className={`${filterInput} h-10`} inputMode="tel" placeholder="Search phone..." value={draft.phone} onChange={(e) => setLive({ phone: e.target.value })} /></label>
          <label className="block"><span className={lab}>Status</span>
            <select className={`${filterInput} h-10 cursor-pointer font-bold`} value={statusTab} onChange={(e) => setStatusTab(e.target.value)}>
              <option value="all">All ({quotations.length})</option>
              <option value="open">Open ({count('open')})</option>
              <option value="expired">Expired ({count('expired')})</option>
              <option value="converted">Billed ({count('converted')})</option>
              <option value="cancelled">Cancelled ({count('cancelled')})</option>
            </select>
          </label>
        </div>
      )
    })() : <FilterCard
      tabs={{
          quotations: [['all', 'All'], ['open', 'Open'], ['converted', 'Billed'], ['cancelled', 'Cancelled']],
          returns: [['all', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']],
          old_gold: [['all', 'All'], ['billing', 'On a bill'], ['paid', 'Paid out'], ['credit', 'Store credit']],
          advances: [['all', 'All'], ['active', 'Available'], ['used', 'Fully used'], ['cancelled', 'Cancelled']],
          repairs: [['all', 'All'], ['received', 'Received'], ['in_repair', 'In repair'], ['ready', 'Ready'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']],
        }[tab].map(([id, label]) => ({ id, label }))}
      activeTab={statusTab}
      onTab={setStatusTab}
      onSearch={() => setQuery(draft)}
    >
      <FilterField label="Search Number / Invoice" search>
        <input className={`${filterInput} pl-9`} placeholder="e.g. QT000001, INV…" value={draft.number} onChange={(e) => setDraft((d) => ({ ...d, number: e.target.value }))} />
      </FilterField>
      <FilterField label="Customer Name">
        <input className={filterInput} placeholder="Search name..." value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
      </FilterField>
      <FilterField label="Customer Phone">
        <input className={filterInput} inputMode="tel" placeholder="Search phone..." value={draft.phone} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} />
      </FilterField>
    </FilterCard>}
    {(tab === 'old_gold' || (tab === 'returns' && !isAdmin)) && <div className="-mt-2">
      {tab === 'old_gold' && <>
        <div className="flex flex-wrap gap-2">
          {([['all', 'All'], ['billing', 'Billing exchange'], ['counter', 'Counter purchase']] as const).map(([key, label]) => (
            <button key={key} onClick={() => setOgFilter(key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-black transition-colors cursor-pointer ${ogFilter === key ? 'bg-[#A88426] text-white' : 'bg-[#F3F4F6] text-[#000000] hover:bg-black/10'}`}>
              {label} <span className="opacity-70">({ogSourceCounts[key]})</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] font-semibold text-[#000000]"><b>Billing exchange</b>: old gold taken as part-payment in the Billing Panel, linked to that invoice. <b>Counter purchase</b>: old gold bought here without a bill, paid to the customer or kept as store credit.</p>
      </>}
      {tab === 'returns' && !isAdmin && <p className="text-[11px] font-semibold text-black/60">Returns recorded by staff wait for admin approval before stock and refunds are updated.</p>}
    </div>}

    <div className="rounded-xl border border-black/10 bg-white shadow-sm flex flex-col">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          {tab === 'quotations' && (() => {
            const todayIso = new Date().toISOString().slice(0, 10)
            const qStatus = (x: Quotation) => x.status === 'open' && x.validUntil && x.validUntil < todayIso ? 'expired' : x.status
            const list = quotations.filter((x) => matches(x.quotationNumber, x.customerName, x.phone)
              && pass(x.createdAt, [x.quotationNumber], x.customerName, x.phone, qStatus(x)))
            const STATUS: Record<string, [string, string]> = {
              open: ['Open', 'border-[#D4AF37]/60 bg-[#FBF3DE] text-[#8A6A1E]'], expired: ['Expired', 'border-amber-300 bg-amber-50 text-amber-700'],
              converted: ['Billed', 'border-emerald-200 bg-emerald-50 text-emerald-700'], cancelled: ['Cancelled', 'border-black/10 bg-black/5 text-black/55'],
            }
            const cell = 'px-3 py-4'
            return <>
              <thead className="select-none border-b border-black/10 bg-[#F9FAFB] text-[10px] font-black uppercase tracking-wider text-black/70">
                <tr>{['QT No', 'Customer', 'Quotation Date', 'Valid Until', 'Items', 'Amount', 'Status', 'Actions'].map((h) => <th key={h} className={`px-3 py-3.5 first:pl-4 last:pr-4 whitespace-nowrap ${h === 'Amount' ? 'text-right' : h === 'Actions' ? 'text-center' : ''}`}>{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {loading ? emptyRow(8, 'Loading quotations…') : list.length === 0 ? emptyRow(8, quotations.length ? 'No quotations match your filters.' : 'No quotations yet. Create one from the Billing Panel.')
                  : list.map((x) => {
                    const st = qStatus(x)
                    const items = x.items.map((raw) => normalizeStructuredOrderItem(raw))
                    const grams = items.reduce((g, it) => g + (it.jewellery ? Number(it.jewellery.net_weight || 0) * Number(it.quantity || 1) : 0), 0)
                    return (
                      <tr key={x.id} className="transition-colors hover:bg-[#FBF3DE]/40">
                        <td className={`${cell} pl-4 whitespace-nowrap`}><p className="text-xs font-black tabular-nums text-[var(--accent-dark)]">{x.quotationNumber}</p><p className="text-[10px] font-semibold text-black/55">{x.createdBy}</p></td>
                        <td className={`${cell} text-xs font-bold text-black`}>{x.customerName || 'Walk-in customer'}<span className="block font-mono text-[10px] font-semibold text-black/60">{x.phone || '-'}</span></td>
                        <td className={`${cell} whitespace-nowrap text-xs font-bold text-black`}>{fmtDate(x.createdAt)}<span className="block text-[10px] font-semibold text-black/55">{new Date(x.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></td>
                        <td className={`${cell} whitespace-nowrap text-xs font-bold ${st === 'expired' ? 'text-amber-700' : 'text-black'}`}>{fmtDate(x.validUntil)}</td>
                        <td className={`${cell} max-w-[220px] text-xs`}>
                          <p className="truncate font-bold text-black" title={items.map((it) => it.name).join(', ')}>{items[0]?.name || '—'}{items.length > 1 ? ` +${items.length - 1}` : ''}</p>
                          {grams > 0 && <p className="text-[10px] font-bold text-[#8A6A1E]">{formatWeight(grams)} net</p>}
                        </td>
                        <td className={`${cell} whitespace-nowrap text-right text-sm font-black text-black`}>{formatCurrency(x.total)}</td>
                        <td className={cell}><span className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${STATUS[st]?.[1] || STATUS.cancelled[1]}`}>{STATUS[st]?.[0] || st}</span></td>
                        <td className={`${cell} pr-4`}><div className="flex items-center justify-center gap-1">
                          {eyeBtn(quotationDoc(x), () => quotationWhatsApp(x))}
                          <button className={`${iconBtn} bg-[#FBF3DE] text-[#8A6A1E] hover:bg-[#F3E5AB]`} title="Download A4 quotation (PDF)" onClick={() => void quotationPdf(x)}><FileText size={15} /></button>
                          {waBtn(quotationDoc(x), () => quotationWhatsApp(x))}
                          <button className={`${iconBtn} bg-[#2563EB]/10 text-[#2563EB] hover:bg-[#2563EB]/20 disabled:cursor-not-allowed disabled:opacity-40`} disabled={x.status !== 'open'} title={x.status === 'open' ? 'Edit quotation' : 'Billed or cancelled quotations cannot be edited'} onClick={() => openQuoteEdit(x)}><Edit2 className="w-4 h-4" /></button>
                          {x.status === 'open' && onBillQuotation
                            ? <button className="ml-1 inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg bg-[#A88426] px-2.5 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] cursor-pointer" title={st === 'expired' ? 'Bill now (expired: priced at today\'s rate)' : 'Bill now at the quoted prices'} onClick={() => onBillQuotation(x)}><Receipt size={13} /> Bill</button>
                            : <span className="ml-1 inline-flex h-8 items-center whitespace-nowrap rounded-lg bg-black/5 px-2.5 text-[10px] font-black uppercase tracking-wider text-black/55">{x.status === 'converted' ? 'Billed' : x.status === 'cancelled' ? 'Cancelled' : 'Open'}</span>}
                          <button className={`${iconBtn} ${moreRow === x.id ? 'bg-[#A88426] text-white' : 'bg-black/5 text-black hover:bg-black/10'}`} title={moreRow === x.id ? 'Fewer actions' : 'More actions'} aria-expanded={moreRow === x.id} onClick={() => setMoreRow((r) => r === x.id ? null : x.id)}><MoreHorizontal size={16} /></button>
                          {moreRow === x.id && <>
                            {x.status === 'open' && <button className={`${iconBtn} bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20`} title="Mark as billed" onClick={() => void setQuotationStatus(x, 'converted')}><CheckCircle2 size={15} /></button>}
                            {x.status === 'open' && <button className={`${iconBtn} bg-[#F59E0B]/10 text-[#D97706] hover:bg-[#F59E0B]/20`} title="Cancel quotation" onClick={() => void setQuotationStatus(x, 'cancelled')}><XCircle size={15} /></button>}
                            {deleteBtn(() => void deleteRecord('quotations', x.id, x.quotationNumber, 'quotation'))}
                          </>}
                        </div></td>
                      </tr>
                    )
                  })}
              </tbody>
            </>
          })()}

          {tab === 'returns' && <>
            {thead(['Return', 'Invoice / Customer', 'Items', 'Type', 'Amount', 'Status', 'Actions'])}
            <tbody className="divide-y divide-black/5">
              {loading ? emptyRow(7, 'Loading…') : returns.filter((x) => matches(x.returnNumber, x.invoiceNo, x.customerName, x.phone) && pass(x.createdAt, [x.returnNumber, x.invoiceNo], x.customerName, x.phone, x.status)).length === 0 ? emptyRow(7, 'No returns or exchanges yet.')
                : returns.filter((x) => matches(x.returnNumber, x.invoiceNo, x.customerName, x.phone) && pass(x.createdAt, [x.returnNumber, x.invoiceNo], x.customerName, x.phone, x.status)).map((x) => (
                  <tr key={x.id} className="hover:bg-[var(--accent-a5)] transition-colors">
                    <td className="px-4 py-3.5"><p className="font-black text-[var(--accent-dark)]">{x.returnNumber}</p><p className="text-[11px] text-[#000000]">{fmtDate(x.createdAt, true)} • {x.createdBy}</p></td>
                    <td className="px-4 py-3.5"><p className="font-bold text-[#000000]">{x.invoiceNo ? formatInvoiceNo(x.invoiceNo) : 'No invoice'}</p><p className="text-xs text-[#000000]">{x.customerName} {x.phone && `• ${x.phone}`}</p></td>
                    <td className="px-4 py-3.5 text-xs">{x.items.map((l, i) => <p key={i}>{l.name} × {l.quantity}</p>)}<p className="text-[#000000] whitespace-normal max-w-[220px]">{x.reason}</p></td>
                    <td className="px-4 py-3.5 text-xs font-bold">{x.returnType === 'exchange' ? 'Exchange (credit)' : `Refund · ${formatPaymentMode(x.refundMethod)}`}</td>
                    <td className="px-4 py-3.5 font-black">{formatCurrency(x.refundAmount)}</td>
                    <td className="px-4 py-3.5">{statusChip(x.status === 'approved' ? 'Approved' : x.status === 'rejected' ? 'Rejected' : 'Pending approval', x.status === 'approved' ? 'green' : x.status === 'rejected' ? 'gray' : 'amber')}{x.approvedBy && <p className="mt-1 text-[10px] text-[#000000]">by {x.approvedBy}</p>}</td>
                    <td className="px-4 py-3.5"><div className="flex items-center gap-1.5">
                      {waBtn(returnDoc(x))}{editBtn('sales_returns', x.id, x.returnNumber, x.customerName, x.phone, x.reason)}{eyeBtn(returnDoc(x))}
                      {isAdmin && x.status === 'pending' && <>
                        <button className={`${iconBtn} bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20`} title="Approve" onClick={() => void decideReturn(x, true)}><CheckCircle2 size={15} /></button>
                        <button className={`${iconBtn} bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20`} title="Reject" onClick={() => void decideReturn(x, false)}><XCircle size={15} /></button>
                      </>}
                      {deleteBtn(() => void deleteRecord('sales_returns', x.id, x.returnNumber, x.returnType === 'exchange' ? 'exchange' : 'return', x.status === 'approved' ? (x.returnType === 'exchange' ? 'Stock it put back is taken out again and its exchange credit is removed.' : 'Stock it put back is taken out again. Any refund already paid is not reversed.') : ''))}
                    </div></td>
                  </tr>
                ))}
            </tbody>
          </>}

          {tab === 'old_gold' && <>
            {thead(['Exchange', 'Source', 'Customer', 'Metal', 'Weight', 'Rate', 'Deductions', 'Value', 'Actions'])}
            <tbody className="divide-y divide-black/5">
              {loading ? emptyRow(9, 'Loading…') : visibleOldGold.length === 0 ? emptyRow(9, ogFilter === 'counter' ? 'No counter purchases yet.' : ogFilter === 'billing' ? 'No old gold taken on bills yet.' : 'No old gold taken yet.')
                : visibleOldGold.map((x) => (
                  <tr key={x.id} className="hover:bg-[var(--accent-a5)] transition-colors">
                    <td className="px-4 py-3.5"><p className="font-black text-[var(--accent-dark)]">{x.exchangeNumber}</p><p className="text-[11px] text-[#000000]">{fmtDate(x.createdAt, true)} • {x.createdBy}</p></td>
                    <td className="px-4 py-3.5">{x.source === 'billing'
                      ? <>{statusChip('Billing exchange', 'blue')}<p className="mt-1 text-[11px] font-bold text-[#000000]">{x.invoiceNo ? formatInvoiceNo(x.invoiceNo) : '—'}</p></>
                      : <>{statusChip('Counter purchase', 'amber')}<p className="mt-1 text-[11px] font-bold text-[#000000]">{x.settlement === 'credit' ? 'Store credit' : x.settlement === 'paid' ? `Paid · ${formatPaymentMode(x.payoutMethod)}` : '—'}</p></>}</td>
                    <td className="px-4 py-3.5"><p className="font-bold text-[#000000]">{x.customerName || '—'}</p><p className="text-xs text-[#000000]">{x.phone}</p></td>
                    <td className="px-4 py-3.5 text-xs"><p className="font-bold">{metalLabel(normalizeMetalType(x.metalType), x.purity)}</p>{x.testedPurity != null && <p className="text-[#000000]">Tested {x.testedPurity}%</p>}{x.description && <p className="text-[#000000]">{x.description}</p>}</td>
                    <td className="px-4 py-3.5 text-xs">Gross {formatWeight(x.grossWeight)}<br />Stone {formatWeight(x.stoneWeight)}<br /><b>Net {formatWeight(x.netWeight)}</b></td>
                    <td className="px-4 py-3.5 text-xs">{formatCurrency(x.exchangeRate)}/g</td>
                    <td className="px-4 py-3.5 text-xs">Melting {x.meltingDeductionPercent}%<br />Other {formatCurrency(x.otherDeduction)}</td>
                    <td className="px-4 py-3.5 font-black">{formatCurrency(x.netValue)}</td>
                    <td className="px-4 py-3.5"><div className="flex items-center gap-1.5">
                      {waBtn(oldGoldDoc(x))}{editBtn('old_gold_exchanges', x.id, x.exchangeNumber, x.customerName, x.phone, x.description)}{eyeBtn(oldGoldDoc(x))}
                      {isAdmin && (x.source === 'billing'
                        ? <span className="text-[10px] font-semibold text-[#000000]" title="Part-payment on a bill: delete the bill to remove it">On bill</span>
                        : deleteBtn(() => void deleteRecord('old_gold_exchanges', x.id, x.exchangeNumber, 'old gold purchase', x.settlement === 'credit' ? 'Its store credit is removed too (not allowed once the credit is used on a bill).' : '')))}
                    </div></td>
                  </tr>
                ))}
            </tbody>
          </>}

          {tab === 'advances' && <>
            {thead(['Receipt', 'Customer', 'Purpose', 'Amount', 'Used / Balance', 'Status', 'Actions'])}
            <tbody className="divide-y divide-black/5">
              {loading ? emptyRow(7, 'Loading…') : advances.filter((x) => matches(x.receiptNumber, x.customerName, x.phone, x.purpose) && pass(x.createdAt, [x.receiptNumber, x.sourceRef], x.customerName, x.phone, x.status)).length === 0 ? emptyRow(7, 'No advances yet.')
                : advances.filter((x) => matches(x.receiptNumber, x.customerName, x.phone, x.purpose) && pass(x.createdAt, [x.receiptNumber, x.sourceRef], x.customerName, x.phone, x.status)).map((x) => (
                  <tr key={x.id} className="hover:bg-[var(--accent-a5)] transition-colors">
                    <td className="px-4 py-3.5"><p className="font-black text-[var(--accent-dark)]">{x.receiptNumber}</p><p className="text-[11px] text-[#000000]">{fmtDate(x.createdAt, true)} • {x.createdBy}</p></td>
                    <td className="px-4 py-3.5"><p className="font-bold text-[#000000]">{x.customerName || '—'}</p><p className="text-xs text-[#000000]">{x.phone}</p></td>
                    <td className="px-4 py-3.5 text-xs whitespace-normal max-w-[220px]">{x.purpose || '—'}{x.source === 'exchange' && <p className="text-[#000000]">From return {x.sourceRef}</p>}{x.source === 'old_gold' && <p className="text-[#000000]">From old gold {x.sourceRef}</p>}{x.source === 'gift_voucher' && <p className="text-[#000000]">Gift voucher for deposit {x.sourceRef}</p>}</td>
                    <td className="px-4 py-3.5 font-black">{formatCurrency(x.amount)}<p className="text-[11px] font-semibold text-[#000000]">{formatPaymentMode(x.paymentMethod)}</p></td>
                    <td className="px-4 py-3.5 text-xs"><p>Used {formatCurrency(x.amountUsed)}</p><p className="font-black text-emerald-700">Balance {formatCurrency(x.balance)}</p></td>
                    <td className="px-4 py-3.5">{statusChip(x.status === 'active' ? 'Available' : x.status === 'used' ? 'Fully used' : 'Cancelled', x.status === 'active' ? 'green' : 'gray')}</td>
                    <td className="px-4 py-3.5"><div className="flex items-center gap-1.5">
                      {waBtn(advanceDoc(x), () => whatsappAdvance(x))}{editBtn('customer_advances', x.id, x.receiptNumber, x.customerName, x.phone, x.purpose)}{eyeBtn(advanceDoc(x), () => whatsappAdvance(x))}
                      {isAdmin && x.status === 'active' && x.amountUsed === 0 && <button className={`${iconBtn} bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20`} title="Cancel / refund advance" onClick={() => void cancelAdvance(x)}><XCircle size={15} /></button>}
                      {isAdmin && x.amountUsed === 0 && x.source !== 'old_gold' && deleteBtn(() => void deleteRecord('customer_advances', x.id, x.receiptNumber, 'advance', x.status === 'active' ? 'Only delete an advance entered by mistake. To give money back, use Cancel / refund instead.' : ''))}
                    </div></td>
                  </tr>
                ))}
            </tbody>
          </>}

          {tab === 'repairs' && <>
            {thead(['Repair', 'Customer', 'Item', 'Expected', 'Charge / Balance', 'Status', 'Actions'])}
            <tbody className="divide-y divide-black/5">
              {loading ? emptyRow(7, 'Loading…') : repairs.filter((x) => matches(x.repairNumber, x.customerName, x.phone, x.itemName, x.invoiceNo, x.assignedTo) && pass(x.receivedDate, [x.repairNumber, x.invoiceNo], x.customerName, x.phone, x.status)).length === 0 ? emptyRow(7, 'No repairs yet.')
                : repairs.filter((x) => matches(x.repairNumber, x.customerName, x.phone, x.itemName, x.invoiceNo, x.assignedTo) && pass(x.receivedDate, [x.repairNumber, x.invoiceNo], x.customerName, x.phone, x.status)).map((x) => (
                  <tr key={x.id} className="hover:bg-[var(--accent-a5)] transition-colors">
                    <td className="px-4 py-3.5"><p className="font-black text-[var(--accent-dark)]">{x.repairNumber}</p><p className="text-[11px] text-[#000000]">Received {fmtDate(x.receivedDate)}</p></td>
                    <td className="px-4 py-3.5"><p className="font-bold text-[#000000]">{x.customerName || '—'}</p><p className="text-xs text-[#000000]">{x.phone}</p></td>
                    <td className="px-4 py-3.5 text-xs whitespace-normal max-w-[220px]"><p className="font-bold">{x.itemName}{x.weight ? ` • ${formatWeight(x.weight)}` : ''}</p><p className="text-[#000000]">{x.description}</p>{(x.assignedTo || x.invoiceNo) && <p className="text-[11px] text-[#000000]">{x.assignedTo && `With ${x.assignedTo}`}{x.assignedTo && x.invoiceNo && ' • '}{x.invoiceNo && `Bill ${formatInvoiceNo(x.invoiceNo)}`}</p>}</td>
                    <td className={`px-4 py-3.5 text-xs ${x.expectedDate && x.expectedDate < new Date().toISOString().slice(0, 10) && x.status !== 'delivered' ? 'font-black text-red-600' : ''}`}>{fmtDate(x.expectedDate)}</td>
                    <td className="px-4 py-3.5 text-xs"><p>{formatCurrency(x.repairCharge)} • Adv {formatCurrency(x.advancePaid)}</p><p className="font-black">Balance {formatCurrency(x.balance)}</p></td>
                    <td className="px-4 py-3.5">
                      <select value={x.status} onChange={(e) => void updateRepair(x, { status: e.target.value as RepairStatus })}
                        className="rounded-xl border border-black/10 bg-white px-2.5 py-1.5 text-xs font-black outline-none cursor-pointer">
                        {(Object.keys(REPAIR_STATUS_LABELS) as RepairStatus[]).map((k) => <option key={k} value={k}>{REPAIR_STATUS_LABELS[k]}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3.5"><div className="flex items-center gap-1.5">
                      {waBtn(repairDoc(x), () => whatsappRepair(x))}{editBtn('repairs', x.id, x.repairNumber, x.customerName, x.phone, x.notes)}{eyeBtn(repairDoc(x), () => whatsappRepair(x))}
                      <button className={`${iconBtn} bg-[#F59E0B]/10 text-[#D97706] hover:bg-[#F59E0B]/20`} title="Update charges" onClick={() => { setRepairEdit(x); setRepairEditForm({ charge: String(x.repairCharge), advance: String(x.advancePaid), expectedDate: x.expectedDate || '', assignedTo: x.assignedTo }); setModalError('') }}><Wallet size={15} /></button>
                      {deleteBtn(() => void deleteRecord('repairs', x.id, x.repairNumber, 'repair'))}
                    </div></td>
                  </tr>
                ))}
            </tbody>
          </>}
        </table>
      </div>
    </div>

    {/* ── New return / exchange ── */}
    {returnOpen && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitReturn} className="flex w-full max-w-2xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div><h3 className="text-xl font-black text-[#000000]">Return / Exchange</h3><p className="text-xs text-[#000000]">With or without the original invoice. The invoice itself is never changed.</p></div>
          <button type="button" onClick={() => setReturnOpen(false)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 space-y-4">
          {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={returnOrder ? 'Mobile Number' : 'Mobile Number *'}><input className={inputClass} value={returnCustomer.phone} onChange={(e) => setReturnCustomer((c) => ({ ...c, phone: e.target.value }))} placeholder="Customer mobile" /></Field>
            <Field label="Customer Name"><input className={inputClass} value={returnCustomer.name} onChange={(e) => setReturnCustomer((c) => ({ ...c, name: e.target.value }))} placeholder="Customer name" /></Field>
          </div>
          <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#000000]">Original invoice <span className="font-semibold normal-case tracking-normal">(optional: find it to pick items and put them back in stock)</span></p>
          <div className="flex gap-2">
            <input className={inputClass} value={returnLookup} onChange={(e) => setReturnLookup(e.target.value)} placeholder="Invoice number or customer phone"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void findInvoice() } }} />
            <button type="button" onClick={() => void findInvoice()} className="rounded-xl bg-[var(--accent)] px-4 text-sm font-black text-white">Find</button>
          </div>
          {returnOrders.length > 1 && !returnOrder && (
            <div className="space-y-1.5">{returnOrders.map((o) => (
              <button type="button" key={o.id} onClick={() => void chooseReturnOrder(o)} className="w-full flex justify-between rounded-xl border border-black/10 px-3 py-2 text-left text-sm hover:border-[var(--accent)]">
                <span className="font-bold">{formatInvoiceNo(o.invoiceNo)} • {o.customerName}</span><span className="text-xs text-[#000000]">{fmtDate(o.createdAt)}</span>
              </button>
            ))}</div>
          )}
          {!returnOrder && (
            <div className="space-y-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#000000]">Items returned <span className="font-semibold normal-case tracking-normal">(no invoice: stock is not changed)</span></p>
              {manualLines.map((l, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_28px] sm:grid-cols-[1fr_90px_110px_28px] gap-2 items-center">
                  <input className={`${inputClass} col-span-3 sm:col-span-1`} value={l.name} onChange={(e) => setManualLines((cur) => cur.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} placeholder="Item, e.g. 22K chain" aria-label={`Item ${idx + 1}`} />
                  <input type="number" min="0" step="0.001" className={inputClass} value={l.weight} onChange={(e) => setManualLines((cur) => cur.map((x, i) => (i === idx ? { ...x, weight: e.target.value } : x)))} placeholder="Wt (g)" aria-label={`Item ${idx + 1} weight`} />
                  <input type="number" min="0" step="0.01" className={inputClass} value={l.amount} onChange={(e) => setManualLines((cur) => cur.map((x, i) => (i === idx ? { ...x, amount: e.target.value } : x)))} placeholder="₹ Value" aria-label={`Item ${idx + 1} value`} />
                  <button type="button" disabled={manualLines.length <= 1} onClick={() => setManualLines((cur) => cur.filter((_, i) => i !== idx))} className="w-7 h-7 rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-30 flex items-center justify-center" aria-label={`Remove item ${idx + 1}`}><X size={13} /></button>
                </div>
              ))}
              <button type="button" onClick={() => setManualLines((cur) => [...cur, emptyManualLine])} className="text-xs font-black text-[var(--accent-dark)] hover:underline">+ Add another item</button>
            </div>
          )}
          {returnOrder && <div className="flex justify-end"><button type="button" onClick={() => { setReturnOrder(null); setReturnQty({}); setAlreadyReturned({}); setAlreadyRefunded(null) }} className="text-xs font-black text-[var(--accent-dark)] hover:underline">Return without this invoice</button></div>}
          {<>
            {returnOrder && <>
            <div className="rounded-xl bg-black/[0.03] p-3 text-sm"><b>{formatInvoiceNo(returnOrder.invoiceNo)}</b> • {returnOrder.customerName} • {formatPhoneDisplay(returnOrder.phone)} • {fmtDate(returnOrder.createdAt)}</div>
            <div className="space-y-2">
              {returnOrder.items.map((it, idx) => {
                const left = it.quantity - (alreadyReturned[idx] || 0)
                return (
                  <div key={idx} className="flex items-center justify-between gap-3 rounded-xl border border-black/10 p-2.5">
                    <div className="min-w-0 text-sm">
                      <p className="font-bold break-words">{it.name}</p>
                      <p className="text-[11px] text-[#000000]">Sold {it.quantity} • {formatCurrency(it.line_total)}{it.jewellery ? ` • ${metalLabel(it.jewellery.metal_type, it.jewellery.purity, it.jewellery.metal_name)} ${formatWeight(it.jewellery.net_weight)} @ ${formatCurrency(it.jewellery.rate_per_gram)}/g` : ''}{alreadyReturned[idx] ? ` • ${alreadyReturned[idx]} already returned` : ''}</p>
                    </div>
                    <input type="number" min="0" max={left} step="1" disabled={left <= 0} className="w-20 rounded-xl border border-black/10 px-2 py-2 text-sm text-right" placeholder="0"
                      value={returnQty[idx] || ''} onChange={(e) => setReturnQty((m) => ({ ...m, [idx]: e.target.value }))} aria-label={`Quantity of ${it.name} to return`} />
                  </div>
                )
              })}
            </div>
            </>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Type">
                <select className={inputClass} value={returnType} onChange={(e) => setReturnType(e.target.value as 'refund' | 'exchange')}>
                  <option value="refund">Return — refund the customer</option>
                  <option value="exchange">Exchange — credit for new jewellery</option>
                </select>
              </Field>
              {returnType === 'refund' ? (
                <div className="sm:col-span-2"><Field label="Refund method">
                  <PaymentModePicker mode={returnMethod as PaymentMode} onMode={setReturnMethod} split={returnSplit} onSplit={setReturnSplit} total={returnAmount.trim() === '' ? defaultReturnAmount : Number(returnAmount) || 0} />
                </Field></div>
              ) : <div className="rounded-xl bg-[var(--accent-a10)] p-3 text-[11px] font-bold text-[var(--accent-dark)]">The value becomes exchange credit (an advance) for this customer. Apply it on the new bill — any difference is paid or refunded there.</div>}
              <Field label={`Amount (₹) — items total ${formatCurrency(defaultReturnAmount)}`}>
                <input type="number" min="0" step="0.01" className={inputClass} value={returnAmount} onChange={(e) => setReturnAmount(e.target.value)} placeholder={defaultReturnAmount.toFixed(2)} />
              </Field>
              <Field label="Reason *"><input className={inputClass} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="e.g. Size issue, customer exchange" /></Field>
            </div>
            {!isAdmin && <p className="rounded-xl bg-amber-50 p-3 text-[11px] font-semibold text-amber-800">This will be sent for admin approval before stock and the refund / credit are updated.</p>}
          </>}
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button type="button" onClick={() => setReturnOpen(false)} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button>
          <button disabled={saving} className="flex-[1.5] rounded-xl bg-[var(--accent-dark)] py-3 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">{saving ? 'Saving…' : isAdmin ? 'Record & Approve' : 'Send for Approval'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {/* ── New counter old gold purchase ── */}
    {ogOpen && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitOldGold} className="flex w-full max-w-2xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div><p className="text-[11px] font-black uppercase tracking-[.16em] text-[var(--accent-dark)]">Counter purchase · no bill</p><h3 className="text-xl font-black text-[#000000]">Buy Old Gold</h3><p className="text-xs text-[#000000]">Old gold given as part-payment on a bill is added in the Billing Panel instead.</p></div>
          <button type="button" onClick={() => setOgOpen(false)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 grid gap-4 sm:grid-cols-2">
          {modalError && <div className="sm:col-span-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <Field label="Mobile Number *"><input required className={inputClass} value={ogForm.phone} onChange={(e) => setOgForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
          <Field label="Customer Name"><input className={inputClass} value={ogForm.name} onChange={(e) => setOgForm((f) => ({ ...f, name: e.target.value }))} /></Field>
          <div className="sm:col-span-2"><Field label="Description"><input className={inputClass} value={ogForm.description} onChange={(e) => setOgForm((f) => ({ ...f, description: e.target.value }))} placeholder="e.g. Old chain, 2 bangles" /></Field></div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Metal">
              <select className={inputClass} value={ogForm.metalType} onChange={(e) => setOgForm((f) => ({ ...f, metalType: e.target.value }))}>
                <option value="gold">Gold</option><option value="silver">Silver</option><option value="platinum">Platinum</option>
                {customMetals.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
            <Field label="Stated purity">
              {ogForm.metalType === 'gold'
                ? <select className={inputClass} value={ogForm.purity} onChange={(e) => setOgForm((f) => ({ ...f, purity: e.target.value }))}>{GOLD_PURITIES.map((pu) => <option key={pu} value={pu}>{pu}</option>)}</select>
                : <div className={`${inputClass} bg-gray-50 text-gray-500`}>Standard</div>}
            </Field>
          </div>
          <Field label="Tested purity (%)"><input type="number" min="0" max="100" step="0.01" className={inputClass} value={ogForm.testedPurity} onChange={(e) => setOgForm((f) => ({ ...f, testedPurity: e.target.value }))} placeholder="e.g. 91.6" /></Field>
          <div className="grid grid-cols-3 gap-3 sm:col-span-2">
            <Field label="Gross wt (g) *"><input required type="number" min="0" step="0.001" className={inputClass} value={ogForm.grossWeight} onChange={(e) => setOgForm((f) => ({ ...f, grossWeight: e.target.value }))} /></Field>
            <Field label="Stone wt (g)"><input type="number" min="0" step="0.001" className={inputClass} value={ogForm.stoneWeight} onChange={(e) => setOgForm((f) => ({ ...f, stoneWeight: e.target.value }))} /></Field>
            <Field label="Net wt (g)"><div className={`${inputClass} bg-gray-50 font-bold`}>{ogNet.toFixed(3)}</div></Field>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:col-span-2">
            <Field label="Melting (%)"><input type="number" min="0" max="100" step="0.01" className={inputClass} value={ogForm.meltingDeduction} onChange={(e) => setOgForm((f) => ({ ...f, meltingDeduction: e.target.value }))} placeholder="0" /></Field>
            <Field label="Rate (₹/g)"><input type="number" min="0" step="0.01" className={inputClass} value={ogForm.exchangeRate} onChange={(e) => setOgForm((f) => ({ ...f, exchangeRate: e.target.value }))} placeholder={ogSuggestedRate ? String(ogSuggestedRate) : 'Rate'} /></Field>
            <Field label="Other ded. (₹)"><input type="number" min="0" step="0.01" className={inputClass} value={ogForm.otherDeduction} onChange={(e) => setOgForm((f) => ({ ...f, otherDeduction: e.target.value }))} placeholder="0" /></Field>
          </div>
          <div className="sm:col-span-2 rounded-xl bg-[var(--accent-a10)] p-3 text-xs font-bold text-[#000000] space-y-0.5">
            <div className="flex justify-between"><span>Weight after melting loss</span><span>{ogPreview.effectiveWeight.toFixed(3)} g</span></div>
            <div className="flex justify-between"><span>@ {formatCurrency(ogRate)}/g{ogForm.exchangeRate.trim() === '' && ogSuggestedRate ? " (today's rate)" : ''}</span><span>{formatCurrency(ogPreview.grossValue)}</span></div>
            <div className="flex justify-between text-sm font-black text-[#000000] pt-1 border-t border-[var(--accent-a30)]"><span>Value to customer</span><span>{formatCurrency(ogPreview.value)}</span></div>
          </div>
          <div className="sm:col-span-2 grid gap-2 sm:grid-cols-2">
            {([['paid', 'Pay the customer now', 'Cash / UPI / bank paid out today'], ['credit', 'Keep as store credit', 'Becomes an advance used on a later bill']] as const).map(([key, title, sub]) => (
              <button type="button" key={key} onClick={() => setOgForm((f) => ({ ...f, settlement: key }))}
                className={`rounded-xl border-2 p-3 text-left transition-colors ${ogForm.settlement === key ? 'border-[var(--accent-dark)] bg-[var(--accent-a5)]' : 'border-black/10'}`}>
                <p className="text-sm font-black text-[#000000]">{title}</p><p className="text-[11px] text-[#000000]">{sub}</p>
              </button>
            ))}
          </div>
          {ogForm.settlement === 'paid' && <Field label="Paid by">
            <PaymentModePicker mode={ogForm.payoutMethod as PaymentMode} onMode={(m) => setOgForm((f) => ({ ...f, payoutMethod: m }))} split={ogSplit} onSplit={setOgSplit} total={ogPreview.value} />
          </Field>}
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button type="button" onClick={() => setOgOpen(false)} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button>
          <button disabled={saving} className="flex-[1.5] rounded-xl bg-[var(--accent-dark)] py-3 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save & Print Slip'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {/* ── New advance ── */}
    {advanceOpen && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitAdvance} className="flex w-full max-w-lg max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div><h3 className="text-xl font-black text-[#000000]">New Advance</h3><p className="text-xs text-[#000000]">Customer money held for a later purchase. Adjusted in billing.</p></div>
          <button type="button" onClick={() => setAdvanceOpen(false)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 grid gap-4 sm:grid-cols-2">
          {modalError && <div className="sm:col-span-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <Field label="Mobile Number *"><input required className={inputClass} value={advanceForm.phone} onChange={(e) => setAdvanceForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
          <Field label="Customer Name"><input className={inputClass} value={advanceForm.name} onChange={(e) => setAdvanceForm((f) => ({ ...f, name: e.target.value }))} /></Field>
          <Field label="Amount (₹) *"><input required type="number" min="1" step="0.01" className={inputClass} value={advanceForm.amount} onChange={(e) => setAdvanceForm((f) => ({ ...f, amount: e.target.value }))} /></Field>
          <div className="sm:col-span-2"><Field label="Payment Method">
            <PaymentModePicker mode={advanceForm.method as PaymentMode} onMode={(m) => setAdvanceForm((f) => ({ ...f, method: m }))} split={advanceSplit} onSplit={setAdvanceSplit} total={Number(advanceForm.amount) || 0} />
          </Field></div>
          <div className="sm:col-span-2"><Field label="Purpose"><input className={inputClass} value={advanceForm.purpose} onChange={(e) => setAdvanceForm((f) => ({ ...f, purpose: e.target.value }))} placeholder="e.g. Wedding necklace, gold booking" /></Field></div>
          <div className="sm:col-span-2"><Field label="Notes"><input className={inputClass} value={advanceForm.notes} onChange={(e) => setAdvanceForm((f) => ({ ...f, notes: e.target.value }))} /></Field></div>
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button type="button" onClick={() => setAdvanceOpen(false)} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button>
          <button disabled={saving} className="flex-[1.5] rounded-xl bg-[var(--accent-dark)] py-3 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save Advance'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {advanceCreated && <ModalPortal><div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl">✓</div>
        <p className="mt-4 text-[11px] font-black uppercase tracking-[.16em] text-emerald-600">Advance received</p>
        <h3 className="mt-1 text-2xl font-black text-[#000000]">{advanceCreated.receiptNumber}</h3>
        <p className="mt-2 text-sm text-[#000000]">{formatCurrency(advanceCreated.amount)} from {advanceCreated.customerName || advanceCreated.phone}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button onClick={() => viewDoc(advanceDoc(advanceCreated))} className="rounded-xl border border-emerald-200 py-3 text-sm font-black text-emerald-700"><Printer size={16} className="mr-1 inline" />Print Receipt</button>
          <button onClick={() => whatsappAdvance(advanceCreated)} className="rounded-xl bg-[#25D366] py-3 text-sm font-black text-white"><MessageCircle size={16} className="mr-1 inline -mt-0.5" />WhatsApp</button>
        </div>
        <button onClick={() => setAdvanceCreated(null)} className="mt-3 w-full rounded-xl bg-[var(--accent)] py-3 text-sm font-black text-white">Done</button>
      </div>
    </div></ModalPortal>}

    {/* ── New repair ── */}
    {repairOpen && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitRepair} className="flex w-full max-w-2xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div><h3 className="text-xl font-black text-[#000000]">New Repair</h3><p className="text-xs text-[#000000]">A repair receipt prints when you save.</p></div>
          <button type="button" onClick={() => setRepairOpen(false)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 grid gap-4 sm:grid-cols-2">
          {modalError && <div className="sm:col-span-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <Field label="Mobile Number *"><input required className={inputClass} value={repairForm.phone} onChange={(e) => setRepairForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
          <Field label="Customer Name"><input className={inputClass} value={repairForm.name} onChange={(e) => setRepairForm((f) => ({ ...f, name: e.target.value }))} /></Field>
          <Field label="Item *"><input required className={inputClass} value={repairForm.itemName} onChange={(e) => setRepairForm((f) => ({ ...f, itemName: e.target.value }))} placeholder="e.g. Gold chain" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Metal">
              <select className={inputClass} value={repairForm.metalType} onChange={(e) => setRepairForm((f) => ({ ...f, metalType: e.target.value }))}>
                <option value="gold">Gold</option><option value="silver">Silver</option><option value="platinum">Platinum</option>{customMetals.map((m) => <option key={m} value={m}>{m}</option>)}<option value="other">Other</option>
              </select>
            </Field>
            <Field label="Weight (g)"><input type="number" min="0" step="0.001" className={inputClass} value={repairForm.weight} onChange={(e) => setRepairForm((f) => ({ ...f, weight: e.target.value }))} /></Field>
          </div>
          <div className="sm:col-span-2"><Field label="Work to be done"><input className={inputClass} value={repairForm.description} onChange={(e) => setRepairForm((f) => ({ ...f, description: e.target.value }))} placeholder="e.g. Clasp broken, re-solder" /></Field></div>
          <Field label="Expected Date"><input type="date" className={inputClass} value={repairForm.expectedDate} onChange={(e) => setRepairForm((f) => ({ ...f, expectedDate: e.target.value }))} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Charge (₹)"><input type="number" min="0" step="0.01" className={inputClass} value={repairForm.charge} onChange={(e) => setRepairForm((f) => ({ ...f, charge: e.target.value }))} /></Field>
            <Field label="Advance (₹)"><input type="number" min="0" step="0.01" className={inputClass} value={repairForm.advance} onChange={(e) => setRepairForm((f) => ({ ...f, advance: e.target.value }))} /></Field>
          </div>
          <Field label="Assigned To"><input className={inputClass} value={repairForm.assignedTo} onChange={(e) => setRepairForm((f) => ({ ...f, assignedTo: e.target.value }))} placeholder="Staff / goldsmith name" /></Field>
          <Field label="Original Invoice"><input className={inputClass} value={repairForm.invoiceNo} onChange={(e) => setRepairForm((f) => ({ ...f, invoiceNo: e.target.value }))} placeholder="If bought here, e.g. INV10000025" /></Field>
          <div className="sm:col-span-2"><Field label="Notes"><input className={inputClass} value={repairForm.notes} onChange={(e) => setRepairForm((f) => ({ ...f, notes: e.target.value }))} /></Field></div>
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button type="button" onClick={() => setRepairOpen(false)} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button>
          <button disabled={saving} className="flex-[1.5] rounded-xl bg-[var(--accent-dark)] py-3 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save & Print Receipt'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {repairEdit && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitRepairEdit} className="w-full max-w-md rounded-xl sm:rounded-xl bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between"><div><p className="text-xs font-black text-[var(--accent-dark)]">{repairEdit.repairNumber}</p><h3 className="text-xl font-black text-[#000000]">Update Repair</h3></div><button type="button" onClick={() => setRepairEdit(null)}><X size={20} /></button></div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Charge (₹)"><input type="number" min="0" step="0.01" className={inputClass} value={repairEditForm.charge} onChange={(e) => setRepairEditForm((f) => ({ ...f, charge: e.target.value }))} /></Field>
          <Field label="Advance paid (₹)"><input type="number" min="0" step="0.01" className={inputClass} value={repairEditForm.advance} onChange={(e) => setRepairEditForm((f) => ({ ...f, advance: e.target.value }))} /></Field>
          <div className="col-span-2"><Field label="Expected Date"><input type="date" className={inputClass} value={repairEditForm.expectedDate} onChange={(e) => setRepairEditForm((f) => ({ ...f, expectedDate: e.target.value }))} /></Field></div>
          <div className="col-span-2"><Field label="Assigned To"><input className={inputClass} value={repairEditForm.assignedTo} onChange={(e) => setRepairEditForm((f) => ({ ...f, assignedTo: e.target.value }))} placeholder="Staff / goldsmith name" /></Field></div>
        </div>
        <button className="w-full rounded-xl bg-[var(--accent-dark)] py-3 text-xs font-black uppercase tracking-wider text-white">Save</button>
      </form>
    </div></ModalPortal>}
    {previewDoc && (
      <DocumentPreviewModal title={`${previewDoc.title} Preview • #${previewDoc.number}`} onClose={() => setPreviewDoc(null)} onOpenFull={() => { storeDeskDoc(previewDoc); navigate('/document') }}>
        <DeskDocSheet doc={previewDoc} />
      </DocumentPreviewModal>
    )}
    {drawer && (() => {
      const d = drawer.doc
      const stats = (d.totals || []).slice(-3).map(([label, value]) => ({ label, value, tone: /balance|owed|due/i.test(label) && !/₹\s*0(\.00)?$/.test(value) ? 'red' as const : undefined }))
      return (
        <DetailDrawer
          kicker={`${d.number} • ${d.date}`}
          title={d.customerName || 'Walk-in Customer'}
          subtitle={<>{d.title}{d.phone ? ` • ${d.phone}` : ''}</>}
          onClose={() => setDrawer(null)}
          onPrint={() => setPrintDoc(d)}
          onView={() => viewDoc(d)}
          onWhatsApp={d.phone ? () => (drawer.send ? drawer.send() : sendWhatsApp(d.phone || '', slipText(d))) : null}
          stats={stats}
        >
          <DrawerTable rows={[...deskRows(d), ...(d.totals || []).slice(0, -3)]} />
          {d.footer && <p className="mt-3 text-[11px] font-semibold text-[#000000]/60">{d.footer}</p>}
        </DetailDrawer>
      )
    })()}

    {printDoc && (
      <PrintSettingsModal onClose={() => setPrintDoc(null)} onPrint={(prefs) => { if (prefs.paper === 'thermal') printDeskReceipt(printDoc, thermalWidth(prefs)); else { storeDeskDoc(printDoc); navigate(`/document?print=${prefs.size}`) } }} />
    )}
    {quoteEdit && (() => {
      const t = quoteTotals(quoteEdit)
      const setLine = (i: number, patch: Partial<QuoteLine>) => setQuoteEdit((q) => q && ({ ...q, lines: q.lines.map((l, j) => j === i ? { ...l, ...patch } : l) }))
      const cell = 'h-10 w-full rounded-lg border border-black/10 bg-white px-3 text-sm font-semibold text-black outline-none focus:border-[#D4AF37]'
      return <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setQuoteEdit(null) }}>
        <form onSubmit={saveQuoteEdit} className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flex shrink-0 items-center justify-between mb-modal-head px-5 py-4">
            <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-black"><Edit2 className="w-4 h-4" /> Edit Quotation • {quoteEdit.qt.quotationNumber}</h3>
            <button type="button" onClick={() => setQuoteEdit(null)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-black hover:bg-black/10 cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Customer Name"><input className={inputClass} value={quoteEdit.name} onChange={(e) => setQuoteEdit((q) => q && ({ ...q, name: e.target.value }))} /></Field>
              <Field label="Mobile Number"><input className={inputClass} inputMode="tel" value={quoteEdit.phone} onChange={(e) => setQuoteEdit((q) => q && ({ ...q, phone: e.target.value }))} /></Field>
              <Field label="Valid Until"><input type="date" className={inputClass} value={quoteEdit.validUntil} onChange={(e) => setQuoteEdit((q) => q && ({ ...q, validUntil: e.target.value }))} /></Field>
            </div>
            <div className="overflow-hidden rounded-xl border border-black/10">
              <div className="grid grid-cols-[1fr_80px_130px_36px] gap-2 bg-[#F9FAFB] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-black/60"><span>Item</span><span className="text-center">Qty</span><span className="text-right">Amount (₹)</span><span /></div>
              <div className="divide-y divide-black/5">
                {quoteEdit.lines.map((l, i) => (
                  <div key={i} className="grid grid-cols-[1fr_80px_130px_36px] items-center gap-2 px-3 py-2">
                    <input className={cell} value={l.name} onChange={(e) => setLine(i, { name: e.target.value })} placeholder="Item name" aria-label="Item name" />
                    <input className={`${cell} text-center`} type="number" min="0" step="any" inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} onWheel={(e) => e.currentTarget.blur()} aria-label="Quantity" />
                    <input className={`${cell} text-right`} type="number" min="0" step="0.01" inputMode="decimal" value={l.amount} onChange={(e) => setLine(i, { amount: e.target.value })} onWheel={(e) => e.currentTarget.blur()} aria-label="Amount" />
                    <button type="button" onClick={() => setQuoteEdit((q) => q && ({ ...q, lines: q.lines.filter((_, j) => j !== i) }))} title="Remove item" aria-label="Remove item" className="flex h-9 w-9 items-center justify-center rounded-lg text-black/35 hover:bg-red-50 hover:text-red-600 cursor-pointer"><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => setQuoteEdit((q) => q && ({ ...q, lines: [...q.lines, { raw: {}, name: '', qty: '1', amount: '' }] }))} className="flex w-full items-center justify-center gap-1.5 border-t border-black/5 py-2.5 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] cursor-pointer"><Plus size={13} /> Add Item</button>
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_260px]">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Discount (₹)"><input type="number" min="0" step="0.01" inputMode="decimal" className={inputClass} value={quoteEdit.discount} onChange={(e) => setQuoteEdit((q) => q && ({ ...q, discount: e.target.value }))} onWheel={(e) => e.currentTarget.blur()} placeholder="0" /></Field>
                  <Field label={`GST % (${quoteEdit.inclusive ? 'included' : 'added'})`}><input type="number" min="0" step="0.01" inputMode="decimal" className={inputClass} value={quoteEdit.gstPct} onChange={(e) => setQuoteEdit((q) => q && ({ ...q, gstPct: e.target.value }))} onWheel={(e) => e.currentTarget.blur()} /></Field>
                </div>
                <Field label="Notes"><textarea rows={2} className={inputClass} value={quoteEdit.notes} onChange={(e) => setQuoteEdit((q) => q && ({ ...q, notes: e.target.value }))} /></Field>
              </div>
              <div className="self-start rounded-xl border border-[#D4AF37]/40 bg-[#FBF3DE] p-4 text-sm">
                {([['Subtotal', t.subtotal], ['Discount', -t.discount], [`GST${quoteEdit.inclusive ? ' (incl.)' : ''}`, t.gst]] as const).map(([k, v]) => (
                  <div key={k} className="flex justify-between py-0.5 text-black/70"><span>{k}</span><span className="font-bold text-black">{v < 0 ? `− ${formatCurrency(-v)}` : formatCurrency(v)}</span></div>
                ))}
                <div className="mt-2 flex justify-between border-t-2 border-[#A88426] pt-2 font-black text-[#8A6A1E]"><span>TOTAL</span><span>{formatCurrency(t.total)}</span></div>
              </div>
            </div>
          </div>
          <div className="flex shrink-0 justify-end gap-3 border-t border-black/10 bg-[#FAFAFA] px-5 py-4">
            <button type="button" onClick={() => setQuoteEdit(null)} className="rounded-xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-black/60 hover:bg-black/5 cursor-pointer">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-xl bg-[#A88426] px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:opacity-60 cursor-pointer">{saving ? 'Saving…' : 'Save Quotation'}</button>
          </div>
        </form>
      </div></ModalPortal>
    })()}
    {editRec && <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditRec(null) }}>
      <form onSubmit={saveEdit} className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between mb-modal-head px-5 py-4">
          <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-black"><Edit2 className="w-4 h-4" /> Edit • {editRec.number}</h3>
          <button type="button" onClick={() => setEditRec(null)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-black hover:bg-black/10 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-4 p-5">
          {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <Field label="Customer Name"><input className={inputClass} value={editRec.name} onChange={(e) => setEditRec((r) => r && ({ ...r, name: e.target.value }))} /></Field>
          <Field label="Mobile Number"><input className={inputClass} inputMode="tel" value={editRec.phone} onChange={(e) => setEditRec((r) => r && ({ ...r, phone: e.target.value }))} /></Field>
          <Field label={EDIT_NOTE[editRec.table][1]}><textarea rows={3} className={inputClass} value={editRec.note} onChange={(e) => setEditRec((r) => r && ({ ...r, note: e.target.value }))} /></Field>
          <p className="rounded-lg bg-[#FEF3C7] border border-[#F59E0B]/30 px-3 py-2 text-[11px] font-semibold text-[#78350F]">Amounts and items are not changed here.</p>
        </div>
        <div className="flex justify-end gap-3 border-t border-black/10 bg-[#FAFAFA] px-5 py-4">
          <button type="button" onClick={() => setEditRec(null)} className="rounded-xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-black/60 hover:bg-black/5 cursor-pointer">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-[var(--accent)] px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-[var(--accent-dark)] disabled:opacity-60 cursor-pointer">{saving ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </form>
    </div></ModalPortal>}
  </div>
}
