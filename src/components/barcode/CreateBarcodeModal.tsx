import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  X,
  Settings,
  Plus,
  Trash2,
  Printer,
  Sparkles,
  Info,
  CheckCircle,
  AlertCircle,
  ChevronDown,
  ScanBarcode,
  Package,
  Type,
  ListChecks,
  Minus,
} from 'lucide-react'
import {
  type BarcodeQueueItem,
  type BarcodeSettings,
  type LabelSizeConfig,
  getStoredBarcodeSettings,
  getAllLabelSizes,
  renderBarcodeSvg,
  labelBarcodeHtml,
  buildA4SheetPages,
} from '../../lib/barcode'
import { BRAND_EN, BRAND_MONOGRAM } from '../../lib/brand'
import { barcodeService } from '../../services/barcodeService'
import { fetchVariantsByProduct, type ProductVariant } from '../../services/variantService'
import { useProductStore } from '../../store/store'
import { BarcodeSettingsDrawer } from './BarcodeSettingsDrawer'
import { BarcodeSheetPreviewModal } from './BarcodeSheetPreviewModal'
import { ModalPortal } from '../ModalPortal'

interface ProductOption {
  id: number
  name: string
  price: number
  cost_price?: number
  barcode?: string
  stock_quantity?: number
  category?: string
  has_variants?: boolean
}

export interface CreateBarcodeModalProps {
  isOpen: boolean
  onClose: () => void
  products: ProductOption[]
  preselectedProductId?: number
  preselectedVariantId?: string | null
  onSuccess?: () => void
}

