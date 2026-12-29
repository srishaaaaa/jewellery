import { useState } from 'react'
import { GST_PRESETS, MAX_GST_RATE, fmtRate, parseGstRate, type TaxMode } from '../../lib/gst'

/**
 * One bill line's GST: a rate list (presets + Custom) with Incl. / Excl. under it.
 * Changing it changes only this line, never the product.
 */
export function LineGstControl({ rate, mode, onChange, idPrefix }: {
  rate: number
  mode: TaxMode
  onChange: (next: { rate: number; mode: TaxMode }) => void
  idPrefix: string
}) {
  const r = Number(rate) || 0
  const isPreset = (GST_PRESETS as readonly number[]).includes(r)
  const [custom, setCustom] = useState(!isPreset)
  const [draft, setDraft] = useState(isPreset ? '' : String(r))
  const showCustom = custom || !isPreset
  return (
    <div className="flex min-w-0 flex-col items-stretch gap-0.5">
      {showCustom ? (
        <div className="flex h-8 items-center overflow-hidden rounded-lg border border-[#D4AF37] bg-white">
          <input id={`${idPrefix}-gst-custom`} type="number" min={0} max={MAX_GST_RATE} step="0.01" inputMode="decimal" aria-label="Custom GST %"
            value={draft} placeholder="%" onWheel={(e) => e.currentTarget.blur()}
            onChange={(e) => { setDraft(e.target.value); const n = parseGstRate(e.target.value); if (n !== null) onChange({ rate: n, mode }) }}
            className="h-full w-full min-w-0 px-1 text-center text-[11px] font-black text-black outline-none" />
          <button type="button" title="Back to the GST list" onClick={() => { setCustom(false); setDraft(''); if (!(GST_PRESETS as readonly number[]).includes(r)) onChange({ rate: 0, mode }) }}
            className="h-full shrink-0 bg-[#FBF3DE] px-1.5 text-[10px] font-black text-[#8A6A1E] cursor-pointer">▾</button>
        </div>
      ) : (
        <select id={`${idPrefix}-gst`} aria-label="GST rate" value={String(r)}
          onChange={(e) => {
            if (e.target.value === 'custom') { setCustom(true); setDraft(r > 0 ? String(r) : ''); setTimeout(() => document.getElementById(`${idPrefix}-gst-custom`)?.focus(), 30); return }
            onChange({ rate: Number(e.target.value) || 0, mode })
          }}
          className="h-8 w-full rounded-lg border border-black/10 bg-white px-1 text-center text-[11px] font-black text-black outline-none focus:border-[#D4AF37] cursor-pointer">
          {GST_PRESETS.map((p) => <option key={p} value={String(p)}>{p === 0 ? 'No GST' : `${p}%`}</option>)}
          <option value="custom">Custom…</option>
        </select>
      )}
      {r > 0 && (
        <button type="button" onClick={() => onChange({ rate: r, mode: mode === 'inclusive' ? 'exclusive' : 'inclusive' })}
          title={mode === 'inclusive' ? 'Price already includes GST. Tap for Exclusive (GST added on top).' : 'GST is added on top of the price. Tap for Inclusive.'}
          className="text-center text-[9px] font-black uppercase tracking-wider text-[#8A6A1E] hover:underline cursor-pointer">
          {mode === 'inclusive' ? 'Incl. GST' : 'Excl. GST'}
        </button>
      )}
      {r > 0 && <span className="sr-only">{fmtRate(r)}</span>}
    </div>
  )
}

/** The bill's GST from each line's own rate: one block per rate with its taxable value and CGST / SGST halves. */
export function GstSummary({ breakdown }: { breakdown: Array<{ rate: number; taxable: number; gst: number; cgst: number; sgst: number; inclusive: number; exclusive: number }> }) {
  const rows = breakdown.filter((b) => b.gst > 0 || b.taxable > 0)
  const money = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  if (rows.length === 0) return <div className="flex items-center justify-between text-[12px] font-semibold text-black/65"><span>GST</span><span>No GST on this bill</span></div>
  const incl = rows.reduce((s, b) => s + b.inclusive, 0)
  const excl = rows.reduce((s, b) => s + b.exclusive, 0)
  const title = excl > 0 && incl > 0 ? 'GST (part incl., part added)' : excl > 0 ? 'GST (added to total)' : 'GST (incl. in total)'
  return (
    <div className="space-y-1.5 rounded-xl border border-black/10 bg-[#FBF3DE]/50 p-2.5" aria-label="GST breakdown">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-black uppercase tracking-wider text-[#8A6A1E]">{title}</span>
        <span className="font-mono text-[12px] font-black text-black">{money(rows.reduce((s, b) => s + b.gst, 0))}</span>
      </div>
      {rows.map((b) => (
        <div key={b.rate} className="space-y-0.5 border-t border-black/5 pt-1 text-[11px] font-semibold text-black">
          <div className="flex justify-between"><span>Taxable value{rows.length > 1 ? ` @ ${fmtRate(b.rate)}` : ''}</span><span className="font-mono">{money(b.taxable)}</span></div>
          <div className="flex justify-between text-black/75"><span>CGST @ {fmtRate(b.rate / 2)}</span><span className="font-mono">{money(b.cgst)}</span></div>
          <div className="flex justify-between text-black/75"><span>SGST @ {fmtRate(b.rate / 2)}</span><span className="font-mono">{money(b.sgst)}</span></div>
        </div>
      ))}
    </div>
  )
}
