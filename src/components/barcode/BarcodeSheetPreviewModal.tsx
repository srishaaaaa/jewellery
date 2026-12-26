import React, { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X, Printer, Eye, Layers } from 'lucide-react'
import {
  type BarcodeQueueItem,
  type LabelSizeConfig,
  renderBarcodeSvg,
} from '../../lib/barcode'

interface BarcodeSheetPreviewModalProps {
  isOpen: boolean
  onClose: () => void
  items: BarcodeQueueItem[]
  sizeConfig: LabelSizeConfig
  onPrint: () => void
}

export const BarcodeSheetPreviewModal: React.FC<BarcodeSheetPreviewModalProps> = ({
  isOpen,
  onClose,
  items,
  sizeConfig,
  onPrint,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)

  // Expand all selected queue items into individual labels based on `noOfLabels`
  const individualLabels: BarcodeQueueItem[] = []
  items
    .filter((it) => it.selected)
    .forEach((it) => {
      const count = Math.max(1, it.noOfLabels || 1)
      for (let i = 0; i < count; i++) {
        individualLabels.push(it)
      }
    })

  // Proportional card dimensions for preview sheet (matches physical label aspect ratio)
  const cardScale = Math.min(4.8, 195 / sizeConfig.widthMm)
  const cardWidthPx = Math.max(130, Math.round(sizeConfig.widthMm * cardScale))
  const cardHeightPx = Math.max(85, Math.round(sizeConfig.heightMm * cardScale))
  const cardBarcodeHeightPx = Math.max(22, Math.round(cardHeightPx * 0.4))
  const cardBarcodeWidth = Math.max(0.80, Math.min(1.85, Math.round(((cardWidthPx * 0.85) / 115) * 100) / 100))

  useEffect(() => {
    if (!isOpen || !containerRef.current) return

    // Render SVG barcode for each label using calculated dimensions
    const svgs = containerRef.current.querySelectorAll<SVGSVGElement>('svg.preview-barcode-svg')
    svgs.forEach((svg) => {
      const code = svg.getAttribute('data-barcode')
      if (code) {
        renderBarcodeSvg(svg, code, {
          width: cardBarcodeWidth,
          height: cardBarcodeHeightPx,
          fontSize: Math.max(7, Math.round(cardHeightPx * 0.08)),
          displayValue: false,
          margin: 0,
        })
      }
    })
  }, [
    isOpen,
    individualLabels.length,
    sizeConfig.id,
    sizeConfig.widthMm,
    sizeConfig.heightMm,
    cardBarcodeHeightPx,
    cardBarcodeWidth,
    cardHeightPx,
  ])

  // Lock body scrolling and close on Escape
  useEffect(() => {
    if (!isOpen) return
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4 overflow-hidden animate-in fade-in duration-150">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 bg-white rounded-none sm:rounded-2xl max-w-4xl w-full h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[92dvh] border-0 sm:border border-black/10 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="relative flex items-center justify-between gap-3 overflow-hidden px-4 py-4 sm:px-6 border-b border-[#D4AF37]/30 bg-gradient-to-br from-[#FBF3DE] via-white to-[#F6E7BF] shrink-0">
          <div className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-[#D4AF37]/15 blur-3xl" />
          <div className="relative flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#F6E3B4] via-[#D4AF37] to-[#A88426] text-black shadow-md shadow-[#D4AF37]/20">
              <Eye size={19} />
            </span>
            <div className="min-w-0">
              <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#A88426]">Label Studio</p>
              <h3 className="text-lg sm:text-xl font-black tracking-tight text-black leading-tight">Print Preview</h3>
            </div>
          </div>
          <div className="relative flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-[#D4AF37]/50 bg-white px-3 py-1 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E]">
              <Layers size={12} /> {individualLabels.length} label{individualLabels.length === 1 ? '' : 's'}
              <span className="h-3 w-px bg-[#A88426]/30" />
              {sizeConfig.widthMm} × {sizeConfig.heightMm} mm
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
        </div>

        {/* Preview Sheet Body */}
        <div
          ref={containerRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-8 bg-[#FCFBF7] flex justify-center" style={{ backgroundImage: 'radial-gradient(rgba(168,132,38,0.16) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
        >
          <div className="flex flex-wrap items-start justify-center gap-5 w-full content-start">
            {individualLabels.map((label, idx) => (
              <div key={`${label.id}-${idx}`} className="flex flex-col items-center">
                <span className="mb-2 rounded-full border border-[#D4AF37]/40 bg-white px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-[#8A6A1E]">
                  Page {idx + 1}
                </span>
                {(() => {
                  // Fit everything inside the label: text lines first, the barcode gets the height left.
                  const fs = (k: number, min: number) => Math.max(min, Math.round(cardHeightPx * k))
                  type L = { key: string; text: string; size: number; cls: string }
                  const top: L[] = label.header
                    ? [{ key: 'h', text: label.header, size: fs(0.075, 8), cls: 'font-black uppercase tracking-[0.06em] text-black' }]
                    : []
                  const codeLine: L = { key: 'c', text: label.barcodeValue, size: fs(0.068, 7), cls: 'font-semibold tracking-[0.18em] text-black' }
                  const below: L[] = []
                  if (label.line1) below.push({ key: 'l1', text: label.line1, size: fs(0.075, 7.5), cls: 'font-bold text-black' })
                  if (label.line2) below.push({ key: 'l2', text: label.line2, size: fs(0.066, 7), cls: 'font-semibold text-black' })
                  if (label.line3) below.push({ key: 'l3', text: label.line3, size: fs(0.08, 8), cls: 'font-black text-black' })
                  if (label.line4) below.push({ key: 'l4', text: label.line4, size: fs(0.062, 6.5), cls: 'font-medium text-black' })
                  const lineH = (l: L) => Math.ceil(l.size * 1.2)
                  const padY = Math.max(6, Math.round(cardHeightPx * 0.06))
                  const padX = Math.max(8, Math.round(cardWidthPx * 0.05))
                  const gap = Math.max(1, Math.round(cardHeightPx * 0.012))
                  const textH = [...top, codeLine, ...below].reduce((a, l) => a + lineH(l), 0)
                  const barH = Math.max(18, cardHeightPx - padY * 2 - textH - gap * (top.length + below.length + 1) - 4)
                  const renderLine = (l: L) => (
                    <span
                      className={`block w-full truncate text-center ${l.cls}`}
                      style={{ fontSize: `${l.size}px`, lineHeight: `${lineH(l)}px`, height: `${lineH(l)}px` }}
                    >
                      {l.text}
                    </span>
                  )
                  return (
                    <div
                      className="bg-white rounded-lg border border-black/10 shadow-[0_12px_30px_-12px_rgba(138,106,30,0.45)] flex flex-col items-center justify-center overflow-hidden"
                      style={{
                        width: `${cardWidthPx}px`,
                        height: `${cardHeightPx}px`,
                        padding: `${padY}px ${padX}px`,
                        gap: `${gap}px`,
                        boxSizing: 'border-box',
                      }}
                    >
                      {top.map((l) => <React.Fragment key={l.key}>{renderLine(l)}</React.Fragment>)}
                      <div className="flex w-full flex-col items-center" style={{ marginTop: 2 }}>
                        <div className="flex w-full items-center justify-center overflow-hidden" style={{ height: `${barH}px` }}>
                          <svg
                            className="preview-barcode-svg block"
                            preserveAspectRatio="none"
                            style={{ width: '88%', height: `${barH}px` }}
                            data-barcode={label.barcodeValue}
                          />
                        </div>
                        {renderLine(codeLine)}
                      </div>
                      {below.length > 0 && (
                        <div className="flex w-full flex-col items-center" style={{ gap: `${gap}px`, marginTop: 2 }}>
                          {below.map((l) => <React.Fragment key={l.key}>{renderLine(l)}</React.Fragment>)}
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>
          ))}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between px-3 py-2 sm:px-6 sm:py-3.5 border-t border-black/10 bg-white shrink-0 gap-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
          <span className="flex items-center gap-2 text-[11px] sm:text-xs font-semibold text-black/60 truncate mr-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#10B981]" />
            {individualLabels.length} page{individualLabels.length === 1 ? '' : 's'} ready to print · {sizeConfig.name}
          </span>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer shrink-0"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                onClose()
                onPrint()
              }}
              className="px-4 py-2 sm:px-6 sm:py-2.5 rounded-xl bg-gradient-to-r from-[#A88426] via-[#D4AF37] to-[#A88426] border border-[#D4AF37] text-black text-[11px] font-black uppercase tracking-wider hover:brightness-110 transition-all shadow-md shadow-[#D4AF37]/30 flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0"
            >
              <Printer size={15} /> Print Labels
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
