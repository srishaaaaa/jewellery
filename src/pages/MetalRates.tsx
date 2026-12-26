import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Download, Gem, History, RefreshCw, Trash2, X } from 'lucide-react'
import { getErrorMessage } from '../lib/errorMessage'
import { formatCurrency } from '../lib/retail'
import { csvDate, downloadCsv } from '../lib/csv'
import { ModalPortal } from '../components/ModalPortal'
import { useAdminAuthStore } from '../store/store'
import { useMetalRateStore } from '../store/metalRateStore'
import { metalRateService, type NewRateEntry } from '../services/metalRateService'
import {
  GOLD_PURITIES,
  isCustomGoldPurity,
  METAL_LABELS,
  RATE_SLOTS,
  STANDARD_PURITY,
  localIsoDate,
  rateKey,
  validateRateInput,
  customRateKey,
  rateSlotLabel,
  type MetalRate,
  type RateMetal,
} from '../lib/jewellery'
import { useRatedMetals } from '../lib/customMetals'

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[10px] font-bold uppercase tracking-[0.15em] text-[#000000]">{label}</span>{children}</label> }
const inputClass = 'w-full bg-white border border-black/10 focus:border-[#D4AF37] rounded-lg px-4 py-2.5 text-[#000000] text-sm font-semibold focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-normal shadow-sm'

const fmtDateTime = (iso: string) => {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
}

type PendingChange = { metal: RateMetal; purity: string; from: number | null; to: number }
/** Metal column in the history: "Gold", "Silver", or the shop's own metal name. */
const historyMetal = (r: MetalRate) => (r.metalType === 'other' ? rateSlotLabel('other', r.purity) : METAL_LABELS[r.metalType])
const historyPurity = (r: MetalRate) => (r.metalType === 'other' || r.purity === STANDARD_PURITY ? 'Standard' : r.purity)

function MetalRatesPanel() {
  const role = useAdminAuthStore((s) => s.role)
  const adminId = useAdminAuthStore((s) => s.adminId)
  const { rates, fetchRates, error: rateError, loading: ratesLoading } = useMetalRateStore()
  const [history, setHistory] = useState<MetalRate[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filterMetal, setFilterMetal] = useState<RateMetal | ''>('')
  // Shop-added metals priced from a daily rate (Store Settings > Metal Types)
  const ratedCustom = useRatedMetals()
  const allSlots = useMemo(() => [...RATE_SLOTS, ...ratedCustom.map((n) => ({ metal: 'other' as const, purity: customRateKey(n) }))], [ratedCustom])
  const [filterPurity, setFilterPurity] = useState('')
  const [filterFrom, setFilterFrom] = useState('')
  const [filterTo, setFilterTo] = useState('')

  const [updateOpen, setUpdateOpen] = useState(false)
  const [form, setForm] = useState<Record<string, string>>({})
  // Extra gold purities (e.g. 23K, 9K) next to the standard five
  const [customRows, setCustomRows] = useState<Array<{ purity: string; rate: string }>>([])
  const customPurities = useMemo(() => Object.values(rates).filter((r) => r.metalType === 'gold' && isCustomGoldPurity(r.purity)).map((r) => r.purity)
    .sort((a, b) => parseFloat(b) - parseFloat(a)), [rates])
  const [note, setNote] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState('')
  const [confirming, setConfirming] = useState<PendingChange[] | null>(null)
  const [saving, setSaving] = useState(false)
  const today = localIsoDate()

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      setHistory(await metalRateService.fetchHistory({ metal: filterMetal, purity: filterPurity, from: filterFrom, to: filterTo }))
      setError('')
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load rate history'))
    } finally {
      setHistoryLoading(false)
    }
  }, [filterMetal, filterPurity, filterFrom, filterTo])

  useEffect(() => { void loadHistory() }, [loadHistory])
  useEffect(() => { void fetchRates() }, [fetchRates])

  const refresh = () => { void fetchRates(); void loadHistory() }

  const openUpdate = () => {
    const initial: Record<string, string> = {}
    for (const slot of allSlots) {
      const current = rates[rateKey(slot.metal, slot.purity)]
      initial[rateKey(slot.metal, slot.purity)] = current ? String(current.ratePerGram) : ''
    }
    setForm(initial)
    setCustomRows(customPurities.map((p) => ({ purity: p, rate: String(rates[rateKey('gold', p)]?.ratePerGram ?? '') })))
    setNote('')
    setEffectiveFrom('')
    setConfirming(null)
    setError('')
    setUpdateOpen(true)
  }

  // Step 1: validate and list what will change, for confirmation.
  const reviewChanges = (event: FormEvent) => {
    event.preventDefault()
    const changes: PendingChange[] = []
    for (const slot of allSlots) {
      const key = rateKey(slot.metal, slot.purity)
      const raw = (form[key] || '').trim()
      const current = rates[key]
      if (!raw && !current) continue // never set and left blank: nothing to do
      const checked = validateRateInput(slot.metal, slot.purity, raw)
      if (!checked.ok) { setError(checked.error); return }
      if (current && current.ratePerGram === checked.value) continue
      changes.push({ metal: slot.metal, purity: slot.purity, from: current ? current.ratePerGram : null, to: checked.value })
    }
    const seenCustom = new Set<string>()
    for (const row of customRows) {
      const purity = row.purity.trim().toUpperCase().replace(/\s+/g, '').replace(/KT?$|CT$/, 'K')
      if (!purity && !row.rate.trim()) continue
      if (!isCustomGoldPurity(purity)) {
        setError((GOLD_PURITIES as readonly string[]).includes(purity) ? `${purity} is already in the list above.` : `"${row.purity}" is not a gold purity. Use a karat like 23K, 19K or 9K (up to 24K).`)
        return
      }
      if (seenCustom.has(purity)) { setError(`${purity} is entered twice.`); return }
      seenCustom.add(purity)
      const key = rateKey('gold', purity)
      const current = rates[key]
      const checked = validateRateInput('gold', purity, row.rate)
      if (!checked.ok) { setError(checked.error); return }
      if (current && current.ratePerGram === checked.value) continue
      changes.push({ metal: 'gold', purity, from: current ? current.ratePerGram : null, to: checked.value })
    }
    if (!changes.length) { setError('No rate was changed.'); return }
    setError('')
    setConfirming(changes)
  }

  // Step 2: save — each change becomes a new history row and the current rate.
  const saveChanges = async () => {
    if (!confirming) return
    setSaving(true)
    setError('')
    try {
      const entries: NewRateEntry[] = confirming.map((c) => ({ metal: c.metal, purity: c.purity, rate: c.to }))
      const createdBy = `${role === 'admin' ? 'Admin' : 'Staff'}${adminId ? ` (${adminId})` : ''}`
      await metalRateService.addRates(entries, { createdBy, note, effectiveFrom: effectiveFrom || undefined })
      await fetchRates()
      await loadHistory()
      setUpdateOpen(false)
      setConfirming(null)
      setNotice(`${confirming.length} rate${confirming.length > 1 ? 's' : ''} updated. New bills now use the new rate; existing invoices keep their original rate.`)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to save rates'))
    } finally {
      setSaving(false)
    }
  }

  const deleteRate = async (row: MetalRate) => {
    if (!window.confirm(`Delete the ${rateSlotLabel(row.metalType, row.purity)} rate of ${formatCurrency(row.ratePerGram)}/g from ${fmtDateTime(row.effectiveFrom)}?

Use this for a wrong entry. If it is the current rate, the previous rate becomes current. Bills already made keep their own rate.`)) return
    try {
      await metalRateService.deleteRate(row.id)
      await fetchRates()
      await loadHistory()
      setNotice('Rate entry deleted.')
    } catch (err) { setError(getErrorMessage(err, 'Unable to delete the rate')) }
  }

  // Change vs the previous entry for the same metal/purity (history is newest first).
  const historyWithChange = useMemo(() => {
    const seen = new Map<string, MetalRate[]>()
    for (const row of history) {
      const key = rateKey(row.metalType, row.purity)
      const list = seen.get(key) || []
      list.push(row)
      seen.set(key, list)
    }
    return history.map((row) => {
      const list = seen.get(rateKey(row.metalType, row.purity)) || []
      const previous = list[list.indexOf(row) + 1]
      return { row, change: previous ? Math.round((row.ratePerGram - previous.ratePerGram) * 100) / 100 : null }
    })
  }, [history])

  const exportHistory = () => {
    downloadCsv(`metal_rates_${today}.csv`, [
      ['Date & Time', 'Metal', 'Purity', 'Rate per gram (INR)', 'Updated By', 'Note'],
      ...history.map((r) => [csvDate(r.effectiveFrom, true), historyMetal(r), historyPurity(r), r.ratePerGram.toFixed(2), r.createdBy, r.note]),
    ])
  }

  /** Every current rate, in board order: gold purities (standard, then custom), silver, platinum. */
  const rateSlots: Array<[RateMetal, string]> = [
    ...[...GOLD_PURITIES, ...customPurities].map((p) => ['gold', p] as [RateMetal, string]),
    ['silver', STANDARD_PURITY],
    ['platinum', STANDARD_PURITY],
    ...ratedCustom.map((n) => ['other', customRateKey(n)] as [RateMetal, string]),
  ]
  const metalTone: Record<RateMetal, string> = { gold: 'bg-[#D4AF37]', silver: 'bg-slate-400', platinum: 'bg-sky-400', other: 'bg-rose-300' }
  const slotLabel = rateSlotLabel

  const renderRateTile = (metal: RateMetal, purity: string) => {
    const current = rates[rateKey(metal, purity)]
    const updatedToday = current && localIsoDate(new Date(current.effectiveFrom)) === today
    return (
      <div key={rateKey(metal, purity)} className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.15em] text-[#A88426]">
          <span className={`h-2 w-2 rounded-full ${metalTone[metal]}`} /> {slotLabel(metal, purity)}
        </p>
        <p className="mt-2 text-xl font-black text-[#000000] whitespace-nowrap">
          {current ? <>{formatCurrency(current.ratePerGram)}<span className="text-xs font-bold"> / g</span></> : <span className="text-sm text-[#9CA3AF]">Not set</span>}
        </p>
        <p className={`mt-0.5 text-[10px] font-bold ${updatedToday ? 'text-emerald-600' : 'text-black/45'}`}>
          {current ? (updatedToday ? `Today, ${new Date(current.effectiveFrom).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : `Updated ${fmtDateTime(current.effectiveFrom)}`) : 'No rate yet'}
        </p>
      </div>
    )
  }

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-[28px] font-black text-[#000000] tracking-tight">Metal Rates</h2>
        <p className="mt-1 text-xs font-semibold text-[#000000]">New bills use the latest rate automatically. Old invoices always keep the rate they were billed at.</p>
      </div>
      <div className="flex gap-2">
        {role === 'admin' ? (
        <button onClick={openUpdate} className="flex items-center gap-2 rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white transition-colors cursor-pointer">
          <Gem size={16} /> Update Rates
        </button>
        ) : (
          <span className="rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold text-[#000000]">View only — rates are updated by the admin</span>
        )}
        <button onClick={refresh} className="rounded-xl border bg-white p-3 text-[#000000] cursor-pointer" title="Refresh">
          <RefreshCw size={18} className={ratesLoading || historyLoading ? 'animate-spin' : ''} />
        </button>
      </div>
    </div>

    {(error || rateError) && !updateOpen && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error || rateError}</div>}
    {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</div>}

    {/* Current rates: every rate in one even grid */}
    <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
      {rateSlots.map(([metal, purity]) => renderRateTile(metal, purity))}
    </div>

    {/* Rate history */}
    <div className="rounded-xl border border-black/10 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h3 className="flex items-center gap-2 text-sm font-black text-[#000000]"><History size={16} className="text-[#A88426]" /> Rate History</h3>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select className={`${inputClass} sm:w-48`} value={filterMetal} onChange={(e) => { setFilterMetal(e.target.value as RateMetal | ''); setFilterPurity('') }} aria-label="Metal">
          <option value="">All Metals</option>
          {(['gold', 'silver', 'platinum'] as const).map((m) => <option key={m} value={m}>{METAL_LABELS[m]}</option>)}
          {ratedCustom.length > 0 && <option value="other">Your Metals</option>}
        </select>
        <select
          className={`${inputClass} sm:w-56`}
          value={filterPurity}
          onChange={(e) => {
            const purity = e.target.value
            setFilterPurity(purity)
            // A gold purity implies gold; "Standard" keeps silver/platinum (or all metals).
            if ((GOLD_PURITIES as readonly string[]).includes(purity)) setFilterMetal('gold')
            else if (purity === STANDARD_PURITY && filterMetal === 'gold') setFilterMetal('')
          }}
          aria-label="Purity"
        >
          <option value="">All Purities</option>
          {(filterMetal === '' || filterMetal === 'gold') && GOLD_PURITIES.map((p) => <option key={p} value={p}>Gold {p}</option>)}
          {filterMetal !== 'gold' && filterMetal !== 'other' && <option value={STANDARD_PURITY}>Standard (Silver / Platinum)</option>}
          {(filterMetal === '' || filterMetal === 'other') && ratedCustom.map((n) => <option key={n} value={customRateKey(n)}>{n}</option>)}
        </select>
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-black/10 bg-white px-3 py-2 shadow-sm">
          <label className="flex items-center gap-1.5">
            <span className="text-[9px] font-black uppercase tracking-wider text-[#000000]">From:</span>
            <input type="date" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} aria-label="From date"
              className="w-[130px] bg-transparent text-xs font-bold text-[#000000] outline-none cursor-pointer" />
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-[9px] font-black uppercase tracking-wider text-[#000000]">To:</span>
            <input type="date" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} aria-label="To date"
              className="w-[130px] bg-transparent text-xs font-bold text-[#000000] outline-none cursor-pointer" />
          </label>
        </div>
        <button onClick={exportHistory} disabled={!history.length} className="ml-auto flex items-center gap-1.5 rounded-xl border-2 border-[#A88426] px-4 py-2 text-xs font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426] hover:text-white disabled:opacity-40 transition-colors cursor-pointer">
          <Download size={13} /> Export CSV
        </button>
      </div>
    </div>

    <div className="rounded-xl border border-black/10 bg-white shadow-sm flex flex-col">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[10px] font-bold uppercase tracking-widest text-[#000000] bg-[#F9FAFB]">
            <tr>
              {['Date & Time', 'Metal', 'Purity', 'Rate / g', 'Change', 'Updated By', 'Note', ...(role === 'admin' ? ['Actions'] : [])].map((h) => (
                <th key={h} className="p-4 text-[10px] font-bold text-[#000000] uppercase tracking-widest text-left">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/5">
            {historyLoading ? (
              <tr><td colSpan={7} className="px-4 py-12 text-center text-[#000000]">Loading rate history...</td></tr>
            ) : historyWithChange.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-12 text-center text-[#000000]">No rates recorded yet. Click "Update Rates" to enter today's rates.</td></tr>
            ) : historyWithChange.map(({ row, change }) => (
              <tr key={row.id} className="hover:bg-emerald-50/30 transition-colors">
                <td className="px-4 py-3.5 font-semibold text-[#000000]">{fmtDateTime(row.effectiveFrom)}</td>
                <td className="px-4 py-3.5 font-bold text-[#000000]">{historyMetal(row)}</td>
                <td className="px-4 py-3.5 text-[#000000]">{historyPurity(row)}</td>
                <td className="px-4 py-3.5 font-black text-[#000000]">{formatCurrency(row.ratePerGram)}</td>
                <td className={`px-4 py-3.5 text-xs font-black ${change == null || change === 0 ? 'text-[#9CA3AF]' : change > 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                  {change == null ? '—' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${formatCurrency(Math.abs(change))}`}
                </td>
                <td className="px-4 py-3.5 text-xs text-[#000000]">{row.createdBy || '—'}</td>
                <td className="px-4 py-3.5 text-xs text-[#000000] max-w-[240px] truncate" title={row.note}>{row.note || '—'}</td>
                {role === 'admin' && <td className="px-4 py-3.5"><button type="button" title="Delete this rate entry (a wrong entry)" onClick={() => void deleteRate(row)} className="flex h-8 w-8 items-center justify-center rounded-md bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20 cursor-pointer"><Trash2 size={16} /></button></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>

    {updateOpen && <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={reviewChanges} className="flex w-full max-w-3xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div>
            <p className="text-xs font-black uppercase tracking-wider text-[#A88426]">{new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
            <h3 className="text-xl font-black text-[#000000]">{confirming ? 'Confirm Rate Update' : "Update Today's Rates"}</h3>
          </div>
          <button type="button" onClick={() => setUpdateOpen(false)} className="shrink-0 flex h-9 w-9 items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {error && <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</div>}
          {confirming ? (
            <div className="space-y-2">
              {confirming.map((c) => (
                <p key={rateKey(c.metal, c.purity)} className="rounded-xl bg-black/[0.03] px-3 py-2.5 text-sm font-bold text-[#000000]">
                  {c.from == null
                    ? `Set ${rateSlotLabel(c.metal, c.purity)} rate to ${formatCurrency(c.to)}/g?`
                    : `Update ${rateSlotLabel(c.metal, c.purity)} rate from ${formatCurrency(c.from)}/g to ${formatCurrency(c.to)}/g?`}
                </p>
              ))}
              <p className="rounded-xl bg-amber-50 p-3 text-[11px] font-semibold text-amber-800">
                {effectiveFrom ? `Effective from ${new Date(effectiveFrom).toLocaleString('en-IN')}. ` : ''}The previous rates stay in Rate History. From now on, new bills use these rates; invoices already generated are not changed.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.15em] text-[#A88426]">All rates (₹ per gram)</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {allSlots.map((slot) => {
                    const key = rateKey(slot.metal, slot.purity)
                    const current = rates[key]
                    return (
                      <Field key={key} label={rateSlotLabel(slot.metal, slot.purity)}>
                        <input type="number" min="0.01" step="0.01" inputMode="decimal" className={inputClass} placeholder="0.00"
                          value={form[key] ?? ''}
                          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
                        <span className="mt-1 block text-[10px] font-semibold text-black/50">Now {current ? formatCurrency(current.ratePerGram) : 'not set'}</span>
                      </Field>
                    )
                  })}
                  {customRows.map((row, i) => {
                    const current = rates[rateKey('gold', row.purity.trim().toUpperCase())]
                    return (
                      <div key={`custom-${i}`} className="block">
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-[0.15em] text-[#000000]">Gold</span>
                          <button type="button" title="Remove this row (the saved rate stays in history)" onClick={() => setCustomRows((rows) => rows.filter((_, k) => k !== i))} className="text-[#DC2626] cursor-pointer"><X size={13} /></button>
                        </div>
                        <div className="flex gap-1.5">
                          <input className={`${inputClass} !w-16 !px-2 text-center`} placeholder="23K" aria-label="Purity" value={row.purity} onChange={(e) => setCustomRows((rows) => rows.map((r, k) => (k === i ? { ...r, purity: e.target.value } : r)))} />
                          <input type="number" min="0.01" step="0.01" inputMode="decimal" className={`${inputClass} min-w-0 !px-3`} placeholder="0.00" aria-label="Rate" value={row.rate} onChange={(e) => setCustomRows((rows) => rows.map((r, k) => (k === i ? { ...r, rate: e.target.value } : r)))} />
                        </div>
                        <span className="mt-1 block text-[10px] font-semibold text-black/50">Now {current ? formatCurrency(current.ratePerGram) : 'not set'}</span>
                      </div>
                    )
                  })}
                  <button type="button" onClick={() => setCustomRows((rows) => [...rows, { purity: '', rate: '' }])} className="self-start mt-5 h-[42px] rounded-lg border border-dashed border-[#A88426]/60 px-3 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] cursor-pointer">+ Add purity</button>
                </div>
                <p className="mt-2 text-[10px] font-semibold text-[#000000]/60">Extra gold purities (e.g. 23K, 9K): items in a purity without its own rate are priced from the 24K rate × karat / 24.</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Effective from (leave blank for now)">
                  <input type="datetime-local" className={inputClass} value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
                </Field>
                <Field label="Note (optional)">
                  <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Morning board rate" />
                </Field>
              </div>
            </div>
          )}
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          {confirming ? (
            <>
              <button type="button" onClick={() => setConfirming(null)} className="flex-1 rounded-xl border py-3 text-sm font-black">Back</button>
              <button type="button" disabled={saving} onClick={() => void saveChanges()} className="flex-[1.5] rounded-xl bg-emerald-600 py-3 text-sm font-black text-white disabled:opacity-50">{saving ? 'Saving…' : 'Confirm & Save'}</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setUpdateOpen(false)} className="flex-1 rounded-xl border border-black/10 py-3 text-sm font-black hover:bg-black/5 cursor-pointer">Cancel</button>
              <button type="submit" className="flex-[1.5] rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] py-3 text-xs font-black uppercase tracking-wider text-white transition-colors cursor-pointer">Review Changes</button>
            </>
          )}
        </div>
      </form>
    </div></ModalPortal>}
  </div>
}

/** Metal Rates: today's gold, silver and platinum rates and their history. */
export default function MetalRates() {
  return <MetalRatesPanel />
}
