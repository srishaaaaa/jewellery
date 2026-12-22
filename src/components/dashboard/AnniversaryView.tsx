import React, { useState } from 'react'
import { ChevronLeft, ChevronRight, MessageCircle, Trash2 } from 'lucide-react'
import { customerService } from '../../services/customerService'
import type { CustomerRecord } from '../../services/customerService'
import { useEventOfferSettings } from '../../lib/eventOfferSettings'
import { toWhatsAppUrl } from '../../lib/phone'
import EventOfferPanel from './EventOfferPanel'
import { getPresetRange, yearlyDateInRange, type RangePreset } from '../../lib/dateRanges'
import { csvDate, csvPhone, toCsv } from '../../lib/csv'
import { FilterCard, FilterField, PeriodBar } from '../filters/PageFilters'
import { filterInput } from '../filters/filterStyles'

type PageType = 'calendar' | 'customers'

export default function AnniversaryView() {
  const [customers, setCustomers] = React.useState<CustomerRecord[]>([])
  const removeDate = async (c: CustomerRecord) => {
    if (!window.confirm(`Delete the anniversary date of ${c.name || c.phone}? The customer record stays.`)) return
    try {
      await customerService.clearDate(c.id, 'anniversary')
      setCustomers((rows) => rows.map((r) => (r.id === c.id ? { ...r, anniversary: null } : r)))
    } catch (err) { window.alert(err instanceof Error ? err.message : 'Unable to delete the date') }
  }
  const [loading, setLoading] = React.useState(true)
  const [currentPage, setCurrentPage] = useState<PageType>('calendar')
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth())
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear())
  const [filterFromDate, setFilterFromDate] = useState('')
  const [filterToDate, setFilterToDate] = useState('')
  const [filterPreset, setFilterPreset] = useState<RangePreset | ''>('')
  const [dateTab, setDateTab] = useState<'with' | 'missing' | 'all'>('with')
  const [draft, setDraft] = useState({ name: '', phone: '' })
  const [query, setQuery] = useState({ name: '', phone: '' })
  const applyFilterPreset = (preset: RangePreset | '') => {
    setFilterPreset(preset)
    if (!preset) { setFilterFromDate(''); setFilterToDate(''); return }
    const { from, to } = getPresetRange(preset)
    setFilterFromDate(from)
    setFilterToDate(to)
  }
  // Today / This Week (Mon–Sun) / This Month (1st–last day) / This Year (1 Jan–31 Dec)
  const presetButtons = (
    <div className="mb-2 flex flex-wrap gap-1">
      {([['today', 'Today'], ['week', 'This Week'], ['month', 'This Month'], ['year', 'This Year'], ['', 'All']] as const).map(([key, label]) => (
        <button
          key={label}
          type="button"
          onClick={() => applyFilterPreset(key)}
          className={`rounded-lg px-2 py-1 text-[10px] font-bold transition-colors ${
            filterPreset === key ? 'bg-[var(--accent)] text-white' : 'bg-black/[0.03] text-[#000000] hover:bg-[#E5E7EB]'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
  const offerSettings = useEventOfferSettings('anniversary')

  React.useEffect(() => {
    const loadCustomers = async () => {
      try {
        const data = await customerService.fetchAll()
        setCustomers(data)
      } catch {
        console.error('Failed to load customers')
      } finally {
        setLoading(false)
      }
    }
    loadCustomers()
  }, [])

  const getDaysWithAnniversaries = () => {
    const daysMap = new Map<number, CustomerRecord[]>()
    customers
      .filter(c => c.anniversary)
      .forEach(customer => {
        const d = new Date(`${customer.anniversary}T00:00:00`)
        // Repeats every year on the same day and month (29 Feb shows on 28 Feb in non-leap years)
        if (d.getMonth() === currentMonth) {
          const lastDay = new Date(currentYear, currentMonth + 1, 0).getDate()
          const day = Math.min(d.getDate(), lastDay)
          if (!daysMap.has(day)) daysMap.set(day, [])
          daysMap.get(day)?.push(customer)
        }
      })
    return daysMap
  }

  const getFilteredCustomers = () => {
    const has = (value: string | null | undefined, needle: string) => !needle.trim() || String(value || '').toLowerCase().includes(needle.trim().toLowerCase())
    return customers
      .filter(c => dateTab === 'all' || (dateTab === 'with' ? Boolean(c.anniversary) : !c.anniversary))
      .filter(c => {
        if (!c.anniversary || (!filterFromDate && !filterToDate)) return true
        // Match on day + month within the chosen dates (the stored year is the original year)
        return yearlyDateInRange(c.anniversary, filterFromDate, filterToDate)
      })
      .filter(c => has(c.name, query.name) && has(c.phone, query.phone))
  }


  const sendOffer = async (customer: CustomerRecord) => {
    const message = offerSettings.buildMessage(customer.name)
    try {
      const whatsappUrl = toWhatsAppUrl(customer.phone, message)
      window.open(whatsappUrl, '_blank')
      await customerService.acknowledgeEvent(customer.id, 'anniversary')
    } catch {
      console.error('Failed to send offer')
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[var(--accent)]"></div>
      </div>
    )
  }

  const daysWithAnniversaries = getDaysWithAnniversaries()
  // Weeks start on Monday (Sunday is the last column)
  const firstDay = (new Date(currentYear, currentMonth, 1).getDay() + 6) % 7
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate()
  const days: (number | null)[] = []

  for (let i = 0; i < firstDay; i++) days.push(null)
  for (let i = 1; i <= daysInMonth; i++) days.push(i)

  const filtered = getFilteredCustomers()
  const exportToCSV = () => {
    const headers = ['Customer Name', 'Phone', 'Anniversary Date', 'Amount Spent']
    const rows = filtered.map(c => [
      c.name,
      csvPhone(c.phone),
      c.anniversary ? csvDate(c.anniversary) : 'Not saved',
      '₹0'
    ])
    const csv = toCsv([headers, ...rows])
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `anniversaries-${new Date().toISOString().split('T')[0]}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    window.URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center font-black text-lg">
          💍
        </div>
        <div>
          <h2 className="text-[28px] font-black text-[#000000] tracking-tight">Anniversaries</h2>
          <p className="text-sm text-[#000000]">Customer anniversaries & one-tap offer sender</p>
        </div>
      </div>

      <div className="inline-flex self-start items-center gap-0.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs overflow-x-auto hide-scrollbar max-w-full shrink-0">
        <button
          onClick={() => setCurrentPage('calendar')}
          className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 ${
            currentPage === 'calendar'
              ? 'bg-[#A88426] text-white shadow-sm'
              : 'text-black hover:bg-black/5'
          }`}
        >
          Calendar
        </button>
        <button
          onClick={() => setCurrentPage('customers')}
          className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer shrink-0 ${
            currentPage === 'customers'
              ? 'bg-[#A88426] text-white shadow-sm'
              : 'text-black hover:bg-black/5'
          }`}
        >
          Customers
        </button>
      </div>

      {/* Calendar Page */}
      {currentPage === 'calendar' && (
        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          {/* Left Sidebar - Calendar & Filter */}
          <div className="space-y-4">
            <div className="rounded-xl border border-black/10 bg-white p-3">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex gap-1">
                  <select value={currentMonth} onChange={(e) => setCurrentMonth(parseInt(e.target.value))} className="rounded-lg border border-black/10 bg-white px-2 py-1.5 text-xs font-bold">
                    {Array.from({ length: 12 }, (_, i) => <option key={i} value={i}>{new Date(2024, i, 1).toLocaleDateString('en-IN', { month: 'short' })}</option>)}
                  </select>
                  <select value={currentYear} onChange={(e) => setCurrentYear(parseInt(e.target.value))} className="rounded-lg border border-black/10 bg-white px-2 py-1.5 text-xs font-bold">
                    {Array.from({ length: new Date().getFullYear() + 30 - 1940 + 1 }, (_, i) => { const year = 1940 + i; return <option key={year} value={year}>{year}</option> })}
                  </select>
                </div>
                <div className="flex gap-1">
                  <button onClick={() => { if (currentMonth === 0) { setCurrentMonth(11); setCurrentYear(currentYear - 1) } else { setCurrentMonth(currentMonth - 1) } }} className="rounded border border-black/10 bg-white p-1 hover:bg-gray-50"><ChevronLeft size={14} /></button>
                  <button onClick={() => { const today = new Date(); setCurrentMonth(today.getMonth()); setCurrentYear(today.getFullYear()) }} className="rounded border border-black/10 bg-white px-2 py-1 text-[10px] font-bold hover:bg-gray-50">Today</button>
                  <button onClick={() => { if (currentMonth === 11) { setCurrentMonth(0); setCurrentYear(currentYear + 1) } else { setCurrentMonth(currentMonth + 1) } }} className="rounded border border-black/10 bg-white p-1 hover:bg-gray-50"><ChevronRight size={14} /></button>
                </div>
              </div>

              <div className="mb-2 grid grid-cols-7 gap-0.5 text-center text-[9px] font-bold text-[#000000]">
                {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, i) => <div key={i}>{day}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-0.5">
                {days.map((day, idx) => (
                  <div key={idx} className={`h-6 flex items-center justify-center rounded text-[10px] font-bold ${day === null ? '' : daysWithAnniversaries.has(day) ? 'relative border border-rose-500 bg-rose-50 text-[#000000]' : 'border border-black/10 text-[#000000]'}`}>
                    {day}
                    {day && daysWithAnniversaries.has(day) && <div className="absolute bottom-0.5 h-0.5 w-0.5 rounded-full bg-rose-500"></div>}
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[9px] text-[#000000]">🔴 Dot = anniversary</p>
            </div>

            <div className="rounded-xl border border-black/10 bg-white p-3">
              <h3 className="mb-2 font-bold text-xs text-[#000000]">Filter by date</h3>
              {presetButtons}
              <div className="space-y-2">
                <div>
                  <label className="block text-[9px] font-bold text-[#000000] mb-0.5">FROM</label>
                  <input type="date" value={filterFromDate} onChange={(e) => { setFilterFromDate(e.target.value); setFilterPreset('') }} className="w-full rounded-lg border border-black/10 bg-white px-2 py-1.5 text-[10px] font-semibold" />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-[#000000] mb-0.5">TO</label>
                  <input type="date" value={filterToDate} onChange={(e) => { setFilterToDate(e.target.value); setFilterPreset('') }} className="w-full rounded-lg border border-black/10 bg-white px-2 py-1.5 text-[10px] font-semibold" />
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-4 min-w-0">
            <EventOfferPanel title="Anniversary Offer Message" tone="rose" offerSettings={offerSettings} />
          </div>
        </div>
      )}

      {/* Customers Page */}
      {currentPage === 'customers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <PeriodBar
              preset={filterPreset || (filterFromDate || filterToDate ? 'custom' : 'all')}
              from={filterFromDate}
              to={filterToDate}
              onPreset={p => applyFilterPreset(p === 'all' ? '' : p)}
              onFrom={v => { setFilterFromDate(v); setFilterPreset('') }}
              onTo={v => { setFilterToDate(v); setFilterPreset('') }}
              onExport={exportToCSV}
              exportDisabled={filtered.length === 0}
            />
          </div>
          <FilterCard
            tabs={[
              { id: 'with' as const, label: 'With Date', count: customers.filter(c => c.anniversary).length },
              { id: 'missing' as const, label: 'No Date Saved', count: customers.length - customers.filter(c => c.anniversary).length },
              { id: 'all' as const, label: 'All Customers', count: customers.length },
            ]}
            activeTab={dateTab}
            onTab={setDateTab}
            onSearch={() => setQuery(draft)}
          >
            <FilterField label="Customer Name" search>
              <input className={`${filterInput} pl-9`} placeholder="Search name..." value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} />
            </FilterField>
            <FilterField label="Customer Phone">
              <input className={filterInput} inputMode="tel" placeholder="Search phone..." value={draft.phone} onChange={e => setDraft(d => ({ ...d, phone: e.target.value }))} />
            </FilterField>
          </FilterCard>

          <div className="rounded-xl border border-black/10 bg-white p-4 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-black/10 bg-[#F9FAFB]">
                  <tr>
                    <th className="p-4 text-[10px] font-bold text-[#000000] uppercase tracking-widest text-left">CUSTOMER</th>
                    <th className="p-4 text-[10px] font-bold text-[#000000] uppercase tracking-widest text-left">MOBILE</th>
                    <th className="p-4 text-[10px] font-bold text-[#000000] uppercase tracking-widest text-left">ANNIVERSARY DATE</th>
                    <th className="p-4 text-[10px] font-bold text-[#000000] uppercase tracking-widest text-left">SPENT</th>
                    <th className="p-4 text-[10px] font-bold text-[#000000] uppercase tracking-widest text-left">OFFER</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#000000]">No customers match the selected filters.</td>
                    </tr>
                  ) : (
                    filtered.map((customer) => (
                      <tr key={customer.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3 font-bold text-[#000000]">{customer.name}</td>
                        <td className="px-4 py-3 text-[#000000]">{customer.phone}</td>
                        <td className="px-4 py-3 text-[#000000]">{customer.anniversary ? new Date(`${customer.anniversary}T00:00:00`).toLocaleDateString('en-IN') : <span className="text-[10px] font-bold uppercase tracking-wider text-black/40">Not saved</span>}</td>
                        <td className="px-4 py-3 font-black text-[#000000]">₹0</td>
                        <td className="px-4 py-3">
                          <button onClick={() => sendOffer(customer)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[10px] font-black text-white cursor-pointer">
                            <MessageCircle size={12} /> SEND OFFER
                          </button>
                          {customer.anniversary && <button type="button" title="Delete this anniversary date (the customer stays)" onClick={() => void removeDate(customer)} className="ml-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#DC2626]/10 text-[#DC2626] hover:bg-[#DC2626]/20 cursor-pointer"><Trash2 size={13} /></button>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
