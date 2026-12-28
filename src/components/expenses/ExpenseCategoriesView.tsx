import React, { useState } from 'react'
import { Plus, Trash2, Tag, AlertCircle, CheckCircle2 } from 'lucide-react'
import { expenseService, type ExpenseCategory, type ExpenseRecord } from '../../services/expenseService'
import { getErrorMessage } from '../../lib/errorMessage'
import { formatCurrency } from '../../lib/retail'

interface ExpenseCategoriesViewProps {
  categories: ExpenseCategory[]
  /** Expenses loaded on the page, used to show how much each category holds. */
  expenses?: ExpenseRecord[]
  onCategoriesUpdated: () => void
}

/** Colour strip per category (Mr.Black category manager). */
const PALETTE = ['#A88426', '#10B981', '#3E6F8E', '#F59E0B', '#8B5CF6', '#EF4444', '#06B6D4', '#84CC16', '#EC4899', '#64748B']

/** Expense categories in the Mr.Black layout: add row on top, one card per category with its usage. */
export const ExpenseCategoriesView: React.FC<ExpenseCategoriesViewProps> = ({
  categories,
  expenses = [],
  onCategoriesUpdated,
}) => {
  const [newCatName, setNewCatName] = useState('')
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const usage = (cat: ExpenseCategory) => {
    const rows = expenses.filter((e) => e.category_id === cat.id || (e.category_id == null && e.category_name.toLowerCase() === cat.name.toLowerCase()))
    return { count: rows.length, total: rows.reduce((sum, e) => sum + (Number(e.amount) || 0), 0) }
  }

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = newCatName.trim()
    if (!trimmed) return
    setLoading(true)
    setNotice(null)
    try {
      await expenseService.createCategory(trimmed)
      setNewCatName('')
      setNotice({ type: 'success', text: `Category "${trimmed}" added.` })
      onCategoriesUpdated()
    } catch (err: unknown) {
      setNotice({ type: 'error', text: getErrorMessage(err, 'Could not create category') })
    } finally {
      setLoading(false)
    }
  }

  const handleDeleteCategory = async (cat: ExpenseCategory) => {
    if (!window.confirm(`Delete expense category "${cat.name}"? Past expenses keep their category name.`)) return
    try {
      await expenseService.deleteCategory(cat.id)
      setNotice({ type: 'success', text: `Category "${cat.name}" deleted.` })
      onCategoriesUpdated()
    } catch (err: unknown) {
      setNotice({ type: 'error', text: getErrorMessage(err, 'Could not delete category') })
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-black/10 px-5 py-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#D4AF37]/10 text-[#A88426]"><Tag size={19} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-black leading-tight tracking-tight text-black">Manage Categories</h3>
          <p className="mt-0.5 text-[11px] font-semibold text-black/55">Add or remove expense categories</p>
        </div>
        <span className="rounded-full bg-[#FBF3DE] px-2.5 py-1 text-[11px] font-black text-[#8A6A1E]">{categories.length}</span>
      </div>

      {/* Add new */}
      <form onSubmit={handleAddCategory} className="flex gap-2 px-5 pt-4">
        <input
          type="text"
          required
          value={newCatName}
          onChange={(e) => setNewCatName(e.target.value)}
          placeholder="New category name, e.g. Utility bills, Packaging"
          aria-label="New category name"
          className="h-11 flex-1 rounded-xl border border-black/10 bg-[#FAFAFA] px-3.5 text-sm font-semibold text-black outline-none focus:border-[#D4AF37] focus:bg-white"
        />
        <button
          type="submit"
          disabled={loading || !newCatName.trim()}
          className="flex h-11 items-center gap-1.5 rounded-xl bg-[#A88426] px-5 text-xs font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:opacity-40 cursor-pointer"
        >
          <Plus size={15} /> {loading ? 'Adding…' : 'Add'}
        </button>
      </form>

      {notice && (
        <div className={`mx-5 mt-3 flex items-center gap-2 rounded-xl border px-3 py-2 text-[11px] font-bold ${notice.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`}>
          {notice.type === 'success' ? <CheckCircle2 size={14} className="shrink-0" /> : <AlertCircle size={14} className="shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* List */}
      <div className="space-y-2 px-5 py-4">
        {categories.length === 0 && (
          <div className="py-8 text-center text-sm font-semibold text-black/50">No categories yet. Add one above.</div>
        )}
        {categories.map((cat, i) => {
          const u = usage(cat)
          return (
            <div key={cat.id} className="flex items-center gap-3 rounded-xl border border-black/10 bg-white px-3 py-2.5">
              <span className="h-9 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: PALETTE[i % PALETTE.length] }} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-black capitalize text-black">{cat.name}</p>
                <p className="truncate text-[11px] font-semibold text-black/50">
                  {u.count > 0 ? `${u.count} expense${u.count === 1 ? '' : 's'} · ${formatCurrency(u.total)}` : 'No expenses yet'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteCategory(cat)}
                title={`Delete ${cat.name}`}
                aria-label={`Delete ${cat.name}`}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 size={15} />
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
