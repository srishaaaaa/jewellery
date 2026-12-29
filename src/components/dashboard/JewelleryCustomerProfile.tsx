import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CalendarDays, Download, Printer, Edit2, FileText, Gem, PiggyBank, Receipt, ShoppingBag, Trash2, Wallet, X } from 'lucide-react'
import { Invoice } from '../Invoice'
import { ModalPortal } from '../ModalPortal'
import { orderToInvoiceProps } from '../../lib/orderInvoiceProps'
import { sheetPdfFile } from '../../lib/sheetPdf'
import { downloadFile } from '../../lib/advanceReceipt'
import { DeskDocSheet } from '../invoice/DeskDocSheet'
import { printDeskReceipt, type DeskReceipt } from '../../lib/deskReceipt'
import { advanceDoc, oldGoldDoc, repairDoc, returnDoc } from '../../lib/deskDocs'
import { loadPrintPrefs, thermalWidth } from '../../lib/printPrefs'
import { supabase } from '../../lib/supabase'
import { customerService, maskAadhaar, type CustomerRecord } from '../../services/customerService'
import { CustomerFormModal } from './CustomerFormModal'
import { auditService } from '../../services/auditService'
import { useAdminAuthStore } from '../../store/store'
import { schemeService } from '../../services/schemeService'
import { advanceService, oldGoldService, repairService, returnService, REPAIR_STATUS_LABELS, type CustomerAdvance, type OldGoldRecord, type Repair, type SalesReturn } from '../../services/salesDeskService'
import { formatPhoneDisplay } from '../../lib/phone'
import { formatCurrency, formatInvoiceNo, normalizeStructuredOrderItem, toNumber } from '../../lib/retail'
import {
  SCHEME_STATUS_LABELS,
  deriveSchemeStatus,
  formatWeight,
  installmentsDueCount,
  metalLabel,
  schemeBalance,
  schemeRemaining,
  type JewelleryScheme,
} from '../../lib/jewellery'

type ProfileOrder = {
  id: string
  invoiceNo: string
  createdAt: string
  total: number
  items: ReturnType<typeof normalizeStructuredOrderItem>[]
}

