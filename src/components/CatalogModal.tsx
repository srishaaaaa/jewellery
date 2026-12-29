import React, { useState, useMemo, useEffect } from 'react'
import { X, Search, ShoppingBag, Edit2, Trash2, Gift, RefreshCw } from 'lucide-react'
import { useProductStore, type Product } from '../store/store'
import { supabase } from '../lib/supabase'
import { useSound } from '../context/SoundContext'
import { ModalPortal } from './ModalPortal'
import { useMetalRateStore } from '../store/metalRateStore'
import { currentProductPrice } from '../lib/jewelleryProduct'
import { formatWeight, isRatedMetal, metalLabel, METAL_LABELS, usesMetalRate } from '../lib/jewellery'
import { useCustomMetals } from '../lib/customMetals'

interface CatalogModalProps {
  isOpen: boolean
  onClose: () => void
  onAdd: (product: Product) => void
  /** Adds the item at ₹0 as a free gift (it still leaves stock) */
  onAddFree?: (product: Product) => void
}

type CategoryOption = { id: string | number; name_en: string; is_active?: boolean; sort_order?: number }

export default function CatalogModal({ isOpen, onClose, onAdd, onAddFree }: CatalogModalProps) {
  const { fetchProducts, products, loading, error } = useProductStore()
  const { play } = useSound()
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState('All')
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [editForm, setEditForm] = useState({ name: '', category: '', price: '', metal: '' })
  const customMetals = useCustomMetals()
  const [editLoading, setEditLoading] = useState(false)
  const [editError, setEditError] = useState('')
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([])
  const rates = useMetalRateStore((s) => s.rates)
  /** Ticked products, added together with "Add N products". */
  const [picks, setPicks] = useState<string[]>([])
  const togglePick = (p: Product) => {
    const id = String(p.id)
    setPicks(cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]))
  }
  const addPicks = () => {
    const chosen = picks.map(id => products.find(p => String(p.id) === id)).filter((p): p is Product => Boolean(p))
    setPicks([])
    chosen.forEach(p => onAdd(p))
  }

  useEffect(() => {
    if (isOpen) void fetchProducts(true)
  }, [isOpen, fetchProducts])

  useEffect(() => {
    if (!isOpen) return
    let cancelled = false
    const loadCategories = async () => {
      const { data } = await supabase
        .from('categories')
        .select('id, name_en, is_active, sort_order')
        .order('sort_order')
      if (!cancelled) setCategoryOptions((data || []) as CategoryOption[])
    }
    void loadCategories()
    return () => { cancelled = true }
  }, [isOpen])

  const categories = useMemo(() => {
    // Only show active categories, in dashboard sort_order
    const activeCats = categoryOptions
      .filter(c => c.is_active !== false)
      .map(c => c.name_en.trim())
      .filter(Boolean)

    // Ensure any category attached to active products (such as Unregistered) is available
    products.forEach(p => {
      const catName = (p.category || '').trim()
      if (p.isActive && catName && !activeCats.includes(catName)) {
        activeCats.push(catName)
      }
    })

    return ['All', ...activeCats]
  }, [categoryOptions, products])

  const allCategoryOptions = useMemo(() => {
    const merged = new Map<string, CategoryOption>()
    categoryOptions
      .filter(category => category.name_en.trim().toLowerCase() !== 'manual')
      .forEach(category => merged.set(category.name_en.trim().toLowerCase(), category))
    products.filter(product => product.isActive && product.category.trim()).forEach(product => {
      const key = product.category.trim().toLowerCase()
      if (key === 'manual') return
      if (!merged.has(key)) merged.set(key, { id: product.categoryId || `product-category-${key}`, name_en: product.category.trim() })
    })
    return Array.from(merged.values()).sort((a, b) => a.name_en.localeCompare(b.name_en))
  }, [categoryOptions, products])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let src = products.filter(p => p.isActive)
    if (activeCategory !== 'All') src = src.filter(p => p.category === activeCategory)
    // Name, category, location, HUID, SKU, barcode, design number, subcategory, metal or purity ("22k", "silver").
    if (q) src = src.filter(p =>
      [p.name, p.category, p.location, p.huid, p.sku, p.barcode, p.designNumber, p.subcategory, p.purity, p.metalType,
        ...(p.pieces || []).flatMap((pc) => [pc.huid, pc.serial])]
        .some((v) => String(v || '').toLowerCase().includes(q))
    )
    return src
  }, [products, search, activeCategory])

  /** Filtered items grouped under their category, in the category order. */
  const groups = useMemo(() => {
    const byCat = new Map<string, Product[]>()
    for (const p of filtered) {
      const key = (p.category || '').trim() || 'General'
      if (!byCat.has(key)) byCat.set(key, [])
      byCat.get(key)!.push(p)
    }
    const order = categories.filter(c => c !== 'All')
    return Array.from(byCat.entries()).sort(([x], [y]) => {
      const ix = order.indexOf(x), iy = order.indexOf(y)
      return (ix < 0 ? 999 : ix) - (iy < 0 ? 999 : iy) || x.localeCompare(y)
    })
  }, [filtered, categories])

  const startEdit = (p: Product) => {
    setEditingProduct(p)
    // metal: '' = not jewellery, 'other', or 'custom:<name>' for a shop-added metal. Gold / silver / platinum are kept as they are.
    const metal = p.metalType === 'other' ? (p.metalName ? `custom:${p.metalName}` : 'other') : (p.metalType || '')
    setEditForm({ name: p.name, category: p.category, price: String(p.price), metal })
    setEditError('')
  }

  const cancelEdit = () => {
    setEditingProduct(null)
    setEditError('')
  }

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingProduct) return
    if (!editForm.name.trim()) { setEditError('Name is required'); return }
    setEditLoading(true)
    setEditError('')
    const selectedCategory = allCategoryOptions.find(c => c.name_en.trim().toLowerCase() === editForm.category.trim().toLowerCase())
    if (!selectedCategory) { setEditError('Select a valid category'); setEditLoading(false); return }
    const categoryName = selectedCategory.name_en.trim()
    // A rate-priced jewellery item has no fixed price to edit (it is calculated from the metal rate).
    const { error } = await supabase.from('products').update({
      name: editForm.name.trim(),
      category: categoryName,
      category_id: selectedCategory.id,
      ...(usesMetalRate(editingProduct.metalType, editingProduct.metalName) ? {} : { price: Number(editForm.price) }),
      ...metalColumns(editingProduct, editForm.metal),
    }).eq('id', editingProduct.id)
    if (error) { play('error'); setEditError(error.message); setEditLoading(false); return }
    play('success')
    await fetchProducts(true)
    setEditLoading(false)
    cancelEdit()
  }

  /** Metal columns to save from the Edit Item form; only what changed, and never for gold / silver / platinum items. */
  const metalColumns = (p: Product, metal: string): Record<string, unknown> => {
    if (isRatedMetal(p.metalType)) return {}
    const name = metal.startsWith('custom:') ? metal.slice('custom:'.length) : ''
    const type = metal ? 'other' : null
    const cols: Record<string, unknown> = {}
    if (type !== (p.metalType || null)) cols.metal_type = type
    if (name !== (p.metalName || '')) cols.metal_name = name || null
    return cols
  }

  const handleDelete = async (p: Product) => {
    if (!window.confirm(`Delete "${p.name}"? This will deactivate it.`)) return
    await supabase.from('products').update({ is_active: false }).eq('id', p.id)
    await fetchProducts(true)
  }

  if (!isOpen) return null

  return (
    <ModalPortal><div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl w-full max-w-xl flex min-h-0 flex-col shadow-2xl overflow-hidden border border-black/10 max-h-[calc(100dvh-1rem)] sm:max-h-[85vh]">

        {editingProduct ? (
          <>
            <div className="flex items-center justify-between p-6 mb-modal-head">
              <h2 className="text-xl font-black text-[#000000]">Edit Item</h2>
              <button onClick={cancelEdit} className="p-2 rounded-xl hover:bg-black/5 text-[#000000]">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={saveEdit} className="p-6 flex flex-col gap-4">
              {editError && <div className="text-red-500 text-sm font-bold bg-red-50 p-3 rounded-xl">{editError}</div>}
              <div>
                <label className="block text-[10px] font-black text-[#000000] tracking-wider uppercase mb-1.5">Item Name</label>
                <input type="text" value={editForm.name}
                  onChange={e => setEditForm({...editForm, name: e.target.value})}
                  className="w-full px-4 py-3 bg-white border border-black/10 rounded-xl focus:outline-none focus:border-[var(--accent)] text-[13px] font-bold" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="relative z-50">
                  <label className="block text-[10px] font-black text-[#000000] tracking-wider uppercase mb-1.5">Category</label>
                  <select value={editForm.category}
                    onChange={e => setEditForm({...editForm, category: e.target.value})}
                    className="w-full min-w-0 h-12 px-4 py-3 bg-white border border-black/10 rounded-xl focus:outline-none focus:border-[var(--accent)] text-[13px] font-bold touch-manipulation appearance-none">
                    <option value="">Select category</option>
                    {allCategoryOptions.map(category => <option key={category.id} value={category.name_en}>{category.name_en}</option>)}
                    {!allCategoryOptions.some(category => category.name_en === editForm.category) && editForm.category && (
                      <option value={editForm.category}>{editForm.category}</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-[#000000] tracking-wider uppercase mb-1.5">Price (₹)</label>
                  {usesMetalRate(editingProduct.metalType, editingProduct.metalName) ? (
                    <div className="w-full px-4 py-3 bg-white border border-black/10 rounded-xl text-[12px] font-bold text-[#000000]">
                      Calculated from the metal rate
                    </div>
                  ) : (
                  <input type="number" value={editForm.price}
                    onChange={e => setEditForm({...editForm, price: e.target.value})}
                    className="w-full px-4 py-3 bg-white border border-black/10 rounded-xl focus:outline-none focus:border-[var(--accent)] text-[13px] font-bold text-right" placeholder="0" />
                  )}
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-black text-[#000000] tracking-wider uppercase mb-1.5">Metal Type</label>
                {usesMetalRate(editingProduct.metalType, editingProduct.metalName) ? (
                  <div className="w-full px-4 py-3 bg-white border border-black/10 rounded-xl text-[12px] font-bold text-[#000000]">
                    {metalLabel(editingProduct.metalType, editingProduct.purity, editingProduct.metalName)}: change it in Inventory
                  </div>
                ) : (
                  <select value={editForm.metal} onChange={e => setEditForm({ ...editForm, metal: e.target.value })}
                    className="w-full min-w-0 h-12 px-4 py-3 bg-white border border-black/10 rounded-xl focus:outline-none focus:border-[#D4AF37] text-[13px] font-bold touch-manipulation appearance-none">
                    <option value="">Not jewellery (regular item)</option>
                    {[...customMetals, ...(editForm.metal.startsWith('custom:') && !customMetals.includes(editForm.metal.slice(7)) ? [editForm.metal.slice(7)] : [])].map(m => (
                      <option key={m} value={`custom:${m}`}>{m}</option>
                    ))}
                    <option value="other">{METAL_LABELS.other}</option>
                  </select>
                )}
              </div>
              <button type="submit" disabled={editLoading}
                className="mt-4 w-full py-3.5 bg-[var(--accent)] hover:bg-[var(--accent-dark)] text-white rounded-xl text-[13px] font-black uppercase tracking-wider transition-colors disabled:opacity-50">
                {editLoading ? 'Saving...' : 'Save Changes'}
              </button>
            </form>
          </>
        ) : (
          <>
            {/* Search, refresh, close */}
            <div className="flex items-center gap-2 border-b border-black/10 p-3">
              <div className="relative min-w-0 flex-1">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/50" />
                <input type="text" value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search catalog items..."
                  autoFocus
                  className="w-full rounded-lg border border-[#D4AF37] bg-white py-2.5 pl-9 pr-3 text-sm font-medium text-[#000000] placeholder:text-black/40 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/20" />
              </div>
              <button type="button" onClick={() => void fetchProducts(true)} title="Refresh" aria-label="Refresh"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#000000] hover:bg-black/5 cursor-pointer">
                <RefreshCw size={17} className={loading ? 'animate-spin' : ''} />
              </button>
              <button type="button" onClick={onClose} title="Close" aria-label="Close"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#000000] hover:bg-black/5 cursor-pointer">
                <X size={19} />
              </button>
            </div>

            {/* Category */}
            <div className="border-b border-black/10">
              <select value={activeCategory} onChange={e => setActiveCategory(e.target.value)} aria-label="Category"
                className="w-full cursor-pointer bg-white px-5 py-3 text-sm font-bold text-[#000000] focus:outline-none">
                {categories.map(cat => (
                  <option key={cat} value={cat}>{cat === 'All' ? 'All categories' : cat}</option>
                ))}
              </select>
            </div>

            {/* Items, grouped by category */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {loading && products.length === 0 ? (
                <div className="flex min-h-40 flex-col items-center justify-center gap-3 text-[#000000]/70">
                  <span className="h-7 w-7 animate-spin rounded-full border-2 border-black/10 border-t-[#A88426]" />
                  <p className="text-[13px] font-bold">Loading catalog...</p>
                </div>
              ) : error ? (
                <div className="flex min-h-40 flex-col items-center justify-center gap-2 px-4 text-center text-red-500">
                  <p className="text-[13px] font-bold">Unable to load catalog items.</p>
                  <button type="button" onClick={() => void fetchProducts(true)} className="rounded-lg bg-[#A88426] hover:bg-[#8A6A1E] px-3 py-2 text-[11px] font-black text-white cursor-pointer">Try again</button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-[#000000]/60">
                  <ShoppingBag size={40} className="mb-3 opacity-20" />
                  <p className="text-[13px] font-bold">{search.trim() ? `No items match "${search.trim()}"` : 'No items found'}</p>
                </div>
              ) : groups.map(([groupName, groupItems]) => (
                <div key={groupName}>
                  <div className="sticky top-0 z-10 border-y border-black/[0.06] bg-[#F4F4F2] px-5 py-2 text-[11px] font-black uppercase tracking-[0.15em] text-[#A88426]">
                    {groupName}
                  </div>
                  {groupItems.map(product => {
                    const livePrice = currentProductPrice(product, rates)
                    const picked = picks.includes(String(product.id))
                    const detail = product.metalType
                      ? [metalLabel(product.metalType, product.purity, product.metalName), product.netWeight ? formatWeight(product.netWeight) : '', product.huid ? `HUID ${product.huid}` : ''].filter(Boolean).join(' · ')
                      : ''
                    return (
                      <div key={product.id} className={`flex items-center border-b border-black/[0.06] transition-colors ${picked ? 'bg-[#FBF3DE]' : 'hover:bg-black/[0.02]'}`}>
                        <button type="button" role="checkbox" aria-checked={picked} onClick={() => togglePick(product)}
                          className="flex min-w-0 flex-1 items-center gap-3.5 py-3 pl-5 pr-2 text-left cursor-pointer">
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[12px] font-black leading-none ${picked ? 'border-[#A88426] bg-[#A88426] text-white' : 'border-black/25 bg-white text-transparent'}`}>✓</span>
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-bold text-[#000000]">{product.name}</span>
                            {detail && <span className="block truncate text-[10px] font-semibold text-black/50">{detail}</span>}
                            {livePrice == null
                              ? <span className="block text-[11px] font-bold text-amber-700">Rate missing: update Metal Rates</span>
                              : <span className="block text-xs font-bold text-[#A88426] font-mono">₹{livePrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>}
                          </span>
                        </button>
                        <div className="flex shrink-0 items-center pr-2">
                          {onAddFree && (
                            <button type="button" onClick={() => onAddFree(product)} title="Add at ₹0 as a free gift. It still comes out of stock." aria-label={`Add ${product.name} free`}
                              className="p-2.5 text-[#000000] hover:text-emerald-700 transition-colors cursor-pointer">
                              <Gift size={16} />
                            </button>
                          )}
                          <button type="button" onClick={() => startEdit(product)} title="Edit item" aria-label={`Edit ${product.name}`}
                            className="p-2.5 text-[#000000] hover:text-[#A88426] transition-colors cursor-pointer">
                            <Edit2 size={16} />
                          </button>
                          <button type="button" onClick={() => void handleDelete(product)} title="Delete item" aria-label={`Delete ${product.name}`}
                            className="p-2.5 text-[#000000] hover:text-red-600 transition-colors cursor-pointer">
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>

            {/* Add the ticked products */}
            <div className="flex items-center gap-2 border-t border-black/10 bg-white p-3">
              {picks.length > 0 && (
                <button type="button" onClick={() => setPicks([])}
                  className="rounded-lg px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-black/60 hover:text-black cursor-pointer">
                  Clear
                </button>
              )}
              <button type="button" disabled={picks.length === 0} onClick={addPicks}
                className="flex-1 rounded-lg bg-[#A88426] py-3 text-[12px] font-black uppercase tracking-wider text-white transition-colors hover:bg-[#8A6A1E] disabled:cursor-not-allowed disabled:bg-gray-300 cursor-pointer">
                {picks.length === 0 ? 'Tick products to add' : `Add ${picks.length} product${picks.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </>
        )}

      </div>
    </div></ModalPortal>
  )
}
