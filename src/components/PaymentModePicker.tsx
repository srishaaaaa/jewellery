import { PAYMENT_MODES, SPLIT_MODES, paymentModeLabel, splitTotal, type PaymentMode, type SplitAmounts } from '../lib/paymentModes'

/**
 * Cash / UPI / Card / Bank / Cheque / Split as one segmented bar. With Split, one amount box per mode
 * appears and the running total is checked against `total`.
 */
export function PaymentModePicker({ mode, onMode, split, onSplit, total, label = 'Payment Mode' }: {
  mode: PaymentMode
  onMode: (mode: PaymentMode) => void
  split: SplitAmounts
  onSplit: (split: SplitAmounts) => void
  total: number
  label?: string
}) {
  const entered = splitTotal(split)
  const left = Math.round((total - entered) * 100) / 100
  const fmt = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 })
  return (
    <div>
      <p className="mb-2 block text-[10px] font-bold uppercase tracking-[0.15em] text-[#000000]">{label}</p>
      <div className={`grid w-full gap-1 rounded-xl border border-black/10 bg-[#F7F7F7] p-1 ${PAYMENT_MODES.length > 4 ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-4'}`}>
        {PAYMENT_MODES.map(m => (
          <button key={m} type="button" onClick={() => onMode(m)}
            className={`min-w-0 h-9 truncate rounded-lg px-1 text-[11px] font-black uppercase tracking-[0.04em] transition-colors cursor-pointer ${mode === m ? 'bg-[#A88426] text-white shadow-sm' : 'text-[#000000] hover:bg-white'}`}>
            {paymentModeLabel(m)}
          </button>
        ))}
      </div>
      {mode === 'mixed' && (
        <div className="mt-2 rounded-xl border border-black/10 bg-[#FAFAF7] p-2.5">
          {/* One compact row: each mode is a small labelled box; boxes share the row evenly and wrap on small screens. */}
          <div className="flex flex-wrap gap-2">
            {SPLIT_MODES.map((m) => (
              <label key={m} className="min-w-[84px] flex-1">
                <span className="mb-1 block px-0.5 text-[9px] font-black uppercase tracking-wider text-black/55">{paymentModeLabel(m)}</span>
                <span className="flex h-9 items-center rounded-lg border border-black/10 bg-white focus-within:border-[#D4AF37] focus-within:ring-2 focus-within:ring-[#D4AF37]/20">
                  <span className="pl-2 text-xs font-bold text-black/35">₹</span>
                  <input type="number" min="0" step="0.01" inputMode="decimal" value={split[m] ?? ''} placeholder="0"
                    onChange={e => onSplit({ ...split, [m]: e.target.value })}
                    onWheel={e => e.currentTarget.blur()}
                    className="min-w-0 flex-1 h-full bg-transparent px-1 text-sm font-bold text-[#000000] outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                </span>
              </label>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-black/5 pt-2 text-[11px] font-bold">
            <span className="text-black/60">Entered ₹{fmt(entered)} of ₹{fmt(total)}</span>
            <span className={left === 0 ? 'text-emerald-700' : 'text-[#B45309]'}>
              {left === 0 ? 'Matches' : left > 0 ? `₹${fmt(left)} left` : `₹${fmt(Math.abs(left))} too much`}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
