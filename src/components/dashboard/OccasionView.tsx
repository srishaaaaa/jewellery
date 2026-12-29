import { useEffect, useState } from 'react'
import { CalendarDays, Cake, ChevronLeft, ChevronRight, Gift, Heart, MessageCircle, Pencil, Trash2, Users } from 'lucide-react'
import { customerService, type CustomerRecord } from '../../services/customerService'
import { useEventOfferSettings, type EventKind } from '../../lib/eventOfferSettings'
import { toWhatsAppUrl, formatPhoneDisplay } from '../../lib/phone'
import EventOfferPanel from './EventOfferPanel'
import { getPresetRange, yearlyDateInRange, type RangePreset } from '../../lib/dateRanges'
import { csvDate, csvPhone, toCsv } from '../../lib/csv'
import { FilterCard, FilterField, PeriodBar } from '../filters/PageFilters'
import { filterInput } from '../filters/filterStyles'
import { CustomerFormModal } from './CustomerFormModal'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const initials = (name: string) => (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'

/** Days from today until the next yearly occurrence of a stored date (0 = today). */
function daysUntil(dateStr: string): number {
  const d = new Date(`${dateStr}T00:00:00`)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const lastDay = (y: number) => new Date(y, d.getMonth() + 1, 0).getDate()
  let next = new Date(today.getFullYear(), d.getMonth(), Math.min(d.getDate(), lastDay(today.getFullYear())))
  if (next < today) next = new Date(today.getFullYear() + 1, d.getMonth(), Math.min(d.getDate(), lastDay(today.getFullYear() + 1)))
  return Math.round((next.getTime() - today.getTime()) / 86400000)
}

const fmtDayMonth = (dateStr: string) => new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })

type Page = 'calendar' | 'customers'

