import { useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'

/**
 * A table row's action icons: the main ones always show, the rest appear when the "…" button is
 * pressed (as on Quotations), so a row never carries a long strip of icons.
 */
export function RowActions({ main, more, className = '' }: { main: ReactNode; more?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`flex items-center justify-end gap-1.5 ${className}`}>
      {main}
      {open && more}
      {more && (
        <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }} aria-expanded={open}
          title={open ? 'Fewer actions' : 'More actions'}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors cursor-pointer ${open ? 'bg-[#A88426] text-white' : 'bg-black/5 text-black hover:bg-black/10'}`}>
          <MoreHorizontal size={16} />
        </button>
      )}
    </div>
  )
}
