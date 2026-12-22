import React, { useState, useMemo, useEffect } from 'react'
import { X, Search, ShoppingBag, Edit2, Trash2, MapPin, Gift, Plus } from 'lucide-react'
import { useProductStore, type Product } from '../store/store'
import { supabase } from '../lib/supabase'
import { useSound } from '../context/SoundContext'
import { ModalPortal } from './ModalPortal'
import { useMetalRateStore } from '../store/metalRateStore'
import { currentProductPrice } from '../lib/jewelleryProduct'
import { formatWeight, isRatedMetal, metalLabel, METAL_LABELS } from '../lib/jewellery'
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
      ...(isRatedMetal(editingProduct.metalType) ? {} : { price: Number(editForm.price) }),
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
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-5xl flex min-h-0 flex-col shadow-2xl overflow-hidden border border-black/10 max-h-[calc(100dvh-1rem)] sm:max-h-[85vh]">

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
                  {isRatedMetal(editingProduct.metalType) ? (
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
                {isRatedMetal(editingProduct.metalType) ? (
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
            <div className="mb-modal-head flex items-center justify-between gap-3 px-4 py-4 sm:px-6">
              <h2 className="flex items-center gap-3 text-[18px] font-black text-[#000000]">
                <span className="mb-icon-tile flex h-10 w-10 items-center justify-center rounded-xl shadow-sm"><Search size={18} /></span>
                Search Catalog
                {!loading && !error && <span className="rounded-full border border-[#D4AF37]/40 bg-white px-2.5 py-0.5 text-[11px] font-black text-[#8A6A1E]">{filtered.length}</span>}
              </h2>
              <button onClick={onClose} className="p-2 rounded-xl hover:bg-white/80 text-[#000000] cursor-pointer">
                <X size={20} />
              </button>
            </div>
            <div className="border-b border-black/10 bg-white px-4 py-4 sm:px-6">
              <div className="grid grid-cols-1 gap-4 rounded-2xl border border-black/10 bg-white p-4 shadow-sm sm:grid-cols-3">
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Search Product</span>
                  <div className="relative">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/50" />
                    <input type="text" value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="Name, HUID, SKU, barcode or purity"
                      autoFocus
                      className="w-full rounded-xl border border-black/10 bg-white py-2.5 pl-9 pr-3 text-xs font-semibold text-[#000000] focus:border-[#D4AF37] focus:outline-none" />
                  </div>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Category</span>
                  <select value={activeCategory} onChange={e => setActiveCategory(e.target.value)}
                    className="w-full cursor-pointer rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-bold text-[#000000] focus:border-[#D4AF37] focus:outline-none">
                    {categories.map(cat => (
                      <option key={cat} value={cat}>{cat === 'All' ? 'All Categories' : cat}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto bg-white p-3 sm:p-5">
              {loading ? (
                <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-[#000000]/70">
                  <span className="h-7 w-7 animate-spin rounded-full border-2 border-black/10 border-t-[#A88426]" />
                  <p className="text-[13px] font-bold">Loading catalog...</p>
                </div>
              ) : error ? (
                <div className="flex min-h-48 flex-col items-center justify-center gap-2 px-4 text-center text-red-500">
                  <p className="text-[13px] font-bold">Unable to load catalog items.</p>
                  <button type="button" onClick={() => void fetchProducts(true)} className="rounded-lg bg-[#A88426] hover:bg-[#8A6A1E] px-3 py-2 text-[11px] font-black text-white cursor-pointer">Try again</button>
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-[#000000]/60 py-12">
                  <ShoppingBag size={48} className="mb-4 opacity-20" />
                  <p className="text-[14px] font-bold">No items found</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filtered.map(product => {
                    const livePrice = currentProductPrice(product, rates)
                    const metal = String(product.metalType || '').toLowerCase()
                    const tone = metal === 'gold' ? 'border-amber-200 bg-amber-50 text-amber-800' : metal === 'silver' ? 'border-slate-200 bg-slate-50 text-slate-700' : metal ? 'border-sky-200 bg-sky-50 text-sky-800' : 'border-black/10 bg-black/[0.03] text-black/70'
                    const showLocation = product.location && /^[a-zA-Z0-9\s,\-./]+$/.test(product.location)
                    return (
                      <div key={product.id}
                        className="group flex min-w-0 flex-col rounded-2xl border border-black/10 bg-white p-4 shadow-sm transition-all hover:border-[#D4AF37] hover:shadow-[0_10px_30px_-12px_rgba(168,132,38,0.45)]">
                        <div className="flex items-start justify-between gap-2">
                          <span className="truncate rounded-full border border-[#D4AF37]/30 bg-[#FBF3DE] px-2.5 py-1 text-[9px] font-black uppercase tracking-wider text-[#8A6A1E]">{product.category || 'Item'}</span>
                          <div className="flex shrink-0 gap-1 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100">
                            <button type="button" onClick={(e) => { e.stopPropagation(); startEdit(product) }} title="Edit product" aria-label={`Edit ${product.name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-black/10 bg-white text-[#000000] transition-colors hover:border-[#D4AF37] hover:text-[#A88426] cursor-pointer">
                              <Edit2 size={13} />
                            </button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); void handleDelete(product) }} title="Delete product" aria-label={`Delete ${product.name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-black/10 bg-white text-red-500 transition-colors hover:border-red-300 hover:text-red-600 cursor-pointer">
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        <button type="button" onClick={() => onAdd(product)} className="mt-2.5 flex min-w-0 flex-1 flex-col items-start justify-start text-left cursor-pointer">
                          <h4 className="line-clamp-2 text-[14px] font-black leading-snug text-[#000000] transition-colors group-hover:text-[#8A6A1E]">{product.name}</h4>
                          {showLocation && <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-black/50"><MapPin size={11} /> {product.location}</p>}
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-md border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${tone}`}>{product.metalType ? metalLabel(product.metalType, product.purity, product.metalName) : 'Item'}</span>
                            {product.metalType && product.netWeight ? <span className="text-[11px] font-bold text-black/70">{formatWeight(product.netWeight)}</span> : null}
                          </div>
                          {product.metalType && ((product.pieces?.length ?? 0) > 1 || product.huid) ? (
                            <p className="mt-1 truncate text-[10px] font-semibold text-black/45">{(product.pieces?.length ?? 0) > 1 ? `${product.pieces!.length} numbered pieces` : `HUID ${product.huid}`}</p>
                          ) : null}
                        </button>

                        <div className="mt-3 flex items-end justify-between gap-2 border-t border-black/[0.07] pt-3">
                          <div className="min-w-0">
                            {livePrice == null
                              ? <span className="text-[11px] font-black text-amber-700">Rate missing: update Metal Rates</span>
                              : <span className="block truncate text-[17px] font-black leading-tight text-[#000000]">₹{livePrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>}
                            {!!product.purchasePrice && <span className="block truncate text-[10px] font-semibold text-black/40">Cost ₹{Number(product.purchasePrice).toLocaleString('en-IN')}</span>}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {onAddFree && (
                              <button type="button" onClick={(e) => { e.stopPropagation(); onAddFree(product) }}
                                title="Add at ₹0 as a free gift. It still comes out of stock."
                                className="flex h-8 items-center gap-1 rounded-lg border border-[#D4AF37]/50 bg-white px-2.5 text-[10px] font-black uppercase tracking-wider text-[#8A6A1E] transition-colors hover:bg-[#FBF3DE] cursor-pointer">
                                <Gift size={12} /> Free
                              </button>
                            )}
                            <button type="button" onClick={() => onAdd(product)}
                              className="flex h-8 items-center gap-1 rounded-lg bg-[#A88426] px-3.5 text-[10px] font-black uppercase tracking-wider text-white shadow-sm transition-colors hover:bg-[#8A6A1E] cursor-pointer">
                              <Plus size={13} /> Add
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        )}

      </div>
    </div></ModalPortal>
  )
}
