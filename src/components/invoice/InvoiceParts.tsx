import React from 'react'
import { ExternalLink, Printer, X } from 'lucide-react'
import { ModalPortal } from '../ModalPortal'
import { DEFAULT_INVOICE_TERMS, GOLD, LABEL, MONO, SHEET_FONT, inr, useShopProfile } from './invoiceStyle'
import { gstSplit } from '../../lib/gst'
import { parseSplitNote, paymentModeLabel } from '../../lib/paymentModes'

/** Shared pieces of the invoice / receipt sheet (Mr.Black layout). */

/** The white A4 sheet. */
export const Sheet: React.FC<{ children: React.ReactNode; id?: string }> = ({ children, id }) => (
  <div
    id={id}
    className="w-full max-w-[760px] mx-auto bg-white text-[#111111] p-6 sm:p-12 print:p-0 print:max-w-full print:border-none print:shadow-none"
    style={{ fontFamily: SHEET_FONT }}
  >
    {children}
  </div>
)

/** Logo + shop name on the left, gold title badge + number + meta lines on the right. */
export const SheetHeader: React.FC<{ title: string; number: string; meta: Array<[string, React.ReactNode]> }> = ({ title, number, meta }) => {
  const shop = useShopProfile()
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', paddingBottom: 20, borderBottom: '1px solid #e4e4e7' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          {shop.logo && <img src={shop.logo} alt={shop.name} style={{ width: 72, height: 72, flexShrink: 0, objectFit: 'contain', borderRadius: 8 }} />}
          <div style={{ fontSize: 20, fontWeight: 900, letterSpacing: -0.3, lineHeight: 1.2, textTransform: 'uppercase', color: '#18181b' }}>{shop.name}</div>
        </div>
        {shop.address && <div style={{ fontSize: 12, color: '#52525b', lineHeight: 1.6, marginTop: 8, maxWidth: 380 }}>{shop.address}</div>}
        {shop.phone && <div style={{ fontSize: 12, color: '#52525b', marginTop: 4, fontWeight: 500 }}>Phone: {shop.phone}</div>}
        {shop.email && <div style={{ fontSize: 12, color: '#52525b', fontWeight: 500 }}>Email: {shop.email}</div>}
        {shop.gstin && <div style={{ fontSize: 12, color: '#27272a', marginTop: 4, fontWeight: 600 }}>GSTIN: <span style={{ fontFamily: MONO }}>{shop.gstin}</span></div>}
      </div>
      <div style={{ textAlign: 'right', marginLeft: 'auto', flexShrink: 0 }}>
        <span style={{ display: 'inline-block', padding: '4px 12px', fontSize: 12, fontWeight: 900, borderRadius: 4, textTransform: 'uppercase', letterSpacing: 0.8, background: '#FAF3DC', border: '1px solid #EBCDB6', color: GOLD }}>{title}</span>
        <div style={{ fontSize: 12, fontFamily: MONO, fontWeight: 700, color: '#3f3f46', marginTop: 8 }}>#{number}</div>
        <div style={{ fontSize: 12, color: '#71717a', marginTop: 2, lineHeight: 1.6 }}>
          {meta.map(([label, value]) => (
            <div key={label}>{label}: <span style={{ color: '#3f3f46', fontWeight: 500 }}>{value}</span></div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** "Billed to" on the left, "Place of supply" on the right. */
export const BilledTo: React.FC<{ name: string; phone?: string; extra?: React.ReactNode }> = ({ name, phone, extra }) => {
  const shop = useShopProfile()
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap', padding: '16px 0', borderBottom: '1px solid #e4e4e7' }}>
      <div style={{ minWidth: 0 }}>
        <div style={LABEL}>Billed To</div>
        <div style={{ fontSize: 14, fontWeight: 600, color: '#18181b', marginTop: 4, wordBreak: 'break-word' }}>{name || 'Walk-in Customer'}</div>
        {phone
          ? <div style={{ fontSize: 12, color: '#52525b', fontFamily: MONO, marginTop: 2 }}>{phone}</div>
          : <div style={{ fontSize: 12, color: '#a1a1aa', fontStyle: 'italic', marginTop: 2 }}>Walk-in Counter Sale</div>}
        {extra}
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={LABEL}>Place of Supply</div>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#0f172a', marginTop: 4 }}>{shop.placeOfSupply}</div>
      </div>
    </div>
  )
}


/** One "label …… ₹value" payment line (Mr.Black: label left, amount right). */
export const PayRow: React.FC<{ label: React.ReactNode; value: number | string; strong?: boolean; tone?: 'good' | 'bad' }> = ({ label, value, strong, tone }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, fontSize: 12, padding: '2px 0' }}>
    <span style={{ color: '#475569', fontWeight: 500, minWidth: 0, wordBreak: 'break-word' }}>{label}</span>
    <span style={{ fontFamily: MONO, whiteSpace: 'nowrap', fontWeight: strong ? 700 : 500, color: tone === 'good' ? '#059669' : tone === 'bad' ? '#e11d48' : '#0f172a' }}>{typeof value === 'number' ? `₹${inr(value)}` : value}</span>
  </div>
)

/** "Paid via UPI  ₹5,000" or, for a mixed payment, one line per mode (read from the "Split: …" note). */
export const PaymentLines: React.FC<{ method: string | null | undefined; amount: number; notes?: string | null; verb?: string }> = ({ method, amount, notes, verb = 'Paid' }) => {
  const split = parseSplitNote(notes)
  return (
    <div style={{ marginTop: 14, paddingTop: 8, borderTop: '1px solid #f4f4f5' }}>
      {split.length > 0
        ? <>{split.map(([label, n]) => <PayRow key={label} label={`${verb} by ${label}`} value={n} />)}<PayRow label={`Total (${paymentModeLabel('mixed')})`} value={amount} strong /></>
        : <PayRow label={`${verb} via ${paymentModeLabel(method || 'cash')}`} value={amount} strong />}
    </div>
  )
}

/** CGST / SGST (% and ₹) and total GST rows, from the GST amount and the taxable value. */
export const GstRows: React.FC<{ gst: number; taxable: number }> = ({ gst, taxable }) => {
  if (!(gst > 0)) return null
  const p = gstSplit(gst, taxable)
  return (
    <>
      <TotalRow label={p.cgstLabel} value={`₹${inr(p.cgst)}`} />
      <TotalRow label={p.sgstLabel} value={`₹${inr(p.sgst)}`} />
      <TotalRow label={p.totalLabel} value={`₹${inr(gst)}`} />
    </>
  )
}

export const TotalRow: React.FC<{ label: React.ReactNode; value: React.ReactNode; color?: string }> = ({ label, value, color }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, color: color || '#52525b', marginBottom: 8 }}>
    <span>{label}</span>
    <span style={{ fontFamily: MONO, fontWeight: 500, whiteSpace: 'nowrap', color: color || '#18181b' }}>{value}</span>
  </div>
)

