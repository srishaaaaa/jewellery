import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Plus, Info, Check, Trash2, Settings2, Tag, FileText } from 'lucide-react'
import {
  type BarcodeSettings,
  type LabelSizeConfig,
  DEFAULT_LABEL_SIZES,
  getStoredCustomSizes,
  deleteStoredCustomSize,
  saveStoredBarcodeSettings,
} from '../../lib/barcode'
import { CreateCustomSizeModal } from './CreateCustomSizeModal'
import { BRAND_EN } from '../../lib/brand'

interface BarcodeSettingsDrawerProps {
  isOpen: boolean
  onClose: () => void
  settings: BarcodeSettings
  onUpdateSettings: (newSettings: BarcodeSettings) => void
}

export const BarcodeSettingsDrawer: React.FC<BarcodeSettingsDrawerProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
}) => {
  const [customSizes, setCustomSizes] = useState<LabelSizeConfig[]>(getStoredCustomSizes())
  const [showCustomModal, setShowCustomModal] = useState(false)

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  // Prevent background scrolling when open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden'
    } else {
      document.body.style.overflow = ''
    }
    return () => {
      document.body.style.overflow = ''
    }
  }, [isOpen])

  if (!isOpen) return null

  const handlePrinterChange = (type: 'label' | 'regular') => {
    const updated: BarcodeSettings = { ...settings, printerType: type }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const handleSizeChange = (sizeId: string) => {
    const updated: BarcodeSettings = { ...settings, selectedSizeId: sizeId }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const handleDeleteCustomSize = (sizeId: string) => {
    const updatedCustom = deleteStoredCustomSize(sizeId)
    setCustomSizes(updatedCustom)
    if (settings.selectedSizeId === sizeId) {
      handleSizeChange(DEFAULT_LABEL_SIZES[0].id)
    }
  }

  const handleFieldToggle = (
    field: 'showSalePrice' | 'showCompanyName' | 'showItemName' | 'showDiscount'
  ) => {
    const updated: BarcodeSettings = { ...settings, [field]: !settings[field] }
    saveStoredBarcodeSettings(updated)
    onUpdateSettings(updated)
  }

  const allSizes = [...DEFAULT_LABEL_SIZES, ...customSizes]

  const sectionTitle = (n: string, title: string, hint?: string) => (
    <div className="mb-2.5 flex items-center justify-between">
      <span className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em] text-black">
        <span className="flex h-5 w-5 items-center justify-center rounded-md bg-[#D4AF37]/15 text-[9px] text-[#8A6A1E]">{n}</span>
        {title}
      </span>
      {hint && <span className="text-[9px] font-bold uppercase tracking-wider text-black/35">{hint}</span>}
    </div>
  )

  const toggles: { key: 'showSalePrice' | 'showCompanyName' | 'showItemName' | 'showDiscount'; label: string; sub: string }[] = [
    { key: 'showCompanyName', label: 'Company Name', sub: BRAND_EN },
    { key: 'showItemName', label: 'Item Name', sub: 'Product title under the code' },
    { key: 'showSalePrice', label: 'Sale Price', sub: 'Price / Line 3 in ₹' },
    { key: 'showDiscount', label: 'Discount / MRP', sub: 'Show discount instead of price' },
  ]

  return (
    <>
      {createPortal(
        <div className="fixed inset-0 z-[9999] flex justify-end bg-black/40 backdrop-blur-xs animate-in fade-in duration-150 overflow-hidden">
          <div className="absolute inset-0" onClick={onClose} />
          <div className="relative z-10 w-full max-w-sm bg-white h-[100dvh] max-h-[100dvh] shadow-2xl flex flex-col border-l border-[#D4AF37]/30 animate-in slide-in-from-right duration-200">
            {/* Header */}
            <div className="relative flex items-center justify-between overflow-hidden px-5 py-4 border-b border-[#D4AF37]/30 bg-gradient-to-br from-[#FBF3DE] via-white to-[#F6E7BF] shrink-0">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#F6E3B4] via-[#D4AF37] to-[#A88426] text-black shadow-md shadow-[#D4AF37]/20">
                  <Settings2 size={18} />
                </span>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#A88426]">Label Studio</p>
                  <h3 className="text-lg font-black leading-tight tracking-tight text-black">Barcode Settings</h3>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white flex items-center justify-center text-black hover:bg-[#A88426] hover:text-white transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-6 bg-[#FCFBF7]">
              {/* Printer */}
              <div>
                {sectionTitle('1', 'Printer', 'Pick one')}
                <div className="grid grid-cols-2 gap-2.5">
                  {([
                    ['label', 'Label Printer', 'Thermal roll', Tag],
                    ['regular', 'Regular Printer', 'A4 sheet', FileText],
                  ] as const).map(([key, label, sub, Icon]) => {
                    const on = settings.printerType === key
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handlePrinterChange(key)}
                        className={`relative flex flex-col items-start gap-2 rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                          on ? 'border-[#D4AF37] bg-[#FBF3DE] shadow-sm ring-2 ring-[#D4AF37]/25' : 'border-black/10 bg-white hover:border-[#D4AF37]/60'
                        }`}
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${on ? 'bg-[#A88426] text-white' : 'bg-black/5 text-black/60'}`}>
                          <Icon size={15} />
                        </span>
                        <span>
                          <span className="block text-[11px] font-black text-black">{label}</span>
                          <span className="block text-[10px] font-semibold text-black/45">{sub}</span>
                        </span>
                        {on && (
                          <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#A88426] text-white">
                            <Check size={10} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Size */}
              <div>
                {sectionTitle('2', 'Label Size', `${allSizes.length} sizes`)}
                <div className="space-y-1.5">
                  {allSizes.map((size) => {
                    const on = settings.selectedSizeId === size.id
                    return (
                      <div
                        key={size.id}
                        onClick={() => handleSizeChange(size.id)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-all cursor-pointer ${
                          on ? 'border-[#D4AF37] bg-[#FBF3DE] shadow-sm' : 'border-black/10 bg-white hover:border-[#D4AF37]/60'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#A88426]' : 'border-black/20'}`}>
                            {on && <span className="h-2 w-2 rounded-full bg-[#A88426]" />}
                          </span>
                          <span className={`truncate text-[11px] ${on ? 'font-black text-black' : 'font-semibold text-black/75'}`}>{size.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-md bg-black/5 px-1.5 py-0.5 font-mono text-[9px] font-bold text-black/55">
                            {size.widthMm}×{size.heightMm}
                          </span>
                          {size.isCustom && (
                            <>
                              <span className="rounded-md bg-[#D4AF37]/20 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-[#8A6A1E]">
                                Custom
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  handleDeleteCustomSize(size.id)
                                }}
                                className="p-1 rounded-md text-red-500 hover:bg-red-50 transition-colors cursor-pointer"
                                title={`Delete ${size.name}`}
                              >
                                <Trash2 size={12} />
                              </button>
                            </>
                          )}
                        </span>
                      </div>
                    )
                  })}
                  <button
                    type="button"
                    onClick={() => setShowCustomModal(true)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#D4AF37]/70 bg-white py-2.5 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] transition-colors cursor-pointer"
                  >
                    <Plus size={13} /> Create Custom Size <Info size={12} className="text-[#A88426]/70" />
                  </button>
                </div>
              </div>

              {/* Fields */}
              <div>
                {sectionTitle('3', 'Print On Label')}
                <div className="divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/10 bg-white">
                  {toggles.map((t) => {
                    const on = settings[t.key]
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => handleFieldToggle(t.key)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-[#FCFBF7] transition-colors cursor-pointer"
                      >
                        <span className="min-w-0">
                          <span className="block text-[11px] font-black text-black">{t.label}</span>
                          <span className="block truncate text-[10px] font-semibold text-black/45">{t.sub}</span>
                        </span>
                        <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-[#A88426]' : 'bg-black/15'}`}>
                          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="p-3 sm:p-4 border-t border-black/10 bg-white shrink-0 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
              <button
                type="button"
                onClick={onClose}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-[#A88426] via-[#D4AF37] to-[#A88426] text-black font-black text-[11px] uppercase tracking-wider hover:brightness-110 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-[#D4AF37]/30"
              >
                <Check size={14} /> Done
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showCustomModal && (
        <CreateCustomSizeModal
          isOpen={showCustomModal}
          onClose={() => setShowCustomModal(false)}
          onCreated={(newSize) => {
            setCustomSizes(getStoredCustomSizes())
            handleSizeChange(newSize.id)
          }}
        />
      )}
    </>
  )
}