const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** One customer's full details: contact, KYC, purchases, schemes, advances, exchanges and repairs. */
export default function JewelleryCustomerProfile({ customer: selected, onBack, onSaved, onDeleted }: {
  customer: CustomerRecord
  onBack: () => void
  onSaved: (saved: CustomerRecord) => void
  onDeleted: (id: string) => void
}) {
  const [orders, setOrders] = useState<ProfileOrder[]>([])
  const [schemes, setSchemes] = useState<JewelleryScheme[]>([])
  const [advances, setAdvances] = useState<CustomerAdvance[]>([])
  const [oldGold, setOldGold] = useState<OldGoldRecord[]>([])
  const [returns, setReturns] = useState<SalesReturn[]>([])
  const [repairs, setRepairs] = useState<Repair[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const isAdmin = useAdminAuthStore((state) => state.role) === 'admin'
  /** undefined = closed, null = new customer, record = editing */
  const [formCustomer, setFormCustomer] = useState<CustomerRecord | undefined>(undefined)
  const [recordTab, setRecordTab] = useState<'purchases' | 'schemes' | 'advances' | 'exchanges' | 'repairs'>('purchases')
  /** The bill opened from a receipt / invoice number, shown as the A4 invoice. */
  const [invoiceOrder, setInvoiceOrder] = useState<Record<string, unknown> | null>(null)
  const [invoiceBusy, setInvoiceBusy] = useState(false)
  /** Advance / old gold / return / repair receipt opened from its number. */
  const [receiptDoc, setReceiptDoc] = useState<DeskReceipt | null>(null)
  const openInvoice = async (invoiceNo: string) => {
    if (!invoiceNo) return
    setInvoiceBusy(true); setError('')
    try {
      const { data, error: err } = await supabase.from('orders').select('*').eq('invoice_no', invoiceNo).maybeSingle()
      if (err) throw err
      if (!data) throw new Error(`Invoice ${formatInvoiceNo(invoiceNo)} was not found.`)
      setInvoiceOrder(data as Record<string, unknown>)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to open the invoice') } finally { setInvoiceBusy(false) }
  }
  const onCustomerSaved = (saved: CustomerRecord) => {
    setFormCustomer(undefined)
    onSaved(saved)
  }

  // Removes the customer record only: their invoices, schemes and advances stay (they keep the name and phone).
  const deleteCustomer = async (c: CustomerRecord) => {
    if (!isAdmin) return
    if (!window.confirm(`Delete customer ${c.name || c.phone}? Their bills, schemes and advances are kept. This cannot be undone.`)) return
    try {
      await customerService.remove(c.id)
      void auditService.log({ action: 'customer_deleted', entityType: 'customer', entityId: c.phone, oldValue: { name: c.name, phone: c.phone, address: c.address } })
      onDeleted(c.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete the customer')
    }
  }

  const openProfile = async (customer: CustomerRecord) => {
    setLoading(true)
    setError('')
    try {
      const [orderRes, schemeList] = await Promise.all([
        supabase.from('orders')
          .select('id, invoice_no, created_at, total, items, status')
          .eq('phone', customer.phone)
          .neq('order_type', 'online_request')
          .order('created_at', { ascending: false })
          .limit(200),
        schemeService.listByPhone(customer.phone),
      ])
      if (orderRes.error) throw orderRes.error
      setOrders((orderRes.data || []).filter((o) => o.status !== 'cancelled').map((o) => ({
        id: String(o.id),
        invoiceNo: String(o.invoice_no || ''),
        createdAt: String(o.created_at || ''),
        total: toNumber(o.total, 0),
        items: (Array.isArray(o.items) ? o.items : []).map((item: Record<string, unknown>) => normalizeStructuredOrderItem(item)),
      })))
      setSchemes(schemeList)
      // Sales Desk records (empty before the database update)
      const [adv, og, rep, ret] = await Promise.all([
        advanceService.listByPhone(customer.phone),
        oldGoldService.listByPhone(customer.phone),
        repairService.listByPhone(customer.phone),
        returnService.list().then((all) => all.filter((r) => r.phone === customer.phone)).catch(() => [] as SalesReturn[]),
      ])
      setAdvances(adv)
      setOldGold(og)
      setRepairs(rep)
      setReturns(ret)
    } catch (err) {
      setError((err as { message?: string })?.message || 'Unable to load the customer profile')
    } finally {
      setLoading(false)
    }
  }

  // Reload when a different customer is opened or the phone number is edited.
  useEffect(() => { void openProfile(selected) }, [selected.id, selected.phone]) // eslint-disable-line react-hooks/exhaustive-deps

  const profile = useMemo(() => {
    const jewelleryOrders = orders.filter((o) => o.items.some((i) => i.jewellery))
    const metalCounts = new Map<string, number>()
    const categoryCounts = new Map<string, number>()
    for (const o of jewelleryOrders) {
      for (const i of o.items) {
        if (!i.jewellery) continue
        const key = metalLabel(i.jewellery.metal_type, i.jewellery.purity, i.jewellery.metal_name)
        metalCounts.set(key, (metalCounts.get(key) || 0) + 1)
        if (i.category) categoryCounts.set(i.category, (categoryCounts.get(i.category) || 0) + 1)
      }
    }
    const top = (m: Map<string, number>) => Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k)
    const open = schemes.filter((s) => s.status !== 'cancelled')
    return {
      jewelleryOrders,
      spent: jewelleryOrders.reduce((sum, o) => sum + o.total, 0),
      activeSchemes: open.filter((s) => ['active', 'payment_due'].includes(deriveSchemeStatus(s))).length,
      completedSchemes: open.filter((s) => ['completed', 'matured', 'redeemed'].includes(deriveSchemeStatus(s))).length,
      deposits: open.reduce((sum, s) => sum + s.totalPaid, 0),
      pendingInstallments: open.reduce((sum, s) => sum + (s.status === 'active' ? s.totalInstallments - s.installmentsPaid : 0), 0),
      overdueInstallments: open.reduce((sum, s) => sum + installmentsDueCount(s), 0),
      lastPurchase: orders[0]?.createdAt || null,
      preferences: [...top(metalCounts), ...top(categoryCounts)],
    }
  }, [orders, schemes])

  const cards = [
    ['Jewellery Purchases', `${profile.jewelleryOrders.length} • ${formatCurrency(profile.spent)}`, ShoppingBag, 'text-emerald-700 bg-emerald-50'],
    ['Active Schemes', profile.activeSchemes, PiggyBank, 'text-fuchsia-700 bg-fuchsia-50'],
    ['Completed Schemes', profile.completedSchemes, Gem, 'text-blue-700 bg-blue-50'],
    ['Total Scheme Deposits', formatCurrency(profile.deposits), Wallet, 'text-amber-700 bg-amber-50'],
    ['Pending Installments', `${profile.pendingInstallments}${profile.overdueInstallments ? ` (${profile.overdueInstallments} due)` : ''}`, Receipt, 'text-red-700 bg-red-50'],
    ['Last Purchase', fmtDate(profile.lastPurchase), CalendarDays, 'text-slate-700 bg-slate-100'],
    ['Advance Balance', formatCurrency(advances.filter((a) => a.status === 'active').reduce((sum, a) => sum + a.balance, 0)), Wallet, 'text-emerald-700 bg-emerald-50'],
    ['Repairs In Progress', repairs.filter((r) => r.status !== 'delivered' && r.status !== 'cancelled').length, Receipt, 'text-amber-700 bg-amber-50'],
  ] as const

  return (
    <div className="space-y-4 min-w-0">
      {formCustomer !== undefined && <CustomerFormModal customer={formCustomer} onClose={() => setFormCustomer(undefined)} onSaved={onCustomerSaved} />}
      {invoiceOrder && (() => {
        const props = orderToInvoiceProps(invoiceOrder)
        return (
          <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4" onClick={() => setInvoiceOrder(null)}>
            <div className="flex max-h-[calc(100dvh-24px)] w-full max-w-[880px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 px-5 py-3.5">
                <div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-wider text-[#A88426]">Invoice</p><h3 className="truncate text-lg font-black text-black">{props.invoiceNo}</h3></div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => void sheetPdfFile(<Invoice {...props} />, `Invoice-${props.invoiceNo}`).then(downloadFile)} className="flex h-9 items-center gap-1.5 rounded-xl border border-[#A88426] bg-white px-3 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:text-white cursor-pointer"><Download size={14} /> PDF</button>
                  <button type="button" onClick={() => setInvoiceOrder(null)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-xl border border-black/10 hover:bg-black/5 cursor-pointer"><X size={16} /></button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-[#F3F4F6] p-3 sm:p-5"><div className="mx-auto w-fit bg-white shadow-sm"><Invoice {...props} /></div></div>
            </div>
          </div></ModalPortal>
        )
      })()}
      {receiptDoc && (
        <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4" onClick={() => setReceiptDoc(null)}>
          <div className="flex max-h-[calc(100dvh-24px)] w-full max-w-[880px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 px-5 py-3.5">
              <div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-wider text-[#A88426]">{receiptDoc.title}</p><h3 className="truncate text-lg font-black text-black">{receiptDoc.number}</h3></div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => printDeskReceipt(receiptDoc, thermalWidth(loadPrintPrefs()))} className="flex h-9 items-center gap-1.5 rounded-xl border border-black/10 bg-white px-3 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 cursor-pointer"><Printer size={14} /> Print</button>
                <button type="button" onClick={() => void sheetPdfFile(<DeskDocSheet doc={receiptDoc} />, `${receiptDoc.title.replace(/\s+/g, '-')}-${receiptDoc.number}`).then(downloadFile)} className="flex h-9 items-center gap-1.5 rounded-xl border border-[#A88426] bg-white px-3 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:text-white cursor-pointer"><Download size={14} /> PDF</button>
                <button type="button" onClick={() => setReceiptDoc(null)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-xl border border-black/10 hover:bg-black/5 cursor-pointer"><X size={16} /></button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-[#F3F4F6] p-3 sm:p-5"><div className="mx-auto w-fit bg-white shadow-sm"><DeskDocSheet doc={receiptDoc} /></div></div>
          </div>
        </div></ModalPortal>
      )}
      <button type="button" onClick={onBack}
        className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#000000] hover:text-[var(--accent-dark)] cursor-pointer">
        <ArrowLeft size={16} /> All Customers
      </button>
          <div className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#A88426] text-sm font-black text-white">{(selected.name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'}</span>
                <div className="min-w-0">
                  <h3 className="text-xl font-black leading-tight text-[#000000] break-words">{selected.name || 'Customer'}</h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-black/60">{formatPhoneDisplay(selected.phone) || selected.phone}</span>
                    {profile.preferences.length > 0 && <span className="rounded-full bg-[#FBF3DE] px-2 py-0.5 text-[10px] font-black text-[#8A6A1E]">Prefers {profile.preferences.join(' • ')}</span>}
                  </div>
                </div>
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setFormCustomer(selected)} title="Edit customer"
                  className="flex items-center gap-1 rounded-lg bg-black/[0.03] px-2.5 py-1.5 text-[11px] font-black text-[#000000] hover:bg-[var(--accent-a10)] cursor-pointer">
                  <Edit2 size={13} /> Edit
                </button>
                {isAdmin && (
                  <button type="button" onClick={() => void deleteCustomer(selected)} title="Delete customer"
                    className="flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] font-black text-red-600 hover:bg-red-100 cursor-pointer">
                    <Trash2 size={13} /> Delete
                  </button>
                )}
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-black/10 bg-black/10 lg:grid-cols-4">
              {([
                ['Email', selected.email],
                ['Address', selected.address],
                ['Birthday', selected.birthday ? fmtDate(selected.birthday) : ''],
                ['Anniversary', selected.anniversary ? fmtDate(selected.anniversary) : ''],
                ['PAN', selected.pan],
                ['Aadhaar', maskAadhaar(selected.aadhaar)],
                ['Reminders & Offers', selected.allowOffers === false ? 'Not wanted' : 'Yes'],
                ['Notes', selected.notes],
              ] as const).map(([label, value]) => (
                <div key={label} className={`min-w-0 bg-white px-3.5 py-2.5 ${label === 'Notes' ? 'col-span-2 lg:col-span-4' : ''}`}>
                  <dt className="text-[9px] font-black uppercase tracking-wider text-black/45">{label}</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-[#000000] break-words">{value || '—'}</dd>
                </div>
              ))}
            </dl>
          </div>
          {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}
          {loading ? (
            <div className="rounded-xl border border-black/10 bg-white p-10 text-center text-sm text-[#000000] shadow-sm">Loading profile…</div>
          ) : <>
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              {cards.map(([label, value, Icon, color]) => (
                <div key={label} className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#A88426]">{label}</p>
                      <p className="mt-1.5 text-base font-black text-[#000000] break-words">{value}</p>
                    </div>
                    <div className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${color}`}><Icon size={18} /></div>
                  </div>
                </div>
              ))}
            </div>

            {/* Records: one card, a tab per kind, so empty sections never take up the page */}
            {(() => {
              const th = 'whitespace-nowrap px-4 py-3 text-[10px] font-black uppercase tracking-wider text-black/60'
              const td = 'px-4 py-3'
              const head = (cols: string[], right: string[] = []) => (
                <thead className="border-b border-black/10 bg-[#F9FAFB]"><tr>{cols.map((h) => <th key={h} className={`${th} ${right.includes(h) ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
              )
              const empty = (cols: number, text: string) => <tr><td colSpan={cols} className="px-4 py-12 text-center text-xs font-semibold text-black/45">{text}</td></tr>
              const invoiceLink = (no: string | null | undefined) => no
                ? <button type="button" onClick={(e) => { e.stopPropagation(); void openInvoice(no) }} title="Open invoice" className="inline-flex items-center gap-1 font-black text-[#A88426] underline-offset-2 hover:underline cursor-pointer"><FileText size={12} /> {formatInvoiceNo(no)}</button>
                : <span className="text-black/30">—</span>
              const receiptLink = (no: string, doc: () => DeskReceipt) => <button type="button" onClick={(e) => { e.stopPropagation(); setReceiptDoc(doc()) }} title="Open receipt" className="inline-flex items-center gap-1 font-black text-[#A88426] underline-offset-2 hover:underline cursor-pointer"><Receipt size={12} /> {no}</button>
              const pill = (text: string, tone: string) => <span className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${tone}`}>{text}</span>
              const TABS = [
                ['purchases', 'Purchases', profile.jewelleryOrders.length, ShoppingBag],
                ['schemes', 'Schemes', schemes.length, PiggyBank],
                ['advances', 'Advances', advances.length, Wallet],
                ['exchanges', 'Exchanges & Returns', oldGold.length + returns.length, Receipt],
                ['repairs', 'Repairs', repairs.length, Gem],
              ] as const
              return (
                <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/10 px-4 py-3">
                    <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl bg-[#F3F4F6] p-1 hide-scrollbar">
                      {TABS.map(([key, label, count, Icon]) => (
                        <button key={key} type="button" onClick={() => setRecordTab(key)}
                          className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap transition-all cursor-pointer ${recordTab === key ? 'bg-white font-black text-[#111111] shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
                          <Icon size={13} /> {label}
                          <span className={`rounded-full px-1.5 text-[10px] font-black ${recordTab === key ? 'bg-[#FBF3DE] text-[#8A6A1E]' : 'bg-black/5 text-black/50'}`}>{count}</span>
                        </button>
                      ))}
                    </div>
                    {invoiceBusy && <span className="text-[11px] font-bold text-black/50">Opening invoice…</span>}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      {recordTab === 'purchases' && <>
                        {head(['Date', 'Invoice', 'Items', 'Total'], ['Total'])}
                        <tbody className="divide-y divide-black/5">
                          {profile.jewelleryOrders.length === 0 ? empty(4, 'No jewellery purchases yet.') : profile.jewelleryOrders.map((o) => (
                            <tr key={o.id} onClick={() => void openInvoice(o.invoiceNo)} className="cursor-pointer align-top transition-colors hover:bg-[#FBF3DE]/40" title="Open invoice">
                              <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(o.createdAt)}</td>
                              <td className={`${td} whitespace-nowrap`}>{invoiceLink(o.invoiceNo)}</td>
                              <td className={`${td} min-w-[240px]`}>
                                {o.items.map((i, idx) => (
                                  <p key={idx} className="text-black">
                                    <span className="font-bold">{i.name}</span>
                                    {i.jewellery ? <span className="text-black/55"> · {metalLabel(i.jewellery.metal_type, i.jewellery.purity, i.jewellery.metal_name)} · {formatWeight(i.jewellery.net_weight)}</span> : null}
                                  </p>
                                ))}
                              </td>
                              <td className={`${td} whitespace-nowrap text-right font-mono text-sm font-black`}>{formatCurrency(o.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </>}
                      {recordTab === 'schemes' && <>
                        {head(['Scheme', 'Status', 'Paid', 'Remaining', 'Balance Available', 'Next Due'], ['Remaining', 'Balance Available'])}
                        <tbody className="divide-y divide-black/5">
                          {schemes.length === 0 ? empty(6, 'No savings schemes.') : schemes.map((s) => (
                            <tr key={s.id} className="hover:bg-[#FAFAF7]">
                              <td className={td}><p className="font-black text-[#A88426]">{s.schemeNumber}</p><p className="text-[11px] font-semibold text-black/55">{s.schemeName}</p></td>
                              <td className={td}>{pill(SCHEME_STATUS_LABELS[deriveSchemeStatus(s)], 'border-[#D4AF37]/50 bg-[#FBF3DE] text-[#8A6A1E]')}</td>
                              <td className={`${td} whitespace-nowrap font-semibold`}>{s.installmentsPaid}/{s.totalInstallments} · {formatCurrency(s.totalPaid)}</td>
                              <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatCurrency(schemeRemaining(s))}</td>
                              <td className={`${td} whitespace-nowrap text-right font-black text-emerald-700 font-mono`}>{formatCurrency(schemeBalance(s))}</td>
                              <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(s.nextDueDate)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </>}
                      {recordTab === 'advances' && <>
                        {head(['Receipt', 'Date', 'Purpose', 'Amount', 'Balance', 'Status'], ['Amount', 'Balance'])}
                        <tbody className="divide-y divide-black/5">
                          {advances.length === 0 ? empty(6, 'No advances.') : advances.map((a) => (
                            <tr key={a.id} onClick={() => setReceiptDoc(advanceDoc(a))} title="Open receipt" className="cursor-pointer transition-colors hover:bg-[#FBF3DE]/40">
                              <td className={`${td} whitespace-nowrap`}>{receiptLink(a.receiptNumber, () => advanceDoc(a))}</td>
                              <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(a.createdAt)}</td>
                              <td className={td}>{a.purpose || (a.source === 'exchange' ? 'Exchange credit' : '—')}</td>
                              <td className={`${td} whitespace-nowrap text-right font-mono`}>{formatCurrency(a.amount)}</td>
                              <td className={`${td} whitespace-nowrap text-right font-mono font-black`}>{formatCurrency(a.balance)}</td>
                              <td className={td}>{a.status === 'active' ? pill('Available', 'border-emerald-200 bg-emerald-50 text-emerald-700') : a.status === 'used' ? pill('Used', 'border-black/10 bg-black/5 text-black/55') : pill('Cancelled', 'border-red-200 bg-red-50 text-red-600')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </>}
                      {recordTab === 'exchanges' && <>
                        {head(['No', 'Date', 'Invoice', 'Details', 'Value'], ['Value'])}
                        <tbody className="divide-y divide-black/5">
                          {oldGold.length + returns.length === 0 ? empty(5, 'No exchanges or returns.') : <>
                            {oldGold.map((g) => (
                              <tr key={g.id} onClick={() => setReceiptDoc(oldGoldDoc(g))} title="Open receipt" className="cursor-pointer transition-colors hover:bg-[#FBF3DE]/40">
                                <td className={`${td} whitespace-nowrap`}>{receiptLink(g.exchangeNumber, () => oldGoldDoc(g))}</td>
                                <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(g.createdAt)}</td>
                                <td className={`${td} whitespace-nowrap`}>{invoiceLink(g.invoiceNo)}</td>
                                <td className={td}>Old {g.metalType} {g.purity} · Net {formatWeight(g.netWeight)}</td>
                                <td className={`${td} whitespace-nowrap text-right font-mono font-black`}>{formatCurrency(g.netValue)}</td>
                              </tr>
                            ))}
                            {returns.map((r) => (
                              <tr key={r.id} onClick={() => setReceiptDoc(returnDoc(r))} title="Open receipt" className="cursor-pointer transition-colors hover:bg-[#FBF3DE]/40">
                                <td className={`${td} whitespace-nowrap`}>{receiptLink(r.returnNumber, () => returnDoc(r))}</td>
                                <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(r.createdAt)}</td>
                                <td className={`${td} whitespace-nowrap`}>{invoiceLink(r.invoiceNo)}</td>
                                <td className={td}>{r.returnType === 'exchange' ? 'Exchange' : 'Return'} · {r.items.map((l) => `${l.name} × ${l.quantity}`).join(', ')} · {r.status}</td>
                                <td className={`${td} whitespace-nowrap text-right font-mono font-black`}>{formatCurrency(r.refundAmount)}</td>
                              </tr>
                            ))}
                          </>}
                        </tbody>
                      </>}
                      {recordTab === 'repairs' && <>
                        {head(['Repair', 'Received', 'Item', 'Expected', 'Balance', 'Status'], ['Balance'])}
                        <tbody className="divide-y divide-black/5">
                          {repairs.length === 0 ? empty(6, 'No repairs.') : repairs.map((r) => (
                            <tr key={r.id} onClick={() => setReceiptDoc(repairDoc(r))} title="Open receipt" className="cursor-pointer transition-colors hover:bg-[#FBF3DE]/40">
                              <td className={`${td} whitespace-nowrap`}>{receiptLink(r.repairNumber, () => repairDoc(r))}</td>
                              <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(r.receivedDate)}</td>
                              <td className={td}>{r.itemName}</td>
                              <td className={`${td} whitespace-nowrap font-bold`}>{fmtDate(r.expectedDate)}</td>
                              <td className={`${td} whitespace-nowrap text-right font-mono font-black`}>{formatCurrency(r.balance)}</td>
                              <td className={td}>{pill(REPAIR_STATUS_LABELS[r.status], 'border-black/10 bg-black/5 text-black/60')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </>}
                    </table>
                  </div>
                </div>
              )
            })()}
          </>}
    </div>
  )
}
