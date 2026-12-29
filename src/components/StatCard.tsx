import type React from 'react'

/** Mr.Black summary card: gold 10px label, black 20px value, grey hint, tinted 40px icon tile on the right. */
export function StatCard({ label, value, hint, icon, tile, valueClass = 'text-black' }: {
  label: React.ReactNode
  value: React.ReactNode
  hint?: React.ReactNode
  icon: React.ReactNode
  /** Tile background + icon colour, e.g. 'bg-[#DCFCE7] text-[#16A34A]' */
  tile: string
  valueClass?: string
}) {
  return (
    <div className="bg-white border border-black/10 rounded-2xl px-4 py-4 shadow-sm flex justify-between items-center gap-3 min-w-0">
      <div className="min-w-0">
        <p className="text-[10px] font-black text-[#A88426] uppercase tracking-wider">{label}</p>
        <p className={`text-xl font-black mt-1.5 truncate ${valueClass}`}>{value}</p>
        {hint != null && <p className="text-[10px] font-semibold text-black/60 mt-0.5 truncate">{hint}</p>}
      </div>
      <div className={`w-10 h-10 shrink-0 rounded-lg border border-black/5 flex items-center justify-center ${tile}`}>{icon}</div>
    </div>
  )
}
