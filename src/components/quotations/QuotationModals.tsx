import React from 'react'
import { FileText, MessageCircle, Printer, X } from 'lucide-react'
import { ModalPortal } from '../ModalPortal'
import { breakdownFromLines, fmtRate } from '../../lib/gst'
import { formatWeight, metalLabel } from '../../lib/jewellery'
import { formatCurrency, normalizeStructuredOrderItem } from '../../lib/retail'
import { formatPhoneDisplay } from '../../lib/phone'
import type { Quotation } from '../../services/salesDeskService'

const fmtDate = (iso?: string | null) => iso ? new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const quoteStatus = (q: Quotation) => q.status === 'converted' ? 'Billed' : q.status === 'cancelled' ? 'Cancelled'
  : q.validUntil && q.validUntil < new Date().toISOString().slice(0, 10) ? 'Expired' : 'Open'
const STATUS_CLS: Record<string, string> = {
  Open: 'bg-[#FBF3DE] text-[#8A6A1E] border-[#D4AF37]/50',
  Expired: 'bg-amber-50 text-amber-800 border-amber-300',
  Billed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Cancelled: 'bg-black/5 text-black/60 border-black/15',
}

const itemsOf = (q: Quotation) => q.items.map((raw) => normalizeStructuredOrderItem(raw))
const detailOf = (it: ReturnType<typeof normalizeStructuredOrderItem>) => {
  const j = it.jewellery
  return j ? [metalLabel(j.metal_type, j.purity, j.metal_name), j.net_weight ? `Net ${formatWeight(j.net_weight)}` : '', j.rate_per_gram ? `@ ${formatCurrency(j.rate_per_gram)}/g` : '', j.huid ? `HUID ${j.huid}` : ''].filter(Boolean).join(' · ') : ''
}

/** Subtotal, discount, GST per rate and the total, read from the saved lines. */
function Totals({ q, strongColor = 'text-[#8A6A1E]' }: { q: Quotation; strongColor?: string }) {
  const byRate = breakdownFromLines(itemsOf(q))
  const line = (k: string, v: string, strong = false) => (
    <div key={k} className="flex justify-between gap-3 text-sm">
      <span className="font-semibold text-black">{k}</span>
      <span className={`tabular-nums ${strong ? `font-black ${strongColor}` : 'font-bold text-black'}`}>{v}</span>
    </div>
  )
  return (
    <div className="space-y-2">
      {line('Subtotal', formatCurrency(q.subtotal))}
      {q.discount > 0 && line('Discount', `− ${formatCurrency(q.discount)}`, true)}
      {!(q.gst > 0) ? line('GST', 'No GST')
        : byRate && byRate.length ? byRate.map((b) => (
          <React.Fragment key={b.rate}>
            {line(`Taxable value @ ${fmtRate(b.rate)}`, formatCurrency(b.taxable))}
            {line(`CGST @ ${fmtRate(b.rate / 2)}`, formatCurrency(b.cgst))}
            {line(`SGST @ ${fmtRate(b.rate / 2)}`, formatCurrency(b.sgst))}
          </React.Fragment>
        )) : line('GST', formatCurrency(q.gst))}
      <div className="flex justify-between border-t border-black/10 pt-2 text-lg">
        <span className="font-black uppercase tracking-tight text-black">Total</span>
        <span className={`font-black tabular-nums ${strongColor}`}>{formatCurrency(q.total)}</span>
      </div>
    </div>
  )
}

