import { useEffect, useMemo, useState } from 'react'
import { Download, Gem, Package, PiggyBank, TrendingUp } from 'lucide-react'
import { PAYMENT_LABELS, splitPaymentParts, formatCurrency, formatInvoiceNo, normalizeStructuredOrderItem } from '../../lib/retail'
import { useProductStore } from '../../store/store'
import { useMetalRateStore } from '../../store/metalRateStore'
import { currentProductPrice } from '../../lib/jewelleryProduct'
import { csvDate, csvPhone, downloadCsv } from '../../lib/csv'
import { metalRateService } from '../../services/metalRateService'
import { schemeService } from '../../services/schemeService'
import {
  METAL_LABELS,
  SCHEME_STATUS_LABELS,
  metalLabel,
  STANDARD_PURITY,
  deriveSchemeStatus,
  formatWeight,
  localIsoDate,
  schemeRemaining,
  schemeTarget,
  type JewelleryScheme,
  type MetalRate,
} from '../../lib/jewellery'

type ReportOrder = {
  id: string
  invoice_no: string
  created_at: string
  status: string
  items: unknown
  total?: number
  payment_mode?: string
  payment_method?: string
  split_details?: Record<string, unknown> | null
  discount_amount?: number
  manual_discount_amount?: number
  scheme_amount_used?: number
  scheme_discount?: number
  advance_amount_used?: number
  exchange_amount?: number
}

type Bucket = { key: string; label: string; count: number; amount: number; gross?: number; net?: number }

const PAYMENT_GROUP: Record<string, string> = { cash: 'Cash', qr: 'UPI', upi: 'UPI', card: 'Card', bank: 'Bank Transfer', cheque: 'Cheque', credit: 'Credit (unpaid)' }
const paymentGroup = (mode: string) => PAYMENT_GROUP[mode] || PAYMENT_LABELS[mode] || mode || 'Other'
const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
const localDay = (iso: string) => localIsoDate(new Date(iso))


const parseItems = (items: unknown): Record<string, unknown>[] => {
  if (Array.isArray(items)) return items.filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
  if (typeof items === 'string') { try { const p = JSON.parse(items); return Array.isArray(p) ? p : [] } catch { return [] } }
  return []
}

const purityText = (p: string) => (p === STANDARD_PURITY ? 'Standard' : p || '—')

