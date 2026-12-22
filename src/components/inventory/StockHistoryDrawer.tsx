import React, { useEffect, useState } from 'react'
import { X, History, ArrowUpRight, ArrowDownRight, RefreshCw } from 'lucide-react'
import { inventoryService, type InventoryMovement, type InventoryStockItem } from '../../services/inventoryService'
import { BRAND_EN } from '../../lib/brand'
import { ModalPortal } from '../ModalPortal'

/** Movements loaded per page; Load More fetches the next page. */
const HISTORY_PAGE = 20

export interface StockHistoryDrawerProps {
  isOpen: boolean
  onClose: () => void
  item: InventoryStockItem | null
}

export const StockHistoryDrawer: React.FC<StockHistoryDrawerProps> = ({
  isOpen,
  onClose,
  item,
}) => {
  const [movements, setMovements] = useState<InventoryMovement[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isOpen || !item) return

    let isMounted = true

    const loadHistory = async () => {
      setLoading(true)
      setError('')
      try {
        const res = await inventoryService.fetchMovements({
          product_id: item.product_id,
          variant_id: item.variant_id || null,
          limit: HISTORY_PAGE,
        })
        if (isMounted) { setMovements(res.movements); setTotal(res.total) }
      } catch (err) {
        if (isMounted) setError((err as Error).message || 'Failed to load stock movements')
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    void loadHistory()

    return () => {
      isMounted = false
    }
  }, [isOpen, item])

  /** Loads the next page of older movements under the ones already shown. */
  const loadMore = async () => {
    if (!item || loadingMore) return
    setLoadingMore(true)
    setError('')
    try {
      const res = await inventoryService.fetchMovements({
        product_id: item.product_id,
        variant_id: item.variant_id || null,
        limit: HISTORY_PAGE,
        offset: movements.length,
      })
      setMovements((cur) => {
        const seen = new Set(cur.map((m) => m.id))
        return [...cur, ...res.movements.filter((m) => !seen.has(m.id))]
      })
      setTotal(res.total)
    } catch (err) {
      setError((err as Error).message || 'Failed to load more stock movements')
    } finally {
      setLoadingMore(false)
    }
  }

  if (!isOpen || !item) return null

  const getBadgeStyle = (type: string) => {
    switch (type) {
      case 'INITIAL_BARCODE_STOCK':
      case 'RESTOCK':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300'
      case 'SALE':
        return 'bg-blue-100 text-blue-800 border-blue-300'
      case 'DAMAGE':
        return 'bg-rose-100 text-rose-800 border-rose-300'
      case 'RETURN':
        return 'bg-purple-100 text-purple-800 border-purple-300'
      default:
        return 'bg-gray-100 text-gray-800 border-gray-300'
    }
  }

  return (
    <ModalPortal><div className="fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-xs flex justify-end">
      <div className="bg-white w-full max-w-md h-full shadow-2xl flex flex-col animate-in slide-in-from-right duration-200 border-l border-[var(--accent-a40)] safe-area-inset-right">
        {/* Header */}
        <div className="mb-modal-head px-5 py-4 flex items-center justify-between sticky top-0 z-10 safe-area-inset-top min-h-16">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl mb-icon-tile flex items-center justify-center shrink-0">
              <History size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black tracking-wide text-black truncate">
                Stock Audit Ledger
              </h2>
              <p className="text-xs text-[var(--accent)] font-semibold">
                {BRAND_EN} Immutable History
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            title="Close"
            className="w-10 h-10 rounded-full bg-black/5 hover:bg-black/10 flex items-center justify-center text-black transition-colors cursor-pointer shrink-0 ml-2"
          >
            <X size={20} />
          </button>
        </div>

        {/* Item Summary Bar */}
        <div className="bg-white border-b border-[var(--accent-a40)] p-4 sticky top-16 z-10">
          <div className="text-[11px] font-black uppercase tracking-wider text-[var(--accent-dark)] mb-1">
            📦 Target SKU
          </div>
          <div className="text-base font-black text-black break-words">{item.name}</div>
          {item.variant_name && (
            <div className="mt-1 inline-block text-xs font-bold text-amber-900 bg-amber-100 px-2 py-0.5 rounded border border-amber-300">
              Variant: {item.variant_name}
            </div>
          )}
          <div className="mt-2 flex items-center justify-between text-xs font-semibold text-gray-700">
            <span>Live Stock: <strong className="text-black text-sm">{item.stock} Units</strong></span>
            {item.barcode && <span>Barcode: <strong className="font-mono text-black">{item.barcode}</strong></span>}
          </div>
        </div>

        {/* Timeline Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="py-12 text-center text-gray-500 text-sm flex flex-col items-center gap-2">
              <RefreshCw size={20} className="animate-spin text-[#000000]" />
              Loading audit movements...
            </div>
          ) : error ? (
            <div className="p-4 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs">
              {error}
            </div>
          ) : movements.length === 0 ? (
            <div className="py-16 text-center text-gray-400 text-sm">
              No stock movements recorded yet for this SKU.
            </div>
          ) : (
            movements.map((m) => {
              const isPositive = m.quantity_delta > 0
              const formattedDate = new Date(m.created_at).toLocaleString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })

              return (
                <div
                  key={m.id}
                  className="bg-white border border-black/10 hover:border-[var(--accent-a40)] rounded-xl p-3.5 space-y-2 transition-all shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded border ${getBadgeStyle(
                        m.movement_type
                      )}`}
                    >
                      {m.movement_type.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[11px] text-gray-500 font-medium">
                      {formattedDate}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-1.5">
                      {isPositive ? (
                        <div className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                          <ArrowUpRight size={14} />
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center">
                          <ArrowDownRight size={14} />
                        </div>
                      )}
                      <span
                        className={`text-base font-black ${
                          isPositive ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {isPositive ? `+${m.quantity_delta}` : m.quantity_delta}
                      </span>
                    </div>

                    <div className="text-right text-xs font-semibold text-gray-600">
                      <span>{m.quantity_before}</span> &rarr;{' '}
                      <strong className="text-black font-black">{m.quantity_after}</strong>
                    </div>
                  </div>

                  {(m.note || m.created_by_name) && (
                    <div className="text-[11px] text-gray-600 bg-white p-2 rounded-xl border border-black/10 space-y-0.5">
                      {m.note && <div>{m.note}</div>}
                      {m.created_by_name && (
                        <div className="text-[10px] text-gray-400">
                          By: {m.created_by_name}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
          {!loading && movements.length > 0 && (
            <div className="flex flex-col items-center gap-1 pt-1 pb-2">
              {movements.length < total ? (
                <button type="button" onClick={() => void loadMore()} disabled={loadingMore}
                  className="rounded-xl border border-[#D4AF37]/50 bg-white px-5 py-2 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5">
                  {loadingMore && <RefreshCw size={12} className="animate-spin" />} {loadingMore ? 'Loading…' : 'Load More'}
                </button>
              ) : null}
              <span className="text-[10px] font-semibold text-black/50">Showing {movements.length} of {total} movements</span>
            </div>
          )}
        </div>
      </div>
    </div></ModalPortal>
  )
}
