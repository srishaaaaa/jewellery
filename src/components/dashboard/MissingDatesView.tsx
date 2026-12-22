import { useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { csvDate, csvPhone, downloadCsv } from '../../lib/csv'
import { CalendarPlus, Search } from 'lucide-react'
import { customerService, type CustomerRecord } from '../../services/customerService'
import { formatPhoneDisplay } from '../../lib/phone'
import { CustomerFormModal } from './CustomerFormModal'
import { filterInput } from '../filters/filterStyles'

type Filter = 'both' | 'birthday' | 'anniversary' | 'any'

const FILTERS: Array<[Filter, string]> = [
  ['any', 'Any date missing'],
  ['both', 'No birthday & no anniversary'],
  ['birthday', 'No birthday'],
  ['anniversary', 'No anniversary'],
]

const missing = (c: CustomerRecord, f: Filter) =>
  f === 'both' ? !c.birthday && !c.anniversary
    : f === 'birthday' ? !c.birthday
      : f === 'anniversary' ? !c.anniversary
        : !c.birthday || !c.anniversary

/** Customers without a birthday or anniversary saved, so staff can ask and fill them in. */
export default function MissingDatesView() {
  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<Filter>('any')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<CustomerRecord | null>(null)

  useEffect(() => {
    customerService.fetchAll().then(setCustomers).catch(() => undefined).finally(() => setLoading(false))
  }, [])

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([f]) => [f, customers.filter((c) => missing(c, f)).length])) as Record<Filter, number>, [customers])

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return customers
      .filter((c) => missing(c, filter))
      .filter((c) => !q || c.name.toLowerCase().includes(q) || (digits && c.phone.includes(digits)))
  }, [customers, filter, search])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#A88426]"></div>
      </div>
    )
  }

  const tag = (text: string) => (
    <span className="inline-block whitespace-nowrap rounded-md border border-[#D4AF37]/50 bg-[#FBF3DE] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#8A6A1E]">{text}</span>
  )
  const initials = (name: string) => (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'

  return (
    <div className="space-y-4">
      {editing && (
        <CustomerFormModal customer={editing} onClose={() => setEditing(null)}
          onSaved={(saved) => { setCustomers((list) => list.map((c) => (c.id === saved.id ? saved : c))); setEditing(null) }} />
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/10 bg-white p-2 shadow-sm">
        <label className="relative min-w-[200px] flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-black/40" size={14} />
          <input className={`${filterInput} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or mobile..." />
        </label>
        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[#F3F4F6] p-1">
          {FILTERS.map(([f, label]) => (
            <button key={f} type="button" onClick={() => setFilter(f)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] transition-all cursor-pointer ${filter === f ? 'bg-white font-black text-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
              {label} <span className="text-[#A88426]">{counts[f]}</span>
            </button>
          ))}
        </div>
        <button type="button" disabled={rows.length === 0}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-white px-3 text-[10px] font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426]/10 disabled:opacity-40 cursor-pointer"
          onClick={() => downloadCsv(`customers-no-dates-${new Date().toISOString().slice(0, 10)}`, [
            ['Name', 'Phone', 'Birthday', 'Anniversary'],
            ...rows.map((c) => [c.name, csvPhone(c.phone), c.birthday ? csvDate(c.birthday) : 'Not saved', c.anniversary ? csvDate(c.anniversary) : 'Not saved']),
          ])}>
          <Download size={13} /> Export
        </button>
      </div>

      <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
        <div className="border-b border-black/10 px-5 py-4">
          <h3 className="text-base font-black text-black">Customers without dates <span className="ml-1 rounded-full bg-[#A88426] px-2 py-0.5 text-[10px] font-black text-white">{rows.length}</span></h3>
          <p className="mt-0.5 text-[11px] font-medium text-black/60">Add their dates so they get wishes and offers.</p>
        </div>
        {rows.length === 0 ? (
          <p className="px-5 py-12 text-center text-xs font-bold text-black/50">{customers.length === 0 ? 'No customers saved yet.' : 'Everyone here has their dates saved.'}</p>
        ) : (
          <div className="max-h-[36rem] divide-y divide-black/5 overflow-auto">
            {rows.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 hover:bg-[#FAFAF7]">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/5 text-xs font-black text-black/60">{initials(c.name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-black text-black">{c.name || 'Customer'}</p>
                  <p className="font-mono text-[11px] font-semibold text-black/55">{formatPhoneDisplay(c.phone) || c.phone}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {!c.birthday && tag('No birthday')}
                  {!c.anniversary && tag('No anniversary')}
                </div>
                <button type="button" onClick={() => setEditing(c)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border-2 border-[#A88426] px-3 text-[10px] font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426]/10 cursor-pointer">
                  <CalendarPlus size={13} /> Add dates
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