/** Jewellery sales, metal rate and scheme reports inside the Analytics Dashboard. */
export default function JewelleryReports({ orders, dateFrom, dateTo }: { orders: ReportOrder[]; dateFrom: string; dateTo: string }) {
  const [rates, setRates] = useState<MetalRate[]>([])
  const [schemes, setSchemes] = useState<JewelleryScheme[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    Promise.all([
      metalRateService.fetchHistory({ from: dateFrom, to: dateTo, limit: 1000 }),
      schemeService.list(),
    ])
      .then(([rateRows, schemeRows]) => { if (!cancelled) { setRates(rateRows); setSchemes(schemeRows); setError('') } })
      .catch((err) => { if (!cancelled) setError((err as Error).message) })
    return () => { cancelled = true }
  }, [dateFrom, dateTo])

  const sales = useMemo(() => {
    const rows: Array<{ date: string; invoice: string; name: string; qty: number; lineTotal: number; j: NonNullable<ReturnType<typeof normalizeStructuredOrderItem>['jewellery']> }> = []
    let schemeRedeemed = 0
    let discounts = 0
    const add = (map: Map<string, Bucket>, key: string, label: string, amount: number, count = 1, gross = 0, net = 0) => {
      const b = map.get(key) || { key, label, count: 0, amount: 0, gross: 0, net: 0 }
      b.count += count; b.amount += amount; b.gross = (b.gross || 0) + gross; b.net = (b.net || 0) + net
      map.set(key, b)
    }
    const daily = new Map<string, Bucket>()
    const monthly = new Map<string, Bucket>()
    const byCategory = new Map<string, Bucket>()
    const byMetal = new Map<string, Bucket>()
    const payments = new Map<string, Bucket>()
    for (const o of orders) {
      if (String(o.status).toLowerCase() === 'cancelled') continue
      if (dateFrom && o.created_at < `${dateFrom}T00:00:00`) continue
      if (dateTo && o.created_at > `${dateTo}T23:59:59`) continue
      const total = Number(o.total || 0)
      const day = localDay(o.created_at)
      add(daily, day, new Date(o.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), total)
      add(monthly, day.slice(0, 7), monthLabel(day.slice(0, 7)), total)
      schemeRedeemed += Number(o.scheme_amount_used || 0)
      discounts += Number(o.discount_amount || 0) + Number(o.manual_discount_amount || 0) + Number(o.scheme_discount || 0)

      // Payments: scheme, advance and old gold settle part of the bill; the rest was paid at the counter.
      const scheme = Number(o.scheme_amount_used || 0)
      const advance = Number(o.advance_amount_used || 0)
      const exchange = Number(o.exchange_amount || 0)
      if (scheme > 0) add(payments, 'scheme', 'Savings Scheme', scheme)
      if (advance > 0) add(payments, 'advance', 'Advance Adjusted', advance)
      if (exchange > 0) add(payments, 'exchange', 'Old Gold Exchange', exchange)
      const counter = Math.max(0, total - scheme - advance - exchange)
      const mode = String(o.payment_mode || o.payment_method || '').trim().toLowerCase()
      const split = splitPaymentParts(o.split_details)
      if (mode === 'split' && split.length) {
        for (const [k, v] of split) add(payments, paymentGroup(k.toLowerCase()), paymentGroup(k.toLowerCase()), Number(v), 0)
        const first = paymentGroup(split[0][0].toLowerCase())
        payments.get(first)!.count += 1
      } else if (counter > 0 || !(scheme || advance || exchange)) {
        add(payments, paymentGroup(mode), paymentGroup(mode), counter)
      }

      for (const raw of parseItems(o.items)) {
        const item = normalizeStructuredOrderItem(raw)
        const category = item.category || (item.jewellery ? metalLabel(item.jewellery.metal_type, null, item.jewellery.metal_name) || 'Other' : 'Other')
        add(byCategory, category, category, item.line_total, item.quantity)
        if (!item.jewellery) continue
        const j = item.jewellery
        add(byMetal, j.metal_type === 'other' && j.metal_name ? `other:${j.metal_name.toLowerCase()}` : j.metal_type, metalLabel(j.metal_type, null, j.metal_name) || j.metal_type, item.line_total, item.quantity, j.gross_weight * item.quantity, j.net_weight * item.quantity)
        rows.push({ date: o.created_at, invoice: o.invoice_no, name: item.name, qty: item.quantity, lineTotal: item.line_total, j })
      }
    }
    const goldGrams = rows.filter((r) => r.j.metal_type === 'gold').reduce((s, r) => s + r.j.net_weight * r.qty, 0)
    const sorted = (m: Map<string, Bucket>) => [...m.values()].sort((a, b) => b.amount - a.amount)
    return {
      rows,
      value: rows.reduce((s, r) => s + r.lineTotal, 0),
      pieces: rows.reduce((s, r) => s + r.qty, 0),
      goldGrams,
      schemeRedeemed,
      daily: [...daily.values()].sort((a, b) => b.key.localeCompare(a.key)),
      monthly: [...monthly.values()].sort((a, b) => b.key.localeCompare(a.key)),
      byCategory: sorted(byCategory),
      byMetal: sorted(byMetal),
      payments: sorted(payments),
      charges: {
        making: rows.reduce((s, r) => s + r.j.making_amount * r.qty, 0),
        wastage: rows.reduce((s, r) => s + r.j.wastage_amount * r.qty, 0),
        stone: rows.reduce((s, r) => s + r.j.stone_charge * r.qty, 0),
        discounts,
      },
    }
  }, [orders, dateFrom, dateTo])

  const products = useProductStore((st) => st.products)
  const fetchProducts = useProductStore((st) => st.fetchProducts)
  const currentRates = useMetalRateStore((st) => st.rates)
  const ratesLoaded = useMetalRateStore((st) => st.loaded)
  const fetchRates = useMetalRateStore((st) => st.fetchRates)
  useEffect(() => {
    void fetchProducts()
    if (!ratesLoaded) void fetchRates()
  }, [fetchProducts, fetchRates, ratesLoaded])

  const inventory = useMemo(() => {
    const groups = new Map<string, { label: string; items: number; pieces: number; gross: number; net: number; value: number }>()
    for (const p of products) {
      if (!p.metalType) continue
      const pieces = Math.max(0, Number(p.stock || 0))
      const key = `${p.metalType}|${p.purity || ''}`
      const g = groups.get(key) || { label: metalLabel(p.metalType, p.purity, p.metalName), items: 0, pieces: 0, gross: 0, net: 0, value: 0 }
      g.items += 1
      g.pieces += pieces
      g.gross += (p.grossWeight || 0) * pieces
      g.net += (p.netWeight || 0) * pieces
      g.value += (currentProductPrice(p, currentRates) ?? p.price ?? 0) * pieces
      groups.set(key, g)
    }
    const list = [...groups.values()].sort((a, b) => b.value - a.value)
    return {
      list,
      totals: list.reduce((t, g) => ({ items: t.items + g.items, pieces: t.pieces + g.pieces, gross: t.gross + g.gross, net: t.net + g.net, value: t.value + g.value }), { items: 0, pieces: 0, gross: 0, net: 0, value: 0 }),
    }
  }, [products, currentRates])

  const period = `${dateFrom || 'start'}_to_${dateTo || localIsoDate()}`

  const exportSales = () => downloadCsv(`jewellery_sales_${period}.csv`, [
    ['Date', 'Invoice', 'Item', 'Metal', 'Purity', 'Qty', 'Gross Wt (g)', 'Stone Wt (g)', 'Net Wt (g)', 'Rate / g (INR)', 'Metal Value (INR)', 'Making (INR)', 'Wastage (INR)', 'Stone (INR)', 'Final Amount (INR)', 'HUID'],
    ...sales.rows.map((r) => [
      csvDate(r.date, true), formatInvoiceNo(r.invoice), r.name, metalLabel(r.j.metal_type, null, r.j.metal_name), purityText(r.j.purity), r.qty,
      r.j.gross_weight.toFixed(3), r.j.stone_weight.toFixed(3), r.j.net_weight.toFixed(3), r.j.rate_per_gram.toFixed(2),
      r.j.metal_value.toFixed(2), r.j.making_amount.toFixed(2), r.j.wastage_amount.toFixed(2), r.j.stone_charge.toFixed(2), r.lineTotal.toFixed(2), r.j.huid || '',
    ]),
  ])
  const exportBuckets = (name: string, title: string, list: Bucket[], weights = false) => downloadCsv(`${name}_${period}.csv`, [
    weights ? [title, 'Pieces', 'Gross Wt (g)', 'Net Wt (g)', 'Amount (INR)'] : [title, 'Count', 'Amount (INR)'],
    ...list.map((b) => weights
      ? [b.label, Math.round(b.count), (b.gross || 0).toFixed(3), (b.net || 0).toFixed(3), b.amount.toFixed(2)]
      : [b.label, Math.round(b.count), b.amount.toFixed(2)]),
  ])
  const exportInventory = () => downloadCsv(`inventory_value_${localIsoDate()}.csv`, [
    ['Metal / Purity', 'Items', 'Pieces in Stock', 'Gross Wt (g)', 'Net Wt (g)', 'Estimated Value (INR)'],
    ...inventory.list.map((g) => [g.label, g.items, g.pieces, g.gross.toFixed(3), g.net.toFixed(3), g.value.toFixed(2)]),
  ])
  const exportRates = () => downloadCsv(`metal_rate_report_${period}.csv`, [
    ['Date & Time', 'Metal', 'Purity', 'Rate / g (INR)', 'Updated By'],
    ...rates.map((r) => [csvDate(r.effectiveFrom, true), METAL_LABELS[r.metalType], purityText(r.purity), r.ratePerGram.toFixed(2), r.createdBy]),
  ])
  const exportSchemes = () => downloadCsv(`scheme_report_${localIsoDate()}.csv`, [
    ['Customer', 'Phone', 'Scheme ID', 'Scheme', 'Amount (INR)', 'Paid (INR)', 'Pending (INR)', 'Status'],
    ...schemes.map((s) => [s.customerName, csvPhone(s.phone), s.schemeNumber, s.schemeName, schemeTarget(s).toFixed(2), s.totalPaid.toFixed(2), schemeRemaining(s).toFixed(2), SCHEME_STATUS_LABELS[deriveSchemeStatus(s)]]),
  ])

  const cards = [
    { label: 'Jewellery Sales', value: formatCurrency(sales.value), icon: <TrendingUp size={18} />, from: 'from-emerald-500 to-teal-600' },
    { label: 'Pieces Sold', value: String(Math.round(sales.pieces)), icon: <Package size={18} />, from: 'from-blue-500 to-indigo-600' },
    { label: 'Gold Sold (Net)', value: formatWeight(sales.goldGrams), icon: <Gem size={18} />, from: 'from-amber-500 to-orange-600' },
    { label: 'Paid from Schemes', value: formatCurrency(sales.schemeRedeemed), icon: <PiggyBank size={18} />, from: 'from-violet-500 to-purple-600' },
  ]

  const exportButton = (onClick: () => void, disabled: boolean) => (
    <button onClick={onClick} disabled={disabled} className="flex h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-[#A88426] bg-white px-3 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:text-white transition-colors disabled:opacity-40 disabled:hover:bg-white disabled:hover:text-[#8A6A1E] cursor-pointer">
      <Download size={13} /> Export CSV
    </button>
  )

  const th = 'px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest text-[#000000] whitespace-nowrap'
  const td = 'px-3 py-2.5 text-[12px] text-[#000000] whitespace-nowrap'

  /** A card with one breakdown table; each row carries a share bar and the table ends in a total. */
  const bucketTable = (title: string, subtitle: string, keyHeader: string, countHeader: string, list: Bucket[], onExport: () => void, tall = false) => {
    const total = list.reduce((a, b) => a + b.amount, 0)
    const count = list.reduce((a, b) => a + b.count, 0)
    return (
      <div className="flex h-full min-w-0 flex-col rounded-xl border border-black/10 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-[#A88426]">{title}</h3>
            <p className="text-xs text-black/55">{subtitle}</p>
          </div>
          {exportButton(onExport, !list.length)}
        </div>
        <div className={`flex-1 overflow-auto rounded-xl border border-black/10 ${tall ? 'max-h-[560px]' : 'max-h-[300px]'}`}>
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[#F9FAFB]"><tr>{[keyHeader, countHeader, 'Amount'].map((h, k) => <th key={h} className={`${th} ${k ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-black/5">
              {list.length === 0 ? (
                <tr><td colSpan={3} className="px-4 py-8 text-center text-xs text-black/50">No sales in this period.</td></tr>
              ) : list.map((b) => (
                <tr key={b.key} className="hover:bg-[#FBF3DE]/40">
                  <td className={`${td} font-bold`}>
                    {b.label}
                    <div className="mt-1 h-1 w-full max-w-[160px] overflow-hidden rounded-full bg-black/5"><div className="h-full rounded-full bg-[#D4AF37]" style={{ width: `${total > 0 ? Math.max(3, (b.amount / total) * 100) : 0}%` }} /></div>
                  </td>
                  <td className={`${td} text-right`}>{Math.round(b.count)}</td>
                  <td className={`${td} text-right font-black text-emerald-700 font-mono`}>{formatCurrency(b.amount)}</td>
                </tr>
              ))}
            </tbody>
            {list.length > 0 && (
              <tfoot className="sticky bottom-0 bg-[#FBF3DE]">
                <tr className="border-t border-[#EBCDB6]">
                  <td className={`${td} font-black uppercase text-[10px] tracking-wider`}>Total</td>
                  <td className={`${td} text-right font-black`}>{Math.round(count)}</td>
                  <td className={`${td} text-right font-black text-[#8A6A1E] font-mono`}>{formatCurrency(total)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {error && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">{error}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => (
          <div key={card.label} className={`relative overflow-hidden rounded-2xl p-5 shadow-lg border border-white/20 bg-gradient-to-br ${card.from}`}>
            <div className="absolute inset-0 bg-gradient-to-tl from-white/30 via-white/10 to-transparent" />
            <div className="relative z-10">
              <div className="flex items-center justify-between mb-3">
                <p className="text-[10px] uppercase font-bold text-white/80 tracking-wider">{card.label}</p>
                <div className="w-9 h-9 rounded-xl bg-white/25 backdrop-blur-sm flex items-center justify-center text-white shadow-sm">{card.icon}</div>
              </div>
              <p className="truncate text-lg sm:text-[22px] font-extrabold text-white drop-shadow-sm">{card.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Daily on the left; the short month and payment lists stacked on the right so both columns end level. */}
      <div className="grid items-stretch gap-6 lg:grid-cols-2">
        {bucketTable('Daily Sales', 'Bill totals by day', 'Date', 'Bills', sales.daily, () => exportBuckets('daily_sales', 'Date', sales.daily), true)}
        <div className="flex min-w-0 flex-col gap-6">
          {bucketTable('Monthly Sales', 'Bill totals by month', 'Month', 'Bills', sales.monthly, () => exportBuckets('monthly_sales', 'Month', sales.monthly))}
          {bucketTable('Payment Methods', 'How bills were settled', 'Method', 'Bills', sales.payments, () => exportBuckets('payment_methods', 'Method', sales.payments))}
        </div>
      </div>

      <div className="grid items-stretch gap-6 lg:grid-cols-2">
        {bucketTable('Category-wise Sales', 'Every line billed, by category', 'Category', 'Qty', sales.byCategory, () => exportBuckets('category_sales', 'Category', sales.byCategory))}
        <div className="flex h-full flex-col bg-white rounded-xl border border-black/10 p-5 shadow-sm min-w-0">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-[11px] font-black uppercase tracking-wider text-[#A88426]">Metal-wise Sales & Weight</h3>
              <p className="text-xs text-black/55">Gold, silver and platinum sold in the period</p>
            </div>
            {exportButton(() => exportBuckets('metal_sales', 'Metal', sales.byMetal, true), !sales.byMetal.length)}
          </div>
          <div className="flex-1 overflow-x-auto rounded-xl border border-black/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F9FAFB]"><tr>{['Metal', 'Pieces', 'Gross Wt', 'Net Wt', 'Amount'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-black/5">
                {sales.byMetal.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-xs text-[#000000]">No jewellery sales in this period.</td></tr>
                ) : sales.byMetal.map((b) => (
                  <tr key={b.key}>
                    <td className={`${td} font-bold`}>{b.label}</td>
                    <td className={td}>{Math.round(b.count)}</td>
                    <td className={td}>{formatWeight(b.gross || 0)}</td>
                    <td className={td}>{formatWeight(b.net || 0)}</td>
                    <td className={`${td} font-black text-emerald-700 font-mono`}>{formatCurrency(b.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

      </div>

      <div className="bg-white rounded-xl border border-black/10 p-5 shadow-sm min-w-0">
          <div className="mb-4">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-[#A88426]">Charges & Discounts</h3>
            <p className="text-xs text-black/55">Making, wastage and stone charges billed, and discounts given</p>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              ['Making Charges', sales.charges.making],
              ['Wastage', sales.charges.wastage],
              ['Stone Charges', sales.charges.stone],
              ['Discounts', sales.charges.discounts],
            ] as const).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-black/10 bg-white p-4">
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#000000]">{label}</p>
                <p className={`mt-1 text-[17px] font-extrabold ${label === 'Discounts' ? 'text-red-600' : 'text-[#000000]'} font-mono`}>{formatCurrency(value)}</p>
              </div>
            ))}
          </div>
      </div>

      <div className="bg-white rounded-xl border border-black/10 p-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-[#000000]">Inventory Value</h3>
            <p className="text-xs text-[#000000]">Jewellery in stock now, valued at today's metal rates</p>
          </div>
          {exportButton(exportInventory, !inventory.list.length)}
        </div>
        <div className="overflow-x-auto rounded-xl border border-black/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F9FAFB]"><tr>{['Metal / Purity', 'Items', 'Pieces', 'Gross Wt', 'Net Wt', 'Estimated Value'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-black/5">
              {inventory.list.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-[#000000]">No jewellery items in the catalogue.</td></tr>
              ) : <>
                {inventory.list.map((g) => (
                  <tr key={g.label}>
                    <td className={`${td} font-bold`}>{g.label}</td>
                    <td className={td}>{g.items}</td>
                    <td className={td}>{g.pieces}</td>
                    <td className={td}>{formatWeight(g.gross)}</td>
                    <td className={td}>{formatWeight(g.net)}</td>
                    <td className={`${td} font-black text-emerald-700 font-mono`}>{formatCurrency(g.value)}</td>
                  </tr>
                ))}
                <tr className="bg-white">
                  <td className={`${td} font-black`}>Total</td>
                  <td className={`${td} font-black`}>{inventory.totals.items}</td>
                  <td className={`${td} font-black`}>{inventory.totals.pieces}</td>
                  <td className={`${td} font-black`}>{formatWeight(inventory.totals.gross)}</td>
                  <td className={`${td} font-black`}>{formatWeight(inventory.totals.net)}</td>
                  <td className={`${td} font-black text-emerald-700 font-mono`}>{formatCurrency(inventory.totals.value)}</td>
                </tr>
              </>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-black/10 p-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-bold text-[#000000]">Jewellery Sales</h3>
            <p className="text-xs text-[#000000]">Every jewellery line billed in the selected period, with the rate and charges used on the invoice</p>
          </div>
          {exportButton(exportSales, !sales.rows.length)}
        </div>
        <div className="overflow-x-auto rounded-xl border border-black/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F9FAFB]"><tr>{['Date', 'Invoice', 'Item', 'Metal', 'Weight', 'Rate', 'Making', 'Wastage', 'Final Amount'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-black/5">
              {sales.rows.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-xs text-[#000000]">No jewellery sales in this period.</td></tr>
              ) : sales.rows.slice(0, 300).map((r, idx) => (
                <tr key={`${r.invoice}-${idx}`}>
                  <td className={td}>{new Date(r.date).toLocaleDateString('en-IN')}</td>
                  <td className={`${td} font-bold`}>{formatInvoiceNo(r.invoice)}</td>
                  <td className={`${td} font-bold`}>{r.name}{r.qty > 1 ? ` × ${r.qty}` : ''}</td>
                  <td className={td}>{metalLabel(r.j.metal_type, r.j.metal_type === 'other' ? null : r.j.purity, r.j.metal_name)}</td>
                  <td className={td}>{formatWeight(r.j.net_weight)}</td>
                  <td className={td}>{r.j.rate_per_gram > 0 ? `${formatCurrency(r.j.rate_per_gram)}/g` : '—'}</td>
                  <td className={td}>{formatCurrency(r.j.making_amount)}</td>
                  <td className={td}>{formatCurrency(r.j.wastage_amount)}</td>
                  <td className={`${td} font-black text-emerald-700 font-mono`}>{formatCurrency(r.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="bg-white rounded-xl border border-black/10 p-5 shadow-sm min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-bold text-[#000000]">Metal Rate Report</h3>
              <p className="text-xs text-[#000000]">Rates entered in the selected period</p>
            </div>
            {exportButton(exportRates, !rates.length)}
          </div>
          <div className="overflow-x-auto rounded-xl border border-black/10 max-h-[420px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F9FAFB]"><tr>{['Date', 'Metal', 'Purity', 'Rate / g'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-black/5">
                {rates.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-xs text-[#000000]">No rates in this period.</td></tr>
                ) : rates.map((r) => (
                  <tr key={r.id}>
                    <td className={td}>{new Date(r.effectiveFrom).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                    <td className={`${td} font-bold`}>{METAL_LABELS[r.metalType]}</td>
                    <td className={td}>{purityText(r.purity)}</td>
                    <td className={`${td} font-black font-mono`}>{formatCurrency(r.ratePerGram)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-black/10 p-5 shadow-sm min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-bold text-[#000000]">Scheme Report</h3>
              <p className="text-xs text-[#000000]">All savings schemes and their collection status</p>
            </div>
            {exportButton(exportSchemes, !schemes.length)}
          </div>
          <div className="overflow-x-auto rounded-xl border border-black/10 max-h-[420px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#F9FAFB]"><tr>{['Customer', 'Scheme', 'Amount', 'Paid', 'Pending', 'Status'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-black/5">
                {schemes.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-xs text-[#000000]">No schemes yet.</td></tr>
                ) : schemes.map((s) => (
                  <tr key={s.id}>
                    <td className={`${td} font-bold`}>{s.customerName || s.phone}</td>
                    <td className={td}>{s.schemeNumber}</td>
                    <td className={td}>{formatCurrency(schemeTarget(s))}</td>
                    <td className={`${td} text-emerald-700 font-bold font-mono`}>{formatCurrency(s.totalPaid)}</td>
                    <td className={`${td} text-red-600 font-bold font-mono`}>{formatCurrency(schemeRemaining(s))}</td>
                    <td className={td}>{SCHEME_STATUS_LABELS[deriveSchemeStatus(s)]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
