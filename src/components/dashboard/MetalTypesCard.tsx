import { useEffect, useState } from 'react'
import { Gem, Plus, Pencil, Trash2, Check, X } from 'lucide-react'
import { cleanMetalList, saveCustomMetals, saveRatedMetals, useCustomMetals, useRatedMetals } from '../../lib/customMetals'
import { useMetalRateStore } from '../../store/metalRateStore'

/**
 * Store Settings > Metal Types: the shop's own metals (Rose Gold, White Gold, Palladium, Diamond...).
 * They appear in the Metal Type list when adding or editing an item. Gold, Silver and Platinum are
 * built in and priced from Metal Rates. A metal with "Daily rate" on gets its own rate on the
 * Metal Rates page and its items are priced from it; the others use each item's own price.
 */
export function MetalTypesCard() {
  const saved = useCustomMetals()
  const rated = useRatedMetals()
  const isRated = (name: string) => rated.some((r) => r.toLowerCase() === name.toLowerCase())
  const toggleRate = async (name: string) => {
    setBusy(true)
    setMessage(null)
    const on = !isRated(name)
    const error = await saveRatedMetals(on ? [...rated, name] : rated.filter((r) => r.toLowerCase() !== name.toLowerCase()))
    setBusy(false)
    if (error) { setMessage({ ok: false, text: error }); return }
    // Re-price everything on screen with the new setting.
    useMetalRateStore.setState((st) => ({ rates: { ...st.rates } }))
    setMessage({ ok: true, text: on ? `${name} now uses a daily rate. Set it on the Metal Rates page.` : `${name} is priced from each item's own price again.` })
  }
  const [list, setList] = useState<string[]>(saved)
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => { setList(saved) }, [saved])

  const persist = async (next: string[], okText: string) => {
    setBusy(true)
    setMessage(null)
    const error = await saveCustomMetals(next)
    setBusy(false)
    setMessage(error ? { ok: false, text: error } : { ok: true, text: okText })
    return !error
  }

  const exists = (name: string, skip?: number) =>
    list.some((m, i) => i !== skip && m.toLowerCase() === name.toLowerCase())
  const builtIn = (name: string) => ['gold', 'silver', 'platinum', 'other'].includes(name.toLowerCase())

  const add = async () => {
    const name = newName.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (builtIn(name)) { setMessage({ ok: false, text: `${name} is already built in.` }); return }
    if (exists(name)) { setMessage({ ok: false, text: `${name} is already in the list.` }); return }
    if (await persist(cleanMetalList([...list, name]), `${name} added.`)) setNewName('')
  }

  const saveEdit = async (index: number) => {
    const name = editName.trim().replace(/\s+/g, ' ')
    if (!name) return
    if (builtIn(name)) { setMessage({ ok: false, text: `${name} is already built in.` }); return }
    if (exists(name, index)) { setMessage({ ok: false, text: `${name} is already in the list.` }); return }
    const next = list.map((m, i) => (i === index ? name : m))
    if (await persist(next, 'Metal renamed. Items saved earlier keep the name they were saved with.')) setEditing(null)
  }

  const remove = async (index: number) => {
    const name = list[index]
    if (!window.confirm(`Remove ${name} from the Metal Type list? Items already saved as ${name} keep it.`)) return
    await persist(list.filter((_, i) => i !== index), `${name} removed.`)
  }

  return (
    <div className="min-w-0 rounded-2xl border border-black/10 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-4 flex items-center gap-3 border-b border-black/[0.06] pb-3.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-a10)] text-[var(--accent)]"><Gem size={16} /></span>
        <div className="min-w-0">
          <h3 className="text-[13px] font-black text-[#000000]">Metal Types</h3>
          <p className="mt-0.5 text-[11px] font-semibold text-black/50">Your own metals for the Metal Type list. Gold, Silver and Platinum are built in.</p>
        </div>
      </div>

      <div className="flex gap-2 mb-3">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }}
          placeholder="e.g. Rose Gold, Titanium"
          className="min-w-0 flex-1 rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37]"
        />
        <button type="button" onClick={() => void add()} disabled={busy || !newName.trim()}
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#A88426] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white transition-colors hover:bg-[#8A6A1E] disabled:opacity-50 cursor-pointer">
          <Plus size={14} /> Add
        </button>
      </div>

      <div className="divide-y divide-black/5 rounded-xl border border-black/10">
        {list.length === 0 ? (
          <p className="p-4 text-center text-xs font-semibold text-black/50">No metals of your own yet. Add one above.</p>
        ) : list.map((m, i) => (
          <div key={`${m}-${i}`} className="flex items-center justify-between gap-2 px-3 py-2">
            {editing === i ? (
              <>
                <input
                  type="text"
                  value={editName}
                  autoFocus
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void saveEdit(i) } if (e.key === 'Escape') setEditing(null) }}
                  className="min-w-0 flex-1 rounded-lg border border-black/15 bg-white px-3 py-1.5 text-sm font-semibold text-[#000000] outline-none focus:border-[#D4AF37]"
                />
                <button type="button" onClick={() => void saveEdit(i)} disabled={busy} title="Save" className="rounded-lg bg-emerald-50 p-2 text-emerald-700 hover:bg-emerald-100 cursor-pointer"><Check size={14} /></button>
                <button type="button" onClick={() => setEditing(null)} title="Cancel" className="rounded-lg bg-black/5 p-2 text-[#000000] hover:bg-black/10 cursor-pointer"><X size={14} /></button>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-[#000000]">{m}</span>
                <div className="flex items-center gap-1">
                  <button type="button" role="switch" aria-checked={isRated(m)} onClick={() => void toggleRate(m)} disabled={busy}
                    title={isRated(m) ? 'Priced from its daily rate. Click to use each item\'s own price.' : 'Priced from each item\'s own price. Click to use a daily rate.'}
                    className={`mr-1 inline-flex items-center gap-2 rounded-lg border px-2 py-1 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50 ${isRated(m) ? 'border-[#A88426] bg-[#FBF3DE] text-[#8A6A1E]' : 'border-black/10 bg-white text-black/50 hover:text-black'}`}>
                    <span className={`relative h-4 w-7 rounded-full transition-colors ${isRated(m) ? 'bg-[#A88426]' : 'bg-black/15'}`}>
                      <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${isRated(m) ? 'left-3.5' : 'left-0.5'}`} />
                    </span>
                    Daily rate
                  </button>
                  <button type="button" onClick={() => { setEditing(i); setEditName(m); setMessage(null) }} disabled={busy} title={`Rename ${m}`} className="rounded-lg p-2 text-[#2563EB] hover:bg-[#2563EB]/10 cursor-pointer"><Pencil size={14} /></button>
                  <button type="button" onClick={() => void remove(i)} disabled={busy} title={`Remove ${m}`} className="rounded-lg p-2 text-[#DC2626] hover:bg-[#DC2626]/10 cursor-pointer"><Trash2 size={14} /></button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>

      {message && (
        <p className={`mt-3 text-[11px] font-bold ${message.ok ? 'text-emerald-700' : 'text-red-600'}`}>{message.text}</p>
      )}
      <p className="mt-3 text-[11px] text-black/50">Turn on <b>Daily rate</b> to price a metal like gold: it gets its own rate on the Metal Rates page and its items are priced from weight × rate. With it off, each item keeps its own price.</p>
    </div>
  )
}
