import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useNavigate, useLocation } from 'react-router-dom'
import { ChevronRight, Eye, EyeOff, Lock, User } from 'lucide-react'
import { useAdminAuthStore, useSettingsStore } from '../store/store'
import { BRAND_ADDRESS, BRAND_EN, BRAND_LOGO } from '../lib/brand'
import { useLangStore } from '../store/langStore'
import { InstallBanner } from '../components/InstallBanner'

/** Admin / staff sign-in, in the Mr.Black terminal design. */
export default function AdminLogin() {
  const navigate = useNavigate()
  const location = useLocation()
  const { lang } = useLangStore()
  const l = (en: string, ta: string) => lang === 'ta' ? ta : en
  const login = useAdminAuthStore((state) => state.login)
  const storeSettings = useSettingsStore(s => s.settings)
  const logoUrl = storeSettings?.logoUrl || BRAND_LOGO
  const shopName = storeSettings?.name || BRAND_EN

  const [portalId, setPortalId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const from = (location.state as { from?: Location })?.from?.pathname || '/dashboard'

  // A shop database login left over from a closed tab is closed until the passcode is entered again.
  useEffect(() => {
    if (!useAdminAuthStore.getState().isLoggedIn) void supabase.auth.signOut({ scope: 'local' }).catch(() => undefined)
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!portalId.trim() || !password) { setError(l('Enter your login ID and passcode.', 'உள்நுழைவு ID மற்றும் கடவுச்சொல்லை உள்ளிடவும்.')); return }
    setLoading(true)
    const role = await login(portalId.trim(), password)
    setLoading(false)
    if (role === 'admin') {
      const destination = from === '/pos' ? '/dashboard' : from
      navigate(destination, { replace: true })
    } else if (role === 'staff') {
      navigate('/dashboard', { replace: true })
    } else {
      setError(useAdminAuthStore.getState().lastError || l('Invalid login ID or passcode.', 'தவறான உள்நுழைவு ID அல்லது கடவுச்சொல்.'))
    }
  }

  // e.g. "SS Complex, ..., Surapet, Chennai 600066" -> "Chennai, Tamil Nadu" (as on the Mr.Black login)
  const loginCity = String(storeSettings?.address || BRAND_ADDRESS || '').split(',').map((p) => p.trim()).filter(Boolean).pop()?.replace(/[\s-]*\d+$/, '') || ''
  const loginPlace = loginCity ? `${loginCity}, Tamil Nadu` : 'Tamil Nadu'

  const inputClass = 'w-full rounded-xl border bg-[#1A1815] py-3.5 pl-11 pr-12 text-[15px] text-[#F6EBD0] outline-none transition-all placeholder:text-white/35 disabled:opacity-60 border-[#A88426]/50 shadow-[0_0_0_3px_rgba(168,132,38,0.18)] focus:border-[#A88426] focus:shadow-[0_0_0_4px_rgba(168,132,38,0.3)]'

  return (
    <div className="relative flex min-h-[100dvh] w-full flex-col items-center justify-center overflow-hidden bg-[#0B0A08] px-4 py-10 font-sans">
      {/* Backdrop: deep gold wash + soft glows, as in Mr.Black */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,#3A2C0C_0%,transparent_55%),radial-gradient(ellipse_at_bottom_right,#3A2C0C_0%,transparent_50%)] opacity-80" />
      <div className="pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full bg-[#A88426]/25 blur-[140px]" />
      <div className="pointer-events-none absolute -bottom-48 -right-32 h-[520px] w-[520px] rounded-full bg-[#A88426]/20 blur-[150px]" />

      {/* Card */}
      <div className="relative z-10 grid w-full max-w-[900px] overflow-hidden rounded-[2rem] border border-[#A88426]/40 bg-[#121110]/90 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl md:grid-cols-2">
        {/* Left: brand */}
        <div className="relative flex flex-col items-center justify-center border-b border-white/10 bg-gradient-to-br from-[#1F1B12] to-[#121110] px-8 py-10 text-center md:border-b-0 md:border-r md:py-14">
          <div className="relative">
            <div className="absolute -inset-5 rounded-full border border-[#A88426]/20" />
            <div className="absolute -inset-10 hidden rounded-full border border-[#A88426]/10 md:block" />
            <div className="relative h-28 w-28 overflow-hidden rounded-full bg-black p-3 shadow-[0_0_60px_-10px_#A88426] ring-2 ring-[#D4AF37]/70 md:h-40 md:w-40 md:p-4">
              <img src={logoUrl} alt={`${shopName} logo`} className="h-full w-full object-contain" />
            </div>
          </div>

          <h1 className="mt-8 font-serif text-[1.7rem] font-semibold uppercase leading-tight tracking-[0.06em] text-[#F6EBD0] md:mt-12 md:text-[2.1rem]">
            {shopName}
          </h1>

          <div className="mt-4 flex items-center justify-center gap-3" aria-hidden="true">
            <span className="h-px w-14 bg-gradient-to-r from-transparent to-white/30" />
            <span className="h-1.5 w-1.5 rotate-45 bg-[#A88426] shadow-[0_0_10px_#A88426]" />
            <span className="h-px w-14 bg-gradient-to-l from-transparent to-white/30" />
          </div>

          <p className="mt-4 text-[10px] font-semibold uppercase tracking-[0.35em] text-white/55">{loginPlace}</p>
        </div>

        {/* Right: sign in */}
        <div className="flex flex-col justify-center px-7 py-10 md:px-12 md:py-14">
          <p className="text-[10px] font-bold uppercase tracking-[0.35em] text-white/45">POS Terminal</p>
          <h2 className="mt-2 font-serif text-[2rem] font-semibold leading-tight text-[#F6EBD0]">{l('Welcome back', 'மீண்டும் வருக')}</h2>
          <p className="mt-2 text-sm text-white/55">{l('Enter your login ID and passcode to continue.', 'தொடர உங்கள் உள்நுழைவு ID மற்றும் கடவுச்சொல்லை உள்ளிடவும்.')}</p>

          <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-6">
            <div>
              <label htmlFor="login-id" className="mb-2.5 block text-[10px] font-bold uppercase tracking-[0.3em] text-white/70">Login ID</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#A88426]"><User className="h-4 w-4" /></span>
                <input
                  id="login-id"
                  type="text"
                  autoComplete="username"
                  placeholder="admin or staff"
                  className={inputClass}
                  value={portalId}
                  onChange={(e) => { setPortalId(e.target.value); setError('') }}
                  disabled={loading}
                  autoFocus
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-passcode" className="mb-2.5 block text-[10px] font-bold uppercase tracking-[0.3em] text-white/70">Security Passcode</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#A88426]"><Lock className="h-4 w-4" /></span>
                <input
                  id="login-passcode"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter passcode"
                  className={`${inputClass} ${error ? '!border-red-400/80 !shadow-[0_0_0_3px_rgba(248,113,113,0.18)]' : ''}`}
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError('') }}
                  disabled={loading}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-white/40 transition-colors hover:text-white cursor-pointer"
                  aria-label={showPassword ? 'Hide passcode' : 'Show passcode'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {error && <p className="mt-2 text-xs font-semibold text-red-400" role="alert">{error}</p>}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="group relative flex w-full items-center justify-center gap-3 overflow-hidden rounded-xl bg-gradient-to-b from-[#A88426] to-[#8A6A1E] py-4 text-[12px] font-bold uppercase tracking-[0.3em] text-white shadow-[0_18px_45px_-10px_#A88426] transition-all hover:brightness-110 active:scale-[0.98] cursor-pointer disabled:opacity-70"
            >
              <span className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/20 to-transparent transition-all duration-700 group-hover:left-[110%]" />
              {loading ? (
                <><span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin inline-block" /> Signing in</>
              ) : (
                <>Sign in <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></>
              )}
            </button>
          </form>
        </div>
      </div>

      <p className="relative z-10 mt-8 text-center text-[10px] font-bold uppercase tracking-[0.3em] text-white/35">{shopName} Terminal v1.0</p>

      {/* Install banner: login page only */}
      <InstallBanner shopName={shopName} logo={logoUrl} />
    </div>
  )
}
