import { LoginAccessSettings } from './LoginAccessSettings'
import { UpiSettingsCard } from './UpiSettingsCard'
import { CustomerRemindersCard } from './CustomerRemindersCard'
import { MetalTypesCard } from './MetalTypesCard'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { ALERT_KINDS, LEAD_LABELS, type AlertLead } from '../../lib/alertSettings'
import { Store, Phone, MapPin, Palette, Package, SlidersHorizontal, Lock, RefreshCw, Camera, Trash2, X, Check, AlertCircle, Save, Receipt, ShieldCheck, BellRing, TrendingUp } from 'lucide-react'
import { useSettingsStore, useAdminAuthStore, useProductStore, DEFAULT_POS_PERMISSIONS } from '../../store/store'
import { auditService } from '../../services/auditService'
import AuditLogView from './AuditLogView'
import { BRAND_ACCENT, BRAND_LOGO, BRAND_EN } from '../../lib/brand'
import { isSupabaseConfigured, supabase } from '../../lib/supabase'
import { ModalPortal } from '../ModalPortal'

const ACCENT_SWATCHES = [
  '#CA8A04', '#A16207', '#D4AF37', '#2E7D32', '#0F5132', '#DC2626', '#EA580C', '#B91C1C',
  '#7C3AED', '#4338CA', '#2563EB', '#0EA5E9', '#7C2D92', '#701A75',
  '#4C1D95', '#DB2777', '#BE185D', '#0D9488', '#0891B2',
  '#111111', '#374151',
]

export interface StoreSettingsViewProps {
  onAddProduct?: () => void
}

