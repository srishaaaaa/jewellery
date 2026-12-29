import { useEffect, useMemo, useState } from 'react'
import { csvDate, csvPhone, downloadCsv } from '../../lib/csv'
import { Cake, ChevronRight, Gift, Heart, KeyRound, Plus, Search, Users } from 'lucide-react'
import { filterInput, filterLabel, inRange, periodRange, type PeriodPreset } from '../filters/filterStyles'
import { PeriodBar } from '../filters/PageFilters'
import { customerService, maskAadhaar, type CustomerRecord } from '../../services/customerService'
import { formatPhoneDisplay } from '../../lib/phone'
import { CustomerFormModal } from './CustomerFormModal'
import { CustomerPasswordModal } from './CustomerPasswordModal'
import JewelleryCustomerProfile from './JewelleryCustomerProfile'

const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return ''
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`)
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

const byName = (a: CustomerRecord, b: CustomerRecord) => a.name.localeCompare(b.name)

/** Every saved customer with their details; open one to see their full profile. */
export default function CustomersView() {
  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [phone, setPhone] = useState('')
  const [occasion, setOccasion] = useState<'all' | 'birthday' | 'anniversary' | 'month'>('all')
  const [offers, setOffers] = useState<'all' | 'on' | 'off'>('all')
  const [period, setPeriod] = useState<PeriodPreset>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [selected, setSelected] = useState<CustomerRecord | null>(null)
  const [adding, setAdding] = useState(false)
  const [passwordFor, setPasswordFor] = useState<CustomerRecord | null>(null)

  useEffect(() => {
    customerService.fetchAll().then(setCustomers).catch(() => undefined).finally(() => setLoading(false))
  }, [])

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    const digits = phone.replace(/\D/g, '')
    const month = String(new Date().getMonth() + 1).padStart(2, '0')
    const inMonth = (d: string | null) => Boolean(d && d.slice(5, 7) === month)
    return customers.filter((c) =>
      (!q || c.name.toLowerCase().includes(q) || (c.email || '').toLowerCase().includes(q) || c.address.toLowerCase().includes(q) || (c.pan || '').toLowerCase().includes(q))
      && (!digits || c.phone.includes(digits))
      && (occasion === 'all' || (occasion === 'birthday' ? Boolean(c.birthday) : occasion === 'anniversary' ? Boolean(c.anniversary) : inMonth(c.birthday) || inMonth(c.anniversary)))
      && (offers === 'all' || (offers === 'on') === (c.allowOffers !== false))
      && (!from && !to ? true : inRange(String(c.createdAt || '').slice(0, 10), from, to)))
  }, [customers, search, phone, occasion, offers, from, to])

  const upsert = (saved: CustomerRecord) => setCustomers((rows) => [...rows.filter((r) => r.id !== saved.id), saved].sort(byName))

  if (selected) {
    return (
      <JewelleryCustomerProfile
        customer={selected}
        onBack={() => setSelected(null)}
        onSaved={(saved) => { upsert(saved); setSelected(saved) }}
        onDeleted={(id) => { setCustomers((rows) => rows.filter((r) => r.id !== id)); setSelected(null) }}
      />
    )
  }

  const initials = (name: string) => (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?'
  const stats = [
    { label: 'Total Customers', value: customers.length, sub: 'Saved in the shop', Icon: Users, tile: 'bg-[#FBF3DE] text-[#A88426]' },
    { label: 'Birthdays Saved', value: customers.filter((c) => c.birthday).length, sub: 'Get birthday wishes', Icon: Cake, tile: 'bg-black/5 text-black' },
    { label: 'Anniversaries Saved', value: customers.filter((c) => c.anniversary).length, sub: 'Get anniversary wishes', Icon: Heart, tile: 'bg-[#D4AF37]/15 text-[#8A6A1E]' },
    { label: 'Offers Allowed', value: customers.filter((c) => c.allowOffers !== false).length, sub: 'Can receive WhatsApp offers', Icon: Gift, tile: 'bg-emerald-50 text-emerald-700' },
  ]
  const dash = <span className="text-black/25">—</span>
  const exportCsv = () => downloadCsv(`customers-${new Date().toISOString().slice(0, 10)}`, [
    ['Name', 'Phone', 'Email', 'Address', 'Birthday', 'Anniversary', 'PAN'],
    ...matches.map((c) => [c.name, csvPhone(c.phone), c.email || '', c.address, c.birthday ? csvDate(c.birthday) : '', c.anniversary ? csvDate(c.anniversary) : '', c.pan || '']),
  ])

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-5 pb-8">
      {adding && (
        <CustomerFormModal customer={null} onClose={() => setAdding(false)}
          onSaved={(saved) => { upsert(saved); setAdding(false); setSelected(saved) }} />
      )}

      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
        <div className="min-w-0">
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Customers</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">{loading ? 'Loading…' : 'Manage your customers and their special days'}</p>
        </div>
        <PeriodBar preset={period} from={from} to={to} alignEnd
          onPreset={(p) => { const r = periodRange(p); setPeriod(p); setFrom(r.from); setTo(r.to) }}
          onFrom={(v) => { setFrom(v); setPeriod('custom') }} onTo={(v) => { setTo(v); setPeriod('custom') }}
          onExport={exportCsv} exportDisabled={matches.length === 0}>
          <button type="button" onClick={() => setAdding(true)}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-[#A88426] px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:bg-[#8A6A1E] hover:border-[#8A6A1E] active:scale-95 disabled:opacity-50 cursor-pointer">
            <Plus size={14} /> Add Customer
          </button>
        </PeriodBar>
      </div>

      {/* Filters, labelled like Order History */}
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-black/10 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className={filterLabel}>Customer Name</span>
          <span className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-black/40" size={14} />
            <input className={`${filterInput} h-10 pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, email, address or PAN..." />
          </span>
        </label>
        <label className="block">
          <span className={filterLabel}>Customer Phone</span>
          <input className={`${filterInput} h-10`} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Search phone..." />
        </label>
        <label className="block">
          <span className={filterLabel}>Special Days</span>
          <select className={`${filterInput} h-10 cursor-pointer font-bold`} value={occasion} onChange={(e) => setOccasion(e.target.value as typeof occasion)}>
            <option value="all">All Customers</option>
            <option value="month">Birthday / anniversary this month</option>
            <option value="birthday">Birthday saved</option>
            <option value="anniversary">Anniversary saved</option>
          </select>
        </label>
        <label className="block">
          <span className={filterLabel}>WhatsApp Offers</span>
          <select className={`${filterInput} h-10 cursor-pointer font-bold`} value={offers} onChange={(e) => setOffers(e.target.value as typeof offers)}>
            <option value="all">All</option>
            <option value="on">Offers allowed</option>
            <option value="off">Offers off</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {stats.map((c) => (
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

      <div className="overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-black/10 px-5 py-3.5">
        <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-[#A88426]"><Users size={14} /> Customer List</h3>
        <span className="inline-flex h-7 items-center rounded-full bg-[#FBF3DE] px-3 text-[11px] font-black text-[#8A6A1E] whitespace-nowrap">{matches.length} of {customers.length}</span>
      </div>

      {!loading && matches.length === 0 ? (
        <div className="flex flex-col items-center px-5 py-14 text-center">
          <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#D4AF37]/10 text-[#A88426]"><Users size={24} /></span>
          <p className="text-sm font-black text-black">{customers.length === 0 ? 'No customers saved yet' : 'No customers match your filters'}</p>
          {customers.length === 0 && <p className="mt-1 text-[11px] font-medium text-black/50">They are added automatically when you bill them, or use Add Customer.</p>}
        </div>
      ) : <>
        {/* Phones: one card per customer */}
        <div className="divide-y divide-black/5 md:hidden">
          {matches.map((c) => (
            <button key={c.id} type="button" onClick={() => setSelected(c)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[#FAFAF7] cursor-pointer">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A88426] text-xs font-black text-white">{initials(c.name)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black text-black">{c.name || 'Customer'}</p>
                <p className="font-mono text-[11px] font-semibold text-black/55">{formatPhoneDisplay(c.phone) || c.phone}</p>
              </div>
              <ChevronRight size={16} className="shrink-0 text-black/30" />
            </button>
          ))}
        </div>

        {/* Larger screens: full table */}
        <div className="hidden md:block">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/10 bg-white">
                <tr>
                  {['Customer', 'Address', 'Birthday', 'Anniversary', 'PAN / Aadhaar', 'Offers', ''].map((h, i) => (
                    <th key={i} className={`whitespace-nowrap px-4 py-3 text-[11px] font-black uppercase tracking-wider text-black ${i === 6 ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {matches.map((c) => (
                  <tr key={c.id} onClick={() => setSelected(c)} className="cursor-pointer hover:bg-[#FAFAF7]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#A88426] text-[11px] font-black text-white">{initials(c.name)}</span>
                        <div className="min-w-0">
                          <p className="truncate font-black text-black">{c.name || 'Customer'}</p>
                          <p className="truncate text-[11px] font-semibold text-black/55"><span className="font-mono">{formatPhoneDisplay(c.phone) || c.phone}</span>{c.email && <> · {c.email}</>}</p>
                        </div>
                      </div>
                    </td>
                    <td className="max-w-[260px] px-4 py-3 font-semibold text-black/80"><p className="line-clamp-2">{c.address || dash}</p></td>
                    <td className="whitespace-nowrap px-4 py-3 font-bold text-black">{fmtDate(c.birthday) || dash}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-bold text-black">{fmtDate(c.anniversary) || dash}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] font-bold text-black/70">
                      {c.pan || maskAadhaar(c.aadhaar) ? <>{c.pan && <p>{c.pan}</p>}{maskAadhaar(c.aadhaar) && <p className="text-black/50">{maskAadhaar(c.aadhaar)}</p>}</> : dash}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${c.allowOffers === false ? 'border-black/10 bg-white text-black/45' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>{c.allowOffers === false ? 'Off' : 'On'}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button type="button" onClick={(e) => { e.stopPropagation(); setPasswordFor(c) }} aria-label={`Portal password for ${c.name || c.phone}`} title="Set or reset portal password" className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/10 bg-white hover:bg-[#A88426] hover:text-white transition-colors cursor-pointer"><KeyRound className="h-3.5 w-3.5" /></button>
                        <ChevronRight size={16} className="text-black/30" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>}
      </div>
      {passwordFor && <CustomerPasswordModal customer={passwordFor} onClose={() => setPasswordFor(null)} />}
    </div>
  )
}
