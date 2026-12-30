import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MoreHorizontal } from 'lucide-react'

/**
 * A table row's action icons: the main ones always show, the rest open in a dropdown under the
 * "…" button. Each item in the dropdown shows its icon and its name (taken from the button's title).
 */
export function RowActions({ main, more, className = '', align = 'end' }: { main: ReactNode; more?: ReactNode; className?: string; align?: 'start' | 'center' | 'end' }) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // Place the menu under the button (or above it near the bottom of the screen), straight on the DOM.
  useLayoutEffect(() => {
    const r = btnRef.current?.getBoundingClientRect()
    const m = menuRef.current
    if (!open || !r || !m) return
    const menuH = m.offsetHeight
    const up = r.bottom + menuH + 8 > window.innerHeight && r.top - menuH - 8 > 0
    m.style.top = `${up ? r.top - menuH - 6 : r.bottom + 6}px`
    m.style.right = `${Math.max(8, window.innerWidth - r.right)}px`
    m.style.visibility = 'visible'
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  return (
    <div className={`flex flex-nowrap items-center gap-1.5 ${align === 'start' ? 'justify-start' : align === 'center' ? 'justify-center' : 'justify-end'} ${className}`}>
      {main}
      {more && (
        <button ref={btnRef} type="button" onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }} aria-expanded={open} aria-haspopup="menu"
          title="More actions"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors cursor-pointer ${open ? 'bg-[#A88426] text-white' : 'bg-black/5 text-black hover:bg-black/10'}`}>
          <MoreHorizontal size={16} />
        </button>
      )}
      {open && more && createPortal(
        <div ref={menuRef} role="menu"
          style={{ position: 'fixed', top: 0, right: 0, visibility: 'hidden' }}
          onClick={(e) => { e.stopPropagation(); if ((e.target as HTMLElement).closest('button:not(:disabled), a')) setOpen(false) }}
          className="row-more-menu z-[900] flex min-w-[190px] max-w-[260px] flex-col gap-0.5 rounded-xl border border-black/10 bg-white p-1.5 shadow-xl">
          {more}
        </div>,
        document.body,
      )}
    </div>
  )
}
