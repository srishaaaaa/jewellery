import type { DeskReceipt } from './deskReceipt'
import { formatCurrency, formatInvoiceNo, formatPaymentMode } from './retail'
import { formatWeight, metalLabel, normalizeMetalType, readJewellerySnapshot } from './jewellery'
import { parseSplitNote, stripSplitNote } from './paymentModes'
import { REPAIR_STATUS_LABELS, type CustomerAdvance, type OldGoldRecord, type Repair, type SalesReturn } from '../services/salesDeskService'

/** Receipt documents for Sales Desk records — shared by the Sales Desk and the customer profile. */
const fmtDate = (iso: string | null | undefined, withTime = false) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  if (isNaN(d.getTime())) return '—'
  return withTime
    ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}
const splitRows = (note: string | null | undefined, verb = 'Paid'): Array<[string, string]> =>
  parseSplitNote(note).map(([label, n]): [string, string] => [`${verb} by ${label}`, formatCurrency(n)])

export const returnDoc = (r: SalesReturn): DeskReceipt => ({
  title: r.returnType === 'exchange' ? 'Exchange Slip' : 'Return Slip', number: r.returnNumber, date: fmtDate(r.createdAt, true),
  customerName: r.customerName, phone: r.phone,
  rows: [['Original Invoice', r.invoiceNo ? formatInvoiceNo(r.invoiceNo) : 'Not given'], ...r.items.map((l): [string, string] => {
    const j = readJewellerySnapshot(l.jewellery)
    return [`${l.name} × ${l.quantity}`, `${formatCurrency(l.amount)}${j ? ` (${formatWeight(j.net_weight)} @ ${formatCurrency(j.rate_per_gram)}/g)` : ''}`]
  }), ['Reason', stripSplitNote(r.reason)], ['Status', r.status === 'approved' ? 'Approved' : r.status === 'rejected' ? 'Rejected' : 'Pending approval']],
  totals: [...(r.returnType === 'exchange' ? [] : splitRows(r.reason, 'Refunded')), [r.returnType === 'exchange' ? 'Exchange Credit' : `Refund (${formatPaymentMode(r.refundMethod)})`, formatCurrency(r.refundAmount)]],
  footer: 'The original invoice remains unchanged.',
})

export const oldGoldDoc = (x: OldGoldRecord, creditReceipt?: string): DeskReceipt => ({
  title: x.source === 'counter' ? 'Old Gold Purchase' : 'Old Gold Exchange', number: x.exchangeNumber, date: fmtDate(x.createdAt, true),
  customerName: x.customerName, phone: x.phone,
  rows: [
    ...(x.invoiceNo ? [['Against Invoice', formatInvoiceNo(x.invoiceNo)] as [string, string]] : []),
    ['Metal', `${metalLabel(normalizeMetalType(x.metalType), x.purity)}${x.testedPurity != null ? ` (tested ${x.testedPurity}%)` : ''}`],
    ...(stripSplitNote(x.description) ? [['Item', stripSplitNote(x.description)] as [string, string]] : []),
    ['Gross / Stone', `${formatWeight(x.grossWeight)} / ${formatWeight(x.stoneWeight)}`], ['Net Weight', formatWeight(x.netWeight)],
    ['Melting Loss', `${x.meltingDeductionPercent}%`], ['Rate', `${formatCurrency(x.exchangeRate)}/g`],
    ...(x.otherDeduction ? [['Other Deduction', formatCurrency(x.otherDeduction)] as [string, string]] : []),
  ],
  totals: [...(x.source === 'counter' && x.settlement === 'paid' ? splitRows(x.description) : []), [x.source === 'billing' ? 'Adjusted on bill' : x.settlement === 'credit' ? `Store credit${creditReceipt ? ` (${creditReceipt})` : ''}` : `Paid (${formatPaymentMode(x.payoutMethod)})`, formatCurrency(x.netValue)]],
  footer: x.source === 'billing' ? 'Value adjusted against the invoice above.' : x.settlement === 'credit' ? 'Credit is adjusted against your next purchase.' : 'Old gold purchased by the store.',
})

export const advanceDoc = (a: CustomerAdvance): DeskReceipt => ({
  title: a.source === 'exchange' ? 'Exchange Credit' : a.source === 'old_gold' ? 'Old Gold Credit' : a.source === 'gift_voucher' ? 'Gift Voucher' : 'Advance Receipt', number: a.receiptNumber, date: fmtDate(a.createdAt, true),
  customerName: a.customerName, phone: a.phone,
  rows: [['Purpose', stripSplitNote(a.purpose) || '—'], ['Payment', formatPaymentMode(a.paymentMethod)], ['Used on bills', formatCurrency(a.amountUsed)]],
  totals: [...splitRows(a.purpose), ['Amount', formatCurrency(a.amount)], ['Balance', formatCurrency(a.balance)]],
  footer: 'Adjusted against your next purchase. Not a tax invoice.',
})

export const repairDoc = (r: Repair): DeskReceipt => ({
  title: 'Repair Receipt', number: r.repairNumber, date: fmtDate(r.receivedDate), customerName: r.customerName, phone: r.phone,
  rows: [['Item', r.itemName], ...(r.weight ? [['Weight', formatWeight(r.weight)] as [string, string]] : []), ['Work', r.description || '—'],
    ...(r.invoiceNo ? [['Bought on', formatInvoiceNo(r.invoiceNo)] as [string, string]] : []),
    ['Expected', fmtDate(r.expectedDate)], ['Status', REPAIR_STATUS_LABELS[r.status]]],
  totals: [['Repair Charge', formatCurrency(r.repairCharge)], ['Advance', formatCurrency(r.advancePaid)], ['Balance', formatCurrency(r.balance)]],
  footer: 'Please bring this receipt when collecting your item.',
})
