import { useState } from 'react'
import { Save, CheckCircle2, AlertTriangle, Gift, Pencil, Trash2, Plus, X } from 'lucide-react'
import { SAMPLE_CUSTOMER_NAME, renderEventMessage, type useEventOfferSettings } from '../../lib/eventOfferSettings'

type Props = {
  title: string
  offerSettings: ReturnType<typeof useEventOfferSettings>
}

const fieldCls = 'w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-xs font-bold text-black outline-none focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/15'
const labelCls = 'mb-1.5 text-[9px] font-black uppercase tracking-wider text-black'

/** Offer picker + message template + WhatsApp preview + Save, shared by the Birthday and Anniversary pages. */
export default function EventOfferPanel({ title, offerSettings }: Props) {
  const { draft, setDraft, isDirty, save, saving, status, template } = offerSettings
  const [editingOffer, setEditingOffer] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')

  const setOffers = (offers: string[], selectedOffer = draft.selectedOffer) =>
    setDraft({ ...draft, offers, selectedOffer: offers.includes(selectedOffer) ? selectedOffer : offers[0] || '' })

  const handleSaveEdit = () => {
    const value = editingValue.trim()
    if (editingOffer && value) {
      setOffers(draft.offers.map(o => (o === editingOffer ? value : o)), draft.selectedOffer === editingOffer ? value : draft.selectedOffer)
      setEditingOffer(null)
    }
  }

  const handleDeleteOffer = (offer: string) => {
    if (draft.offers.length <= 1) return
    setOffers(draft.offers.filter(o => o !== offer))
  }

  const handleAddOffer = () => {
    const newOffer = prompt('Enter new offer (e.g., "10% OFF on making charges")')?.trim()
    if (newOffer && !draft.offers.includes(newOffer)) setOffers([...draft.offers, newOffer], newOffer)
  }

  const preview = renderEventMessage(template, SAMPLE_CUSTOMER_NAME, draft.selectedOffer)

  return (
    <div className="space-y-4 rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#A88426] text-white"><Gift size={18} /></span>
          <div>
            <h3 className="text-base font-black text-black">{title}</h3>
            <p className="mt-0.5 text-[11px] font-medium text-black/60">Sent when you tap &quot;Wish&quot;.</p>
          </div>
        </div>
        <button type="button" onClick={() => void save()} disabled={saving || !isDirty}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#A88426] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:bg-gray-100 disabled:text-gray-400 cursor-pointer disabled:cursor-default">
          <Save size={13} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {(isDirty || status) && (
        <p className={`flex items-center gap-1 text-[11px] font-bold ${isDirty ? 'text-amber-700' : status?.type === 'ok' ? 'text-emerald-700' : 'text-amber-700'}`}>
          {isDirty ? 'Unsaved changes' : <>{status?.type === 'ok' ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />} {status?.text}</>}
        </p>
      )}

      <div>
        <p className={labelCls}>Offer</p>
        {editingOffer ? (
          <div className="flex gap-2">
            <input autoFocus className={fieldCls} placeholder="Enter offer text" value={editingValue} onChange={(e) => setEditingValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSaveEdit() }} />
            <button type="button" onClick={handleSaveEdit} className="rounded-xl bg-[#A88426] px-3 text-[10px] font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] cursor-pointer">Done</button>
            <button type="button" onClick={() => setEditingOffer(null)} aria-label="Cancel" className="rounded-xl border border-black/10 px-2.5 text-black/60 hover:bg-black/5 cursor-pointer"><X size={15} /></button>
          </div>
        ) : (
          <>
            <div className="flex gap-2">
              <select className={`${fieldCls} cursor-pointer`} value={draft.selectedOffer} onChange={(e) => setDraft({ ...draft, selectedOffer: e.target.value })}>
                {draft.offers.map((offer) => <option key={offer} value={offer}>{offer}</option>)}
              </select>
              <button type="button" title="Edit selected offer" onClick={() => { setEditingOffer(draft.selectedOffer); setEditingValue(draft.selectedOffer) }}
                className="rounded-xl border border-black/10 px-2.5 text-black hover:bg-black/5 cursor-pointer"><Pencil size={14} /></button>
              <button type="button" title="Delete selected offer" onClick={() => handleDeleteOffer(draft.selectedOffer)} disabled={draft.offers.length <= 1}
                className="rounded-xl border border-[#DC2626]/20 bg-[#DC2626]/5 px-2.5 text-[#DC2626] hover:bg-[#DC2626]/10 disabled:opacity-40 cursor-pointer"><Trash2 size={14} /></button>
            </div>
            <button type="button" onClick={handleAddOffer}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#A88426]/50 py-2 text-[10px] font-black uppercase tracking-wider text-[#A88426] hover:bg-[#A88426]/5 cursor-pointer">
              <Plus size={13} /> Add Offer
            </button>
          </>
        )}
      </div>

      <div>
        <p className={labelCls}>Message</p>
        <textarea rows={5} className={`${fieldCls} font-medium leading-relaxed`} placeholder="Leave blank to use the default message"
          value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} />
        <p className="mt-1 text-[10px] font-medium text-black/50">Use <b>{'{name}'}</b> for the customer&apos;s name and <b>{'{offer}'}</b> for the offer.</p>
      </div>

      <div className="rounded-xl bg-[#ECE5DD] p-3">
        <p className="mb-2 text-[9px] font-black uppercase tracking-wider text-black/60">WhatsApp Preview</p>
        <div className="ml-auto max-w-[92%] rounded-xl rounded-tr-sm bg-[#DCF8C6] px-3 py-2 shadow-sm">
          <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-black">{preview}</p>
        </div>
      </div>
    </div>
  )
}
