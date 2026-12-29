import { create } from 'zustand'
import type { Quotation } from '../services/salesDeskService'

export type DashboardTab =
  | 'billing'
  | 'upi_payments'
  | 'pos'
  | 'inventory'
  | 'advance_orders'
  | 'expenses'
  | 'history'
  | 'pos_analytics'
  | 'coupons'
  | 'whatsapp'
  | 'products'
  | 'categories'
  | 'users'
  | 'overview'
  | 'settings'
  | 'outstanding_credits'
  | 'customers'
  | 'customer_events'
  | 'metal_rates'
  | 'schemes'
  | 'sales_desk'
  | 'purchases'

interface NavigationState {
  currentTab: DashboardTab
  setCurrentTab: (tab: DashboardTab) => void
  pendingBarcode: string | null
  setPendingBarcode: (code: string | null) => void
  externalScannedCode: string | null
  setExternalScannedCode: (code: string | null) => void
  /** A quotation sent from Sales Desk to be loaded into the billing panel. */
  pendingQuotation: Quotation | null
  /** 'edit': change the quotation in the billing panel and save it back; 'bill': turn it into a sale. */
  pendingQuotationMode: 'bill' | 'edit'
  setPendingQuotation: (quotation: Quotation | null, mode?: 'bill' | 'edit') => void
}

export const useNavigationStore = create<NavigationState>((set) => ({
  currentTab: 'billing',
  setCurrentTab: (tab) => set({ currentTab: tab }),
  pendingBarcode: null,
  setPendingBarcode: (code) => set({ pendingBarcode: code }),
  externalScannedCode: null,
  setExternalScannedCode: (code) => set({ externalScannedCode: code }),
  pendingQuotation: null,
  pendingQuotationMode: 'bill',
  // Clearing keeps the mode, so a second run of the loading effect still sees it.
  setPendingQuotation: (quotation, mode = 'bill') => set(quotation ? { pendingQuotation: quotation, pendingQuotationMode: mode } : { pendingQuotation: null }),
}))
