import { useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'

/**
 * A table row's action icons: the main ones always show, the rest appear when the "…" button is
 * pressed (as on Quotations), so a row never carries a long strip of icons.
 */
export function RowActions({ main, more, className = '', align = 'end' }: { main: ReactNode; more?: ReactNode; className?: string; align?: 'start' | 'center' | 'end' }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`flex flex-nowrap items-center gap-1.5 ${align === 'start' ? 'justify-start' : align === 'center' ? 'justify-center' : 'justify-end'} ${className}`}>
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