export const CreateBarcodeModal: React.FC<CreateBarcodeModalProps> = ({
  isOpen,
  onClose,
  products,
  preselectedProductId,
  preselectedVariantId,
  onSuccess,
}) => {
  const fetchProducts = useProductStore((state) => state.fetchProducts)

  // Settings
  const [settings, setSettings] = useState<BarcodeSettings>(getStoredBarcodeSettings())
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false)
  const [showSheetPreviewModal, setShowSheetPreviewModal] = useState(false)
  const [updateStock, setUpdateStock] = useState(false)

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showSettingsDrawer && !showSheetPreviewModal) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, showSettingsDrawer, showSheetPreviewModal])

  // Prevent background scrolling when modal is open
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

  // Current Form State (Left Column)
  const [selectedProduct, setSelectedProduct] = useState<ProductOption | null>(null)
  const [productSearch, setProductSearch] = useState('')
  const [dropdownOpen, setDropdownOpen] = useState(false)

  const [variants, setVariants] = useState<ProductVariant[]>([])
  const [selectedVariant, setSelectedVariant] = useState<ProductVariant | null>(null)

  const [itemCode, setItemCode] = useState('')
  const [noOfLabels, setNoOfLabels] = useState<string>('1')
  const [header, setHeader] = useState(BRAND_EN)
  const [line1, setLine1] = useState('')
  const [line2, setLine2] = useState('')
  const [line3, setLine3] = useState('Discount: 0%')
  const [line4, setLine4] = useState('')

  // Queue of items to generate (Bottom Table)
  const [queue, setQueue] = useState<BarcodeQueueItem[]>([])

  // Submission & Status
  const [generating, setGenerating] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Preview SVG Ref
  const previewSvgRef = useRef<SVGSVGElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const allSizes = getAllLabelSizes()
  const currentSizeConfig: LabelSizeConfig =
    allSizes.find((s) => s.id === settings.selectedSizeId) || allSizes[0]

  const selectProductItem = useCallback(async (prod: ProductOption, targetVariantId?: string | null) => {
    setSelectedProduct(prod)
    setProductSearch(prod.name)
    setDropdownOpen(false)

    // Set default item code (product barcode or generate new code)
    const code = prod.barcode || `${BRAND_MONOGRAM}${Math.floor(1000000 + Math.random() * 9000000)}`
    setItemCode(code)
    setLine1(prod.name)
    setLine2(prod.category || '')
    setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${prod.price}`)

    // Fetch variants if applicable
    if (prod.has_variants) {
      try {
        const vars = await fetchVariantsByProduct(String(prod.id))
        setVariants(vars)
        if (vars.length > 0) {
          const matched = targetVariantId ? vars.find(v => v.id === targetVariantId) : vars[0]
          const chosen = matched || vars[0]
          setSelectedVariant(chosen)
          if (chosen.barcode) setItemCode(chosen.barcode)
          setLine2(`Size: ${chosen.variantName}`)
          if (chosen.price) {
            setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${chosen.price}`)
          }
        }
      } catch (err) {
        console.error('Failed to load variants:', err)
      }
    } else {
      setVariants([])
      setSelectedVariant(null)
    }
  }, [settings.showDiscount])

  // Initialize with preselected product if passed
  useEffect(() => {
    if (preselectedProductId) {
      const found = products.find((p) => p.id === preselectedProductId)
      if (found) {
        void selectProductItem(found, preselectedVariantId)
      }
    }
  }, [preselectedProductId, preselectedVariantId, products, selectProductItem])

  // Handle clicking outside the dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Update live preview SVG with dynamic dimension calculations
  useEffect(() => {
    const codeToRender = (itemCode && itemCode.trim()) || `${BRAND_MONOGRAM}0000000`

    // Proportional preview dimensions: fit comfortably within preview box
    const previewScale = Math.min(230 / currentSizeConfig.widthMm, 150 / currentSizeConfig.heightMm)
    const previewWidth = Math.round(currentSizeConfig.widthMm * previewScale)
    const previewHeight = Math.round(currentSizeConfig.heightMm * previewScale)
    const previewBarcodeHeight = Math.max(26, Math.round(previewHeight * 0.46))
    const codeLength = codeToRender.length
    const previewBarcodeWidth = Math.max(
      0.82,
      Math.min(1.85, Math.round(((previewWidth * 0.84) / ((codeLength + 2) * 11 + 2)) * 100) / 100)
    )

    if (previewSvgRef.current) {
      renderBarcodeSvg(previewSvgRef.current, codeToRender, {
        width: previewBarcodeWidth,
        height: previewBarcodeHeight,
        fontSize: Math.max(7, Math.round(previewHeight * 0.08)),
        displayValue: false,
        margin: 0,
      })
    }
  }, [
    itemCode,
    header,
    line1,
    line2,
    line3,
    line4,
    currentSizeConfig.id,
    currentSizeConfig.widthMm,
    currentSizeConfig.heightMm,
  ])

  // Determine if currently selected item / variant already has a barcode assigned
  const assignedBarcode = selectedVariant
    ? (selectedVariant.barcode && selectedVariant.barcode.trim().length > 0 ? selectedVariant.barcode.trim() : null)
    : (selectedProduct?.has_variants ? null : (selectedProduct?.barcode && selectedProduct.barcode.trim().length > 0 ? selectedProduct.barcode.trim() : null))

  const isBarcodeAlreadyAssigned = Boolean(assignedBarcode)

  const handleSelectVariant = (varId: string) => {
    const v = variants.find((item) => item.id === varId)
    if (!v) return
    setSelectedVariant(v)
    if (v.barcode) setItemCode(v.barcode)
    setLine2(`Size: ${v.variantName}`)
    if (v.price) {
      setLine3(settings.showDiscount ? 'Discount: 0%' : `Price: ₹${v.price}`)
    }
  }

  const handleAssignCode = () => {
    const generated = BRAND_MONOGRAM + Math.floor(1000000 + Math.random() * 9000000)
    setItemCode(generated)
  }

  const handleAddToQueue = () => {
    if (!selectedProduct) {
      setStatusMessage({ type: 'error', text: 'Please select an item first' })
      return
    }

    // Check if item already has a barcode assigned in stock management
    if (isBarcodeAlreadyAssigned) {
      setStatusMessage({
        type: 'error',
        text: `Barcode already exists for this item (${assignedBarcode}). Please check in Stock Management.`,
      })
      return
    }

    if (!itemCode.trim()) {
      setStatusMessage({ type: 'error', text: 'Item Code / Barcode is required' })
      return
    }

    const parsedLabels = parseInt(noOfLabels.trim(), 10)
    const finalLabels = !isNaN(parsedLabels) && parsedLabels > 0 ? parsedLabels : 1

    // Check if already present in the current queue
    const alreadyInQueue = queue.some(
      (it) => it.productId === selectedProduct.id && (selectedVariant ? it.variantId === selectedVariant.id : !it.variantId)
    )
    if (alreadyInQueue) {
      setStatusMessage({
        type: 'error',
        text: `This item (${selectedProduct.name}${selectedVariant ? ` - ${selectedVariant.variantName}` : ''}) is already added in the queue.`,
      })
      return
    }

    const newItem: BarcodeQueueItem = {
      id: `queue_${Date.now()}_${Math.random()}`,
      productId: selectedProduct.id,
      productName: selectedProduct.name,
      variantId: selectedVariant?.id || null,
      variantName: selectedVariant?.variantName || undefined,
      barcodeValue: itemCode.trim(),
      price: selectedVariant?.price || selectedProduct.price,
      costPrice: selectedProduct.cost_price || 0,
      noOfLabels: finalLabels,
      header: header.trim(),
      line1: line1.trim(),
      line2: line2.trim(),
      line3: line3.trim(),
      line4: line4.trim(),
      selected: true,
    }

    setQueue((prev) => [...prev, newItem])
    setStatusMessage(null)

    // Reset some inputs for rapid entry
    setNoOfLabels('1')
  }

  const handleRemoveQueueItem = (id: string) => {
    setQueue((prev) => prev.filter((it) => it.id !== id))
  }

  const handleUpdateQueueItem = (
    id: string,
    field: keyof BarcodeQueueItem,
    value: string | number | boolean
  ) => {
    setQueue((prev) =>
      prev.map((it) => (it.id === id ? { ...it, [field]: value } : it))
    )
  }

  const handleToggleSelectAll = (checked: boolean) => {
    setQueue((prev) => prev.map((it) => ({ ...it, selected: checked })))
  }

  const totalLabelsNeeded = queue
    .filter((it) => it.selected)
    .reduce((sum, it) => sum + (it.noOfLabels || 0), 0)

  const handleGenerateAndCommitStock = async () => {
    const selectedItems = queue.filter((it) => it.selected)
    if (selectedItems.length === 0) {
      setStatusMessage({ type: 'error', text: 'Please add and select at least one item to generate barcodes' })
      return
    }

    setGenerating(true)
    setStatusMessage(null)

    try {
      for (const item of selectedItems) {
        await barcodeService.receiveStockWithBarcode({
          product_id: item.productId,
          variant_id: item.variantId || null,
          quantity_received: updateStock ? item.noOfLabels : 0,
          unit_cost: item.costPrice || null,
          custom_barcode: item.barcodeValue,
          note: updateStock ? `Received via Barcode Generator (${item.noOfLabels} labels)` : 'Barcode assigned',
          created_by_name: 'Admin',
        })
      }

      await fetchProducts(true)
      setStatusMessage({
        type: 'success',
        text: `Successfully generated barcodes for ${selectedItems.length} items (${totalLabelsNeeded} labels)${updateStock ? ' and updated stock' : ''}!`,
      })

      onSuccess?.()
      setShowSheetPreviewModal(true)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to receive stock with barcodes'
      setStatusMessage({ type: 'error', text: msg })
    } finally {
      setGenerating(false)
    }
  }

  // Filter products for searchable dropdown
  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    (p.barcode && p.barcode.toLowerCase().includes(productSearch.toLowerCase()))
  )

  const printQueueDirectly = () => {
    const selectedItems = queue.filter((it) => it.selected)
    if (selectedItems.length === 0) return

    try {
      // Build printable HTML sheet for thermal / regular printer
      const iframe = document.createElement('iframe')
      iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;'
      iframe.setAttribute('aria-hidden', 'true')
      iframe.setAttribute('tabindex', '-1')
      iframe.setAttribute('data-gramm', 'false')
      iframe.setAttribute('data-gramm_editor', 'false')
      iframe.setAttribute('data-enable-grammarly', 'false')
      iframe.setAttribute('spellcheck', 'false')
      document.body.appendChild(iframe)

      const doc = iframe.contentWindow?.document
      if (!doc) {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
        return
      }

    // A4 label sheets always print as whole A4 pages, whatever printer type is chosen
    const isSheet = currentSizeConfig.sheet === 'A4'
    const isThermal = !isSheet && settings.printerType === 'label'
    let sheetCss = ''
    const isSmall = currentSizeConfig.heightMm <= 25
    const isLarge = currentSizeConfig.heightMm >= 40

    // Bars take ~30% of the label height; width is snapped to printer dots in labelBarcodeHtml
    const barHeightMm = Math.max(5, currentSizeConfig.heightMm * 0.3)

    // Narrow labels (3-across 35 mm) get smaller text so every line stays on one line
    const isNarrow = currentSizeConfig.widthMm < 45
    const headerFontSize = isNarrow ? '5.2pt' : isSmall ? '7pt' : isLarge ? '10.5pt' : '8.5pt'
    const titleFontSize = isNarrow ? '5.5pt' : isSmall ? '6pt' : isLarge ? '9pt' : '7.5pt'
    const tagFontSize = isNarrow ? '4.5pt' : isSmall ? '5.5pt' : isLarge ? '8.5pt' : '7pt'
    const priceFontSize = isNarrow ? '7.5pt' : isSmall ? '8pt' : isLarge ? '12pt' : '9.5pt'
    const stickerPadding = isSmall ? '0.6mm 1.2mm' : '1.0mm 1.6mm'

    // Generate individual sticker cards HTML with pre-rendered SVGs
    const allStickers: string[] = []
    selectedItems.forEach((item) => {
      const count = Math.max(1, item.noOfLabels)
      const fullTitle = `${item.productName}${item.variantName ? ` (${item.variantName})` : ''}`
      const svgMarkup = labelBarcodeHtml(item.barcodeValue, {
        labelWidthMm: currentSizeConfig.widthMm,
        barHeightMm,
        sidePaddingMm: isSmall ? 1.2 : 1.6,
        fontSizePt: isSmall ? 6 : 7.5,
      })
      for (let i = 0; i < count; i++) {
        allStickers.push(`
          <div class="label-sticker">
            ${settings.showCompanyName ? `<div class="header">${item.header || BRAND_EN}</div>` : ''}
            ${settings.showItemName ? `<div class="prod-title">${fullTitle}</div>` : ''}
            <div class="barcode-box">
              ${svgMarkup}
            </div>
            <div class="footer">
              <span>${item.line2 ? `<span class="tag">${item.line2}</span>` : isNarrow ? '' : `<span class="tag">${BRAND_EN} RETAIL</span>`}</span>
              ${settings.showSalePrice ? `<span class="price">₹${item.price}</span>` : ''}
            </div>
          </div>
        `)
      }
    })

    let bodyContent = ''
    // How many labels sit side-by-side across the physical roll/sheet width.
    // A roll printer fed with a "2-up" / "3-up" die-cut roll MUST receive a page
    // that is the full physical width (all columns), not a single label's width —
    // otherwise the printer anchors the narrow page to one side of the roll and
    // the other column(s) print blank.
    const columns = isThermal ? Math.max(1, currentSizeConfig.labelsPerRow || 1) : 1
    const gapMm = currentSizeConfig.horizontalGapMm || 0

    if (isThermal) {
      const rows: string[] = []
      for (let i = 0; i < allStickers.length; i += columns) {
        const rowStickers = allStickers.slice(i, i + columns)
        rows.push(`<div class="sticker-row">${rowStickers.join('')}</div>`)
      }
      bodyContent = rows.join('')
    } else if (isSheet) {
      const sheet = buildA4SheetPages(allStickers, currentSizeConfig)
      bodyContent = sheet.html
      sheetCss = sheet.css
    } else {
      // Regular A4 printer container
      bodyContent = `
        <div class="a4-container">
          ${allStickers.join('')}
        </div>
      `
    }

    doc.open()
    doc.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${BRAND_EN} Barcode Labels</title>
          <style>
            @page {
              ${
                isThermal
                  ? `size: ${(currentSizeConfig.widthMm * columns + gapMm * (columns - 1)).toFixed(2)}mm ${currentSizeConfig.heightMm}mm; margin: 0mm !important; marks: none !important;`
                  : isSheet
                    ? `size: A4 portrait; margin: 0 !important;`
                    : `size: A4 portrait; margin: 10mm !important;`
              }
            }
            ${sheetCss}
            * {
              box-sizing: border-box;
              margin: 0;
              padding: 0;
            }
            html, body {
              margin: 0 !important;
              padding: 0 !important;
              background: #fff !important;
              font-family: 'Poppins', system-ui, sans-serif;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .a4-container {
              display: flex;
              flex-wrap: wrap;
              align-content: flex-start;
              gap: 3mm 4mm;
            }
            .sticker-row {
              display: flex;
              flex-direction: row;
              align-items: flex-start;
              gap: ${gapMm}mm;
              width: ${(currentSizeConfig.widthMm * columns + gapMm * (columns - 1)).toFixed(2)}mm;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            .sticker-row + .sticker-row {
              ${isThermal ? 'break-before: page !important; page-break-before: always !important;' : ''}
            }
            .label-sticker {
              width: ${currentSizeConfig.widthMm}mm !important;
              height: ${currentSizeConfig.heightMm}mm !important;
              max-width: ${currentSizeConfig.widthMm}mm !important;
              max-height: ${currentSizeConfig.heightMm}mm !important;
              box-sizing: border-box;
              padding: ${stickerPadding};
              display: flex;
              flex-direction: column;
              justify-content: space-between;
              align-items: center;
              text-align: center;
              overflow: hidden;
              flex-shrink: 0;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
              background: #fff;
              ${!isThermal && !isSheet ? 'border: 0.2mm dashed #bbb;' : ''}
            }
            .header {
              font-size: ${headerFontSize};
              font-weight: 900;
              letter-spacing: ${isNarrow ? 0 : 0.3}px;
              text-transform: uppercase;
              line-height: 1.1;
              color: #000;
              flex-shrink: 0;
            }
            .prod-title {
              font-size: ${titleFontSize};
              font-weight: 700;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
              max-width: 98%;
              margin-top: 0.3mm;
              color: #111;
              line-height: 1.1;
            }
            .barcode-box {
              width: 100%;
              flex: 1;
              min-height: 0;
              display: flex;
              justify-content: center;
              align-items: center;
              margin: 0.4mm 0;
              overflow: hidden;
            }
            .barcode-box svg {
              display: block;
              margin: 0 auto;
              max-width: 98%;
              max-height: 100%;
              width: auto;
              height: auto;
            }
            .footer {
              width: 100%;
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-top: 0.6pt solid #000;
              padding-top: 0.5mm;
              line-height: 1;
              flex-shrink: 0;
            }
            .tag {
              font-size: ${tagFontSize};
              font-weight: 700;
              color: #444;
            }
            .price {
              font-size: ${priceFontSize};
              font-weight: 900;
              color: #000;
            }
            /* One line each: long names are cut with … instead of wrapping and pushing the barcode */
            .header, .brand, .prod-title, .tag, .retail-tag, .mrp {
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
              max-width: 100%;
            }
            .footer > span:first-child {
              min-width: 0;
              overflow: hidden;
            }
            .price {
              flex-shrink: 0;
              white-space: nowrap;
              margin-left: 1mm;
            }
          </style>
        </head>
        <body data-gramm="false">
          ${bodyContent}
        </body>
      </html>
    `)
    doc.close()

    const cleanup = () => {
      try {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe)
        }
      } catch {
        // iframe may already be detached
      }
    }

    setTimeout(() => {
      try {
        if (iframe.contentWindow) {
          iframe.contentWindow.onbeforeunload = null
          iframe.contentWindow.onunload = null
          iframe.contentWindow.onafterprint = cleanup
          iframe.contentWindow.focus()
          iframe.contentWindow.print()
        }
      } catch (err) {
        console.warn('[CreateBarcodeModal] Print error:', err)
      } finally {
        setTimeout(cleanup, 2500)
      }
    }, 200)
  } catch (err) {
    console.warn('[CreateBarcodeModal] Failed to execute print:', err)
  }
}

  const handleAddUnassignedVariants = () => {
    if (!selectedProduct) return
    const unassignedVariants = variants.filter(
      (v) => !v.barcode || !v.barcode.trim()
    )

    if (unassignedVariants.length === 0) {
      setStatusMessage({
        type: 'error',
        text: `All variants for "${selectedProduct.name}" already have barcodes assigned. Please check in Stock Management.`,
      })
      return
    }

    const itemsToAdd: BarcodeQueueItem[] = unassignedVariants.map((v) => ({
      id: `queue_${Date.now()}_${v.id}_${Math.random()}`,
      productId: selectedProduct.id,
      productName: selectedProduct.name,
      variantId: v.id,
      variantName: v.variantName,
      barcodeValue: `${BRAND_MONOGRAM}${Math.floor(1000000 + Math.random() * 9000000)}`,
      price: v.price || selectedProduct.price,
      costPrice: selectedProduct.cost_price || 0,
      noOfLabels: parseInt(noOfLabels, 10) || 1,
      header: header || BRAND_EN,
      line1: selectedProduct.name,
      line2: `Size: ${v.variantName}`,
      line3: settings.showDiscount ? 'Discount: 0%' : `Price: ₹${v.price || selectedProduct.price}`,
      line4: line4.trim(),
      selected: true,
    }))

    setQueue((prev) => [...prev, ...itemsToAdd])

    if (unassignedVariants.length < variants.length) {
      const skipped = variants.length - unassignedVariants.length
      setStatusMessage({
        type: 'success',
        text: `Added ${unassignedVariants.length} new variants to queue. Skipped ${skipped} variant(s) that already have barcodes.`,
      })
    } else {
      setStatusMessage({
        type: 'success',
        text: `Added all ${variants.length} variants for "${selectedProduct.name}" to the queue!`,
      })
    }
  }

  if (!isOpen) return null

  return createPortal(
    <>
      <ModalPortal><div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 overflow-hidden animate-in fade-in duration-150">
        <div className="absolute inset-0" onClick={onClose} />
        <div className="relative z-10 bg-white w-full max-w-6xl h-[100dvh] max-h-[100dvh] sm:h-auto sm:max-h-[94dvh] rounded-none sm:rounded-2xl border-0 sm:border border-black/10 shadow-2xl overflow-hidden flex flex-col">
          {/* TOP BAR */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 border-b border-black/10 bg-white shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#F6E3B4] via-[#D4AF37] to-[#A88426] text-black shadow-md shadow-[#D4AF37]/20">
                <ScanBarcode size={19} />
              </span>
              <div className="min-w-0">
                <h2 className="text-lg font-black tracking-tight text-black leading-tight">Barcode Generator</h2>
                <p className="text-[10px] font-semibold text-black/45 truncate">Design, queue and print product labels</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                title="Barcode Settings"
                className="hidden sm:flex items-center gap-2 rounded-full border border-[#D4AF37]/50 bg-[#FBF3DE] pl-1.5 pr-3 py-1 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#F6E7BF] transition-colors cursor-pointer"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#A88426]"><Printer size={12} /></span>
                {settings.printerType === 'label' ? 'Label Printer' : 'A4 Printer'}
                <span className="h-3 w-px bg-[#A88426]/30" />
                {currentSizeConfig.widthMm}×{currentSizeConfig.heightMm} mm
              </button>
              <button
                type="button"
                onClick={() => setShowSettingsDrawer(true)}
                title="Barcode Settings"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white hover:bg-[#FBF3DE] hover:border-[#D4AF37] flex items-center justify-center text-[#A88426] transition-colors cursor-pointer"
              >
                <Settings size={16} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-xl border border-black/10 bg-white hover:bg-[#A88426] hover:text-white flex items-center justify-center text-black transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Status Message */}
          {statusMessage && (
            <div
              className={`px-6 py-2.5 flex items-center justify-between text-xs font-medium ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-50 text-emerald-800 border-b border-emerald-200'
                  : 'bg-red-50 text-red-800 border-b border-red-200'
              }`}
            >
              <div className="flex items-center gap-2">
                {statusMessage.type === 'success' ? <CheckCircle size={15} /> : <AlertCircle size={15} />}
                <span>{statusMessage.text}</span>
              </div>
              <button
                onClick={() => setStatusMessage(null)}
                className="text-gray-500 hover:text-black font-semibold cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          {/* WORKSPACE */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#FCFBF7]">
            <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-0 lg:min-h-full">
              {/* LEFT: PREVIEW STUDIO */}
              <aside className="border-b lg:border-b-0 lg:border-r border-[#D4AF37]/25 bg-gradient-to-b from-[#FBF3DE] via-[#FDF9EF] to-white p-4 sm:p-5">
                <div className="lg:sticky lg:top-0 space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[#8A6A1E]">Live Label</p>
                    <span className="rounded-full border border-[#D4AF37]/50 bg-white px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#8A6A1E]">
                      {currentSizeConfig.widthMm} × {currentSizeConfig.heightMm} mm
                    </span>
                  </div>

                  <div
                    className="relative flex min-h-[230px] flex-col items-center justify-center rounded-2xl border border-[#D4AF37]/40 bg-white p-4"
                    style={{ backgroundImage: 'radial-gradient(rgba(168,132,38,0.18) 1px, transparent 1px)', backgroundSize: '14px 14px' }}
                  >
                    {(() => {
                      const previewScale = Math.min(230 / currentSizeConfig.widthMm, 150 / currentSizeConfig.heightMm)
                      const previewWidthPx = Math.max(140, Math.round(currentSizeConfig.widthMm * previewScale))
                      const previewHeightPx = Math.max(90, Math.round(currentSizeConfig.heightMm * previewScale))
                      // Fit everything inside the label: text lines first, the barcode gets the height left.
                      const padY = Math.max(6, Math.round(previewHeightPx * 0.06))
                      const padX = Math.max(8, Math.round(previewWidthPx * 0.05))
                      const fs = (k: number, min: number) => Math.max(min, Math.round(previewHeightPx * k))
                      const lines: { key: string; text: string; size: number; cls: string }[] = []
                      if (settings.showCompanyName)
                        lines.push({ key: 'h', text: header || BRAND_EN, size: fs(0.075, 8), cls: 'font-black uppercase tracking-[0.06em] text-black' })
                      const codeLine = { key: 'c', text: itemCode || `${BRAND_MONOGRAM}0000000`, size: fs(0.068, 7), cls: 'font-semibold tracking-[0.18em] text-black' }
                      const below: { key: string; text: string; size: number; cls: string }[] = []
                      if (settings.showItemName)
                        below.push({ key: 'n', text: line1 || selectedProduct?.name || 'Item Name', size: fs(0.075, 7.5), cls: 'font-bold text-black' })
                      if (line2) below.push({ key: 'l2', text: line2, size: fs(0.066, 7), cls: 'font-semibold text-black' })
                      if (settings.showSalePrice)
                        below.push({ key: 'p', text: line3 || (settings.showDiscount ? 'Discount: 0%' : 'Price: ₹0'), size: fs(0.08, 8), cls: 'font-black text-black' })
                      if (line4) below.push({ key: 'l4', text: line4, size: fs(0.062, 6.5), cls: 'font-medium text-black' })
                      const lineH = (l: { size: number }) => Math.ceil(l.size * 1.2)
                      const gap = Math.max(1, Math.round(previewHeightPx * 0.012))
                      const textH = [...lines, codeLine, ...below].reduce((a, l) => a + lineH(l), 0)
                      const gapsH = gap * (lines.length + below.length + 1) + 4
                      const barH = Math.max(18, previewHeightPx - padY * 2 - textH - gapsH)
                      const renderLine = (l: { key: string; text: string; size: number; cls: string }) => (
                        <span
                          className={`block w-full truncate text-center ${l.cls}`}
                          style={{ fontSize: `${l.size}px`, lineHeight: `${lineH(l)}px`, height: `${lineH(l)}px` }}
                        >
                          {l.text}
                        </span>
                      )

                      return (
                        <div
                          className="bg-white border border-black/10 rounded-lg shadow-[0_12px_30px_-12px_rgba(138,106,30,0.45)] flex flex-col items-center justify-center overflow-hidden"
                          style={{
                            width: `${previewWidthPx}px`,
                            height: `${previewHeightPx}px`,
                            padding: `${padY}px ${padX}px`,
                            gap: `${gap}px`,
                            boxSizing: 'border-box',
                          }}
                        >
                          {lines.map((l) => <React.Fragment key={l.key}>{renderLine(l)}</React.Fragment>)}

                          <div className="flex w-full flex-col items-center" style={{ marginTop: 2 }}>
                            <div className="flex w-full items-center justify-center overflow-hidden" style={{ height: `${barH}px` }}>
                              <svg ref={previewSvgRef} className="block" preserveAspectRatio="none" style={{ width: '88%', height: `${barH}px` }} />
                            </div>
                            {renderLine(codeLine)}
                          </div>

                          <div className="flex w-full flex-col items-center" style={{ gap: `${gap}px`, marginTop: 2 }}>
                            {below.map((l) => <React.Fragment key={l.key}>{renderLine(l)}</React.Fragment>)}
                          </div>
                        </div>
                      )
                    })()}
                    <p className="mt-3 text-center text-[10px] font-semibold text-black/45">
                      {settings.printerType === 'label'
                        ? `Thermal roll · ${(currentSizeConfig.labelsPerRow || 1) > 1 ? `${currentSizeConfig.labelsPerRow} labels per row` : '1 label per row'}`
                        : 'Regular printer · A4 sheet layout'}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    {[
                      ['Labels', String(Math.max(0, parseInt(noOfLabels || '0', 10) || 0))],
                      ['In Queue', String(queue.length)],
                      ['To Print', String(totalLabelsNeeded)],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-black/10 bg-white py-2">
                        <p className="text-base font-black text-black leading-none">{v}</p>
                        <p className="mt-1 text-[8.5px] font-black uppercase tracking-wider text-[#A88426]">{k}</p>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddToQueue}
                    className={`w-full py-3.5 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      isBarcodeAlreadyAssigned
                        ? 'bg-[#FEF3C7] border-[#F59E0B]/40 text-[#92400E] cursor-not-allowed'
                        : 'bg-gradient-to-r from-[#A88426] via-[#D4AF37] to-[#A88426] border-[#D4AF37] text-black hover:brightness-110 shadow-lg shadow-[#D4AF37]/30'
                    }`}
                  >
                    <Plus size={15} /> {isBarcodeAlreadyAssigned ? 'Barcode Already Exists' : 'Add to Print Queue'}
                  </button>
                </div>
              </aside>

              {/* RIGHT: FORM + QUEUE */}
              <div className="p-4 sm:p-5 space-y-4 min-w-0">
                {/* PRODUCT */}
                <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                      <Package size={14} className="text-[#A88426]" /> Product
                    </h3>
                    {selectedProduct && (
                      <span className="truncate rounded-full bg-[#FBF3DE] px-2.5 py-0.5 text-[10px] font-black text-[#8A6A1E]">
                        {selectedProduct.name}
                      </span>
                    )}
                  </div>
                  {/* Duplicate Barcode Alert Warning Banner */}
                  {isBarcodeAlreadyAssigned && (
                    <div className="p-3 bg-red-50 border-2 border-red-300 rounded-xl flex items-start gap-2.5 text-xs text-red-900 font-medium animate-in fade-in duration-150">
                      <AlertCircle size={18} className="text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>Barcode already exists for this item:</span>
                          <span className="font-mono bg-white px-2 py-0.5 rounded border border-red-300 text-red-950 font-semibold">
                            {assignedBarcode}
                          </span>
                        </div>
                        <p className="text-[11px] text-red-700 font-semibold mt-1">
                          Barcode already exists. Please check in Stock Management to view, print, or manage this SKU.
                        </p>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 first:mt-0">
                    <div className="relative" ref={dropdownRef}>
                      <label className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Item Name <span className="text-red-500">*</span>
                      </label>
                      <div
                        onClick={() => setDropdownOpen(true)}
                        className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white flex items-center justify-between cursor-pointer focus-within:border-[#D4AF37] focus-within:ring-2 focus-within:ring-[#D4AF37]/20"
                      >
                        <input
                          id="barcode-product-search"
                          name="productSearch"
                          type="text"
                          placeholder="Enter / Select Item Name"
                          value={productSearch}
                          onChange={(e) => {
                            setProductSearch(e.target.value)
                            setDropdownOpen(true)
                          }}
                          className="w-full text-xs font-semibold text-black bg-transparent outline-none placeholder:font-medium placeholder:text-gray-400"
                        />
                        <ChevronDown size={14} className="text-gray-400 shrink-0" />
                      </div>

                      {/* Dropdown Menu with Visual Markers */}
                      {dropdownOpen && (
                        <div className="absolute left-0 top-full mt-1 w-full sm:w-[420px] bg-white rounded-2xl border border-gray-300 shadow-2xl z-50 overflow-hidden animate-in fade-in duration-100">
                          <div className="max-h-60 overflow-y-auto divide-y divide-gray-100">
                            {filteredProducts.length === 0 ? (
                              <div className="p-4 text-xs text-gray-400 text-center font-medium">
                                No matching products found.
                              </div>
                            ) : (
                              filteredProducts.map((p) => {
                                const hasExistingBarcode = Boolean(p.barcode && p.barcode.trim().length > 0)
                                return (
                                  <div
                                    key={p.id}
                                    onClick={() => selectProductItem(p)}
                                    className="p-2.5 hover:bg-[#FAFAFA] cursor-pointer flex items-center justify-between text-xs transition-colors"
                                  >
                                    <div className="min-w-0 pr-2">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <p className="font-medium text-gray-900 truncate">
                                          {p.name}
                                        </p>
                                        {p.has_variants ? (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#FBF3DE] text-[#8A6A1E] border border-[#D4AF37]/50">
                                            Variants
                                          </span>
                                        ) : hasExistingBarcode ? (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                                            Barcode: {p.barcode}
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                            No Barcode
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] text-gray-400 font-mono mt-0.5">
                                        {p.category || 'General'}
                                      </p>
                                    </div>
                                    <div className="text-right shrink-0">
                                      <span className="font-semibold text-gray-900 font-mono">₹{p.price}</span>
                                      <span className="block text-[10px] text-gray-500 font-semibold">
                                        Stock: {p.stock_quantity ?? 0}
                                      </span>
                                    </div>
                                  </div>
                                )
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    <div>
                      <label htmlFor="barcode-item-code" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        Item Code <span className="text-red-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="barcode-item-code"
                          name="itemCode"
                          type="text"
                          required
                          placeholder="Enter Item Code"
                          value={itemCode}
                          onChange={(e) => setItemCode(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/20"
                        />
                        <button
                          type="button"
                          onClick={handleAssignCode}
                          className="shrink-0 px-3.5 h-10 rounded-xl border border-[#D4AF37] bg-[#FBF3DE] text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer"
                        >
                          Assign Code
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Variant / size picker */}
                  {variants.length > 0 && (
                    <div className="mt-3 rounded-xl border border-[#D4AF37]/40 bg-[#FBF3DE]/60 p-3">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label htmlFor="barcode-variant" className="text-[9px] font-black uppercase tracking-wider text-[#8A6A1E]">
                          Size / Variant ({variants.length})
                        </label>
                        <button
                          type="button"
                          onClick={handleAddUnassignedVariants}
                          className="flex items-center gap-1 rounded-lg border border-[#D4AF37] bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer"
                        >
                          <Plus size={11} /> Add Unassigned ({variants.filter((v) => !v.barcode?.trim()).length})
                        </button>
                      </div>
                      <select
                        id="barcode-variant"
                        value={selectedVariant?.id || ''}
                        onChange={(e) => handleSelectVariant(e.target.value)}
                        className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/20"
                      >
                        {variants.map((v) => {
                          const hasVarBarcode = Boolean(v.barcode && v.barcode.trim())
                          return (
                            <option key={v.id} value={v.id}>
                              {v.variantName} {hasVarBarcode ? `— [Barcode: ${v.barcode}] (Already Assigned)` : '— [No Barcode]'} — ₹{v.price} — Stock: {v.stock}
                            </option>
                          )
                        })}
                      </select>
                    </div>
                  )}
                </section>

                {/* LABEL TEXT */}
                <section className="rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <h3 className="mb-3 flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                    <Type size={14} className="text-[#A88426]" /> Label Text
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)] gap-3">
                    <div>
                      <label htmlFor="barcode-no-of-labels" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">
                        No of Labels <span className="text-red-500">*</span>
                      </label>
                      <div className="flex h-10 items-center rounded-xl border border-black/10 bg-white focus-within:border-[#D4AF37] focus-within:ring-2 focus-within:ring-[#D4AF37]/20">
                        <button type="button" aria-label="Fewer labels" onClick={() => setNoOfLabels(String(Math.max(1, (parseInt(noOfLabels || '0', 10) || 0) - 1)))} className="flex h-full w-9 items-center justify-center text-black/50 hover:text-[#A88426] cursor-pointer"><Minus size={13} /></button>
                        <input
                          id="barcode-no-of-labels"
                          name="noOfLabels"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          placeholder="1"
                          value={noOfLabels}
                          onChange={(e) => setNoOfLabels(e.target.value.replace(/[^0-9]/g, ''))}
                          className="w-full min-w-0 bg-transparent text-center text-sm font-black text-black outline-none"
                        />
                        <button type="button" aria-label="More labels" onClick={() => setNoOfLabels(String((parseInt(noOfLabels || '0', 10) || 0) + 1))} className="flex h-full w-9 items-center justify-center text-black/50 hover:text-[#A88426] cursor-pointer"><Plus size={13} /></button>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="barcode-header" className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Header</label>
                      <input id="barcode-header" name="barcodeHeader" type="text" placeholder="Enter Header" value={header} onChange={(e) => setHeader(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/20" />
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {([
                      ['line1', 'Line 1', line1, setLine1],
                      ['line2', 'Line 2', line2, setLine2],
                      ['line3', 'Line 3', line3, setLine3],
                      ['line4', 'Line 4', line4, setLine4],
                    ] as const).map(([id, label, value, setter]) => (
                      <div key={id}>
                        <label htmlFor={`barcode-${id}`} className="block text-[9px] font-black uppercase tracking-wider text-black mb-1.5">{label}</label>
                        <input id={`barcode-${id}`} name={id} type="text" placeholder={`Enter ${label}`} value={value} onChange={(e) => setter(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-black/10 bg-white text-xs font-semibold text-black outline-none focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/20" />
                      </div>
                    ))}
                  </div>
                </section>

                {/* PRINT QUEUE */}
                <section className="rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
                  <div className="flex items-center justify-between gap-2 border-b border-black/10 px-4 py-3">
                    <h3 className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-black">
                      <ListChecks size={14} className="text-[#A88426]" /> Print Queue
                      <span className="rounded-full bg-[#FBF3DE] px-2 py-0.5 text-[10px] text-[#8A6A1E]">{queue.length}</span>
                    </h3>
                    {queue.length > 0 && (
                      <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-black cursor-pointer">
                        <input
                          type="checkbox"
                          checked={queue.every((it) => it.selected)}
                          onChange={(e) => handleToggleSelectAll(e.target.checked)}
                          className="accent-[#A88426] w-3.5 h-3.5 cursor-pointer"
                        />
                        Select all
                      </label>
                    )}
                  </div>

                  {queue.length === 0 ? (
                    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
                      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-dashed border-[#D4AF37]/70 bg-[#FBF3DE] text-[#A88426]">
                        <Sparkles size={20} />
                      </div>
                      <p className="text-xs font-black text-black">Your print queue is empty</p>
                      <p className="mt-1 text-[11px] text-black/45">Pick a product, set the label count and tap &ldquo;Add to Print Queue&rdquo;.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-black/5">
                      {queue.map((item) => (
                        <div key={item.id} id={item.id} className={`p-3.5 transition-colors ${item.selected ? 'bg-white' : 'bg-black/[0.02] opacity-70'}`}>
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) => handleUpdateQueueItem(item.id, 'selected', e.target.checked)}
                              className="accent-[#A88426] w-4 h-4 shrink-0 cursor-pointer"
                            />
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#FBF3DE] text-[11px] font-black text-[#8A6A1E]">
                              {item.productName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-black text-black">{item.productName}</p>
                              <p className="truncate font-mono text-[10px] text-black">
                                {item.barcodeValue} {item.variantName ? `· ${item.variantName}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="hidden sm:inline text-[9px] font-black uppercase tracking-wider text-black">Labels</span>
                              <input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                aria-label="No of labels"
                                placeholder="1"
                                value={item.noOfLabels === 0 || (item.noOfLabels as unknown) === '' ? '' : item.noOfLabels}
                                onChange={(e) => {
                                  const clean = e.target.value.replace(/[^0-9]/g, '')
                                  handleUpdateQueueItem(
                                    item.id,
                                    'noOfLabels',
                                    clean === '' ? ('' as unknown as number) : (parseInt(clean, 10) || 0)
                                  )
                                }}
                                className="w-14 h-8 rounded-lg border border-[#D4AF37]/50 bg-[#FBF3DE] text-center text-xs font-black text-black outline-none focus:border-[#A88426]"
                              />
                              <button
                                type="button"
                                onClick={() => handleRemoveQueueItem(item.id)}
                                title="Remove"
                                aria-label="Remove from queue"
                                className="w-8 h-8 rounded-lg text-black/35 hover:text-red-600 hover:bg-red-50 flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                          <div className="mt-2.5 grid grid-cols-2 gap-2 pl-7 sm:grid-cols-5">
                            {(['header', 'line1', 'line2', 'line3', 'line4'] as const).map((k) => (
                              <input
                                key={k}
                                type="text"
                                title={item[k] || undefined}
                                aria-label={k === 'header' ? 'Header' : `Line ${k.slice(-1)}`}
                                placeholder={k === 'header' ? 'Header' : `Line ${k.slice(-1)}`}
                                value={item[k]}
                                onChange={(e) => handleUpdateQueueItem(item.id, k, e.target.value)}
                                className="h-8 min-w-0 w-full rounded-lg border border-black/5 bg-black/[0.03] px-2 text-[11px] font-semibold text-black outline-none placeholder:text-black/30 focus:border-[#D4AF37] focus:bg-white"
                              />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {queue.length > 0 && (
                    <div className="flex items-center justify-between border-t border-[#D4AF37]/30 bg-[#FBF3DE] px-4 py-2.5 text-[11px] font-bold text-[#8A6A1E]">
                      <span className="flex items-center gap-1.5"><Info size={14} /> {totalLabelsNeeded} labels needed</span>
                      <span>{queue.filter((i) => i.selected).length} of {queue.length} selected</span>
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>

          {/* FOOTER */}
          <div className="px-2.5 py-2 sm:px-6 sm:py-3.5 border-t border-black/10 bg-white flex items-center justify-between shrink-0 gap-1.5 sm:gap-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 sm:px-5 sm:py-2.5 rounded-xl border border-black/10 text-[11px] font-black uppercase tracking-wider text-black hover:bg-black/5 transition-colors cursor-pointer shrink-0"
            >
              Close
            </button>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <label className="flex items-center gap-1 sm:gap-1.5 mr-0.5 sm:mr-2 cursor-pointer" title="Check this to automatically increase stock by the number of labels printed.">
                <input
                  type="checkbox"
                  checked={updateStock}
                  onChange={(e) => setUpdateStock(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-gray-300 accent-[#A88426] focus:ring-[#D4AF37] cursor-pointer"
                />
                <span className="text-[11px] font-medium text-gray-700 select-none hidden sm:inline">
                  Update Stock
                </span>
                <span className="text-[10px] font-medium text-gray-700 select-none sm:hidden">
                  Stock+
                </span>
              </label>

              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowSheetPreviewModal(true)}
                  className="px-2.5 py-1.5 sm:px-5 sm:py-2.5 rounded-xl border-2 border-[#A88426] bg-white text-[#A88426] text-[11px] font-black uppercase tracking-wider hover:bg-[#A88426]/10 transition-all cursor-pointer shrink-0"
                >
                  Preview
                </button>
              )}

              <button
                type="button"
                onClick={handleGenerateAndCommitStock}
                disabled={generating || queue.filter((it) => it.selected).length === 0}
                className="px-2.5 py-1.5 sm:px-6 sm:py-2.5 rounded-xl bg-gradient-to-r from-[#A88426] via-[#D4AF37] to-[#A88426] border border-[#D4AF37] text-black text-[11px] font-black uppercase tracking-wider hover:brightness-110 transition-all shadow-md shadow-[#D4AF37]/30 flex items-center gap-1 sm:gap-2 cursor-pointer disabled:opacity-50 text-center justify-center shrink-0"
              >
                {generating ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-black/30 border-t-black rounded-full animate-spin inline-block" />
                    <span className="hidden sm:inline">Generating...</span>
                    <span className="sm:hidden">Gen...</span>
                  </>
                ) : (
                  <>
                    <Printer size={14} className="shrink-0" />
                    <span className="hidden sm:inline">Generate &amp; Print ({totalLabelsNeeded})</span>
                    <span className="sm:hidden">Print ({totalLabelsNeeded})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div></ModalPortal>

      {/* Barcode Settings Drawer */}
      {showSettingsDrawer && (
        <BarcodeSettingsDrawer
          isOpen={showSettingsDrawer}
          onClose={() => setShowSettingsDrawer(false)}
          settings={settings}
          onUpdateSettings={(newSettings) => setSettings(newSettings)}
        />
      )}

      {/* Multi-Label Sheet Preview Modal */}
      {showSheetPreviewModal && (
        <BarcodeSheetPreviewModal
          isOpen={showSheetPreviewModal}
          onClose={() => setShowSheetPreviewModal(false)}
          items={queue}
          sizeConfig={currentSizeConfig}
          onPrint={printQueueDirectly}
        />
      )}
    </>,
    document.body
  )
}
