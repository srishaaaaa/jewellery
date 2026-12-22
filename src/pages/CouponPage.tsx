import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Download, Gem, Sparkles } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { couponTerms, createCouponPdf, type ShareableCoupon } from '../lib/couponShare'
import { useSettingsStore } from '../store/store'
import { BRAND_EN } from '../lib/brand'

/** Public page opened from the WhatsApp link: shows the coupon and lets the customer download it. */
export default function CouponPage() {
  const { code = '' } = useParams()
  const shopName = useSettingsStore((s) => s.settings?.name) || BRAND_EN
  const [coupon, setCoupon] = useState<ShareableCoupon | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'inactive'>(isSupabaseConfigured ? 'loading' : 'missing')

  useEffect(() => {
    if (!isSupabaseConfigured) return
    // Public page: read through the safe coupon function (the coupons table is closed after the lock-down)
    Promise.resolve(supabase.rpc('get_public_coupon', { p_code: code.trim() }))
      .then(async (res) => (res.error ? await supabase.from('coupons').select('*').ilike('code', code.trim()).maybeSingle() : res))
      .then(({ data }) => {
        if (!data) { setState('missing'); return }
        const expired = data.expiry_date && new Date(data.expiry_date) < new Date()
        setCoupon({
          id: Number(data.id),
          code: String(data.code),
          percentage: Number(data.percentage),
          expiry_date: data.expiry_date,
          min_order_value: Number(data.min_order_value || 0),
          allowed_phones: Array.isArray(data.allowed_phones) ? data.allowed_phones : [],
        })
        setState(!data.is_active || expired ? 'inactive' : 'ok')
      }, () => setState('missing'))
  }, [code])

  const download = () => {
    if (!coupon) return
    const file = createCouponPdf(coupon, '', Boolean(coupon.allowed_phones?.length))
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = file.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 4000)
  }

  const expiry = coupon?.expiry_date ? new Date(coupon.expiry_date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'No expiry'
  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,#2A2214_0%,#0B0B0B_60%)] flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Ticket: black card, double gold frame, perforated stub */}
        <div className="relative overflow-hidden rounded-2xl bg-[#0B0B0B] p-1.5 shadow-[0_30px_80px_-20px_rgba(212,175,55,0.35)] ring-1 ring-[#D4AF37]/70">
          <div className="pointer-events-none absolute inset-0 opacity-[0.07] bg-[repeating-linear-gradient(45deg,#D4AF37_0_1px,transparent_1px_14px),repeating-linear-gradient(-45deg,#D4AF37_0_1px,transparent_1px_14px)]" />
          <div className="relative rounded-xl border border-[#A88426]/60 px-6 pt-6 pb-5 text-center">
            <p className="font-serif text-xl font-bold tracking-[0.2em] text-[#F3E5AB] uppercase">{shopName}</p>
            <p className="mt-1 text-[10px] font-black uppercase tracking-[0.35em] text-[#D4AF37]">Jewellery Privilege Coupon</p>
            <div className="relative mx-auto mt-4 flex h-14 w-14 items-center justify-center rounded-full ring-1 ring-[#D4AF37]/60 bg-[#141109]">
              <Gem className="h-7 w-7 text-[#D4AF37]" strokeWidth={1.4} />
              <Sparkles className="absolute -right-3 -top-1 h-4 w-4 text-[#F3E5AB]" strokeWidth={1.6} />
            </div>

            {state === 'loading' && <div className="mx-auto my-12 h-10 w-10 animate-spin rounded-full border-4 border-[#D4AF37]/20 border-t-[#D4AF37]" />}
            {state === 'missing' && <p className="my-12 text-sm font-semibold text-[#F3E5AB]/80">This coupon could not be found.</p>}

            {coupon && state !== 'missing' && (
              <>
                <p className="mt-4 font-serif leading-none text-[#D4AF37]">
                  <span className="text-7xl font-bold">{coupon.percentage}%</span>
                  <span className="ml-2 text-3xl font-bold text-[#F3E5AB]">OFF</span>
                </p>
                <p className="mt-2 font-serif text-sm italic text-[#CFC6B0]">on your next gold, diamond or silver jewellery</p>
                <div className="my-5 flex items-center gap-3"><span className="h-px flex-1 bg-[#A88426]/60" /><span className="h-2.5 w-2.5 rotate-45 bg-[#D4AF37]" /><span className="h-px flex-1 bg-[#A88426]/60" /></div>
              </>
            )}
          </div>
          {coupon && state !== 'missing' && (
            <div className="relative mt-1.5 rounded-xl border border-dashed border-[#A88426]/70 px-6 py-5">
              <span className="absolute -left-4 top-1/2 h-6 w-6 -translate-y-1/2 rounded-full bg-[#15120C]" />
              <span className="absolute -right-4 top-1/2 h-6 w-6 -translate-y-1/2 rounded-full bg-[#15120C]" />
              <div className="grid grid-cols-2 gap-4 text-center">
                <div className="col-span-2">
                  <p className="text-[9px] font-black uppercase tracking-[0.3em] text-[#D4AF37]">Coupon Code</p>
                  <p className="mx-auto mt-2 inline-block rounded-lg bg-gradient-to-b from-[#E9C95A] to-[#A88426] px-6 py-2 font-mono text-xl font-black tracking-[0.25em] text-[#0B0B0B] ring-1 ring-[#F3E5AB]/60">{coupon.code}</p>
                </div>
                <div><p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#D4AF37]">Valid Till</p><p className="mt-1 font-serif text-base font-bold text-[#F3E5AB]">{expiry}</p></div>
                <div><p className="text-[9px] font-black uppercase tracking-[0.25em] text-[#D4AF37]">Min. Purchase</p><p className="mt-1 font-serif text-base font-bold text-[#F3E5AB]">{coupon.min_order_value > 0 ? `₹${coupon.min_order_value.toLocaleString('en-IN')}` : 'None'}</p></div>
              </div>
              {state === 'inactive' && (
                <p className="mt-4 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-300">This coupon is no longer active.</p>
              )}
              <ul className="mt-4 space-y-1 text-[11px] font-medium text-[#BDB39C]">
                {couponTerms(coupon, Boolean(coupon.allowed_phones?.length)).filter((t) => !/^Valid till/.test(t)).map((t) => <li key={t}>• {t}</li>)}
              </ul>
            </div>
          )}
        </div>
        {coupon && state === 'ok' && (
          <button type="button" onClick={download}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#D4AF37] to-[#A88426] py-3.5 text-sm font-black uppercase tracking-[0.15em] text-[#0B0B0B] shadow-lg hover:brightness-110 cursor-pointer">
            <Download size={16} /> Download Coupon
          </button>
        )}
      </div>
    </div>
  )
}
