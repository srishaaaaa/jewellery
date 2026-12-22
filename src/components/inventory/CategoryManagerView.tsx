import React, { useState, useEffect } from 'react'
import { Plus, Pencil, Trash2, Search, Check, Tag, RefreshCw, AlertCircle, Loader2, X } from 'lucide-react'
import { inventoryService, type CategoryRecord } from '../../services/inventoryService'
import { getErrorMessage } from '../../lib/errorMessage'
import { useSound } from '../../context/SoundContext'

export const CategoryManagerView: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const { play } = useSound()
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)

  // Form State for Add / Edit
  const [nameEn, setNameEn] = useState('')
  const [sortOrder, setSortOrder] = useState<number>(0)
  const [isActive, setIsActive] = useState<boolean>(true)
  const [saving, setSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')

  const loadCategories = async () => {
    setLoading(true)
    try {
      const data = await inventoryService.fetchCategories()
      setCategories(data)
    } catch (err: unknown) {
      console.error('Failed to load categories:', err)
      setErrorMessage('Failed to load categories')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadCategories()
  }, [])

  const resetForm = () => {
    setEditingId(null)
    setNameEn('')
    setSortOrder(categories.length)
    setIsActive(true)
    setErrorMessage('')
  }

  const startEdit = (cat: CategoryRecord) => {
    setEditingId(cat.id)
    setNameEn(cat.name_en)
    setSortOrder(cat.sort_order ?? 0)
    setIsActive(cat.is_active !== false)
    setErrorMessage('')
    setSuccessMessage('')
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage('')
    setSuccessMessage('')

    const trimmedEn = nameEn.trim()
    if (!trimmedEn) {
      setErrorMessage('Category Name (English) is required')
      return
    }

    setSaving(true)
    try {
      if (editingId) {
        // Update
        await inventoryService.updateCategory(editingId, {
          name_en: trimmedEn,
          sort_order: sortOrder,
          is_active: isActive,
        })
        play('success')
        setSuccessMessage(`Category "${trimmedEn}" updated successfully!`)
      } else {
        // Create
        await inventoryService.createCategory({
          name_en: trimmedEn,
          sort_order: sortOrder,
          is_active: isActive,
        })
        play('success')
        setSuccessMessage(`Category "${trimmedEn}" created successfully!`)
      }
      resetForm()
      await loadCategories()
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to save category')
      play('error')
      setErrorMessage(msg)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (cat: CategoryRecord) => {
    if (cat.product_count && cat.product_count > 0) {
      if (!confirm(`Warning: Category "${cat.name_en}" currently has ${cat.product_count} product(s) assigned to it. Are you sure you want to delete it?`)) {
        return
      }
    } else {
      if (!confirm(`Are you sure you want to delete category "${cat.name_en}"?`)) {
        return
      }
    }

    try {
      await inventoryService.deleteCategory(cat.id)
      play('success')
      setSuccessMessage(`Category "${cat.name_en}" deleted.`)
      await loadCategories()
    } catch (err: unknown) {
      const msg = getErrorMessage(err, 'Failed to delete category')
      play('error')
      setErrorMessage(msg)
    }
  }

  const filtered = categories.filter(
    (c) =>
      c.name_en.toLowerCase().includes(search.toLowerCase()) ||
      (c.name_ta && c.name_ta.toLowerCase().includes(search.toLowerCase()))
  )

  const labelCls = 'block text-[10px] font-bold text-gray-600 uppercase tracking-widest mb-1.5'
  const inputCls = 'w-full bg-white border border-gray-200 hover:border-gray-300 focus:border-[#D4AF37] rounded-lg px-3.5 py-2.5 text-sm font-semibold text-black focus:outline-none transition-colors shadow-xs'

  return (
    <div className="bg-white rounded-2xl border border-black/10 shadow-sm overflow-hidden">
      {/* Header: same as the Mr.Black Manage Categories panel */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-5 border-b border-black/10">
        <div className="flex items-center gap-2">
          <Tag className="w-5 h-5 text-shop" />
          <div>
            <h3 className="text-base font-black text-black tracking-tight">Manage Categories</h3>
            <p className="text-[10px] font-semibold text-black/50">
              Create, rename or delete product categories ({categories.length} total)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-52">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-black/40" />
            <input
              type="text"
              placeholder="Search categories..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-white border border-gray-200 hover:border-gray-300 focus:border-[#D4AF37] rounded-lg pl-9 pr-3 py-2 text-xs font-semibold text-black focus:outline-none transition-colors"
            />
          </div>
          <button
            type="button"
            onClick={loadCategories}
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer"
            title="Refresh"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer"
              title="Close"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-4">
        {/* Status Messages */}
        {errorMessage && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-lg text-xs font-bold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle size={15} />
              <span>{errorMessage}</span>
            </div>
            <button onClick={() => setErrorMessage('')} className="font-black text-gray-500 cursor-pointer">✕</button>
          </div>
        )}
        {successMessage && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs font-bold flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Check size={15} />
              <span>{successMessage}</span>
            </div>
            <button onClick={() => setSuccessMessage('')} className="font-black text-gray-500 cursor-pointer">✕</button>
          </div>
        )}

        {/* Add / edit category */}
        <form onSubmit={handleSave} className={`flex flex-wrap items-end gap-2 ${editingId ? 'rounded-lg border border-[#D4AF37]/40 bg-[#FBF3DE] p-3' : ''}`}>
          <div className="flex-1 min-w-[200px]">
            <label className={labelCls}>{editingId ? 'Edit Category' : 'New Category'}</label>
            <input
              type="text"
              required
              placeholder="e.g., Rings, Chains, Bangles"
              value={nameEn}
              onChange={(e) => setNameEn(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="w-24">
            <label className={labelCls}>Order</label>
            <input
              type="number"
              value={sortOrder}
              onChange={(e) => setSortOrder(parseInt(e.target.value) || 0)}
              className={`${inputCls} font-bold`}
            />
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3.5 py-2.5 cursor-pointer shadow-xs">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="accent-[#A88426] w-4 h-4 rounded cursor-pointer"
            />
            <span className="text-sm font-semibold text-black">Active</span>
          </label>
          <button
            type="submit"
            disabled={saving}
            className="py-2.5 px-4 bg-[#A88426] hover:bg-[#8A6A1E] text-white rounded-lg font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : editingId ? (
              <Check className="w-4 h-4" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            {editingId ? 'Save' : 'Add'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="py-2.5 px-4 text-xs font-bold text-black/70 hover:text-black bg-black/5 hover:bg-black/10 rounded-lg uppercase tracking-wider transition-colors cursor-pointer"
            >
              Cancel
            </button>
          )}
        </form>

        {/* Category list */}
        <div className="border border-black/10 rounded-lg divide-y divide-black/5">
          {filtered.length === 0 ? (
            <div className="p-6 text-center text-xs font-semibold text-black/50">
              {categories.length === 0 ? 'No categories yet. Add your first one above.' : 'No matching categories found.'}
            </div>
          ) : (
            filtered.map((cat) => (
              <div
                key={cat.id}
                className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-2.5 ${editingId === cat.id ? 'bg-[#FBF3DE]' : ''}`}
              >
                <span className="w-8 shrink-0 text-center text-[11px] font-black text-black/40" title="Order">
                  {cat.sort_order ?? 0}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-black truncate">{cat.name_en}</p>
                  <p className="text-[10px] font-semibold text-black/50 truncate">
                    {cat.name_ta ? `${cat.name_ta} · ` : ''}{cat.product_count ?? 0} {(cat.product_count ?? 0) === 1 ? 'product' : 'products'}
                  </p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                    cat.is_active !== false
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-black/5 text-black/50 border border-black/10'
                  }`}
                >
                  {cat.is_active !== false ? 'Active' : 'Inactive'}
                </span>
                <button
                  type="button"
                  onClick={() => startEdit(cat)}
                  className="text-[10px] font-bold text-shop hover:text-white hover:bg-[#A88426] border border-[#D4AF37]/30 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1"
                >
                  <Pencil className="w-3 h-3" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(cat)}
                  className="text-[10px] font-bold text-[#DC2626] hover:text-white hover:bg-[#DC2626] border border-[#DC2626]/30 px-2.5 py-1.5 rounded uppercase tracking-wider transition-colors cursor-pointer inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" /> Delete
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
