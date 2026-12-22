import React from 'react'
import { X } from 'lucide-react'
import { ModalPortal } from './ModalPortal'

export type DrawerStat = { label: string; value: string; tone?: 'red' | 'green' }

/**
 * Details pop-up opened by every row's eye button: a centred "Order Details" card with the title,
 * the number in gold, the details, and the totals at the bottom. Printing, viewing the bill and
 * WhatsApp stay on the row's own buttons; only a custom action (e.g. Edit) is shown here.
 */
export function DetailDrawer({ kicker, title, subtitle, onClose, onView, viewLabel = 'View Bill', stats, children }: {
  kicker: string
  title: string
  subtitle?: React.ReactNode
  onClose: () => void
  onPrint?: () => void
  onView?: () => void
  onWhatsApp?: (() => void) | null
  viewLabel?: string
  stats?: DrawerStat[]
  children?: React.ReactNode
}) {
  const customAction = onView && viewLabel !== 'View Bill' ? onView : null
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[997] flex items-center justify-center bg-black/55 p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <div className="flex w-full max-w-xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl animate-in zoom-in-95 duration-150">
          <div className="shrink-0 flex items-start justify-between gap-3 border-b border-black/10 px-6 pt-5 pb-4">
            <div className="min-w-0">
              <h3 className="text-2xl font-black text-[#111111] break-words">{title}</h3>
              <p className="mt-0.5 font-mono text-xs font-bold tracking-wide text-[#A88426]">{kicker}</p>
              {subtitle && <div className="mt-0.5 text-xs font-semibold text-black/55">{subtitle}</div>}
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 flex h-10 w-10 items-center justify-center rounded-xl border border-black/10 text-black hover:bg-black/5 cursor-pointer"><X size={18} /></button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {children}

            {stats && stats.length > 0 && (
              <div className="mt-5 border-t border-black/10 pt-3 space-y-2">
                {stats.map((s, i) => (
                  <div key={s.label} className={`flex items-center justify-between gap-3 ${i === 0 ? 'text-lg font-black text-[#111111]' : 'text-sm'}`}>
                    <span className={i === 0 ? 'uppercase' : 'text-black/70'}>{s.label}</span>
                    <span className={`font-black ${s.tone === 'red' ? 'text-red-600' : s.tone === 'green' ? 'text-emerald-600' : i === 0 ? 'text-[#A88426]' : 'text-[#111111]'}`}>{s.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {customAction && (
            <div className="shrink-0 border-t border-black/10 px-6 py-3">
              <button type="button" onClick={customAction} className="w-full rounded-xl bg-[#A88426] hover:bg-[#8A6A1E] py-2.5 text-[11px] font-black uppercase tracking-wider text-white cursor-pointer">{viewLabel}</button>
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  )
}

/** Details as label / value pairs in two columns, as in the order details pop-up. */
export function DrawerTable({ rows }: { rows: Array<[React.ReactNode, React.ReactNode]>; head?: [string, string] }) {
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-4">
      {rows.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-wider text-black/50">{k}</p>
          <div className="mt-1 text-sm font-semibold text-[#111111] break-words">{v || '—'}</div>
        </div>
      ))}
    </div>
  )
}