/** Birthday or anniversary page, laid out like the Mr.Black Birthdays page. */
export default function OccasionView({ kind }: { kind: EventKind }) {
  const isBirthday = kind === 'birthday'
  const word = isBirthday ? 'Birthday' : 'Anniversary'
  const words = isBirthday ? 'Birthdays' : 'Anniversaries'
  const KindIcon = isBirthday ? Cake : Heart
  const dateOf = (c: CustomerRecord) => (isBirthday ? c.birthday : c.anniversary)

  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState<Page>('calendar')
  const now = new Date()
  const [calMonth, setCalMonth] = useState(now.getMonth())
  const [calYear, setCalYear] = useState(now.getFullYear())
  const [pickedDay, setPickedDay] = useState<number | null>(null)
  const [filterFromDate, setFilterFromDate] = useState('')
  const [filterToDate, setFilterToDate] = useState('')
  const [filterPreset, setFilterPreset] = useState<RangePreset | ''>('')
  const [dateTab, setDateTab] = useState<'with' | 'missing' | 'all'>('with')
  const [draft, setDraft] = useState({ name: '', phone: '' })
  const [query, setQuery] = useState({ name: '', phone: '' })
  const [editing, setEditing] = useState<CustomerRecord | null>(null)
  const offerSettings = useEventOfferSettings(kind)

  useEffect(() => {
    customerService.fetchAll().then(setCustomers).catch(() => console.error('Failed to load customers')).finally(() => setLoading(false))
  }, [])

  const applyFilterPreset = (preset: RangePreset | '') => {
    setFilterPreset(preset)
    setPickedDay(null)
    if (!preset) { setFilterFromDate(''); setFilterToDate(''); return }
    const { from, to } = getPresetRange(preset)
    setFilterFromDate(from)
    setFilterToDate(to)
  }

  const removeDate = async (c: CustomerRecord) => {
    if (!window.confirm(`Delete the ${word.toLowerCase()} date of ${c.name || c.phone}? The customer record stays.`)) return
    try {
      await customerService.clearDate(c.id, kind)
      setCustomers((rows) => rows.map((r) => (r.id === c.id ? { ...r, [kind]: null } : r)))
    } catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to delete the date') }
  }

  const sendOffer = async (customer: CustomerRecord) => {
    try {
      window.open(toWhatsAppUrl(customer.phone, offerSettings.buildMessage(customer.name)), '_blank')
      await customerService.acknowledgeEvent(customer.id, kind)
    } catch { console.error('Failed to send offer') }
  }

  const withDate = (() => customers.filter((c) => dateOf(c)))()

  const stats = (() => {
    const m = now.getMonth()
    const inMonth = withDate.filter((c) => new Date(`${dateOf(c)}T00:00:00`).getMonth() === m).length
    const today = withDate.filter((c) => daysUntil(dateOf(c)!) === 0).length
    const week = withDate.filter((c) => daysUntil(dateOf(c)!) <= 7).length
    return { saved: withDate.length, inMonth, today, week }
  })()

  // Calendar: which days of the shown month have dates (repeats yearly; 29 Feb shows on 28 Feb).
  const byDay = (() => {
    const map = new Map<number, CustomerRecord[]>()
    const lastDay = new Date(calYear, calMonth + 1, 0).getDate()
    withDate.forEach((c) => {
      const d = new Date(`${dateOf(c)}T00:00:00`)
      if (d.getMonth() !== calMonth) return
      const day = Math.min(d.getDate(), lastDay)
      map.set(day, [...(map.get(day) || []), c])
    })
    return map
  })()

  // Calendar list: picked day, else the chosen period, else the shown month; soonest first.
  const matches = (() => {
    let list: CustomerRecord[]
    if (pickedDay !== null) list = byDay.get(pickedDay) || []
    else if (filterFromDate || filterToDate) list = withDate.filter((c) => yearlyDateInRange(dateOf(c), filterFromDate, filterToDate))
    else list = Array.from(byDay.values()).flat()
    return [...list].sort((a, b) => daysUntil(dateOf(a)!) - daysUntil(dateOf(b)!))
  })()

  const listTitle = pickedDay !== null
    ? `${pickedDay} ${MONTHS[calMonth]}`
    : filterFromDate || filterToDate
      ? `${filterFromDate ? new Date(`${filterFromDate}T00:00:00`).toLocaleDateString('en-IN') : '…'} to ${filterToDate ? new Date(`${filterToDate}T00:00:00`).toLocaleDateString('en-IN') : '…'}`
      : `${MONTHS[calMonth]} ${calYear}`

  const filtered = (() => {
    const has = (value: string | null | undefined, needle: string) => !needle.trim() || String(value || '').toLowerCase().includes(needle.trim().toLowerCase())
    return customers
      .filter((c) => dateTab === 'all' || (dateTab === 'with' ? Boolean(dateOf(c)) : !dateOf(c)))
      .filter((c) => !dateOf(c) || (!filterFromDate && !filterToDate) || yearlyDateInRange(dateOf(c), filterFromDate, filterToDate))
      .filter((c) => has(c.name, query.name) && has(c.phone, query.phone))
  })()

  const exportToCSV = () => {
    const rows = page === 'calendar' ? matches : filtered
    const csv = toCsv([
      ['Customer Name', 'Phone', isBirthday ? 'Date of Birth' : 'Anniversary Date'],
      ...rows.map((c) => [c.name, csvPhone(c.phone), dateOf(c) ? csvDate(dateOf(c)!) : 'Not saved']),
    ])
    const url = window.URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${isBirthday ? 'birthdays' : 'anniversaries'}-${new Date().toISOString().split('T')[0]}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    window.URL.revokeObjectURL(url)
  }

  if (loading) {
    return <div className="flex h-96 items-center justify-center"><div className="h-12 w-12 animate-spin rounded-full border-b-2 border-[#A88426]" /></div>
  }

  const firstDay = new Date(calYear, calMonth, 1).getDay() // Sunday first, as in Mr.Black
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
  const cells: (number | null)[] = [...Array(firstDay).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)]
  const isCurrentMonth = calMonth === now.getMonth() && calYear === now.getFullYear()
  const shiftMonth = (step: number) => {
    setPickedDay(null)
    const m = calMonth + step
    setCalMonth((m + 12) % 12)
    if (m < 0) setCalYear((y) => y - 1)
    if (m > 11) setCalYear((y) => y + 1)
  }

  const cards = [
    { label: `${words} Saved`, value: stats.saved, sub: `${customers.length - stats.saved} without a date`, Icon: Users, tile: 'bg-[#FBF3DE] text-[#A88426]' },
    { label: 'This Month', value: stats.inMonth, sub: MONTHS[now.getMonth()], Icon: CalendarDays, tile: 'bg-black/5 text-black' },
    { label: 'Today', value: stats.today, sub: stats.today ? 'Send wishes now' : `No ${words.toLowerCase()} today`, Icon: KindIcon, tile: 'bg-[#D4AF37]/15 text-[#8A6A1E]' },
    { label: 'Next 7 Days', value: stats.week, sub: 'Coming up this week', Icon: Gift, tile: 'bg-emerald-50 text-emerald-700' },
  ]

  return (
    <div className="space-y-5">
      {editing && (
        <CustomerFormModal customer={editing} onClose={() => setEditing(null)}
          onSaved={(saved) => { setCustomers((list) => list.map((c) => (c.id === saved.id ? saved : c))); setEditing(null) }} />
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="flex items-center justify-between rounded-2xl border border-black/10 bg-white px-4 py-4 shadow-sm">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#A88426]">{c.label}</p>
              <p className="mt-1.5 text-xl font-black text-black">{c.value}</p>
              <p className="truncate text-[10px] font-semibold text-black/50">{c.sub}</p>
            </div>
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/5 ${c.tile}`}><c.Icon size={18} /></div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs">
          <span className="px-2 text-[9px] font-black uppercase tracking-wider text-black">View:</span>
          {([['calendar', 'Calendar'], ['customers', 'All Customers']] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setPage(k)}
              className={`whitespace-nowrap rounded-xl px-3.5 py-1.5 text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${page === k ? 'bg-[#A88426] text-white shadow-sm' : 'text-black hover:bg-[#8A6A1E]/5'}`}>
              {label}
            </button>
          ))}
        </div>
        <PeriodBar
          preset={filterPreset || (filterFromDate || filterToDate ? 'custom' : 'all')}
          from={filterFromDate}
          to={filterToDate}
          onPreset={(p) => applyFilterPreset(p === 'all' ? '' : p)}
          onFrom={(v) => { setFilterFromDate(v); setFilterPreset(''); setPickedDay(null) }}
          onTo={(v) => { setFilterToDate(v); setFilterPreset(''); setPickedDay(null) }}
          onExport={exportToCSV}
          exportDisabled={(page === 'calendar' ? matches : filtered).length === 0}
        />
      </div>

      {page === 'calendar' && (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[300px_minmax(0,1fr)_360px]">
          {/* Calendar */}
          <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-[#D4AF37]/40 bg-gradient-to-r from-[#FBF3DE] via-white to-[#FBF3DE] px-4 py-3">
              <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month" className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8A6A1E] hover:bg-[#D4AF37]/20 cursor-pointer"><ChevronLeft size={16} /></button>
              <div className="text-center">
                <p className="text-sm font-black tracking-wide text-black">{MONTHS[calMonth]} {calYear}</p>
                <p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#A88426]">{byDay.size} {word.toLowerCase()} day{byDay.size === 1 ? '' : 's'}</p>
              </div>
              <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month" className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8A6A1E] hover:bg-[#D4AF37]/20 cursor-pointer"><ChevronRight size={16} /></button>
            </div>
            <div className="p-4">
              <div className="grid grid-cols-7 gap-1 text-center">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="pb-1 text-[9px] font-black uppercase text-black/40">{d}</span>)}
                {cells.map((day, i) => {
                  if (day === null) return <span key={i} />
                  const has = byDay.has(day)
                  const picked = pickedDay === day
                  const isToday = isCurrentMonth && day === now.getDate()
                  return (
                    <button key={i} type="button" onClick={() => { setPickedDay(picked ? null : day); setFilterPreset(''); setFilterFromDate(''); setFilterToDate('') }}
                      className={`relative aspect-square rounded-lg text-xs font-black transition-colors cursor-pointer ${
                        picked ? 'bg-[#A88426] text-white'
                          : isToday ? 'bg-[#FBF3DE] text-[#8A6A1E] ring-2 ring-[#A88426]'
                            : has ? 'bg-[#D4AF37]/25 text-[#8A6A1E] hover:bg-[#D4AF37]/40'
                              : 'text-black/70 hover:bg-black/5'}`}>
                      {day}
                      {has && <span className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${picked ? 'bg-white' : 'bg-[#A88426]'}`} />}
                    </button>
                  )
                })}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-black/10 pt-3">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold text-black/50"><span className="h-2 w-2 rounded-sm bg-[#D4AF37]/40" /> Has {words.toLowerCase()}</p>
                <button type="button" onClick={() => { setCalMonth(now.getMonth()); setCalYear(now.getFullYear()); setPickedDay(now.getDate()) }}
                  className="rounded-lg border border-black/10 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider hover:bg-[#A88426] hover:text-white transition-colors cursor-pointer">Today</button>
              </div>
            </div>
          </div>

          {/* List */}
          <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-5 py-4">
              <div className="min-w-0">
                <h3 className="text-base font-black text-black">{words} <span className="ml-1 rounded-full bg-[#A88426] px-2 py-0.5 text-[10px] font-black text-white">{matches.length}</span></h3>
                <p className="mt-0.5 text-[11px] font-medium text-black/60">{listTitle}{pickedDay !== null && <button type="button" onClick={() => setPickedDay(null)} className="ml-2 font-black text-[#A88426] hover:underline cursor-pointer">Show whole month</button>}</p>
              </div>
            </div>
            <div className="max-h-[34rem] divide-y divide-black/5 overflow-y-auto">
              {matches.length === 0 ? (
                <div className="flex flex-col items-center px-5 py-14 text-center">
                  <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#D4AF37]/10 text-[#A88426]"><KindIcon size={24} /></span>
                  <p className="text-sm font-black text-black">No {words.toLowerCase()} in this period</p>
                  <p className="mt-1 text-[11px] font-medium text-black/50">Try another day or period, or add a customer&apos;s date.</p>
                </div>
              ) : matches.map((c) => {
                const left = daysUntil(dateOf(c)!)
                const isToday = left === 0
                return (
                  <div key={c.id} className={`flex items-center gap-3 px-5 py-3.5 ${isToday ? 'bg-gradient-to-r from-[#D4AF37]/10 to-transparent' : 'hover:bg-[#FAFAF7]'}`}>
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-black ${isToday ? 'bg-gradient-to-br from-[#F6E3B4] via-[#D4AF37] to-[#A88426] text-black' : 'bg-[#A88426] text-white'}`}>{initials(c.name)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <p className="min-w-0 truncate text-sm font-black text-black">{c.name || 'Unnamed customer'}</p>
                        <span className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                          isToday ? 'border-[#A88426] bg-[#A88426] text-white' : left <= 7 ? 'border-[#D4AF37]/50 bg-[#FBF3DE] text-[#8A6A1E]' : 'border-black/10 bg-white text-black/55'}`}>
                          {isToday ? 'Today' : left === 1 ? 'Tomorrow' : `In ${left} days`}
                        </span>
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-black/55">
                        <span className="font-mono font-bold text-black/65">{formatPhoneDisplay(c.phone) || c.phone}</span>
                        <span className="text-black/20">•</span>
                        <span className="whitespace-nowrap font-black text-black">{fmtDayMonth(dateOf(c)!)}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button type="button" onClick={() => setEditing(c)} title={`Edit ${word.toLowerCase()}`} className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white text-black hover:bg-[#A88426] hover:text-white transition-colors cursor-pointer"><Pencil size={13} /></button>
                      <button type="button" onClick={() => void removeDate(c)} title={`Delete this ${word.toLowerCase()} date (the customer stays)`} className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DC2626]/20 bg-[#DC2626]/5 text-[#DC2626] hover:bg-[#DC2626]/10 cursor-pointer"><Trash2 size={13} /></button>
                      <button type="button" onClick={() => void sendOffer(c)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#10B981] px-3 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#059669] cursor-pointer"><MessageCircle size={13} /> Wish</button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Offer + message */}
          <EventOfferPanel title={`${word} Offer`} offerSettings={offerSettings} />
        </div>
      )}

      {page === 'customers' && (
        <div className="space-y-4">
          <FilterCard
            tabs={[
              { id: 'with' as const, label: 'With Date', count: withDate.length },
              { id: 'missing' as const, label: 'No Date Saved', count: customers.length - withDate.length },
              { id: 'all' as const, label: 'All', count: customers.length },
            ]}
            activeTab={dateTab}
            onTab={setDateTab}
            onSearch={() => setQuery(draft)}
          >
            <FilterField label="Customer Name" search>
              <input className={`${filterInput} pl-9`} placeholder="Search name..." value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
            </FilterField>
            <FilterField label="Customer Phone">
              <input className={filterInput} inputMode="tel" placeholder="Search phone..." value={draft.phone} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} />
            </FilterField>
          </FilterCard>

          <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-black/10 bg-white">
                  <tr>
                    {['Customer', 'Mobile', isBirthday ? 'Date of Birth' : 'Anniversary', ''].map((h, i) => (
                      <th key={i} className={`px-5 py-3 text-[11px] font-black uppercase tracking-wider text-black ${i === 3 ? 'text-right' : ''}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {filtered.length === 0 ? (
                    <tr><td colSpan={4} className="px-5 py-10 text-center text-xs font-bold text-black/50">No customers match the selected filters.</td></tr>
                  ) : filtered.map((c) => (
                    <tr key={c.id} className="hover:bg-[#FAFAF7]">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-black ${dateOf(c) ? 'bg-[#A88426] text-white' : 'bg-black/5 text-black/60'}`}>{initials(c.name)}</span>
                          <span className="font-black text-black">{c.name || 'Unnamed customer'}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3 font-mono font-bold text-black/70">{formatPhoneDisplay(c.phone) || c.phone}</td>
                      <td className="px-5 py-3 font-bold text-black">{dateOf(c) ? new Date(`${dateOf(c)}T00:00:00`).toLocaleDateString('en-IN') : <span className="text-[10px] font-black uppercase tracking-wider text-black/35">Not saved</span>}</td>
                      <td className="px-5 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {dateOf(c) ? (
                            <>
                              <button type="button" title={`Delete this ${word.toLowerCase()} date (the customer stays)`} onClick={() => void removeDate(c)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#DC2626]/20 bg-[#DC2626]/5 text-[#DC2626] hover:bg-[#DC2626]/10 cursor-pointer"><Trash2 size={13} /></button>
                              <button type="button" onClick={() => void sendOffer(c)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#10B981] px-3 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#059669] cursor-pointer"><MessageCircle size={13} /> Send Offer</button>
                            </>
                          ) : (
                            <button type="button" onClick={() => setEditing(c)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border-2 border-[#A88426] px-3 text-[10px] font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426]/10 cursor-pointer"><KindIcon size={13} /> Add {word}</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
