import React from 'react'
import { Download, Search } from 'lucide-react'
import { PERIODS, type PeriodPreset } from './filterStyles'

/**
 * Period buttons + From / To dates + Export CSV, as on Order History.
 * Picking a period fills the dates; typing a date switches the period to custom.
 */
export function PeriodBar({ preset, from, to, onPreset, onFrom, onTo, onExport, exportDisabled, alignEnd, fill, children }: {
  preset: PeriodPreset
  from: string
  to: string
  onPreset: (preset: Exclude<PeriodPreset, 'custom'>) => void
  onFrom: (value: string) => void
  onTo: (value: string) => void
  onExport?: () => void
  exportDisabled?: boolean
  /** Line the pieces up on the right edge when they wrap onto two lines (bar placed opposite page tabs). */
  alignEnd?: boolean
  /** Always span the full row (bar on its own line), stretching the period buttons so no gap is left. */
  fill?: boolean
  /** Extra buttons placed after Export CSV (e.g. New Advance Order). */
  children?: React.ReactNode
}) {
  return (
    <div className={`flex flex-wrap items-center gap-3 w-full ${fill ? '' : 'lg:w-auto'} ${alignEnd ? 'justify-end' : ''}`}>
      <div className="flex flex-1 flex-wrap items-center gap-1 rounded-2xl border border-black/10 bg-white p-1.5 shadow-xs max-w-full">
        <span className="pl-2.5 pr-1 text-[10px] font-black uppercase tracking-wider text-[#000000]">Period:</span>
        {PERIODS.map(([value, label]) => (
          <button key={value} type="button" onClick={() => onPreset(value)}
            className={`flex-1 px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wide transition-all cursor-pointer whitespace-nowrap ${preset === value ? 'bg-[#A88426] text-white shadow-sm' : 'text-[#000000] hover:bg-black/5'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center border rounded-2xl h-11 px-3.5 gap-3 bg-white border-black/10 shadow-xs min-w-0">
        <div className="flex items-center gap-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#000000]">From:</span>
          <input type="date" value={from} onChange={e => onFrom(e.target.value)}
            className="text-xs font-bold bg-transparent border-none outline-none focus:ring-0 cursor-pointer text-[#000000] w-[118px]" />
        </div>
        <div className="flex items-center gap-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-[#000000]">To:</span>
          <input type="date" value={to} onChange={e => onTo(e.target.value)}
            className="text-xs font-bold bg-transparent border-none outline-none focus:ring-0 cursor-pointer text-[#000000] w-[118px]" />
        </div>
      </div>
      {onExport && (
        <button type="button" onClick={onExport} disabled={exportDisabled}
          className="flex h-11 items-center gap-1.5 px-5 border-[1.5px] border-[#A88426] bg-white text-[#8A6A1E] hover:bg-[#A88426] hover:text-white rounded-2xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 disabled:hover:bg-white disabled:hover:text-[#8A6A1E]">
          <Download className="w-3.5 h-3.5" /> Export CSV
        </button>
      )}
      {children}
    </div>
  )
}

/**
 * One white filter bar, as in Mr.Black: the search boxes, a Search button and the status
 * pills as one segmented control. Pressing Enter in any box also runs the search.
 */
export function FilterCard<T extends string>({ tabs, activeTab, onTab, onSearch, children }: {
  tabs?: Array<{ id: T; label: string; count?: number }>
  activeTab?: T
  onTab?: (id: T) => void
  onSearch: () => void
  children: React.ReactNode
}) {
  const fieldCount = React.Children.toArray(children).filter(Boolean).length
  const cols = fieldCount <= 1 ? 'sm:grid-cols-1' : fieldCount === 2 ? 'sm:grid-cols-2' : fieldCount === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2 lg:grid-cols-4'
  return (
    <form
      onSubmit={e => { e.preventDefault(); onSearch() }}
      className="bg-white border border-black/10 rounded-2xl p-5 shadow-sm mb-5 flex flex-wrap items-end gap-4"
    >
      <div className={`grid flex-1 min-w-[260px] grid-cols-1 ${cols} gap-4`}>{children}</div>
      <button type="submit"
        className="shrink-0 inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] px-4 text-[11px] font-black uppercase tracking-wider text-white shadow-xs transition-colors cursor-pointer">
        <Search className="w-3.5 h-3.5" /> Search
      </button>
      {tabs && tabs.length > 0 && (
        <div className="flex h-10 flex-wrap items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
          {tabs.map(t => (
            <button key={t.id} type="button" onClick={() => onTab?.(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs transition-all cursor-pointer whitespace-nowrap ${activeTab === t.id ? 'bg-white text-[#111111] font-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
              {t.label}{t.count != null ? <span className="ml-1 text-[10px] opacity-60">{t.count}</span> : null}
            </button>
          ))}
        </div>
      )}
    </form>
  )
}

/** One search box inside FilterCard with its small uppercase label above (Order History style); pass `search` for the magnifier. */
export function FilterField({ label, search, children }: { label: string; search?: boolean; children: React.ReactNode }) {
  return (
    <label className="block min-w-0" title={label}>
      <span className="mb-2 block truncate text-[10px] font-black uppercase tracking-[0.15em] text-[#000000]">{label}</span>
      {search ? (
        <span className="relative block">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-black/40 pointer-events-none" />
          {children}
        </span>
      ) : children}
    </label>
  )
}