/** The TOTAL line with the gold rule above it. */
export const GrandTotal: React.FC<{ label: string; value: number; color?: string }> = ({ label, value, color = GOLD }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, borderTop: `2px solid ${color}`, padding: '8px 0', marginTop: 8, color }}>
    <span style={{ fontSize: 14, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.8 }}>{label}</span>
    <span style={{ fontSize: 16, fontWeight: 900, fontFamily: MONO, whiteSpace: 'nowrap' }}>₹{inr(value)}</span>
  </div>
)

/** Terms & Notes on the left, authorised signatory on the right, then the centred "© year SHOP • Powered by Cenexa Systems" line. */
export const SheetFooter: React.FC<{ note?: string }> = ({ note }) => {
  const shop = useShopProfile()
  const terms = [...(note ? [note] : []), `Thank you for shopping with ${shop.name}.`, ...DEFAULT_INVOICE_TERMS]
  return (
    <>
      <div style={{ marginTop: 28, paddingTop: 12, borderTop: '1px solid #f4f4f5', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 11, color: '#64748b', lineHeight: 1.6, flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ fontWeight: 600, color: '#334155', marginBottom: 2 }}>Terms &amp; Notes:</div>
          {terms.map(t => <div key={t}>• {t}</div>)}
        </div>
        <div style={{ textAlign: 'right', marginLeft: 'auto' }}>
          <div style={{ borderTop: '1px solid #a1a1aa', width: 150, marginLeft: 'auto', marginBottom: 6 }} />
          <div style={{ fontSize: 11.5, fontWeight: 600, color: '#18181b' }}>Authorised Signatory</div>
          <div style={{ fontSize: 9.5, color: '#71717a' }}>For {shop.name}</div>
        </div>
      </div>
      <div style={{ marginTop: 24, paddingTop: 10, borderTop: '1px solid #d4d4d8', textAlign: 'center', fontSize: 10, color: '#71717a' }}>
        © {new Date().getFullYear()} {shop.name} • Powered by Cenexa Systems
      </div>
    </>
  )
}

/** Dark-bar preview window: "INVOICE PREVIEW • #NO", Open Full Page, close. */
export const DocumentPreviewModal: React.FC<{ title: string; onClose: () => void; onOpenFull: () => void; children: React.ReactNode }> = ({ title, onClose, onOpenFull, children }) => (
  <ModalPortal>
    <div
      className="fixed inset-0 z-[998] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-6 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="flex max-h-[94vh] w-full max-w-[860px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl animate-in zoom-in-95 duration-200">
        <div className="flex shrink-0 items-center justify-between gap-3 mb-modal-head px-4 py-3 sm:px-6">
          <h2 className="flex items-center gap-2 text-xs sm:text-sm font-black uppercase tracking-wider text-black min-w-0">
            <Printer className="w-4 h-4 shrink-0" />
            <span className="truncate">{title}</span>
          </h2>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={onOpenFull} className="inline-flex items-center gap-1.5 rounded-lg bg-black/5 hover:bg-black/10 px-3 py-2 text-xs font-bold text-black transition-colors cursor-pointer">
              Open Full Page <ExternalLink className="w-3.5 h-3.5" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close preview" className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-black/5 hover:bg-black/10 text-black transition-colors cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto bg-[#F3F4F6] p-3 sm:p-6">
          <div className="mx-auto max-w-[710px] bg-white shadow-sm">{children}</div>
        </div>
      </div>
    </div>
  </ModalPortal>
)