export default function StoreSettingsView({ onAddProduct }: StoreSettingsViewProps) {
  const { settings, loading, saving, fetchSettings, updateSettings, uploadLogo, clearLogo, changePassword } = useSettingsStore()
  const role = useAdminAuthStore(state => state.role)
  const products = useProductStore(state => state.products)
  const fetchProducts = useProductStore(state => state.fetchProducts)
  const [applyingThreshold, setApplyingThreshold] = useState(false)
  const [applyMsg, setApplyMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // Sets every product's own low-stock limit to the number in the box
  const applyThresholdToAll = async () => {
    const n = Math.max(0, Math.floor(Number(form.lowStockThreshold) || 0))
    if (!window.confirm(`Set the low stock alert to ${n} for all ${products.length} products?\n\nThis replaces any limit you set for an individual product.`)) return
    setApplyingThreshold(true)
    setApplyMsg(null)
    try {
      const { error } = await supabase.from('products').update({ low_stock_alert: n, updated_at: new Date().toISOString() }).not('id', 'is', null)
      if (error) throw error
      await fetchProducts(true)
      setApplyMsg({ type: 'ok', text: `All products now alert at ${n}.` })
    } catch (err) {
      setApplyMsg({ type: 'err', text: err instanceof Error ? err.message : 'Could not update the products' })
    } finally {
      setApplyingThreshold(false)
    }
  }

  const [form, setForm] = useState({
    name: '', ownerName: '', phone: '', shopContactNumber: '', email: '', address: '', instagramHandle: '',
    businessType: '', accentColor: BRAND_ACCENT,
    gstEnabled: false, defaultGstRate: 3, defaultGstMode: 'exclusive' as 'inclusive' | 'exclusive', lowStockThreshold: 5, expiryAlertDays: 30,
    gstin: '', stateName: '', stateCode: '', posPermissions: DEFAULT_POS_PERMISSIONS,
  })
  const [saveMsg, setSaveMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [logoUploading, setLogoUploading] = useState(false)
  const [logoRemoving, setLogoRemoving] = useState(false)
  const [logoErr, setLogoErr] = useState('')
  const logoInputRef = useRef<HTMLInputElement>(null)

  const [pwOpen, setPwOpen] = useState(false)
  const [pwNew, setPwNew] = useState('')
  const [pwConfirm, setPwConfirm] = useState('')
  const [pwErr, setPwErr] = useState('')
  const [pwSaving, setPwSaving] = useState(false)
  const [pwSuccess, setPwSuccess] = useState(false)

  useEffect(() => { void fetchSettings() }, [fetchSettings])

  const formFromSettings = (s: NonNullable<typeof settings>) => ({
    name: s.name,
    ownerName: s.ownerName,
    phone: s.phone,
    shopContactNumber: s.shopContactNumber,
    email: s.email,
    address: s.address,
    instagramHandle: s.instagramHandle,
    businessType: s.businessType,
    accentColor: s.accentColor || BRAND_ACCENT,
    gstEnabled: s.gstEnabled,
    defaultGstRate: s.defaultGstRate,
    defaultGstMode: s.defaultGstMode,
    lowStockThreshold: s.lowStockThreshold,
    expiryAlertDays: s.expiryAlertDays,
    gstin: s.gstin,
    stateName: s.stateName,
    stateCode: s.stateCode,
    posPermissions: s.posPermissions,
  })

  // Sync the editable form from freshly-fetched/updated settings. Done during
  // render (not in an effect) per React's "adjusting state when a prop
  // changes" pattern, so it doesn't trigger an extra cascading render pass.
  const [prevSettings, setPrevSettings] = useState(settings)
  if (settings !== prevSettings) {
    setPrevSettings(settings)
    if (settings) setForm(formFromSettings(settings))
  }

  const handleReset = () => {
    if (settings) setForm(formFromSettings(settings))
    setSaveMsg(null)
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    setSaveMsg(null)
    if (form.gstin.trim() && !/^[0-9]{2}[A-Z0-9]{13}$/i.test(form.gstin.trim())) {
      setSaveMsg({ type: 'err', text: 'GSTIN must be 15 characters, starting with the 2-digit state code.' })
      return
    }
    const before = settings
    const { error } = await updateSettings({ ...form, instagramHandle: form.instagramHandle.trim().replace(/^@+/, '') })
    if (before && JSON.stringify(before.posPermissions) !== JSON.stringify(form.posPermissions)) {
      void auditService.log({ action: 'settings_changed', entityType: 'staff_permissions', oldValue: before.posPermissions, newValue: form.posPermissions })
    }
    setSaveMsg(error ? { type: 'err', text: error } : { type: 'ok', text: 'Configuration saved.' })
    if (!error) setTimeout(() => setSaveMsg(null), 3000)
  }

  const handleLogoFile = async (file: File) => {
    setLogoErr('')
    if (file.size > 15_000_000) { setLogoErr('Image must be under 15 MB.'); return }
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'].includes(file.type)) {
      setLogoErr('Only JPEG, PNG, WebP, or SVG images are accepted.'); return
    }
    setLogoUploading(true)
    const { error } = await uploadLogo(file)
    setLogoUploading(false)
    if (error) setLogoErr(error)
  }

  const handleRemoveLogo = async () => {
    setLogoErr('')
    setLogoRemoving(true)
    const { error } = await clearLogo()
    setLogoRemoving(false)
    if (error) setLogoErr(error)
  }

  const openPasswordModal = () => {
    setPwNew(''); setPwConfirm(''); setPwErr(''); setPwSuccess(false); setPwOpen(true)
  }

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault()
    setPwErr('')
    if (pwNew.trim().length < 4) { setPwErr('Password must be at least 4 characters.'); return }
    if (pwNew !== pwConfirm) { setPwErr('Passwords do not match.'); return }
    if (!role) { setPwErr('No active role found.'); return }
    setPwSaving(true)
    const { error } = await changePassword(role, pwNew.trim())
    setPwSaving(false)
    if (error) { setPwErr(error); return }
    setPwSuccess(true)
    setTimeout(() => setPwOpen(false), 1500)
  }

  const logoSrc = settings?.logoUrl || BRAND_LOGO
  const hasCustomLogo = Boolean(settings?.logoUrl)

  const catalogueCategories = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of products) {
      if (p.isActive === false) continue
      const cat = (p.category || '').trim()
      if (!cat || cat.toLowerCase() === 'unregistered') continue
      map.set(cat, (map.get(cat) || 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [products])
  const catalogueItemCount = catalogueCategories.reduce((sum, [, count]) => sum + count, 0)

  const instagramHandleClean = form.instagramHandle.trim().replace(/^@+/, '')

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
        <div className="min-w-0 xl:shrink-0">
          <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Store Settings</h2>
          <p className="text-xs text-black/70 font-semibold mt-1">Shop profile used across invoices, receipts and the app header.</p>
        </div>
        <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-white px-4 py-2 text-[11px] font-black uppercase tracking-wider text-[#A88426] transition-colors hover:bg-[#A88426]/10 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Reset
          </button>
          <button
            type="submit" form="store-settings-form" disabled={saving}
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-[#A88426] px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:bg-[#8A6A1E] hover:border-[#8A6A1E] active:scale-95 disabled:opacity-50 cursor-pointer"
          >
            <Save size={14} /> {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>

      {saveMsg && (
        <span className={`inline-flex text-[12px] font-bold items-center gap-1.5 ${saveMsg.type === 'ok' ? 'text-[var(--accent)]' : 'text-red-600'}`}>
          {saveMsg.type === 'ok' ? <Check size={14} /> : <AlertCircle size={14} />} {saveMsg.text}
        </span>
      )}

      {loading && !settings ? (
        <div className="p-10 text-center text-xs font-bold text-[#000000]">Loading settings...</div>
      ) : (
        <form id="store-settings-form" onSubmit={handleSave} className="space-y-6">
          {/* Balanced two-column flow: each card goes into the shorter column, so neither side is left with a blank gap */}
          <div className="gap-6 lg:columns-2 [&>*]:mb-6 [&>*]:break-inside-avoid [&>*]:min-w-0">
              {/* Shop Profile */}
              <SectionCard icon={Store} title="Shop Profile" subtitle="Logo, owner and shop name">
                <div className="flex items-center gap-4 mb-5">
                  <div className="relative shrink-0">
                    <div className="w-16 h-16 rounded-xl overflow-hidden border border-black/10">
                      <img src={logoSrc} alt={BRAND_EN} className="w-full h-full object-cover" />
                    </div>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={e => { const f = e.target.files?.[0]; if (f) void handleLogoFile(f) }}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      disabled={logoUploading || !isSupabaseConfigured}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-black/10 rounded-lg text-[11px] font-black text-[#000000] hover:bg-black/[0.03] transition-colors disabled:opacity-60"
                    >
                      {logoUploading ? <RefreshCw size={12} className="animate-spin" /> : <Camera size={12} />} REPLACE LOGO
                    </button>
                    {hasCustomLogo && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveLogo()}
                        disabled={logoRemoving}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 border border-red-200 rounded-lg text-[11px] font-black text-red-600 hover:bg-red-100 transition-colors disabled:opacity-60"
                      >
                        <Trash2 size={12} /> REMOVE
                      </button>
                    )}
                    {logoErr && <p className="text-[11px] text-red-600">{logoErr}</p>}
                    {!isSupabaseConfigured && <p className="text-[11px] text-amber-700">Connect Supabase to enable logo uploads.</p>}
                  </div>
                </div>
                <div className="space-y-3.5">
                  <Field label="Full Name">
                    <input className={inputCls} value={form.ownerName} onChange={e => setForm(f => ({ ...f, ownerName: e.target.value }))} />
                  </Field>
                  <Field label="Shop Name">
                    <input className={inputCls} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                  </Field>
                  <Field label="Business Type">
                    <input className={inputCls} placeholder="e.g. General Store / Provisions" value={form.businessType} onChange={e => setForm(f => ({ ...f, businessType: e.target.value }))} />
                  </Field>
                </div>
              </SectionCard>
              {/* Shop Information */}
              <SectionCard icon={MapPin} title="Shop Information" subtitle="Address and social profile">
                <div className="space-y-3.5">
                  <Field label="Shop Address">
                    <textarea rows={3} className={`${inputCls} resize-none`} value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} />
                  </Field>
                  <Field label="Instagram ID">
                    <div className={`${inputCls} flex items-center gap-1`}>
                      <span className="text-[#9CA3AF]">@</span>
                      <input
                        className="flex-1 bg-transparent outline-none"
                        value={instagramHandleClean}
                        onChange={e => setForm(f => ({ ...f, instagramHandle: e.target.value.replace(/^@+/, '') }))}
                      />
                    </div>
                    {instagramHandleClean && (
                      <a
                        href={`https://www.instagram.com/${instagramHandleClean}/`}
                        target="_blank" rel="noopener noreferrer"
                        className="mt-1.5 inline-block text-[11px] font-bold text-[var(--accent)] hover:underline break-all"
                      >
                        https://www.instagram.com/{instagramHandleClean}/
                      </a>
                    )}
                  </Field>
                </div>
              </SectionCard>
              {/* GST details printed on invoices */}
              <SectionCard icon={Receipt} title="Invoice GST Details" subtitle="Printed on every invoice">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <Field label="GSTIN">
                      <input className={inputCls} value={form.gstin} maxLength={15} placeholder="e.g. 33ABCDE1234F1Z5"
                        onChange={e => setForm(f => ({ ...f, gstin: e.target.value.toUpperCase() }))} />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="State">
                      <input className={inputCls} value={form.stateName} placeholder="e.g. Tamil Nadu"
                        onChange={e => setForm(f => ({ ...f, stateName: e.target.value }))} />
                    </Field>
                  </div>
                  <Field label="State Code">
                    <input className={inputCls} value={form.stateCode} maxLength={2} placeholder="e.g. 33"
                      onChange={e => setForm(f => ({ ...f, stateCode: e.target.value.replace(/\D/g, '') }))} />
                  </Field>
                </div>
              </SectionCard>
              {/* Billing & Inventory Thresholds */}
              <SectionCard icon={SlidersHorizontal} title="Billing & Inventory Thresholds" subtitle="Low-stock alerts and GST billing">
                <div className="flex flex-col gap-4">
                  <div className="flex-1">
                    <Field label="Default Low Stock Threshold">
                      <NumberInput
                        min={0} className={inputCls}
                        value={form.lowStockThreshold}
                        onCommit={n => setForm(f => ({ ...f, lowStockThreshold: n }))}
                      />
                    </Field>
                    <p className="text-[11px] text-[#000000] mt-1.5">Starting value for new products. Each product can have its own limit in Add / Edit Products, and that one is used for its alerts.</p>
                    <button
                      type="button"
                      onClick={() => void applyThresholdToAll()}
                      disabled={applyingThreshold || !isSupabaseConfigured || products.length === 0}
                      className="mt-2 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-[11px] font-bold text-[#000000] hover:bg-black/[0.03] disabled:opacity-50 cursor-pointer disabled:cursor-default"
                    >
                      {applyingThreshold ? 'Applying…' : `Apply ${form.lowStockThreshold} to all products`}
                    </button>
                    {applyMsg && (
                      <p className={`mt-1 text-[11px] font-semibold ${applyMsg.type === 'ok' ? 'text-emerald-700' : 'text-red-600'}`}>{applyMsg.text}</p>
                    )}
                  </div>
                  <label className="flex items-start gap-2.5 sm:mt-6 cursor-pointer">
                    <input
                      type="checkbox" checked={form.gstEnabled}
                      onChange={e => setForm(f => ({ ...f, gstEnabled: e.target.checked }))}
                      className="mt-0.5 w-4 h-4 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="block text-xs font-bold text-[#000000]">Enable GST Billing in POS</span>
                      <span className="block text-[11px] text-[#000000]">When enabled, GST line items are computed on invoices.</span>
                    </span>
                  </label>
                  <div className="sm:col-span-2">
                    <label className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">Default GST (products without their own rate)</label>
                    <div className="flex flex-wrap items-center gap-2">
                      <select value={String(form.defaultGstRate)} onChange={(e) => setForm((f) => ({ ...f, defaultGstRate: Number(e.target.value) || 0 }))}
                        className="h-10 w-32 rounded-xl border border-black/10 bg-white px-3 text-xs font-semibold text-black outline-none focus:border-[#D4AF37] cursor-pointer">
                        {[0, 3, 5, 12, 18, 28].map((r) => <option key={r} value={String(r)}>{r === 0 ? 'No GST' : `${r}%`}</option>)}
                      </select>
                      <div className="flex items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
                        {([['exclusive', 'GST added on top'], ['inclusive', 'Price includes GST']] as const).map(([m, l]) => (
                          <button key={m} type="button" onClick={() => setForm((f) => ({ ...f, defaultGstMode: m }))}
                            className={`rounded-lg px-3 py-1.5 text-xs whitespace-nowrap transition-all cursor-pointer ${form.defaultGstMode === m ? 'bg-white font-black text-[#111111] shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>{l}</button>
                        ))}
                      </div>
                    </div>
                    <p className="mt-1 text-[11px] text-black/60">Each product can have its own rate (Inventory → edit item), and each bill line can be changed on the bill.</p>
                  </div>
                </div>
              </SectionCard>
              {/* Product Catalogue */}
              <SectionCard icon={Package} title="Product Catalogue" subtitle="Uses the existing product & category system — nothing is duplicated">
                <div className="flex flex-wrap items-center gap-3 mb-4">
                  <button
                    type="button"
                    onClick={onAddProduct}
                    className="flex items-center gap-1.5 px-4 py-2 bg-[var(--accent)] hover:bg-[var(--accent-dark)] text-white rounded-xl text-xs font-black transition-colors"
                  >
                    + ADD PRODUCT TO CATALOGUE
                  </button>
                  <span className="text-xs font-semibold text-[#000000]">{catalogueItemCount} items in the catalogue</span>
                </div>
                {catalogueCategories.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {catalogueCategories.map(([name, count]) => (
                      <span key={name} className="px-3 py-1.5 rounded-full bg-white border border-black/10 text-[11px] font-bold text-[#000000]">
                        {name} · {count}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#9CA3AF]">No products yet — add your first product from the Inventory screen.</p>
                )}
                <p className="mt-3 text-[11px] text-[#9CA3AF]">
                  Product name, category, image, price and stock are managed on the existing inventory screen.
                </p>
              </SectionCard>
              <SectionCard icon={TrendingUp} title="Net Profit Calculation" subtitle="Money going out, taken off the amount received">
              <div className="space-y-3">
                  <p className="text-[11px] text-[#000000]/70">Each one that is on is taken off the amount received (Net Earnings on the Analytics dashboard).</p>
                  {([
                    ['netProfitIncludeExpenses', 'Subtract expenses', 'Expense Tracker entries in the period.'],
                    ['netProfitIncludePurchases', 'Subtract supplier purchases', 'What you bought from suppliers in the period (Purchases).'],
                    ['netProfitIncludeCounterOldGold', 'Subtract old gold bought at the counter', 'Old gold bought at the Sales Desk — paid out or given as store credit.'],
                    ['netProfitIncludeOldGold', 'Subtract old gold taken on bills', 'Old gold the customer gave as part-payment on a bill.'],
                    ['netProfitIncludeRefunds', 'Subtract refunds', 'Money given back on approved returns (refund type).'],
                    ['netProfitIncludeCancelledAdvances', 'Subtract cancelled advances', 'Customer advances cancelled and refunded at the Sales Desk.'],
                    ['netProfitIncludeChange', 'Subtract change returned', 'Change given back on cash bills. Usually off: the amount received is already the bill amount, not the cash handed over.'],
                  ] as const).map(([key, label, hint]) => (
                    <div key={key} className="flex items-start justify-between gap-4">
                      <span>
                        <span className="block text-xs font-bold text-[#000000]">{label}</span>
                        <span className="block text-[11px] text-[#000000]">{hint}</span>
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={form.posPermissions[key]}
                        aria-label={label}
                        onClick={() => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, [key]: !f.posPermissions[key] } }))}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${form.posPermissions[key] ? 'bg-[var(--accent)]' : 'bg-black/20'}`}
                      >
                        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${form.posPermissions[key] ? 'translate-x-5' : 'translate-x-0.5'}`} />
                      </button>
                    </div>
                  ))}
                </div>
              </SectionCard>
              {/* Contact Details */}
              <SectionCard icon={Phone} title="Contact Details" subtitle="Shop contact only — customer details are unaffected">
                <div className="space-y-3.5">
                  <Field label="Phone Number">
                    <input className={inputCls} value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
                  </Field>
                  <Field label="Shop Contact Number">
                    <input className={inputCls} value={form.shopContactNumber} onChange={e => setForm(f => ({ ...f, shopContactNumber: e.target.value }))} />
                  </Field>
                  <Field label="Email ID">
                    <input type="email" className={inputCls} value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                  </Field>
                </div>
              </SectionCard>
              {/* Appearance */}
              <SectionCard icon={Palette} title="Appearance" subtitle="Preferred colour theme — selected card colour + white stays the app theme">
                <div className="grid grid-cols-6 sm:grid-cols-8 gap-2 mb-4">
                  {ACCENT_SWATCHES.map(hex => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setForm(f => ({ ...f, accentColor: hex }))}
                      className={`w-full aspect-square rounded-lg border-2 transition-transform hover:scale-105 ${form.accentColor.toLowerCase() === hex.toLowerCase() ? 'border-[#111111] ring-2 ring-offset-1 ring-[#111111]' : 'border-transparent'}`}
                      style={{ backgroundColor: hex }}
                      aria-label={hex}
                      title={hex}
                    />
                  ))}
                </div>
                <Field label="Custom Colour">
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={/^#[0-9A-Fa-f]{6}$/.test(form.accentColor) ? form.accentColor : BRAND_ACCENT}
                      onChange={e => setForm(f => ({ ...f, accentColor: e.target.value }))}
                      className="w-11 h-11 shrink-0 rounded-xl border border-black/10 cursor-pointer bg-white p-1"
                    />
                    <input
                      className={`${inputCls} flex-1 uppercase`}
                      value={form.accentColor}
                      onChange={e => setForm(f => ({ ...f, accentColor: e.target.value }))}
                      placeholder="#CA8A04"
                    />
                  </div>
                </Field>
                <div className="mt-4 rounded-xl p-4 text-white" style={{ backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(form.accentColor) ? form.accentColor : BRAND_ACCENT }}>
                  <p className="text-[10px] font-bold uppercase tracking-wider opacity-80">Card Preview</p>
                  <p className="text-xs font-bold mt-0.5">Selected colour + white stays the app theme.</p>
                </div>
                <p className="mt-3 text-[11px] text-[#9CA3AF]">
                  White backgrounds, layout and components are unchanged — only the accent colour follows this setting.
                </p>
              </SectionCard>
              {/* Shop-added metals for the Metal Type list */}
              <MetalTypesCard />
              {/* What staff may do at the counter */}
              <SectionCard icon={ShieldCheck} title="Staff Permissions" subtitle="Limits for staff logins (admin is not limited)">
                <div className="space-y-4">
                  <div>
                    <Field label="Maximum staff discount (% of bill)">
                      <NumberInput
                        min={0} className={inputCls}
                        value={form.posPermissions.staffMaxDiscountPercent}
                        onCommit={n => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, staffMaxDiscountPercent: Math.min(100, n) } }))}
                      />
                    </Field>
                    <p className="text-[11px] text-[#000000] mt-1.5">Staff cannot give a manual discount above this. A larger discount needs the admin login. 0 = no manual discounts by staff.</p>
                  </div>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox" checked={form.posPermissions.staffCanCustomiseSchemes}
                      onChange={e => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, staffCanCustomiseSchemes: e.target.checked } }))}
                      className="mt-0.5 w-4 h-4 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="block text-xs font-bold text-[#000000]">Staff may change scheme terms</span>
                      <span className="block text-[11px] text-[#000000]">Off: staff enrol customers only on the scheme types set up by admin, with their fixed terms.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox" checked={form.posPermissions.staffCanOverrideStonePrice}
                      onChange={e => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, staffCanOverrideStonePrice: e.target.checked } }))}
                      className="mt-0.5 w-4 h-4 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="block text-xs font-bold text-[#000000]">Staff may change stone price-list rates</span>
                      <span className="block text-[11px] text-[#000000]">Off: only the admin can replace a diamond / gemstone / pearl list rate with a negotiated price. Every change needs a reason and is logged.</span>
                    </span>
                  </label>
                  <div>
                    <Field label="Cash limit per bill / advance (₹)">
                      <NumberInput
                        min={1} className={inputCls}
                        value={form.posPermissions.cashLimit}
                        onCommit={n => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, cashLimit: n > 0 ? n : 199500 } }))}
                      />
                    </Field>
                    <p className="text-[11px] text-[#000000] mt-1.5">Cash above this is refused (Income Tax s.269ST does not allow ₹2,00,000 or more in cash). The rest must be UPI, card, bank or cheque.</p>
                  </div>
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox" checked={form.posPermissions.allowCashAboveLimit}
                      onChange={e => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, allowCashAboveLimit: e.target.checked } }))}
                      className="mt-0.5 w-4 h-4 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="block text-xs font-bold text-[#000000]">Admin may accept cash above the limit</span>
                      <span className="block text-[11px] text-[#000000]">On: the admin login can take more cash after confirming. Staff can never go above the limit.</span>
                    </span>
                  </label>
                  <p className="text-[11px] text-[#000000]">Staff never change metal rates, Schema rules, invoices, completed payments, stock quantities or settings.</p>
                </div>
              </SectionCard>
              <SectionCard icon={BellRing} title="Alerts & Reminders" subtitle="Pop-ups and alarms for things that are due">
              <div className="space-y-3">
                  {([
                    ['notifications', 'Notifications', 'On: a pop-up (and a phone / desktop notification) when something is due. Off: no alerts at all.'],
                    ['sound', 'Alert sound', 'On: an alarm sounds with the pop-up until you press Done. Off: pop-up only.'],
                  ] as const).map(([key, label, hint]) => {
                    const on = form.posPermissions.alerts[key]
                    const disabled = key === 'sound' && !form.posPermissions.alerts.notifications
                    return (
                      <div key={key} className={`flex items-start justify-between gap-4 ${disabled ? 'opacity-50' : ''}`}>
                        <span>
                          <span className="block text-xs font-bold text-[#000000]">{label}</span>
                          <span className="block text-[11px] text-[#000000]">{hint}</span>
                        </span>
                        <button
                          type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
                          onClick={() => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, alerts: { ...f.posPermissions.alerts, [key]: !f.posPermissions.alerts[key] } } }))}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${on ? 'bg-[var(--accent)]' : 'bg-black/20'}`}
                        >
                          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
                        </button>
                      </div>
                    )
                  })}
                  <div className={`rounded-xl border border-black/10 divide-y divide-black/5 ${form.posPermissions.alerts.notifications ? '' : 'opacity-50 pointer-events-none'}`}>
                    {ALERT_KINDS.map(([kind, label, hint]) => (
                      <div key={kind} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <span className="min-w-0">
                          <span className="block text-xs font-bold text-[#000000]">{label}</span>
                          <span className="block text-[10px] text-[#000000]/60">{hint}</span>
                        </span>
                        <select
                          value={form.posPermissions.alerts.leads[kind]}
                          onChange={e => setForm(f => ({ ...f, posPermissions: { ...f.posPermissions, alerts: { ...f.posPermissions.alerts, leads: { ...f.posPermissions.alerts.leads, [kind]: e.target.value as AlertLead } } } }))}
                          className="shrink-0 rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-xs font-bold text-[#000000] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                        >
                          {kind === 'stock'
                            ? (['day', 'off'] as AlertLead[]).map(l => <option key={l} value={l}>{l === 'day' ? 'On' : 'Off'}</option>)
                            : (['day', 'week', 'month', 'off'] as AlertLead[]).map(l => <option key={l} value={l}>{LEAD_LABELS[l]}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              </SectionCard>
              {role === 'admin' && <UpiSettingsCard />}
              {role === 'admin' && <CustomerRemindersCard />}
          </div>

          {/* Login passcodes + staff access (admin); other logins just change their own password */}
          {role === 'admin' ? <LoginAccessSettings /> : (
          <div className="bg-white rounded-xl border border-black/10 p-4 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Lock size={16} className="text-[var(--accent)] shrink-0" />
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-[var(--accent)]">Account Security</p>
                <p className="text-xs text-[#000000]">Update your {role || 'portal'} login password.</p>
              </div>
            </div>
            <button
              type="button" onClick={openPasswordModal}
              className="px-5 py-2.5 bg-[var(--accent)] hover:bg-[var(--accent-dark)] text-white rounded-xl text-xs font-bold shadow-sm transition-colors shrink-0"
            >
              Change Password
            </button>
          </div>
          )}
        </form>
      )}

      {role === 'admin' && <AuditLogView />}

      {pwOpen && (
        <ModalPortal><div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => setPwOpen(false)}>
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between p-4 mb-modal-head">
              <h3 className="text-sm font-black text-[#000000]">Change Password</h3>
              <button type="button" onClick={() => setPwOpen(false)} className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/[0.03] text-[#000000]">
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="p-4 space-y-4">
              {pwSuccess ? (
                <p className="text-xs font-bold text-[var(--accent)] flex items-center gap-2"><Check size={16} /> Password updated.</p>
              ) : (
                <>
                  <Field label="New Password">
                    <input type="password" className={inputCls} value={pwNew} onChange={e => setPwNew(e.target.value)} autoFocus />
                  </Field>
                  <Field label="Confirm New Password">
                    <input type="password" className={inputCls} value={pwConfirm} onChange={e => setPwConfirm(e.target.value)} />
                  </Field>
                  {pwErr && <p className="text-xs text-red-600">{pwErr}</p>}
                  <button
                    type="submit" disabled={pwSaving}
                    className="w-full py-3 bg-[var(--accent)] hover:bg-[var(--accent-dark)] text-white rounded-xl text-xs font-bold shadow-sm transition-colors disabled:opacity-60"
                  >
                    {pwSaving ? 'Saving...' : 'Update Password'}
                  </button>
                </>
              )}
            </form>
          </div>
        </div></ModalPortal>
      )}
    </div>
  )
}

const inputCls = 'w-full rounded-xl border border-black/10 bg-white px-3 py-2.5 text-xs font-semibold text-black outline-none transition-colors focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/25'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black">{label}</label>
      {children}
    </div>
  )
}

function SectionCard({ icon: Icon, title, subtitle, children }: { icon: typeof Store; title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-black/10 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0 text-shop"><Icon size={18} /></span>
        <div className="min-w-0">
          <h3 className="text-base font-black text-black">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[11px] font-medium text-black/60">{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  )
}

/**
 * Whole-number box that can be cleared while typing. The number is selected on
 * focus so the first key replaces it; an empty or invalid entry goes back to the
 * last good value when the box is left.
 */
function NumberInput({ value, min, className, onCommit }: {
  value: number
  min: number
  className?: string
  onCommit: (n: number) => void
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => { setText(String(value)) }, [value])
  return (
    <input
      type="number" inputMode="numeric" min={min} step={1} className={className}
      value={text}
      onFocus={e => e.target.select()}
      onChange={e => {
        const v = e.target.value
        setText(v)
        const n = Math.floor(Number(v))
        if (v.trim() !== '' && Number.isFinite(n) && n >= min) onCommit(n)
      }}
      onBlur={() => {
        const n = Math.floor(Number(text))
        if (text.trim() === '' || !Number.isFinite(n) || n < min) setText(String(value))
      }}
    />
  )
}
