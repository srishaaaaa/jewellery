import React, { useState, useEffect, useCallback } from 'react'
import {
  TrendingUp,
  TrendingDown,
  PackagePlus,
  ShoppingCart,
  AlertOctagon,
  Download,
  RefreshCw,
  Search,
  Calendar,
} from 'lucide-react'
import {
  inventoryService,
  type InventoryAnalyticsSummary,
  type InventoryMovement,
} from '../../services/inventoryService'
import { BRAND_MONOGRAM } from '../../lib/brand'
import { downloadCsv, type XlsxColumn } from '../../lib/xlsxExport'
import { getPresetDates } from '../../lib/dateRanges'
import { csvDate } from '../../lib/csv'

/** Ledger rows shown per page. */
const LEDGER_PAGE = 50

export const InventoryAnalyticsView: React.FC = () => {
  const [range, setRange] = useState<'all' | 'today' | 'week' | 'month' | 'custom'>('all')
  // Custom Range: an empty date means no limit on that side.
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<InventoryAnalyticsSummary>({
    incomingStock: 0,
    unitsSold: 0,
    unitsDamaged: 0,
    unitsReturned: 0,
    netDelta: 0,
    totalMovementsCount: 0,
    movements: [],
  })
  const [filterType, setFilterType] = useState<string>('all')
  const [search, setSearch] = useState('')

  const computeDateRange = useCallback(() => {
    if (range === 'all') return { start: undefined, end: undefined }
    if (range === 'custom') {
      const start = customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : undefined
      const end = customTo ? new Date(`${customTo}T23:59:59.999`).toISOString() : undefined
      return { start, end }
    }
    const { from, to } = getPresetDates(range)
    const endOfLastDay = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999)
    return { start: from.toISOString(), end: endOfLastDay.toISOString() }
  }, [range, customFrom, customTo])

  const loadAnalytics = useCallback(async () => {
    setLoading(true)
    try {
      const { start, end } = computeDateRange()
      const res = await inventoryService.fetchInventoryAnalytics(start, end)
      setData(res)
    } catch (err) {
      console.error('Failed to load inventory analytics:', err)
    } finally {
      setLoading(false)
    }
  }, [computeDateRange])

  useEffect(() => {
    void loadAnalytics()
  }, [loadAnalytics])

  // Filter movements for the table
  /** Rows shown in the ledger table; Load More shows the next page. */
  const [shownCount, setShownCount] = useState(LEDGER_PAGE)
  const filteredMovements = data.movements.filter((m) => {
    if (filterType !== 'all' && m.movement_type !== filterType) return false
    if (search.trim()) {
      const q = search.toLowerCase().trim()
      const prodName = m.product?.name?.toLowerCase() || ''
      const varName = m.variant?.variant_name?.toLowerCase() || ''
      const barcode = m.barcode_id?.toLowerCase() || ''
      const user = m.created_by_name?.toLowerCase() || ''
      if (!prodName.includes(q) && !varName.includes(q) && !barcode.includes(q) && !user.includes(q)) {
        return false
      }
    }
    return true
  })

  const exportCsv = async () => {
    if (filteredMovements.length === 0) return
    const columns: XlsxColumn[] = [
      { header: 'Date & Time', width: 20 },
      { header: 'Movement Type', width: 16 },
      { header: 'Product Name', width: 30 },
      { header: 'Variant', width: 18 },
      { header: 'Barcode', width: 18 },
      { header: 'Qty Delta', width: 12 },
      { header: 'Qty Before', width: 12 },
      { header: 'Qty After', width: 12 },
      { header: 'Created By', width: 16 },
      { header: 'Note', width: 30 },
    ]

    const rows = filteredMovements.map((m) => [
      csvDate(m.created_at, true),
      m.movement_type,
      m.product?.name || 'Unknown',
      m.variant?.variant_name || '',
      m.barcode_id || '',
      m.quantity_delta,
      m.quantity_before,
      m.quantity_after,
      m.created_by_name || '',
      m.note || '',
    ])

    downloadCsv({
      filename: `${BRAND_MONOGRAM}_Inventory_Movements_${range}_${new Date().toISOString().slice(0, 10)}`,
      columns,
      rows,
    })
  }

  const getMovementBadge = (type: InventoryMovement['movement_type']) => {
    switch (type) {
      case 'INITIAL_BARCODE_STOCK':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-50 text-blue-800 border border-blue-200">INTAKE</span>
      case 'RESTOCK':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-800 border border-emerald-200">RESTOCK</span>
      case 'SALE':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-50 text-purple-800 border border-purple-200">SALE</span>
      case 'RETURN':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-800 border border-indigo-200">RETURN</span>
      case 'DAMAGE':
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-red-50 text-red-800 border border-red-200">DAMAGE</span>
      default:
        return <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-gray-100 text-gray-700">{type}</span>
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Controls & Date Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-xl bg-[#F3F4F6] p-1">
            {([['all', 'All Time'], ['today', 'Today'], ['week', 'This Week'], ['month', 'This Month']] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setRange(k)}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] uppercase tracking-wider transition-all cursor-pointer ${range === k ? 'bg-white font-black text-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
                {label}
              </button>
            ))}
            <button type="button" onClick={() => setRange('custom')}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] uppercase tracking-wider transition-all cursor-pointer ${range === 'custom' ? 'bg-white font-black text-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
              <Calendar size={13} className={range === 'custom' ? 'text-[#A88426]' : ''} /> Custom Range
            </button>
          </div>
          {range === 'custom' && (
            <div className="flex h-9 items-center gap-2 rounded-xl border border-black/10 bg-white px-3">
              <input type="date" aria-label="From date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="w-[118px] cursor-pointer border-none bg-transparent text-xs font-bold text-black outline-none focus:ring-0" />
              <span className="text-[10px] font-black uppercase text-black/40">to</span>
              <input type="date" aria-label="To date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} className="w-[118px] cursor-pointer border-none bg-transparent text-xs font-bold text-black outline-none focus:ring-0" />
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadAnalytics}
            className="w-9 h-9 rounded-xl border border-black/10 flex items-center justify-center text-black hover:bg-black/5 transition-colors cursor-pointer shrink-0"
            title="Refresh"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>

          {/* Export Movements Ledger CSV */}
          <button
            type="button"
            onClick={exportCsv}
            disabled={filteredMovements.length === 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-white px-3 text-[10px] font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426]/10 cursor-pointer disabled:opacity-40 whitespace-nowrap"
            title="Export audit movements log"
          >
            <Download size={13} />
            <span>Export Movements CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Cards (Exact Stock Math) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        {/* Incoming / Restocked Stock */}
        <div className="bg-white border border-[var(--accent-a40)] rounded-xl p-3 sm:p-4 shadow-sm flex items-center gap-2.5 sm:gap-3">
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center font-black">
            <PackagePlus size={20} />
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
              Incoming Stock
            </div>
            <div className="text-sm sm:text-xl font-black text-emerald-700 break-words">
              +{data.incomingStock} Units
            </div>
          </div>
        </div>

        {/* Units Sold */}
        <div className="bg-white border border-[var(--accent-a40)] rounded-xl p-3 sm:p-4 shadow-sm flex items-center gap-2.5 sm:gap-3">
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-purple-50 text-purple-700 border border-purple-200 flex items-center justify-center font-black">
            <ShoppingCart size={20} />
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
              Units Sold (POS)
            </div>
            <div className="text-sm sm:text-xl font-black text-purple-700 break-words">
              {data.unitsSold} Units
            </div>
          </div>
        </div>

        {/* Units Damaged / Lost */}
        <div className="bg-white border border-[var(--accent-a40)] rounded-xl p-3 sm:p-4 shadow-sm flex items-center gap-2.5 sm:gap-3">
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-red-50 text-red-700 border border-red-200 flex items-center justify-center font-black">
            <AlertOctagon size={20} />
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
              Lost / Damaged
            </div>
            <div className="text-sm sm:text-xl font-black text-red-700 break-words">
              {data.unitsDamaged} Units
            </div>
          </div>
        </div>

        {/* Net Movement Delta */}
        <div className="bg-white border border-[var(--accent-a40)] rounded-xl p-3 sm:p-4 shadow-sm flex items-center gap-2.5 sm:gap-3">
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[var(--accent)] text-white flex items-center justify-center font-black">
            {data.netDelta >= 0 ? <TrendingUp size={20} /> : <TrendingDown size={20} />}
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
              Net Stock Delta
            </div>
            <div className={`text-[15px] sm:text-xl font-black break-words ${data.netDelta >= 0 ? 'text-black' : 'text-amber-700'}`}>
              {data.netDelta > 0 ? `+${data.netDelta}` : data.netDelta} Units
            </div>
          </div>
        </div>
      </div>

      {/* Movement Ledger Table Section */}
      <div className="bg-white border border-black/10 rounded-xl overflow-hidden shadow-sm flex flex-col">
        {/* Table Filter Bar */}
        <div className="p-4 border-b border-black/10 bg-white flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-gray-800">
              Movement Audit Ledger ({filteredMovements.length})
            </h4>
          </div>

          <div className="flex items-center gap-2">
            {/* Search */}
            <div className="relative flex-1 sm:w-56">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Search ledger..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-gray-300 bg-white text-xs font-bold text-gray-900 outline-none focus:border-[#D4AF37]"
              />
            </div>

            {/* Type Filter */}
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-gray-300 bg-white text-xs font-bold text-gray-800 outline-none"
            >
              <option value="all">All Types</option>
              <option value="INITIAL_BARCODE_STOCK">Intake</option>
              <option value="RESTOCK">Restock</option>
              <option value="SALE">Sale</option>
              <option value="RETURN">Return</option>
              <option value="DAMAGE">Damage</option>
            </select>
          </div>
        </div>

        {/* Ledger Rows */}
        {filteredMovements.length === 0 ? (
          <div className="p-12 text-center text-gray-400 text-xs font-bold">
            No stock movements recorded for the selected period.
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-black/10 text-[11px] font-black uppercase tracking-wider text-gray-600 bg-white">
                <tr>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">Date &amp; Time</th>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">Type</th>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">Product / Variant</th>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-center">Qty Delta</th>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-center">Before → After</th>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">User</th>
                  <th className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredMovements.slice(0, shownCount).map((m) => (
                  <tr key={m.id} className="hover:bg-black/[0.03] transition-colors">
                    <td className="p-3 font-mono text-[11px] text-gray-500">
                      {new Date(m.created_at).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="p-3">
                      {getMovementBadge(m.movement_type)}
                    </td>
                    <td className="p-3">
                      <div className="font-bold text-gray-900 break-words max-w-xs">
                        {m.product?.name || `Product #${m.product_id}`}
                      </div>
                      {m.variant?.variant_name && (
                        <div className="text-[10px] font-semibold text-gray-500">
                          Size / Variant: {m.variant.variant_name}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-center font-black">
                      <span
                        className={
                          m.quantity_delta > 0
                            ? 'text-emerald-700'
                            : m.quantity_delta < 0
                            ? 'text-red-600'
                            : 'text-gray-500'
                        }
                      >
                        {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                      </span>
                    </td>
                    <td className="p-3 text-center font-mono text-xs text-gray-600">
                      {m.quantity_before} → <strong className="text-black">{m.quantity_after}</strong>
                    </td>
                    <td className="p-3 text-gray-600 font-semibold text-[11px]">
                      {m.created_by_name || 'Admin'}
                    </td>
                    <td className="p-3 text-gray-500 text-[11px] break-words max-w-xs">
                      {m.note || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredMovements.length > shownCount && (
            <div className="flex flex-col items-center gap-1 border-t border-black/10 p-4">
              <button type="button" onClick={() => setShownCount((n) => n + LEDGER_PAGE)}
                className="rounded-xl border border-[#D4AF37]/50 bg-white px-5 py-2 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] transition-colors cursor-pointer">
                Load More
              </button>
              <span className="text-[10px] font-semibold text-black/50">Showing {shownCount} of {filteredMovements.length}</span>
            </div>
          )}
          </>
        )}
      </div>
    </div>
  )
}