/** Quotations → eye: the quotation's details, laid out like Order History's order details. */
export function QuotationDetailsModal({ quotation: q, onClose }: { quotation: Quotation; onClose: () => void }) {
  const status = quoteStatus(q)
  const field = (k: string, v: React.ReactNode) => (
    <div className="min-w-0"><div className="mb-1 text-[10px] font-black uppercase tracking-wider text-black/60">{k}</div><div className="break-words text-sm font-semibold text-black">{v}</div></div>
  )
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[310] flex items-center justify-center bg-black/60 p-3 sm:p-4" role="dialog" aria-modal="true" aria-label={`Quotation details ${q.quotationNumber}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
        <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-black/10 px-5 py-4 sm:px-6">
            <div>
              <h3 className="text-xl font-black text-black">Quotation Details</h3>
              <p className="mt-0.5 text-sm font-black tabular-nums tracking-wider text-[#8A6A1E]">{q.quotationNumber}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/10 bg-white text-black transition-colors hover:border-[#A88426] hover:bg-[#A88426] hover:text-white cursor-pointer"><X className="h-4 w-4" /></button>
          </div>
          <div className="overflow-y-auto p-5 sm:p-6">
            <div className="mb-7 grid grid-cols-2 gap-x-6 gap-y-5">
              {field('Customer Name', q.customerName || 'Walk-in customer')}
              {field('Contact Number', q.phone ? formatPhoneDisplay(q.phone) : 'N/A')}
              {field('Quotation Date', fmtDate(q.createdAt))}
              {field('Valid Until', fmtDate(q.validUntil))}
              {field('Status', <span className={`rounded border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${STATUS_CLS[status]}`}>{status}</span>)}
              {field('Created By', q.createdBy || '—')}
              {q.notes && <div className="col-span-2">{field('Notes', <span className="whitespace-pre-wrap">{q.notes}</span>)}</div>}
            </div>
            <div className="mb-4 border-b border-black/10 pb-2 text-[11px] font-black uppercase tracking-[0.1em] text-black">Quotation Items</div>
            <div className="mb-7 space-y-3">
              {itemsOf(q).map((it, i) => (
                <div key={i} className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-black">{it.name}</div>
                    {detailOf(it) && <div className="text-[11px] font-semibold text-[#8A6A1E]">{detailOf(it)}</div>}
                    <div className="text-[11px] font-medium text-black/65">
                      {Number(it.gst_rate) > 0 ? `GST ${fmtRate(Number(it.gst_rate))} ${it.tax_mode === 'inclusive' ? 'included' : 'added'} · ${formatCurrency(Number(it.gst_amount) || 0)}` : it.gst_rate != null ? 'No GST' : ''}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-bold tabular-nums text-black">{formatCurrency(it.line_total)}</div>
                    <div className="text-xs font-bold tabular-nums text-black">Qty {it.quantity}</div>
                    <div className="text-[11px] font-medium tabular-nums text-black/65">Rate {formatCurrency(it.base_price)}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-black/10 pt-4"><Totals q={q} /></div>
          </div>
        </div>
      </div>
    </ModalPortal>
  )
}

/** Shown right after a quotation is created: its summary with View, Print and WhatsApp. No invoice, payment or stock change. */
export function QuotationCreatedModal({ quotation: q, onView, onPrint, onWhatsApp, onClose }: {
  quotation: Quotation
  onView: () => void
  onPrint: () => void
  onWhatsApp: () => void
  onClose: () => void
}) {
  const action = 'flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer'
  const row = (k: string, v: React.ReactNode) => (
    <div key={k} className="flex items-start justify-between gap-4 text-xs"><span className="shrink-0 font-semibold text-black/60">{k}</span><span className="min-w-0 break-words text-right font-bold text-black">{v}</span></div>
  )
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[390] flex items-center justify-center bg-black/60 p-2 backdrop-blur-sm sm:p-4" role="dialog" aria-modal="true" aria-label={`Quotation created ${q.quotationNumber}`}>
        <div className="flex max-h-[94dvh] w-full max-w-[640px] flex-col gap-4 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl sm:p-5">
          <div className="flex items-center justify-between gap-3 border-b border-black/10 pb-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-black tracking-tight text-black sm:text-2xl">Quotation Created</h1>
                <span className={`rounded px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${q.gst > 0 ? 'bg-[#FBF3DE] text-[#8A6A1E]' : 'bg-black/5 text-black/70'}`}>{q.gst > 0 ? 'GST' : 'Non-GST'}</span>
              </div>
              <p className="mt-0.5 text-sm font-black tabular-nums tracking-wider text-[#8A6A1E]">#{q.quotationNumber}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/10 bg-white text-black transition-colors hover:border-[#A88426] hover:bg-[#A88426] hover:text-white cursor-pointer"><X className="h-5 w-5" /></button>
          </div>
          <div className="space-y-3 rounded-xl border border-black/10 bg-white p-4 sm:p-5">
            <div className="border-b border-black/5 pb-2 text-[10px] font-black uppercase tracking-widest text-black/55">Quotation Details</div>
            <div className="space-y-1.5 border-b border-dashed border-black/10 pb-2">
              {row('Customer', q.customerName || 'Walk-in customer')}
              {row('Mobile', q.phone ? formatPhoneDisplay(q.phone) : 'N/A')}
              {row('Quotation Date', fmtDate(q.createdAt))}
              {row('Valid Until', fmtDate(q.validUntil))}
            </div>
            <div className="space-y-1.5">
              {itemsOf(q).map((it) => row(`${it.quantity}× ${it.name}`, formatCurrency(it.line_total)))}
            </div>
          </div>
          <div className="rounded-xl border border-black/10 bg-white p-4 sm:p-5"><Totals q={q} /></div>
          <div className="grid grid-cols-3 gap-2">
            <button type="button" onClick={onView} className={`${action} border border-black/15 bg-white text-black hover:bg-black/5`}><FileText className="h-4 w-4" /> View</button>
            <button type="button" onClick={onPrint} className={`${action} border-2 border-[#A88426] bg-white text-[#A88426] hover:bg-[#A88426] hover:text-white`}><Printer className="h-4 w-4" /> Print</button>
            <button type="button" onClick={onWhatsApp} disabled={!q.phone} className={`${action} bg-[#25D366] text-white hover:bg-[#1EBE5B] disabled:opacity-40 disabled:cursor-not-allowed`}><MessageCircle className="h-4 w-4" /> WhatsApp</button>
          </div>
        </div>
      </div>
    </ModalPortal>
  )
}
