import type React from 'react'
import { BRAND_ADDRESS, BRAND_EN, BRAND_LOGO } from '../../lib/brand'
import { useSettingsStore } from '../../store/store'

/** Shared styles for the IGMOLS-style invoice / receipt sheet (IGMOLS: system font, accent rules, grey labels). */

export const SHEET_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif'
export const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace"
export const LABEL: React.CSSProperties = { fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.8 }
/** Mr.Black invoice gold (title badge, TOTAL rule). */
export const GOLD = '#A88426'
/** Default lines under "Terms & Notes" on every sheet. */
export const DEFAULT_INVOICE_TERMS = [
  'Please keep this invoice for exchange, buy-back and repairs.',
  'Gold and silver rates are as on the date of this bill.',
]
export const inr = (n: number) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function useShopProfile() {
  const s = useSettingsStore(state => state.settings)
  return {
    name: s?.name || BRAND_EN,
    address: s?.address || BRAND_ADDRESS,
    logo: s?.logoUrl || BRAND_LOGO,
    phone: s?.phone || '',
    email: s?.email || '',
    gstin: s?.gstin || '',
    placeOfSupply: s?.stateName ? `${s.stateName}${s.stateCode ? ` (${s.stateCode})` : ''}` : 'Tamil Nadu (33)',
  }
}

export const TH: React.CSSProperties = { fontSize: 10, fontWeight: 700, color: '#71717a', textTransform: 'uppercase', letterSpacing: 0.8, padding: '10px 8px', background: '#f9fafb', borderBottom: '1px solid #e4e4e7' }

export const TD: React.CSSProperties = { padding: '10px 8px', fontSize: 12, verticalAlign: 'top', borderBottom: '1px solid #f4f4f5' }

/** Toolbar button on the full-page invoice / receipt. */
export const toolbarBtn = 'inline-flex items-center gap-2 rounded-lg border border-black/10 bg-white px-3.5 py-2 text-xs font-semibold text-[#111111] hover:bg-[#FAFAFA] transition-colors cursor-pointer disabled:opacity-50'
export const toolbarBtnDark = 'inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--accent-dark)] transition-colors cursor-pointer'
