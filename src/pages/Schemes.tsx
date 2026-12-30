import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { filterInput, periodRange, type PeriodPreset } from '../components/filters/filterStyles'
import { PeriodBar } from '../components/filters/PageFilters'
import {
  AlertTriangle, CalendarDays, CheckCircle2, Clock3, Download, Edit2, Gem, MessageCircle, PiggyBank, Trash2,
  Plus, Printer, RefreshCw, Search, Settings, Trophy, Wallet, X,
  FileSpreadsheet, ReceiptText,
} from 'lucide-react'
import { getErrorMessage } from '../lib/errorMessage'
import { formatCurrency } from '../lib/retail'
import { csvDate, csvPhone, downloadCsv } from '../lib/csv'
import { normalizePhone, toWhatsAppUrl } from '../lib/phone'
import { ModalPortal } from '../components/ModalPortal'
import { useAdminAuthStore, useSettingsStore } from '../store/store'
import { auditService } from '../services/auditService'
import { customerService, type CustomerRecord } from '../services/customerService'
import { schemeService, type SchemeInstallment, type SchemeRedemption, type SchemeVoucher } from '../services/schemeService'
import { buildSchemeInstallmentWhatsAppMessage } from '../lib/whatsappMessage'
import { useMetalRateStore } from '../store/metalRateStore'
import { paymentMethodLabel, printSchemeReceipt, totalsAfterInstallment, type ReceiptTotals } from '../lib/schemeReceipt'
import { PaymentModePicker } from '../components/PaymentModePicker'
import { SchemeDashboard } from '../components/schemes/SchemeDashboard'
import { DocumentPreviewModal } from '../components/invoice/InvoiceParts'
import { SchemeReceiptSheet } from '../components/invoice/SchemeReceiptSheet'
import { useNavigate } from 'react-router-dom'
import { EyeIcon, WhatsAppIcon, actionBtn } from '../components/ActionIcons'
import { RowActions } from '../components/RowActions'
import { PAYMENT_MODES, splitError, splitSummary, type PaymentMode, type SplitAmounts } from '../lib/paymentModes'
import { printDepositCertificate } from '../lib/schemeCertificate'
import {
  BENEFIT_TYPE_LABELS,
  FREQUENCY_LABELS,
  FREQUENCY_PERIOD,
  GOLD_PURITIES,
  rateKey,
  SCHEME_FREQUENCIES,
  SCHEME_STATUS_LABELS,
  INSTALLMENT_STATUS_LABELS,
  installmentDisplayStatus,
  installmentDueBreakdown,
  defaultMaturityDate,
  monthsBetween,
  deriveSchemeStatus,
  describeSchemeBenefit,
  addMonthsIso,
  gramRedemptionAllowed,
  schemeGramsLeft,
  installmentsDueCount,
  localIsoDate,
  normalizeSchemeRules,
  schemeBalance,
  schemeRemaining,
  schemeTarget,
  validateSchemeInput,
  type BenefitUnit,
  type JewelleryScheme,
  type SchemeBenefitType,
  type SchemeFrequency,
  type SchemeRules,
  type SchemeType,
  type SchemeStatus,
} from '../lib/jewellery'

function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-[9px] font-black uppercase tracking-wider text-black/70">{label}</span>{children}</label> }
const inputClass = 'w-full h-10 bg-white border border-black/10 focus:border-[#D4AF37] focus:ring-2 focus:ring-[#D4AF37]/15 rounded-xl px-3 text-black text-sm font-semibold focus:outline-none transition-colors placeholder:text-black/40 placeholder:font-normal disabled:bg-black/[0.03]'

const textareaClass = inputClass.replace('h-10 ', '') + ' py-2'
const STATUS_STYLES: Record<SchemeStatus, string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  payment_due: 'bg-red-50 text-red-700 border-red-200',
  completed: 'bg-blue-50 text-blue-700 border-blue-200',
  matured: 'bg-amber-50 text-amber-800 border-amber-200',
  redeemed: 'bg-gray-100 text-gray-700 border-black/10',
  cancelled: 'bg-gray-50 text-gray-400 border-black/10',
}

const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}


type CreateForm = {
  /** Scheme type the terms come from ('' = custom terms, admin only) */
  typeId: string
  frequency: SchemeFrequency
  phone: string
  customerName: string
  schemeName: string
  monthlyAmount: string
  totalInstallments: string
  durationMonths: string
  durationTouched: boolean
  startDate: string
  maturityDate: string
  maturityTouched: boolean
  benefitType: SchemeBenefitType
  makingBenefitValue: string
  makingBenefitUnit: BenefitUnit
  wastageBenefitValue: string
  wastageBenefitUnit: BenefitUnit
  notes: string
}

/** "₹5,000 / month", "₹100 / day", "₹50,000 one-time deposit". */
const installmentLabel = (s: Pick<JewelleryScheme, 'frequency' | 'monthlyAmount'>) =>
  s.frequency === 'one_time' ? `${formatCurrency(s.monthlyAmount)} one-time` : `${formatCurrency(s.monthlyAmount)} / ${FREQUENCY_PERIOD[s.frequency]}`

/** Default number of installments when a plan is picked. */
const DEFAULT_INSTALLMENTS: Record<SchemeFrequency, number> = { monthly: 11, weekly: 52, daily: 365, one_time: 1 }

const redemptionLabel = (s: JewelleryScheme) => {
  if (s.status === 'redeemed') return 'Redeemed'
  if (s.amountRedeemed > 0) return `Partly redeemed (${formatCurrency(s.amountRedeemed)})`
  if (s.benefitUsed) return 'Benefit used'
  return 'Not redeemed'
}

export default function Schemes() {
  const role = useAdminAuthStore((s) => s.role)
  const adminId = useAdminAuthStore((s) => s.adminId)
  const isAdmin = role === 'admin'
  const staffCanCustomise = useSettingsStore((st) => st.settings?.posPermissions.staffCanCustomiseSchemes) ?? false
  /** Staff without the permission enrol customers only on admin-defined scheme types, with fixed terms. */
  const termsLocked = !isAdmin && !staffCanCustomise
  const staffName = `${isAdmin ? 'Admin' : 'Staff'}${adminId ? ` (${adminId})` : ''}`
  const today = localIsoDate()

  const [schemes, setSchemes] = useState<JewelleryScheme[]>([])
  const [rules, setRules] = useState<SchemeRules>(() => normalizeSchemeRules(null))
  const [customers, setCustomers] = useState<CustomerRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [view, setView] = useState<'dashboard' | 'schemes' | 'payments'>('dashboard')
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<SchemeStatus | 'all'>('all')
  const [saving, setSaving] = useState(false)
  const [modalError, setModalError] = useState('')

  // Create
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState<CreateForm | null>(null)

  // Collect installment
  const [collectScheme, setCollectScheme] = useState<JewelleryScheme | null>(null)
  const [collectInstallments, setCollectInstallments] = useState<SchemeInstallment[]>([])
  const [collectNotes, setCollectNotes] = useState('')
  // Gold the payment buys: the scheme's purity (chosen on the first payment) at today's rate unless overridden.
  const [collectPurity, setCollectPurity] = useState('22K')
  const [collectRate, setCollectRate] = useState('')
  const rates = useMetalRateStore((s) => s.rates)
  const [receipt, setReceipt] = useState<{ scheme: JewelleryScheme; installment: SchemeInstallment; installments?: SchemeInstallment[] } | null>(null)
  const [collectCount, setCollectCount] = useState(1)
  const [collectAmountText, setCollectAmountText] = useState('')
  const [collectMode, setCollectMode] = useState<PaymentMode>('cash')
  const [collectSplit, setCollectSplit] = useState<SplitAmounts>({})

  // Details
  const [detail, setDetail] = useState<JewelleryScheme | null>(null)
  /** Installments in the details pop-up: which ones to list and how many (keeps the list short). */
  const [instFilter, setInstFilter] = useState<'pending' | 'paid' | 'all'>('pending')
  const [instShown, setInstShown] = useState(8)
  const [detailInstallments, setDetailInstallments] = useState<SchemeInstallment[]>([])
  const [detailRedemptions, setDetailRedemptions] = useState<SchemeRedemption[]>([])
  const [detailAction, setDetailAction] = useState<'cancel' | 'transfer' | 'close' | null>(null)
  const [detailVoucher, setDetailVoucher] = useState<SchemeVoucher | null>(null)
  // Early closure / redemption terms (admin). 'auto' = by the rule.
  const [closeForm, setCloseForm] = useState({ reason: '', allowGrams: 'auto', keepBenefit: 'auto' })
  const [termsForm, setTermsForm] = useState({ allowGrams: 'auto', keepBenefit: 'yes' })
  const [giftDetails, setGiftDetails] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [resumeReason, setResumeReason] = useState('')
  const [resumeReschedule, setResumeReschedule] = useState(true)
  const [transferForm, setTransferForm] = useState({ phone: '', name: '' })

  // Rules
  const [rulesOpen, setRulesOpen] = useState(false)
  const [rulesForm, setRulesForm] = useState<SchemeRules>(rules)

  // Payment history
  const [payments, setPayments] = useState<SchemeInstallment[]>([])
  const [paymentsLoading, setPaymentsLoading] = useState(false)
  const [paymentsFrom, setPaymentsFrom] = useState('')
  const [paymentsTo, setPaymentsTo] = useState('')
  const [paymentsPeriod, setPaymentsPeriod] = useState<PeriodPreset>('all')
  const paymentsRange = periodRange(paymentsPeriod, paymentsFrom, paymentsTo)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [list, loadedRules] = await Promise.all([schemeService.list(), schemeService.fetchRules()])
      setSchemes(list)
      setRules(loadedRules)
      setError('')
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load schemes'))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadPayments = useCallback(async () => {
    setPaymentsLoading(true)
    try {
      setPayments(await schemeService.fetchPayments({ from: paymentsRange.from, to: paymentsRange.to }))
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load payment history'))
    } finally {
      setPaymentsLoading(false)
    }
  }, [paymentsRange.from, paymentsRange.to])

  useEffect(() => { void load() }, [load])
  useEffect(() => { if (view === 'payments') void loadPayments() }, [view, loadPayments])
  useEffect(() => { customerService.fetchAll().then(setCustomers).catch(() => undefined) }, [])

  const schemesById = useMemo(() => new Map(schemes.map((s) => [s.id, s])), [schemes])

  const stats = useMemo(() => {
    let active = 0, completed = 0, matured = 0, redeemed = 0, dueToday = 0, overdue = 0, pending = 0, collected = 0
    for (const s of schemes) {
      const status = deriveSchemeStatus(s, today)
      if (status === 'active' || status === 'payment_due') active++
      if (status === 'completed') completed++
      if (status === 'matured') matured++
      if (status === 'redeemed') redeemed++
      if (s.status !== 'cancelled') collected += s.totalPaid
      const due = installmentDueBreakdown(s, today)
      dueToday += due.dueToday
      overdue += due.overdue
      pending += installmentsDueCount(s, today) * s.monthlyAmount
    }
    return { active, completed, matured, redeemed, dueToday, overdue, pending, collected }
  }, [schemes, today])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return schemes.filter((s) => {
      if (statusFilter !== 'all' && deriveSchemeStatus(s, today) !== statusFilter) return false
      if (!q) return true
      return s.schemeNumber.toLowerCase().includes(q) || s.customerName.toLowerCase().includes(q)
        || s.phone.includes(q) || s.schemeName.toLowerCase().includes(q)
    })
  }, [schemes, search, statusFilter, today])

  const replaceScheme = (updated: JewelleryScheme) => {
    setSchemes((rows) => rows.map((row) => (row.id === updated.id ? updated : row)))
    setDetail((d) => (d && d.id === updated.id ? updated : d))
  }

  // ── Create ──────────────────────────────────────────────────────────────
  const activeTypes = rules.types.filter((t) => t.active)

  /** Form values for a scheme type (its terms are copied onto the customer's scheme). */
  const formFromType = (t: SchemeType, base: CreateForm): CreateForm => ({
    ...base,
    typeId: t.id, frequency: t.frequency, schemeName: t.name, monthlyAmount: String(t.amount),
    totalInstallments: String(t.installments), durationMonths: String(t.durationMonths), durationTouched: true, maturityTouched: false,
    maturityDate: defaultMaturityDate(base.startDate, t.frequency, t.installments, t.durationMonths),
    benefitType: t.benefitType, makingBenefitValue: String(t.makingBenefitValue), makingBenefitUnit: t.makingBenefitUnit,
    wastageBenefitValue: String(t.wastageBenefitValue), wastageBenefitUnit: t.wastageBenefitUnit,
  })

  const openCreate = () => {
    if (termsLocked && !activeTypes.length) {
      setError('No scheme types are set up yet. Ask the admin to add one (Schema → Rules → Scheme Types).')
      return
    }
    const installments = Math.min(Math.max(DEFAULT_INSTALLMENTS.monthly, rules.minInstallments), rules.maxInstallments)
    const blank: CreateForm = {
      typeId: '',
      frequency: 'monthly',
      phone: '', customerName: '', schemeName: 'Gold Savings Scheme', monthlyAmount: '',
      totalInstallments: String(installments), durationMonths: String(installments), durationTouched: false,
      startDate: today, maturityDate: defaultMaturityDate(today, 'monthly', installments, installments), maturityTouched: false,
      benefitType: rules.defaultBenefitType,
      makingBenefitValue: String(rules.defaultMakingBenefitValue), makingBenefitUnit: rules.defaultMakingBenefitUnit,
      wastageBenefitValue: String(rules.defaultWastageBenefitValue), wastageBenefitUnit: rules.defaultWastageBenefitUnit,
      notes: '',
    }
    setForm(activeTypes.length ? formFromType(activeTypes[0], blank) : blank)
    setModalError('')
    setCreateOpen(true)
  }

  const pickType = (typeId: string) => {
    setForm((f) => {
      if (!f) return f
      const t = activeTypes.find((x) => x.id === typeId)
      return t ? formFromType(t, f) : { ...f, typeId: '' }
    })
  }

  const updateForm = (patch: Partial<CreateForm>) => {
    setForm((f) => {
      if (!f) return f
      const next = { ...f, ...patch }
      if (patch.frequency && patch.frequency !== f.frequency) {
        // Sensible defaults for the newly picked plan
        const inst = DEFAULT_INSTALLMENTS[patch.frequency]
        next.totalInstallments = String(inst)
        next.durationMonths = String(patch.frequency === 'one_time' ? 12 : inst)
        next.durationTouched = false
        next.schemeName = patch.frequency === 'one_time' ? 'One-time Deposit Scheme' : `${FREQUENCY_LABELS[patch.frequency]} Scheme`
      }
      if ('totalInstallments' in patch && !next.durationTouched && next.frequency === 'monthly') next.durationMonths = patch.totalInstallments || ''
      if (!next.maturityTouched && ('frequency' in patch || 'totalInstallments' in patch || 'durationMonths' in patch || 'startDate' in patch)) {
        const months = Number(next.durationMonths) || 0
        const inst = Number(next.totalInstallments) || 0
        if (/^\d{4}-\d{2}-\d{2}$/.test(next.startDate) && (months > 0 || inst > 0)) {
          next.maturityDate = defaultMaturityDate(next.startDate, next.frequency, inst, months)
        }
      }
      return next
    })
  }

  const lookupCustomer = async () => {
    if (!form) return
    const phone = normalizePhone(form.phone)
    if (!phone) return
    const found = customers.find((c) => c.phone === phone) || await customerService.findByPhone(phone)
    setForm((f) => (f ? { ...f, phone, customerName: f.customerName.trim() || found?.name || f.customerName } : f))
  }

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault()
    if (!form) return
    const phone = normalizePhone(form.phone)
    if (!phone) { setModalError('Enter a valid Indian mobile number for the customer.'); return }
    if (termsLocked && !activeTypes.some((t) => t.id === form.typeId)) { setModalError('Choose a scheme type.'); return }
    const totalInstallments = form.frequency === 'one_time' ? 1 : Number(form.totalInstallments)
    const input = {
      frequency: form.frequency,
      customerName: form.customerName,
      phone,
      schemeName: form.schemeName,
      monthlyAmount: Number(form.monthlyAmount),
      totalInstallments,
      // Daily / weekly plans: duration is simply the months from start to maturity.
      durationMonths: form.frequency === 'daily' || form.frequency === 'weekly'
        ? monthsBetween(form.startDate, form.maturityDate)
        : Number(form.durationMonths),
      startDate: form.startDate,
      maturityDate: form.maturityDate,
      benefitType: form.benefitType,
      makingBenefitValue: Number(form.makingBenefitValue) || 0,
      makingBenefitUnit: form.makingBenefitUnit,
      wastageBenefitValue: Number(form.wastageBenefitValue) || 0,
      wastageBenefitUnit: form.wastageBenefitUnit,
    }
    // Admin-defined scheme types are not held to the general amount / installment limits.
    const invalid = validateSchemeInput(input, form.typeId ? { ...rules, minMonthlyAmount: 0, maxMonthlyAmount: 0, minInstallments: 1, maxInstallments: 1000 } : rules)
    if (invalid) { setModalError(invalid); return }
    setSaving(true)
    setModalError('')
    try {
      const created = await schemeService.create({ ...input, createdBy: staffName, notes: form.notes })
      setSchemes((rows) => [created, ...rows])
      setCreateOpen(false)
      setNotice(`Scheme ${created.schemeNumber} created for ${created.customerName || created.phone}. Collect the first installment to start it.`)
      customerService.fetchAll().then(setCustomers).catch(() => undefined)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to create scheme'))
    } finally {
      setSaving(false)
    }
  }

  // ── Collect installment ─────────────────────────────────────────────────
  const openCollect = async (scheme: JewelleryScheme) => {
    setCollectScheme(scheme)
    setCollectMode('cash')
    setCollectSplit({})
    setCollectCount(1)
    setCollectAmountText('')
    setCollectNotes('')
    const startPurity = scheme.goldPurity || '22K'
    setCollectPurity(startPurity)
    const startRate = rates[rateKey('gold', startPurity)]?.ratePerGram
    setCollectRate(startRate ? String(startRate) : '')
    setModalError('')
    setCollectInstallments([])
    try {
      setCollectInstallments(await schemeService.fetchInstallments(scheme.id))
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to load installments'))
    }
  }

  const nextInstallment = collectInstallments.find((i) => i.status === 'pending') || null
  const previousPayments = collectInstallments.filter((i) => i.status === 'paid')
  const collectTodayRate = rates[rateKey('gold', collectPurity)]?.ratePerGram || 0
  const collectGoldRate = collectRate.trim() === '' ? collectTodayRate : Number(collectRate) || 0
  const pendingInstallments = collectInstallments.filter((i) => i.status === 'pending')
  const collectSelected = pendingInstallments.slice(0, Math.max(1, Math.min(collectCount, pendingInstallments.length)))
  const collectTotal = collectSelected.reduce((sum, i) => sum + i.amountDue, 0)
  const collectGrams = collectSelected.length && collectGoldRate > 0 ? Math.round((collectTotal / collectGoldRate) * 1000) / 1000 : 0
  /** Typing an amount picks how many installments it covers (₹5,000 on a ₹1,000 plan = 5). */
  const setCollectAmount = (text: string) => {
    setCollectAmountText(text)
    const amount = Number(text) || 0
    const per = nextInstallment?.amountDue || 0
    if (per > 0 && amount > 0) setCollectCount(Math.max(1, Math.min(Math.floor((amount + 0.001) / per), pendingInstallments.length)))
  }
  const collectLeftover = (() => {
    const amount = Number(collectAmountText) || 0
    return collectAmountText.trim() !== '' && amount > collectTotal ? Math.round((amount - collectTotal) * 100) / 100 : 0
  })()

  const submitCollect = async (event: FormEvent) => {
    event.preventDefault()
    if (!collectScheme) return
    if (collectRate.trim() !== '' && !(Number(collectRate) > 0)) { setModalError('Enter a valid gold rate, or leave it empty to use today\'s rate.'); return }
    const mixError = splitError(collectMode, collectSplit, collectTotal)
    if (mixError) { setModalError(mixError); return }
    setSaving(true)
    setModalError('')
    try {
      const count = collectSelected.length
      const notes = [collectMode === 'mixed' ? `Split: ${splitSummary(collectSplit)}` : '', count > 1 ? `Paid ${count} installments together (${formatCurrency(collectTotal)})` : '', collectNotes.trim()].filter(Boolean).join(' | ')
      const result = await schemeService.recordInstallments(collectScheme.id, count, collectMode, staffName, notes,
        { rate: collectGoldRate > 0 ? collectGoldRate : null, purity: collectPurity })
      replaceScheme(result.scheme)
      setCollectScheme(null)
      setReceipt({ scheme: result.scheme, installment: result.installments[result.installments.length - 1], installments: result.installments })
      if (view === 'payments') void loadPayments()
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to record the installment'))
    } finally {
      setSaving(false)
    }
  }

  const whatsappReceipt = (scheme: JewelleryScheme, installment: SchemeInstallment, totals = { totalPaid: scheme.totalPaid, remaining: schemeRemaining(scheme), nextDueDate: scheme.nextDueDate, totalGrams: scheme.totalGrams }) => {
    const message = buildSchemeInstallmentWhatsAppMessage({
      customerName: scheme.customerName,
      schemeNumber: scheme.schemeNumber,
      schemeName: scheme.schemeName,
      receiptNumber: installment.receiptNumber || '',
      installmentNumber: installment.installmentNumber,
      totalInstallments: scheme.totalInstallments,
      amount: installment.amountPaid,
      paymentMethod: installment.paymentMethod || undefined,
      paidAt: installment.paymentDate || new Date().toISOString(),
      totalPaid: totals.totalPaid,
      remainingAmount: totals.remaining,
      nextDueDate: totals.nextDueDate,
      goldRate: installment.goldRate,
      goldPurity: installment.goldPurity,
      goldGrams: installment.goldGrams,
      totalGrams: totals.totalGrams,
    })
    window.open(toWhatsAppUrl(scheme.phone, message), '_blank', 'noopener,noreferrer')
  }

  // ── Details ─────────────────────────────────────────────────────────────
  const openDetail = async (scheme: JewelleryScheme) => {
    setDetail(scheme)
    setInstFilter('pending'); setInstShown(8)
    setDetailAction(null)
    setModalError('')
    setDetailInstallments([])
    setDetailRedemptions([])
    setDetailVoucher(null)
    setGiftDetails(scheme.giftDetails)
    setTermsForm({ allowGrams: scheme.allowGramRedemption === null ? 'auto' : scheme.allowGramRedemption ? 'yes' : 'no', keepBenefit: scheme.benefitForfeited ? 'no' : 'yes' })
    if (scheme.frequency === 'one_time') schemeService.fetchVoucher(scheme.schemeNumber).then(setDetailVoucher).catch(() => undefined)
    try {
      const [inst, red] = await Promise.all([schemeService.fetchInstallments(scheme.id), schemeService.fetchRedemptions(scheme.id)])
      setDetailInstallments(inst)
      setDetailRedemptions(red)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to load scheme details'))
    }
  }

  const reprintFromHistory = async (payment: SchemeInstallment, mode: 'print' | 'whatsapp') => {
    const scheme = schemesById.get(payment.schemeId)
    if (!scheme) return
    try {
      const inst = await schemeService.fetchInstallments(scheme.id)
      const totals = totalsAfterInstallment(scheme, inst, payment)
      if (mode === 'print') setReceiptPreview({ scheme, installment: payment, totals })
      else whatsappReceipt(scheme, payment, totals)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load the receipt'))
    }
  }

  // Payment History rows: correct method / notes, or undo the latest payment
  const [editPay, setEditPay] = useState<{ payment: SchemeInstallment; mode: PaymentMode; split: SplitAmounts; notes: string } | null>(null)
  const openEditPay = (payment: SchemeInstallment) => {
    setModalError('')
    const mode = (PAYMENT_MODES as readonly string[]).includes(payment.paymentMethod || '') ? payment.paymentMethod as PaymentMode : 'cash'
    setEditPay({ payment, mode, split: {}, notes: payment.notes || '' })
  }
  const saveEditPay = async (event: FormEvent) => {
    event.preventDefault()
    if (!editPay) return
    const { payment, mode, split, notes } = editPay
    const err = splitError(mode, split, payment.amountPaid); if (err) { setModalError(err); return }
    const finalNotes = mode === 'mixed' ? [notes.replace(/\s*Split:.*$/, '').trim(), `Split: ${splitSummary(split)}`].filter(Boolean).join(' • ') : notes.trim()
    setSaving(true); setModalError('')
    try {
      await schemeService.editPayment(payment.id, mode, finalNotes)
      void auditService.log({ action: 'scheme_payment_edited', entityType: 'scheme_installment', entityId: payment.receiptNumber || payment.id, oldValue: { method: payment.paymentMethod, notes: payment.notes }, newValue: { method: mode, notes: finalNotes } })
      setPayments((rows) => rows.map((p) => (p.id === payment.id ? { ...p, paymentMethod: mode, notes: finalNotes } : p)))
      setEditPay(null)
    } catch (err) { setModalError(getErrorMessage(err, 'Unable to save the payment')) } finally { setSaving(false) }
  }
  const voidPay = async (payment: SchemeInstallment) => {
    const scheme = schemesById.get(payment.schemeId)
    if (!window.confirm(`Remove payment ${payment.receiptNumber} (${formatCurrency(payment.amountPaid)}) from ${scheme?.schemeNumber || 'this scheme'}?\n\nUse this only for a payment entered by mistake. Only the latest payment of a scheme can be removed.`)) return
    try {
      const updated = await schemeService.voidPayment(payment.id)
      void auditService.log({ action: 'scheme_payment_removed', entityType: 'scheme_installment', entityId: payment.receiptNumber || payment.id, oldValue: { amount: payment.amountPaid, method: payment.paymentMethod } })
      replaceScheme(updated)
      setPayments((rows) => rows.filter((p) => p.id !== payment.id))
    } catch (err) { setError(getErrorMessage(err, 'Unable to remove the payment')) }
  }

  const [editScheme, setEditScheme] = useState<JewelleryScheme | null>(null)
  const [editSchemeForm, setEditSchemeForm] = useState({ customerName: '', schemeName: '', notes: '' })
  const openEdit = (scheme: JewelleryScheme) => {
    setEditScheme(scheme)
    setModalError('')
    setEditSchemeForm({ customerName: scheme.customerName, schemeName: scheme.schemeName, notes: scheme.notes || '' })
  }
  const saveEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!editScheme) return
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.updateDetails(editScheme.id, editSchemeForm)
      void auditService.log({ action: 'scheme_edited', entityType: 'scheme', entityId: editScheme.schemeNumber, oldValue: { customer: editScheme.customerName, plan: editScheme.schemeName, notes: editScheme.notes }, newValue: { customer: updated.customerName, plan: updated.schemeName, notes: updated.notes } })
      replaceScheme(updated)
      setEditScheme(null)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to save the scheme'))
    } finally {
      setSaving(false)
    }
  }
  /** Every installment of one scheme (paid and pending) as a CSV statement. */
  const downloadStatement = async (scheme: JewelleryScheme) => {
    try {
      const inst = await schemeService.fetchInstallments(scheme.id)
      downloadCsv(`${scheme.schemeNumber}-statement.csv`, [
        ['Scheme', scheme.schemeNumber, 'Customer', scheme.customerName, 'Phone', csvPhone(scheme.phone)],
        [],
        ['Installment', 'Due Date', 'Amount Due', 'Status', 'Paid On', 'Amount Paid', 'Receipt', 'Gold Rate', 'Grams', 'Paid Via', 'Notes'],
        ...inst.map((i) => [i.installmentNumber, i.dueDate, i.amountDue.toFixed(2), i.status, csvDate(i.paymentDate, true), i.status === 'paid' ? i.amountPaid.toFixed(2) : '', i.receiptNumber || '', i.goldRate?.toFixed(2) ?? '', i.goldGrams?.toFixed(3) ?? '', i.status === 'paid' ? paymentMethodLabel(i.paymentMethod) : '', i.notes]),
        [],
        ['Total paid', scheme.totalPaid.toFixed(2), 'Gold saved (g)', scheme.totalGrams.toFixed(3)],
      ])
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to download the statement'))
    }
  }

  const [receiptPreview, setReceiptPreview] = useState<{ scheme: JewelleryScheme; installment: SchemeInstallment; totals: ReceiptTotals } | null>(null)
  const latestReceipt = async (scheme: JewelleryScheme, mode: 'print' | 'whatsapp' | 'page') => {
    try {
      const inst = await schemeService.fetchInstallments(scheme.id)
      const paid = inst.filter((i) => i.status === 'paid')
      const last = paid[paid.length - 1]
      if (!last) { setError(`${scheme.schemeNumber} has no payments yet.`); return }
      const totals = totalsAfterInstallment(scheme, inst, last)
      if (mode === 'page') navigate(`/scheme-receipt/${scheme.id}/${last.id}`)
      else if (mode === 'print') setReceiptPreview({ scheme, installment: last, totals })
      else whatsappReceipt(scheme, last, totals)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to load the receipt'))
    }
  }

  const deleteScheme = async (target: JewelleryScheme | null = detail) => {
    if (!target || !isAdmin) return
    if (!window.confirm(`Delete scheme ${target.schemeNumber} of ${target.customerName || target.phone}?${target.installmentsPaid > 0 ? `\n\nIts ${target.installmentsPaid} paid installment${target.installmentsPaid === 1 ? '' : 's'} (${formatCurrency(target.totalPaid)}) and receipts are deleted too.` : ''}\n\nThis cannot be undone.`)) return
    setSaving(true)
    try {
      await schemeService.remove(target.id)
      void auditService.log({ action: 'scheme_deleted', entityType: 'scheme', entityId: target.schemeNumber, oldValue: { customer: target.customerName, phone: target.phone, plan: target.schemeName, amount: target.monthlyAmount } })
      setSchemes((rows) => rows.filter((row) => row.id !== target.id))
      setDetail(null)
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to delete the scheme'))
      setDetail(null)
    } finally {
      setSaving(false)
    }
  }

  const submitCancel = async () => {
    if (!detail) return
    if (!cancelReason.trim()) { setModalError('Enter the reason for cancelling.'); return }
    if (!window.confirm(`Cancel scheme ${detail.schemeNumber}? No further installments can be collected.`)) return
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.cancel(detail.id, cancelReason.trim(), staffName)
      replaceScheme(updated)
      setDetailAction(null)
      void auditService.log({ action: 'scheme_cancelled', entityType: 'scheme', entityId: updated.schemeNumber, oldValue: { status: detail.status, total_paid: detail.totalPaid }, newValue: { status: 'cancelled' }, note: cancelReason.trim() })
      setNotice(`Scheme ${updated.schemeNumber} cancelled.`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to cancel the scheme'))
    } finally {
      setSaving(false)
    }
  }

  const triState = (v: string): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null)

  const submitCloseEarly = async () => {
    if (!detail) return
    if (!closeForm.reason.trim()) { setModalError('Enter the reason for closing the scheme.'); return }
    if (!window.confirm(`Close scheme ${detail.schemeNumber} now? Unpaid installments will not be collected and the ${formatCurrency(schemeBalance(detail))} paid can be redeemed on a bill.`)) return
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.closeEarly(detail.id, closeForm.reason.trim(), {
        allowGrams: triState(closeForm.allowGrams), keepBenefit: triState(closeForm.keepBenefit), minGramMonths: rules.gramRedemptionMinMonths,
      }, staffName)
      replaceScheme(updated)
      setDetailInstallments(await schemeService.fetchInstallments(updated.id))
      setDetailAction(null)
      setTermsForm({ allowGrams: updated.allowGramRedemption === null ? 'auto' : updated.allowGramRedemption ? 'yes' : 'no', keepBenefit: updated.benefitForfeited ? 'no' : 'yes' })
      const valueOnly = !gramRedemptionAllowed(updated, rules, today).allowed
      void auditService.log({ action: 'scheme_closed_early', entityType: 'scheme', entityId: updated.schemeNumber, newValue: { paid: updated.totalPaid, value_only: valueOnly, benefit: !updated.benefitForfeited }, note: closeForm.reason.trim() })
      setNotice(`Scheme ${updated.schemeNumber} closed. ${formatCurrency(updated.totalPaid)} can be redeemed${valueOnly ? ' by value' : ''}${updated.benefitForfeited ? ' without the benefit' : ''}.`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to close the scheme'))
    } finally {
      setSaving(false)
    }
  }

  const submitTerms = async () => {
    if (!detail) return
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.setRedemptionTerms(detail.id, triState(termsForm.allowGrams), termsForm.keepBenefit === 'yes', staffName)
      replaceScheme(updated)
      void auditService.log({ action: 'scheme_terms_changed', entityType: 'scheme', entityId: updated.schemeNumber, oldValue: { grams: detail.allowGramRedemption, benefit: !detail.benefitForfeited }, newValue: { grams: updated.allowGramRedemption, benefit: !updated.benefitForfeited } })
      setNotice(`Redemption terms of ${updated.schemeNumber} updated.`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to change the redemption terms'))
    } finally {
      setSaving(false)
    }
  }

  const saveGift = async (given: boolean) => {
    if (!detail) return
    if (given && !giftDetails.trim()) { setModalError('Enter what gift was given.'); return }
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.setGift(detail.id, given, giftDetails, staffName)
      replaceScheme(updated)
      void auditService.log({ action: given ? 'scheme_gift_given' : 'scheme_gift_cleared', entityType: 'scheme', entityId: updated.schemeNumber, newValue: { gift: updated.giftDetails } })
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to save the gift'))
    } finally {
      setSaving(false)
    }
  }

  /** One-time deposit certificate (A4) with its gift voucher, on the shop letterhead or pre-printed paper. */
  const printCertificate = async (scheme: JewelleryScheme, letterhead: boolean) => {
    try {
      let voucher = await schemeService.fetchVoucher(scheme.schemeNumber)
      if (!voucher && scheme.totalPaid > 0 && rules.oneTimeVoucherPercent > 0) voucher = await schemeService.issueVoucher(scheme.id, staffName)
      if (detail?.id === scheme.id) setDetailVoucher(voucher)
      const deposit = (await schemeService.fetchInstallments(scheme.id)).find((i) => i.status === 'paid') || null
      printDepositCertificate({ scheme, deposit, voucher, voucherPercent: rules.oneTimeVoucherPercent, voucherValidityMonths: rules.voucherValidityMonths, letterhead })
    } catch (err) {
      setError(getErrorMessage(err, 'Unable to print the certificate'))
    }
  }

  const submitResume = async () => {
    if (!detail) return
    if (!resumeReason.trim()) { setModalError('Enter the reason for resuming.'); return }
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.resume(detail.id, resumeReason.trim(), resumeReschedule, staffName)
      replaceScheme(updated)
      setDetailInstallments(await schemeService.fetchInstallments(updated.id))
      const moved = updated.statusHistory[updated.statusHistory.length - 1]?.rescheduledDays || 0
      void auditService.log({ action: 'scheme_resumed', entityType: 'scheme', entityId: updated.schemeNumber, oldValue: { status: 'cancelled' }, newValue: { status: updated.status, next_due: updated.nextDueDate, rescheduled_days: moved }, note: resumeReason.trim() })
      setResumeReason('')
      setNotice(`Scheme ${updated.schemeNumber} resumed.${updated.nextDueDate ? ` Next installment due ${fmtDate(updated.nextDueDate)}.` : ''}${moved ? ` Remaining installments and maturity moved by ${moved} days.` : ''}`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to resume the scheme'))
    } finally {
      setSaving(false)
    }
  }

  const submitTransfer = async () => {
    if (!detail) return
    const phone = normalizePhone(transferForm.phone)
    if (!phone) { setModalError('Enter a valid mobile number for the new customer.'); return }
    if (phone === detail.phone) { setModalError('The scheme already belongs to this customer.'); return }
    setSaving(true)
    setModalError('')
    try {
      const updated = await schemeService.transfer(detail.id, phone, transferForm.name.trim(), staffName)
      replaceScheme(updated)
      setDetailAction(null)
      void auditService.log({ action: 'scheme_transferred', entityType: 'scheme', entityId: updated.schemeNumber, oldValue: { customer: detail.customerName, phone: detail.phone }, newValue: { customer: updated.customerName, phone: updated.phone } })
      setNotice(`Scheme ${updated.schemeNumber} transferred to ${updated.customerName || updated.phone}.`)
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to transfer the scheme'))
    } finally {
      setSaving(false)
    }
  }

  // ── Rules ───────────────────────────────────────────────────────────────
  const saveRules = async (event: FormEvent) => {
    event.preventDefault()
    const next = normalizeSchemeRules(rulesForm)
    if (next.minInstallments > next.maxInstallments) { setModalError('Minimum installments cannot be more than the maximum.'); return }
    if (next.maxMonthlyAmount > 0 && next.minMonthlyAmount > next.maxMonthlyAmount) { setModalError('Minimum monthly amount cannot be more than the maximum.'); return }
    const badType = next.types.find((t) => t.amount <= 0 || (t.frequency === 'one_time' ? t.installments !== 1 : t.installments < 1))
    if (badType) { setModalError(`Scheme type "${badType.name}": enter the amount (and 1 installment for a one-time deposit).`); return }
    setSaving(true)
    setModalError('')
    try {
      await schemeService.saveRules(next)
      void auditService.log({ action: 'scheme_rules_changed', entityType: 'scheme_rules', oldValue: { types: rules.types.length, min_installments: rules.minInstallments, max_installments: rules.maxInstallments, partial: rules.allowPartialRedemption, require_maturity: rules.requireMaturityForRedemption, expiry_months: rules.expiryMonths }, newValue: { types: next.types.length, min_installments: next.minInstallments, max_installments: next.maxInstallments, partial: next.allowPartialRedemption, require_maturity: next.requireMaturityForRedemption, expiry_months: next.expiryMonths } })
      setRules(next)
      setRulesOpen(false)
      setNotice('Scheme rules saved.')
    } catch (err) {
      setModalError(getErrorMessage(err, 'Unable to save scheme rules'))
    } finally {
      setSaving(false)
    }
  }

  // ── Export ──────────────────────────────────────────────────────────────
  const exportSchemes = () => downloadCsv(`schemes_${today}.csv`, [
    ['Scheme ID', 'Scheme', 'Plan', 'Customer', 'Phone', 'Start Date', 'Maturity Date', 'Installment (INR)', 'Installments', 'Paid Installments', 'Total Paid (INR)', 'Gold Saved (g)', 'Remaining (INR)', 'Balance Available (INR)', 'Next Due', 'Status', 'Benefit', 'Redemption'],
    ...filtered.map((s) => [
      s.schemeNumber, s.schemeName, FREQUENCY_LABELS[s.frequency], s.customerName, csvPhone(s.phone), csvDate(s.startDate), csvDate(s.maturityDate),
      s.monthlyAmount.toFixed(2), s.totalInstallments, s.installmentsPaid, s.totalPaid.toFixed(2), s.totalGrams.toFixed(3), schemeRemaining(s).toFixed(2),
      schemeBalance(s).toFixed(2), csvDate(s.nextDueDate), SCHEME_STATUS_LABELS[deriveSchemeStatus(s, today)],
      describeSchemeBenefit(s, (n) => `Rs.${n}`), redemptionLabel(s),
    ]),
  ])

  const exportPayments = () => downloadCsv(`scheme_payments_${today}.csv`, [
    ['Date', 'Receipt No', 'Scheme ID', 'Customer', 'Phone', 'Installment', 'Amount (INR)', 'Gold Rate (INR/g)', 'Purity', 'Gold (g)', 'Method', 'Received By', 'Notes'],
    ...payments.map((p) => {
      const s = schemesById.get(p.schemeId)
      return [csvDate(p.paymentDate, true), p.receiptNumber, s?.schemeNumber, s?.customerName, csvPhone(s?.phone), p.installmentNumber, p.amountPaid.toFixed(2), p.goldRate?.toFixed(2) ?? '', p.goldPurity ?? '', p.goldGrams?.toFixed(3) ?? '', paymentMethodLabel(p.paymentMethod), p.createdBy, p.notes]
    }),
  ])

  const cards = [
    ['Active Schemes', stats.active, PiggyBank, 'text-emerald-700 bg-emerald-50'],
    ['Total Amount Collected', formatCurrency(stats.collected), Wallet, 'text-fuchsia-700 bg-fuchsia-50'],
    ['Installments Due Today', stats.dueToday, Clock3, 'text-orange-700 bg-orange-50'],
    ['Overdue Installments', stats.overdue, AlertTriangle, 'text-red-700 bg-red-50'],
    ['Pending Payments', formatCurrency(stats.pending), Wallet, 'text-orange-700 bg-orange-50'],
    ['Completed Schemes', stats.completed, CheckCircle2, 'text-blue-700 bg-blue-50'],
    ['Matured Schemes', stats.matured, Trophy, 'text-amber-700 bg-amber-50'],
    ['Redeemed Schemes', stats.redeemed, Gem, 'text-slate-700 bg-slate-100'],
  ] as const

  const createTarget = form ? (Number(form.monthlyAmount) || 0) * (form.frequency === 'one_time' ? 1 : (Number(form.totalInstallments) || 0)) : 0

  const viewTabs = (
    <div className="inline-flex items-center gap-0.5 rounded-xl bg-[#F3F4F6] p-1">
      {([['dashboard', 'Dashboard'], ['schemes', 'Schemes'], ['payments', 'Payment History']] as const).map(([key, label]) => (
        <button key={key} type="button" onClick={() => setView(key)}
          className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 text-[11px] uppercase tracking-wider transition-all cursor-pointer ${view === key ? 'bg-white font-black text-black shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
          {label}
        </button>
      ))}
    </div>
  )

  return <div className="mx-auto w-full max-w-[1400px] space-y-5 pb-8">
    <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
      <div className="min-w-0 xl:shrink-0">
        <h2 className="text-[28px] font-black text-black tracking-tight leading-tight whitespace-nowrap">Schema</h2>
        <p className="text-xs text-black/70 font-semibold mt-1">Savings plans and deposits customers redeem on a jewellery bill, with a making / wastage benefit.</p>
      </div>
      <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-2.5 w-full xl:w-auto xl:justify-end">
        {isAdmin && (
          <button onClick={() => { setRulesForm(rules); setModalError(''); setRulesOpen(true) }} className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer" title="Scheme Rules">
            <Settings size={16} />
          </button>
        )}
        <button onClick={() => { void load(); if (view === 'payments') void loadPayments() }} className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer" title="Refresh">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
        <button onClick={openCreate} className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border-2 border-[#A88426] bg-[#A88426] px-5 py-2 text-[11px] font-black uppercase tracking-wider text-white shadow-sm transition-all hover:bg-[#8A6A1E] hover:border-[#8A6A1E] active:scale-95 disabled:opacity-50 cursor-pointer">
          <Plus size={14} /> New Scheme
        </button>
      </div>
    </div>

    {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>}
    {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{notice}</div>}

    {(view === 'schemes' || view === 'payments') && (
    <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      {cards.map(([label, value, Icon], i) => (
        <div key={label} className="flex items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white px-4 py-4 shadow-sm">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-wider text-[#A88426]">{label}</p>
            <p className="mt-1.5 break-words text-xl font-black text-black">{value}</p>
          </div>
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/5 ${['bg-[#FBF3DE] text-[#A88426]', 'bg-black/5 text-black', 'bg-[#D4AF37]/15 text-[#8A6A1E]', 'bg-emerald-50 text-emerald-700'][i % 4]}`}><Icon size={18} /></div>
        </div>
      ))}
    </div>
    )}

    {view === 'schemes' && viewTabs}
    {view === 'payments' && (
      <div className="flex flex-wrap items-center justify-between gap-3">
        {viewTabs}
        <PeriodBar
          preset={paymentsPeriod}
          from={paymentsRange.from}
          to={paymentsRange.to}
          onPreset={setPaymentsPeriod}
          onFrom={(v) => { setPaymentsFrom(v); setPaymentsTo(paymentsRange.to); setPaymentsPeriod('custom') }}
          onTo={(v) => { setPaymentsTo(v); setPaymentsFrom(paymentsRange.from); setPaymentsPeriod('custom') }}
          onExport={exportPayments}
          exportDisabled={!payments.length}
        />
      </div>
    )}

    {view === 'dashboard' ? <SchemeDashboard schemes={schemes} today={today} toolbar={viewTabs} /> : view === 'schemes' ? <>
      <div className="rounded-2xl border border-black/10 bg-white p-3 shadow-xs flex flex-wrap items-center gap-3">
        <label className="relative flex-1 min-w-[260px]"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-black/40" size={16} /><input className={`${filterInput} pl-9`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search scheme ID, customer, phone or scheme name" /></label>
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
          {(['all', 'active', 'payment_due', 'completed', 'matured', 'redeemed', 'cancelled'] as const).map((value) => (
            <button key={value} onClick={() => setStatusFilter(value)} className={`px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer ${statusFilter === value ? 'bg-white font-black text-[#111111] shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
              {value === 'all' ? 'All' : SCHEME_STATUS_LABELS[value]}
            </button>
          ))}
        </div>
        <button onClick={exportSchemes} disabled={!filtered.length} className="flex h-9 items-center gap-1.5 px-4 border border-[#A88426] bg-white text-[#8A6A1E] hover:bg-[#A88426] hover:text-white rounded-xl text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40">
          <Download size={13} /> Export CSV
        </button>
      </div>

      <div className="rounded-xl border border-black/10 bg-white shadow-sm flex flex-col">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-black/10 bg-white">
              <tr>
                {['Scheme', 'Customer', 'Installment', 'Paid / Balance', 'Next Due', 'Benefit', 'Status', 'Actions'].map((h, i) => (
                  <th key={h} className={`whitespace-nowrap px-4 py-3 text-[11px] font-black uppercase tracking-wider text-black ${i === 7 ? 'text-right' : 'text-left'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {loading ? (
                <tr><td colSpan={8} className="px-4 py-12 text-center text-[#000000]">Loading schemes...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-12 text-center text-[#000000]">{schemes.length ? 'No schemes match these filters.' : 'No schemes yet. Click "New Scheme" to enrol a customer.'}</td></tr>
              ) : filtered.map((s) => {
                const status = deriveSchemeStatus(s, today)
                const canCollect = s.status === 'active'
                return (
                  <tr key={s.id} className="hover:bg-[#FAFAF7] transition-colors">
                    <td className="whitespace-nowrap px-4 py-3 align-middle">
                      <p className="font-mono text-[13px] font-black text-[#A88426]">{s.schemeNumber}</p>
                      <p className="text-[11px] font-semibold text-black/55">{FREQUENCY_LABELS[s.frequency]} · {fmtDate(s.startDate)}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle">
                      <p className="font-black text-black">{s.customerName || '—'}</p>
                      <p className="font-mono text-[11px] font-semibold text-black/55">{s.phone}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle">
                      <p className="font-black text-black">{installmentLabel(s)}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-black/5"><div className="h-full rounded-full bg-[#A88426]" style={{ width: `${s.totalInstallments ? Math.min(100, (s.installmentsPaid / s.totalInstallments) * 100) : 0}%` }} /></div>
                        <span className="text-[11px] font-semibold text-black/55">{s.installmentsPaid}/{s.totalInstallments} paid</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle">
                      <p className="font-black text-emerald-700">{formatCurrency(s.totalPaid)}{s.totalGrams > 0 && <span className="ml-1.5 text-[11px] font-bold text-[#8A6A1E]">{s.totalGrams.toFixed(3)} g · {s.goldPurity}</span>}</p>
                      <p className="text-[11px] font-semibold text-black/55">Balance <b className={schemeRemaining(s) > 0 ? 'text-[#DC2626]' : 'text-black/55'}>{formatCurrency(schemeRemaining(s))}</b></p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 align-middle">
                      <p className="flex items-center gap-1.5 font-black text-black"><CalendarDays size={13} className="shrink-0 text-black/35" />{s.nextDueDate ? fmtDate(s.nextDueDate) : '—'}</p>
                      <p className="text-[11px] font-semibold text-black/55">Matures {fmtDate(s.maturityDate)}</p>
                    </td>
                    <td className="max-w-[190px] px-4 py-3 align-middle">
                      <p className="truncate font-black text-black" title={describeSchemeBenefit(s, formatCurrency)}>{describeSchemeBenefit(s, formatCurrency)}</p>
                      <p className="truncate text-[11px] font-semibold text-black/55">{redemptionLabel(s)}</p>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <span className={`inline-block whitespace-nowrap rounded-md border px-2 py-1 text-[10px] font-black uppercase tracking-wider ${STATUS_STYLES[status]}`}>{SCHEME_STATUS_LABELS[status]}</span>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <RowActions
                        main={<>
                        <button type="button" onClick={() => { if (canCollect) void openCollect(s) }} tabIndex={canCollect ? 0 : -1} aria-hidden={!canCollect}
                          className={`h-8 w-[72px] shrink-0 rounded-lg text-[10px] font-black uppercase tracking-wider text-white transition-colors whitespace-nowrap ${canCollect ? 'bg-emerald-600 hover:bg-emerald-700 cursor-pointer' : 'invisible'}`} title="Collect Installment">
                          Collect
                        </button>
                        <button type="button" onClick={() => void openDetail(s)} title="View details" aria-label="View details" className={`${actionBtn} bg-black/5 hover:bg-black/10 text-[#000000]`}>
                          <EyeIcon className="w-4 h-4" />
                        </button>
                        </>}
                        more={<>
                        <button type="button" disabled={s.installmentsPaid === 0} onClick={() => void latestReceipt(s, 'print')} title={s.installmentsPaid ? 'View / print latest receipt' : 'No payments yet'} aria-label="Print latest receipt" className={`${actionBtn} bg-black/10 hover:bg-black/15 text-[#000000] disabled:opacity-30 disabled:cursor-not-allowed`}>
                          <ReceiptText className="w-4 h-4" />
                        </button>
                        <button type="button" disabled={s.installmentsPaid === 0} onClick={() => void latestReceipt(s, 'whatsapp')} title={s.installmentsPaid ? 'Send latest receipt on WhatsApp' : 'No payments yet'} aria-label="Send latest receipt on WhatsApp" className={`${actionBtn} bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981] disabled:opacity-30 disabled:cursor-not-allowed`}>
                          <WhatsAppIcon className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => openEdit(s)} title="Edit scheme" aria-label="Edit scheme" className={`${actionBtn} bg-[#2563EB]/10 hover:bg-[#2563EB]/20 text-[#2563EB]`}>
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button type="button" onClick={() => void downloadStatement(s)} title="Download statement (CSV)" aria-label="Download statement" className={`${actionBtn} bg-black/5 hover:bg-black/10 text-[#000000]`}>
                          <FileSpreadsheet className="w-4 h-4" />
                        </button>
                        <button type="button" disabled={!isAdmin} onClick={() => void deleteScheme(s)} title={isAdmin ? 'Delete scheme' : 'Only the admin can delete'} aria-label="Delete scheme" className={`${actionBtn} bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626] disabled:opacity-30 disabled:cursor-not-allowed`}>
                          <Trash2 className="w-4 h-4" />
                        </button>
                        </>} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </> : <>
      <div className="rounded-xl border border-black/10 bg-white shadow-sm flex flex-col">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="text-[11px] font-black uppercase tracking-wider text-black bg-white">
              <tr>{['Date', 'Receipt No', 'Scheme / Customer', 'Installment', 'Amount', 'Gold', 'Method', 'Received By', 'Notes', 'Receipt'].map((h) => <th key={h} className="px-4 py-4 text-[11px] font-black text-black uppercase tracking-wider text-left">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {paymentsLoading ? (
                <tr><td colSpan={10} className="px-4 py-12 text-center text-[#000000]">Loading payments...</td></tr>
              ) : payments.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-12 text-center text-[#000000]">No installment payments in this period.</td></tr>
              ) : payments.map((p) => {
                const s = schemesById.get(p.schemeId)
                return (
                  <tr key={p.id} className="hover:bg-emerald-50/30 transition-colors">
                    <td className="p-4 text-xs font-semibold text-[#000000]">{p.paymentDate ? new Date(p.paymentDate).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                    <td className="p-4 font-black text-emerald-700">{p.receiptNumber}</td>
                    <td className="p-4 text-xs"><span className="font-bold text-[#000000]">{s?.schemeNumber || '—'}</span>{s?.customerName ? <span className="text-[#000000]"> · {s.customerName}</span> : null}{s?.phone ? <span className="text-[#000000]/60"> • {s.phone}</span> : null}</td>
                    <td className="p-4 text-xs font-bold">{p.installmentNumber}{s ? ` of ${s.totalInstallments}` : ''}</td>
                    <td className="p-4 font-black text-[#000000] font-mono">{formatCurrency(p.amountPaid)}</td>
                    <td className="p-4 text-xs">{p.goldGrams != null && p.goldRate ? <><span className="font-black text-amber-700">{p.goldGrams.toFixed(3)} g</span><span className="text-[#000000]"> @ {formatCurrency(p.goldRate)}/g{p.goldPurity ? ` ${p.goldPurity}` : ''}</span></> : '—'}</td>
                    <td className="p-4 text-xs">{paymentMethodLabel(p.paymentMethod)}</td>
                    <td className="p-4 text-xs text-[#000000]">{p.createdBy || '—'}</td>
                    <td className="p-4 text-xs text-[#000000] max-w-[200px] truncate" title={p.notes}>{p.notes || '—'}</td>
                    <td className="p-4">
                      {s && <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => void reprintFromHistory(p, 'whatsapp')} title="Send receipt on WhatsApp" aria-label="Send receipt on WhatsApp" className={`${actionBtn} bg-[#10B981]/10 hover:bg-[#10B981]/20 text-[#10B981]`}><WhatsAppIcon className="w-4 h-4" /></button>
                        <button type="button" onClick={() => void reprintFromHistory(p, 'print')} title="View / print receipt" aria-label="View receipt" className={`${actionBtn} bg-black/10 hover:bg-black/15 text-[#000000]`}><ReceiptText className="w-4 h-4" /></button>
                        <button type="button" onClick={() => openEditPay(p)} title="Edit payment method / notes" aria-label="Edit payment" className={`${actionBtn} bg-[#2563EB]/10 hover:bg-[#2563EB]/20 text-[#2563EB]`}><Edit2 className="w-4 h-4" /></button>
                        <button type="button" onClick={() => void openDetail(s)} title="Open scheme" aria-label="Open scheme" className={`${actionBtn} bg-black/5 hover:bg-black/10 text-[#000000]`}><EyeIcon className="w-4 h-4" /></button>
                        {isAdmin && <button type="button" onClick={() => void voidPay(p)} title="Remove payment (entered by mistake)" aria-label="Remove payment" className={`${actionBtn} bg-[#DC2626]/10 hover:bg-[#DC2626]/20 text-[#DC2626]`}><Trash2 className="w-4 h-4" /></button>}
                      </div>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>}

    {/* ── Create scheme ── */}
    {createOpen && form && <ModalPortal><div className="fixed inset-0 z-[998] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitCreate} className="flex w-full max-w-3xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-center justify-between gap-3 mb-modal-head border-b border-black/10 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#A88426] text-white"><PiggyBank size={18} /></span>
            <div className="min-w-0"><h3 className="text-lg font-black text-black">Create Scheme</h3><p className="text-[11px] font-medium text-black/60">Installments are created automatically. Collect each one from the scheme list.</p></div>
          </div>
          <button type="button" onClick={() => setCreateOpen(false)} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-black/10 bg-white text-black hover:bg-[#A88426] hover:border-[#A88426] hover:text-white transition-colors cursor-pointer"><X size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-[#FAFAF7] px-5 py-5 sm:px-6">
          {modalError && <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <div className="rounded-2xl border border-black/10 bg-white p-4">
          <p className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-[#A88426]"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#A88426] text-[10px] text-white">1</span>Customer</p>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Mobile Number *">
              <input required className={inputClass} list="scheme-customers" value={form.phone} onChange={(e) => updateForm({ phone: e.target.value })} onBlur={() => void lookupCustomer()} placeholder="Existing or new customer" />
              <datalist id="scheme-customers">{customers.map((c) => <option key={c.id} value={c.phone}>{c.name}</option>)}</datalist>
            </Field>
            <Field label="Customer Name"><input className={inputClass} value={form.customerName} onChange={(e) => updateForm({ customerName: e.target.value })} placeholder="Filled in for existing customers" /></Field>
          </div>
          </div>
          <div className="rounded-2xl border border-black/10 bg-white p-4">
          <p className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-[#A88426]"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#A88426] text-[10px] text-white">2</span>Scheme Details</p>
          {(activeTypes.length > 0 || termsLocked) && (
            <div className="mb-4">
              <Field label="Scheme Type *">
                <select className={inputClass} value={form.typeId} onChange={(e) => pickType(e.target.value)}>
                  {activeTypes.map((t) => <option key={t.id} value={t.id}>{t.name} — {formatCurrency(t.amount)} {t.frequency === 'one_time' ? 'one-time' : `/ ${FREQUENCY_PERIOD[t.frequency]} × ${t.installments}`}</option>)}
                  {!termsLocked && <option value="">Custom terms</option>}
                </select>
              </Field>
              {termsLocked && <p className="mt-1 text-[11px] font-semibold text-[#000000]">The terms come from the scheme type and cannot be changed here.</p>}
            </div>
          )}
          <fieldset disabled={termsLocked} className="contents">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Plan *">
              <select className={inputClass} value={form.frequency} onChange={(e) => updateForm({ frequency: e.target.value as SchemeFrequency })}>
                {SCHEME_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
              </select>
            </Field>
            <Field label="Scheme Name *"><input required className={inputClass} value={form.schemeName} onChange={(e) => updateForm({ schemeName: e.target.value })} /></Field>
            <Field label="Scheme Number"><div className="flex h-10 items-center rounded-xl bg-black/[0.04] px-3 text-sm font-bold text-black/60">Auto (SCH…)</div></Field>
            <Field label={form.frequency === 'one_time' ? 'Deposit Amount (₹) *' : `${form.frequency === 'daily' ? 'Daily' : form.frequency === 'weekly' ? 'Weekly' : 'Monthly'} Installment (₹) *`}>
              <input required type="number" min="1" step="0.01" className={inputClass} value={form.monthlyAmount} onChange={(e) => updateForm({ monthlyAmount: e.target.value })} placeholder={form.frequency === 'monthly' ? `Min ${rules.minMonthlyAmount}` : '0'} />
            </Field>
            {form.frequency !== 'one_time' && (
              <Field label={`Number of Installments (${FREQUENCY_PERIOD[form.frequency]}s) *`}>
                <input required type="number" min={form.frequency === 'monthly' ? rules.minInstallments : 1} max={form.frequency === 'monthly' ? rules.maxInstallments : 1000} step="1" className={inputClass} value={form.totalInstallments} onChange={(e) => updateForm({ totalInstallments: e.target.value })} />
              </Field>
            )}
            {(form.frequency === 'monthly' || form.frequency === 'one_time') && (
              <Field label={form.frequency === 'one_time' ? 'Deposit Term (months)' : 'Duration (months)'}>
                <input required type="number" min="1" step="1" className={inputClass} value={form.durationMonths} onChange={(e) => updateForm({ durationMonths: e.target.value, durationTouched: true })} />
              </Field>
            )}
          </div>
          </fieldset>
          <div className="grid gap-4 md:grid-cols-3 mt-4">
            <Field label="Start Date *"><input required type="date" className={inputClass} value={form.startDate} onChange={(e) => updateForm({ startDate: e.target.value })} /></Field>
            <Field label="Maturity Date *"><input required type="date" className={inputClass} value={form.maturityDate} onChange={(e) => updateForm({ maturityDate: e.target.value, maturityTouched: true })} /></Field>
            <Field label={form.frequency === 'one_time' ? 'Deposit' : 'Total to be saved'}><div className="flex h-10 items-center rounded-xl border border-[#D4AF37]/60 bg-[#FBF3DE] px-3 text-sm font-black text-[#8A6A1E]">{formatCurrency(createTarget)}</div></Field>
          </div>
          </div>
          <div className="rounded-2xl border border-black/10 bg-white p-4">
          <p className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-[#A88426]"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#A88426] text-[10px] text-white">3</span>Benefit on Redemption</p>
          <div className="grid gap-4 md:grid-cols-3">
          <fieldset disabled={termsLocked} className="contents">
            <Field label="Benefit Type">
              <select className={inputClass} value={form.benefitType} onChange={(e) => updateForm({ benefitType: e.target.value as SchemeBenefitType })}>
                {(Object.keys(BENEFIT_TYPE_LABELS) as SchemeBenefitType[]).map((t) => <option key={t} value={t}>{BENEFIT_TYPE_LABELS[t]}</option>)}
              </select>
            </Field>
            {form.benefitType !== 'wastage' && (
              <Field label="Making Charge Discount">
                <div className="flex gap-2">
                  <select className="h-10 w-20 shrink-0 rounded-xl border border-black/10 bg-white px-3 text-sm font-black text-black outline-none focus:border-[#D4AF37]" value={form.makingBenefitUnit} onChange={(e) => updateForm({ makingBenefitUnit: e.target.value as BenefitUnit })}><option value="percent">%</option><option value="fixed">₹</option></select>
                  <input type="number" min="0" step="0.01" className={`${inputClass} flex-1`} value={form.makingBenefitValue} onChange={(e) => updateForm({ makingBenefitValue: e.target.value })} />
                </div>
              </Field>
            )}
            {form.benefitType !== 'making' && (
              <Field label="Wastage Discount">
                <div className="flex gap-2">
                  <select className="h-10 w-20 shrink-0 rounded-xl border border-black/10 bg-white px-3 text-sm font-black text-black outline-none focus:border-[#D4AF37]" value={form.wastageBenefitUnit} onChange={(e) => updateForm({ wastageBenefitUnit: e.target.value as BenefitUnit })}><option value="percent">%</option><option value="fixed">₹</option></select>
                  <input type="number" min="0" step="0.01" className={`${inputClass} flex-1`} value={form.wastageBenefitValue} onChange={(e) => updateForm({ wastageBenefitValue: e.target.value })} />
                </div>
              </Field>
            )}
          </fieldset>
            <div className={form.benefitType === 'making' || form.benefitType === 'wastage' ? '' : 'md:col-span-3'}>
              <Field label="Notes"><input className={inputClass} value={form.notes} onChange={(e) => updateForm({ notes: e.target.value })} placeholder="Optional" /></Field>
            </div>
          </div>
          </div>
          <p className="rounded-xl border border-[#D4AF37]/40 bg-[#FBF3DE] p-3 text-[11px] font-semibold text-[#8A6A1E]">
            The benefit only reduces making charges / wastage when the scheme is redeemed on a jewellery bill — never the metal value. These terms are saved with the customer's scheme; later changes to scheme types do not affect it.
          </p>
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button type="button" onClick={() => setCreateOpen(false)} className="h-11 flex-1 rounded-xl border border-black/10 text-xs font-black uppercase tracking-wider hover:bg-black/5 cursor-pointer">Cancel</button>
          <button disabled={saving} className="h-11 flex-[1.5] rounded-xl bg-[#A88426] text-xs font-black uppercase tracking-wider text-white hover:bg-[#8A6A1E] disabled:opacity-50 cursor-pointer">{saving ? 'Creating…' : 'Create Scheme'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {/* ── Collect installment ── */}
    {collectScheme && <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={submitCollect} className="flex w-full max-w-md max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div><p className="text-xs font-black uppercase tracking-wider text-emerald-600">{collectScheme.schemeNumber} • {collectScheme.customerName || collectScheme.phone}</p><h3 className="text-xl font-black text-[#000000]">Collect Installment</h3></div>
          <button type="button" onClick={() => setCollectScheme(null)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 space-y-4">
          {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          {!nextInstallment ? (
            <p className="text-sm text-[#000000]">{collectInstallments.length ? 'All installments are paid.' : 'Loading installments…'}</p>
          ) : <>
            <div className="rounded-xl bg-emerald-50 py-4 text-center">
              <p className="text-[11px] font-black uppercase tracking-wider text-emerald-600">
                {collectSelected.length > 1
                  ? `Installments ${collectSelected[0].installmentNumber}–${collectSelected[collectSelected.length - 1].installmentNumber} of ${collectScheme.totalInstallments}`
                  : `Installment ${nextInstallment.installmentNumber} of ${collectScheme.totalInstallments}`}
              </p>
              <p className="mt-1 text-3xl font-black text-emerald-800">{formatCurrency(collectTotal)}</p>
              <p className={`mt-1 text-xs font-bold ${nextInstallment.dueDate < today ? 'text-red-600' : 'text-emerald-700'}`}>
                {collectSelected.length > 1
                  ? `${collectSelected.length} × ${formatCurrency(nextInstallment.amountDue)} · covers dues ${fmtDate(collectSelected[0].dueDate)} to ${fmtDate(collectSelected[collectSelected.length - 1].dueDate)}`
                  : <>Due {fmtDate(nextInstallment.dueDate)}{nextInstallment.dueDate < today ? ' (overdue)' : ''}</>}
              </p>
            </div>
            {pendingInstallments.length > 1 && (
              <div className="rounded-xl border border-black/10 p-3 space-y-3">
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#000000]">How many installments?</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 2, 3, 6, 12].filter((n) => n <= pendingInstallments.length).concat(pendingInstallments.length > 12 || ![1, 2, 3, 6, 12].includes(pendingInstallments.length) ? [pendingInstallments.length] : []).map((n) => (
                      <button key={n} type="button" onClick={() => { setCollectCount(n); setCollectAmountText('') }}
                        className={`rounded-lg px-3 py-1.5 text-[11px] font-black border-2 transition-colors cursor-pointer ${collectSelected.length === n ? 'bg-[var(--accent)] text-white border-[var(--accent)]' : 'bg-white text-[#000000] border-black/10 hover:border-black/25'}`}>
                        {n === pendingInstallments.length && n > 1 ? `All ${n}` : n}
                      </button>
                    ))}
                  </div>
                </div>
                <Field label="Or enter the amount received">
                  <input type="number" min="0" step="0.01" inputMode="decimal" className={inputClass} value={collectAmountText} onChange={(e) => setCollectAmount(e.target.value)} onWheel={(e) => e.currentTarget.blur()} placeholder={`e.g. ${formatCurrency(nextInstallment.amountDue * Math.min(5, pendingInstallments.length))}`} />
                </Field>
                {collectLeftover > 0 && (
                  <p className="text-[11px] font-bold text-[#B45309]">{formatCurrency(collectLeftover)} is more than whole installments. Collect {formatCurrency(collectTotal)} now, or pick one more installment.</p>
                )}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 text-center">
              {[['Previous Payments', String(previousPayments.length)], ['Total Paid', formatCurrency(collectScheme.totalPaid)], ['Remaining', `${collectScheme.totalInstallments - collectScheme.installmentsPaid} inst.`]].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-black/[0.03] p-2.5"><p className="text-[9px] font-black uppercase text-[#000000]">{k}</p><p className="mt-0.5 text-sm font-black text-[#000000] break-words">{v}</p></div>
              ))}
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <Field label="Gold purity">
                  <select className={inputClass} value={collectPurity} onChange={(e) => {
                    const pu = e.target.value
                    setCollectPurity(pu)
                    const r = rates[rateKey('gold', pu)]?.ratePerGram
                    setCollectRate(r ? String(r) : '')
                  }}>{GOLD_PURITIES.map((pu) => <option key={pu} value={pu}>Gold {pu}</option>)}</select>
                </Field>
                <Field label="Gold rate (₹/g)">
                  <input type="number" min="0" step="0.01" inputMode="decimal" className={inputClass} value={collectRate} onChange={(e) => setCollectRate(e.target.value)} onWheel={(e) => e.currentTarget.blur()} placeholder="Enter today's rate" />
                </Field>
              </div>
              <p className="text-xs font-bold text-amber-900">
                {collectGrams > 0
                  ? <>{formatCurrency(collectTotal)} buys <span className="font-black">{collectGrams.toFixed(3)} g</span> at {formatCurrency(collectGoldRate)}/g ({collectPurity}){collectTodayRate > 0 && collectGoldRate === collectTodayRate ? " · today's rate" : ''}</>
                  : `No ${collectPurity} rate is set for today. Enter the rate to record the grams.`}
              </p>
              <p className="text-[11px] font-semibold text-amber-800">Gold saved: {collectScheme.totalGrams.toFixed(3)} g{collectGrams > 0 ? ` → ${(collectScheme.totalGrams + collectGrams).toFixed(3)} g after this payment` : ''}</p>
            </div>
            <PaymentModePicker mode={collectMode} onMode={setCollectMode} split={collectSplit} onSplit={setCollectSplit} total={collectTotal} />
            <Field label="Notes"><input className={inputClass} value={collectNotes} onChange={(e) => setCollectNotes(e.target.value)} placeholder="Optional (e.g. UPI ref no.)" /></Field>
            {previousPayments.length > 0 && (
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#000000]">Previous payments</p>
                <div className="max-h-32 overflow-y-auto space-y-1">
                  {previousPayments.slice().reverse().map((p) => (
                    <div key={p.id} className="flex justify-between rounded-lg bg-black/[0.03] px-3 py-1.5 text-xs"><span className="font-bold">#{p.installmentNumber} • {fmtDate(p.paymentDate)} • {paymentMethodLabel(p.paymentMethod)}{p.goldGrams ? ` • ${p.goldGrams.toFixed(3)} g` : ''}</span><span className="font-black">{formatCurrency(p.amountPaid)}</span></div>
                  ))}
                </div>
              </div>
            )}
          </>}
        </div>
        <div className="shrink-0 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button disabled={saving || !nextInstallment} className="w-full rounded-xl bg-emerald-600 py-3 sm:py-3.5 font-black text-white shadow-lg shadow-emerald-600/30 transition-transform active:scale-95 disabled:opacity-50">
            {saving ? 'Processing...' : nextInstallment ? `Receive ${formatCurrency(collectTotal)}${collectSelected.length > 1 ? ` (${collectSelected.length} installments)` : ''}` : 'Nothing due'}
          </button>
        </div>
      </form>
    </div></ModalPortal>}

    {editPay && <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditPay(null) }}>
      <form onSubmit={saveEditPay} className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between mb-modal-head px-5 py-4">
          <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-black"><Edit2 className="w-4 h-4" /> Edit Payment • {editPay.payment.receiptNumber}</h3>
          <button type="button" onClick={() => setEditPay(null)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-black hover:bg-black/10 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-4 p-5">
          {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <p className="text-xs font-semibold text-[#000000]">Amount {formatCurrency(editPay.payment.amountPaid)} • Installment {editPay.payment.installmentNumber}</p>
          <PaymentModePicker mode={editPay.mode} onMode={(mode) => setEditPay((f) => f && ({ ...f, mode }))} split={editPay.split} onSplit={(split) => setEditPay((f) => f && ({ ...f, split }))} total={editPay.payment.amountPaid} />
          <Field label="Notes"><textarea rows={3} className={textareaClass} value={editPay.notes} onChange={(e) => setEditPay((f) => f && ({ ...f, notes: e.target.value }))} /></Field>
          <p className="rounded-lg bg-[#FEF3C7] border border-[#F59E0B]/30 px-3 py-2 text-[11px] font-semibold text-[#78350F]">The amount cannot be changed. To fix a wrong amount, remove the payment and collect it again.</p>
        </div>
        <div className="flex justify-end gap-3 border-t border-black/10 bg-[#FAFAFA] px-5 py-4">
          <button type="button" onClick={() => setEditPay(null)} className="rounded-xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-black/60 hover:bg-black/5 cursor-pointer">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-[var(--accent)] px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-[var(--accent-dark)] disabled:opacity-60 cursor-pointer">{saving ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {editScheme && <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditScheme(null) }}>
      <form onSubmit={saveEdit} className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between mb-modal-head px-5 py-4">
          <h3 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-black"><Edit2 className="w-4 h-4" /> Edit Scheme • {editScheme.schemeNumber}</h3>
          <button type="button" onClick={() => setEditScheme(null)} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/5 text-black hover:bg-black/10 cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-4 p-5">
          {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <Field label="Customer name"><input className={inputClass} value={editSchemeForm.customerName} onChange={(e) => setEditSchemeForm((f) => ({ ...f, customerName: e.target.value }))} /></Field>
          <Field label="Plan name"><input className={inputClass} value={editSchemeForm.schemeName} onChange={(e) => setEditSchemeForm((f) => ({ ...f, schemeName: e.target.value }))} /></Field>
          <Field label="Notes"><textarea rows={3} className={textareaClass} value={editSchemeForm.notes} onChange={(e) => setEditSchemeForm((f) => ({ ...f, notes: e.target.value }))} /></Field>
          <p className="rounded-lg bg-[#FEF3C7] border border-[#F59E0B]/30 px-3 py-2 text-[11px] font-semibold text-[#78350F]">Amounts, dates and payments are not changed here. To move the scheme to another mobile number, use Transfer in the scheme details.</p>
        </div>
        <div className="flex justify-end gap-3 border-t border-black/10 bg-[#FAFAFA] px-5 py-4">
          <button type="button" onClick={() => setEditScheme(null)} className="rounded-xl px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-black/60 hover:bg-black/5 cursor-pointer">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-[var(--accent)] px-6 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-[var(--accent-dark)] disabled:opacity-60 cursor-pointer">{saving ? 'Saving…' : 'Save Changes'}</button>
        </div>
      </form>
    </div></ModalPortal>}

    {receiptPreview && (
      <DocumentPreviewModal
        title={`Receipt Preview • #${receiptPreview.installment.receiptNumber || receiptPreview.scheme.schemeNumber}`}
        onClose={() => setReceiptPreview(null)}
        onOpenFull={() => navigate(`/scheme-receipt/${receiptPreview.scheme.id}/${receiptPreview.installment.id}`)}
      >
        <SchemeReceiptSheet scheme={receiptPreview.scheme} installment={receiptPreview.installment} totals={receiptPreview.totals} />
      </DocumentPreviewModal>
    )}

    {/* ── Receipt after payment ── */}
    {receipt && <ModalPortal><div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex flex-col items-center gap-1 rounded-t-2xl border-b border-emerald-100 bg-emerald-50 px-6 pb-5 pt-6 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-emerald-600 shadow-sm ring-4 ring-emerald-100"><CheckCircle2 size={26} /></span>
          <p className="mt-2 text-[10px] font-black uppercase tracking-[.18em] text-emerald-700">Installment received</p>
          <h3 className="text-2xl font-black tracking-tight text-[#000000]">{receipt.installments && receipt.installments.length > 1 ? `${receipt.installments[0].receiptNumber} – ${receipt.installment.receiptNumber}` : receipt.installment.receiptNumber}</h3>
        </div>
        <div className="p-5">
        {(() => {
          const multi = receipt.installments && receipt.installments.length > 1
          const cells: Array<[string, string, string?]> = [
            ['Scheme', receipt.scheme.schemeNumber],
            ['Installment', multi ? `${receipt.installments![0].installmentNumber}–${receipt.installment.installmentNumber} of ${receipt.scheme.totalInstallments}` : `${receipt.installment.installmentNumber} of ${receipt.scheme.totalInstallments}`],
            ['Amount', formatCurrency(multi ? receipt.installments!.reduce((sum, i) => sum + i.amountPaid, 0) : receipt.installment.amountPaid)],
            ['Total Paid', formatCurrency(receipt.scheme.totalPaid)],
          ]
          if (receipt.installment.goldGrams != null && receipt.installment.goldRate) {
            cells.push(['Gold Bought', `${receipt.installment.goldGrams.toFixed(3)} g`, 'text-[#8A6A1E]'])
            cells.push(['Rate', `${formatCurrency(receipt.installment.goldRate)}/g${receipt.installment.goldPurity ? ` · ${receipt.installment.goldPurity}` : ''}`, 'text-[#8A6A1E]'])
            cells.push(['Total Gold Saved', `${receipt.scheme.totalGrams.toFixed(3)} g`, 'text-[#8A6A1E]'])
          }
          cells.push([receipt.scheme.nextDueDate ? 'Next Due' : 'Status', receipt.scheme.nextDueDate ? fmtDate(receipt.scheme.nextDueDate) : SCHEME_STATUS_LABELS[deriveSchemeStatus(receipt.scheme, today)]])
          if (cells.length % 2) cells.push(['', ''])
          return (
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-black/10 bg-black/10">
              {cells.map(([k, v, tone], i) => (
                <div key={k || `pad${i}`} className="bg-white px-3.5 py-2.5">
                  {k && <><p className="text-[9px] font-black uppercase tracking-wider text-black/45">{k}</p><p className={`mt-0.5 text-sm font-black break-words ${tone || 'text-[#000000]'}`}>{v}</p></>}
                </div>
              ))}
            </div>
          )
        })()}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button onClick={() => printSchemeReceipt(receipt.scheme, receipt.installment)} className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border-2 border-[#A88426] text-sm font-black text-[#A88426] hover:bg-[#A88426]/10 cursor-pointer"><Printer size={16} />Print Receipt</button>
          <button onClick={() => whatsappReceipt(receipt.scheme, receipt.installment)} className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#25D366] text-sm font-black text-white hover:brightness-95 cursor-pointer"><MessageCircle size={16} />WhatsApp</button>
        </div>
        {receipt.scheme.frequency === 'one_time' && (
          <button onClick={() => void printCertificate(receipt.scheme, true)} className="mt-2 w-full rounded-xl border border-amber-300 bg-amber-50 py-3 text-sm font-black text-amber-900">
            <Printer size={16} className="mr-1 inline -mt-0.5" />Deposit Certificate + {rules.oneTimeVoucherPercent}% Gift Voucher (Letterhead)
          </button>
        )}
        <button onClick={() => setReceipt(null)} className="mt-2 h-11 w-full rounded-xl bg-[#A88426] text-sm font-black text-white hover:bg-[#8A6A1E] cursor-pointer">Done</button>
        </div>
      </div>
    </div></ModalPortal>}

    {/* ── Details drawer ── */}
    {detail && <ModalPortal><div className="fixed inset-0 z-[997] flex items-center justify-center bg-black/55 p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setDetail(null) }}>
      <div className="w-full max-w-4xl max-h-[calc(100dvh-24px)] overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-black/10 bg-white px-6 pt-5 pb-4">
          <div className="min-w-0">
            <h3 className="text-2xl font-black text-[#111111]">{detail.schemeName}</h3>
            <p className="mt-0.5 font-mono text-xs font-bold text-[#A88426]">{detail.schemeNumber}</p>
            <p className="text-xs font-semibold text-black/55">{detail.customerName}{detail.phone ? ` • ${detail.phone}` : ''}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" disabled={detail.installmentsPaid === 0 || !detail.phone} onClick={() => void latestReceipt(detail, 'whatsapp')} title="Send the latest receipt on WhatsApp" className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20 cursor-pointer disabled:opacity-40"><WhatsAppIcon className="w-4 h-4" /></button>
            <button onClick={() => setDetail(null)} aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-xl border border-black/10 hover:bg-black/5 cursor-pointer"><X size={18} /></button>
          </div>
        </div>
        <div className="px-6 py-5">
        {modalError && <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-6 gap-y-4">
          {[
            ['Customer', detail.customerName || '—'], ['Phone', detail.phone], ['Status', SCHEME_STATUS_LABELS[deriveSchemeStatus(detail, today)]],
            ['Start Date', fmtDate(detail.startDate)], ['Maturity Date', fmtDate(detail.maturityDate)], ['Next Due', fmtDate(detail.nextDueDate)],
            ['Plan', FREQUENCY_LABELS[detail.frequency]], ['Installment', installmentLabel(detail)], ['Installments', `${detail.installmentsPaid} of ${detail.totalInstallments} paid`],
            ['Total Paid', formatCurrency(detail.totalPaid)], ['Remaining', formatCurrency(schemeRemaining(detail))], ['Scheme Target', formatCurrency(schemeTarget(detail))],
            ['Benefit', describeSchemeBenefit(detail, formatCurrency)], ['Redemption', redemptionLabel(detail)], ['Balance Available', formatCurrency(schemeBalance(detail))],
            ['Gold Saved', `${detail.totalGrams.toFixed(3)} g (${detail.goldPurity})${detail.gramsRedeemed > 0 ? ` • ${schemeGramsLeft(detail).toFixed(3)} g left` : ''}`],
            ['Redeem By', gramRedemptionAllowed(detail, rules, today).allowed ? 'Value or grams (admin)' : `Value only${detail.totalGrams > 0 ? ` (${gramRedemptionAllowed(detail, rules, today).reason.replace(/^Value only:? ?/, '').replace(/\.$/, '') || 'no grams'})` : ''}`],
            ['Gift', detail.giftGiven ? `Given${detail.giftGivenAt ? ` ${fmtDate(detail.giftGivenAt)}` : ''}` : 'Not given'],
          ].map(([k, v]) => <div key={k} className="min-w-0"><p className="text-[10px] font-black uppercase tracking-wider text-black/50">{k}</p><p className="mt-1 break-words text-sm font-bold text-[#111111]">{v}</p></div>)}
        </div>
        {detail.cancelReason && <div className="mt-3 rounded-xl border border-black/10 bg-gray-50 p-3 text-sm"><b>Cancelled:</b> {detail.cancelReason}</div>}
        {detail.closedEarlyAt && <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"><b>Closed early</b> on {fmtDate(detail.closedEarlyAt)}.{detail.benefitForfeited ? ' Benefit does not apply.' : ''} {gramRedemptionAllowed(detail, rules, today).allowed ? 'Can be redeemed by value or grams.' : 'Redeemed by value.'}</div>}

        {/* Gift handed to the customer */}
        <div className="mt-3 rounded-xl border border-black/10 p-3">
          <p className="text-[10px] font-bold uppercase text-[#000000]">Scheme Gift</p>
          {detail.giftGiven ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span><b>🎁 {detail.giftDetails || 'Gift given'}</b> <span className="text-xs text-[#000000]">• {fmtDate(detail.giftGivenAt)}{detail.giftGivenBy ? ` by ${detail.giftGivenBy}` : ''}</span></span>
              {isAdmin && <button disabled={saving} onClick={() => void saveGift(false)} className="text-xs font-black text-red-600 hover:underline">Undo</button>}
            </div>
          ) : (
            <div className="mt-1.5 grid gap-2 sm:grid-cols-[1fr_auto]">
              <input className={inputClass} value={giftDetails} onChange={(e) => setGiftDetails(e.target.value)} placeholder="Gift given, e.g. Silver coin 5 g, wall clock" />
              <button disabled={saving} onClick={() => void saveGift(true)} className="rounded-xl bg-[var(--accent-dark)] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">Mark Gift Received</button>
            </div>
          )}
        </div>

        {detail.frequency === 'one_time' && detail.totalPaid > 0 && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-black text-[#000000]">Deposit Certificate & Gift Voucher</p>
              {detailVoucher ? <span className="text-xs font-bold text-amber-800">Voucher {detailVoucher.code} • {formatCurrency(detailVoucher.amount)}{detailVoucher.status === 'used' ? ' • used' : detailVoucher.amountUsed > 0 ? ` • ${formatCurrency(detailVoucher.amount - detailVoucher.amountUsed)} left` : ''}</span>
                : <span className="text-xs font-semibold text-[#000000]">{rules.oneTimeVoucherPercent > 0 ? `${rules.oneTimeVoucherPercent}% voucher is created when printing` : 'Gift voucher is off (Scheme Rules)'}</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void printCertificate(detail, true)} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-black text-white"><Printer size={13} className="inline -mt-0.5 mr-1" />Print on Letterhead</button>
              <button onClick={() => void printCertificate(detail, false)} className="rounded-lg border border-[#0A0A0A] px-3 py-2 text-xs font-black text-[#000000]">Print on Pre-printed Letterhead Paper</button>
            </div>
          </div>
        )}
        {detail.notes && <div className="mt-3 rounded-xl border p-3"><p className="text-[10px] font-bold uppercase text-[#000000]">Notes</p><p className="text-sm">{detail.notes}</p></div>}

        {isAdmin && detail.installmentsPaid === 0 && detail.totalPaid === 0 && detail.amountRedeemed === 0 && !detail.benefitUsed && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/50 p-4">
            <p className="text-xs font-semibold text-red-700">No payments yet — this scheme can be deleted if it was created by mistake.</p>
            <button onClick={() => void deleteScheme()} disabled={saving} className="rounded-lg bg-red-600 px-3 py-2 text-xs font-black text-white disabled:opacity-50">Delete scheme</button>
          </div>
        )}

        {isAdmin && detail.status !== 'cancelled' && detail.status !== 'redeemed' && (
          <div className="mt-6 rounded-xl border border-black/10 p-4 space-y-2">
            <h4 className="font-black">Redemption Terms <span className="text-xs font-semibold text-[#000000]">(admin)</span></h4>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
              <Field label="Redeem by grams">
                <select className={inputClass} value={termsForm.allowGrams} onChange={(e) => setTermsForm((f) => ({ ...f, allowGrams: e.target.value }))}>
                  <option value="auto">By rule (after {rules.gramRedemptionMinMonths} months)</option><option value="yes">Allow grams</option><option value="no">Value only</option>
                </select>
              </Field>
              <Field label="Making / wastage benefit">
                <select className={inputClass} value={termsForm.keepBenefit} onChange={(e) => setTermsForm((f) => ({ ...f, keepBenefit: e.target.value }))}>
                  <option value="yes">Applies</option><option value="no">Does not apply</option>
                </select>
              </Field>
              <button disabled={saving} onClick={() => void submitTerms()} className="rounded-xl bg-[var(--accent-dark)] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">Save</button>
            </div>
          </div>
        )}

        {isAdmin && detail.status !== 'cancelled' && detail.status !== 'redeemed' && (rules.allowCancellation || rules.allowTransfer || detail.status === 'active') && (
          <div className="mt-6 rounded-xl border border-black/10 p-4">
            <h4 className="font-black">Admin Actions</h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {rules.allowTransfer && <button onClick={() => { setDetailAction('transfer'); setTransferForm({ phone: '', name: '' }); setModalError('') }} className="rounded-lg border border-emerald-200 px-3 py-2 text-xs font-black text-emerald-700">Transfer to another customer</button>}
              {rules.allowCancellation && detail.amountRedeemed === 0 && <button onClick={() => { setDetailAction('cancel'); setCancelReason(''); setModalError('') }} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-black text-red-600">Cancel scheme</button>}
              {detail.status === 'active' && detail.totalPaid > 0 && <button onClick={() => { setDetailAction('close'); setCloseForm({ reason: '', allowGrams: 'auto', keepBenefit: 'auto' }); setModalError('') }} className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-black text-amber-800">Close early (redeem now)</button>}
            </div>
            {detailAction === 'close' && (() => {
              const early = addMonthsIso(detail.startDate, rules.gramRedemptionMinMonths) > today
              return (
                <div className="mt-3 space-y-3 rounded-xl bg-amber-50/60 p-3">
                  <p className="text-xs font-semibold text-amber-900">
                    {early
                      ? `Started ${fmtDate(detail.startDate)}, less than ${rules.gramRedemptionMinMonths} months ago: by the rule it becomes value only (${formatCurrency(detail.totalPaid)}) and the making / wastage benefit does not apply.`
                      : `Started ${fmtDate(detail.startDate)}: over ${rules.gramRedemptionMinMonths} months, so it can still be redeemed by grams and keeps its benefit.`}
                    {' '}Unpaid installments will not be collected.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Redeem by grams">
                      <select className={inputClass} value={closeForm.allowGrams} onChange={(e) => setCloseForm((f) => ({ ...f, allowGrams: e.target.value }))}>
                        <option value="auto">By rule ({early ? 'value only' : 'grams allowed'})</option><option value="yes">Allow grams (admin override)</option><option value="no">Value only</option>
                      </select>
                    </Field>
                    <Field label="Benefit">
                      <select className={inputClass} value={closeForm.keepBenefit} onChange={(e) => setCloseForm((f) => ({ ...f, keepBenefit: e.target.value }))}>
                        <option value="auto">By rule ({early ? 'does not apply' : 'applies'})</option><option value="yes">Applies (admin override)</option><option value="no">Does not apply</option>
                      </select>
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[1fr_auto] items-end">
                    <Field label="Reason for closing"><input className={inputClass} value={closeForm.reason} onChange={(e) => setCloseForm((f) => ({ ...f, reason: e.target.value }))} placeholder="e.g. Customer buying now, cannot continue" /></Field>
                    <button disabled={saving} onClick={() => void submitCloseEarly()} className="rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">{saving ? 'Closing…' : 'Close Scheme'}</button>
                  </div>
                </div>
              )
            })()}
            {detailAction === 'transfer' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
                <Field label="New customer mobile"><input className={inputClass} list="scheme-customers-transfer" value={transferForm.phone} onChange={(e) => setTransferForm((f) => ({ ...f, phone: e.target.value }))} /></Field>
                <datalist id="scheme-customers-transfer">{customers.map((c) => <option key={c.id} value={c.phone}>{c.name}</option>)}</datalist>
                <Field label="New customer name"><input className={inputClass} value={transferForm.name} onChange={(e) => setTransferForm((f) => ({ ...f, name: e.target.value }))} /></Field>
                <button disabled={saving} onClick={() => void submitTransfer()} className="rounded-xl bg-[var(--accent-dark)] px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">Transfer</button>
              </div>
            )}
            {detailAction === 'cancel' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] items-end">
                <Field label="Reason for cancelling"><input className={inputClass} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Customer request, amount refunded" /></Field>
                <button disabled={saving} onClick={() => void submitCancel()} className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">Cancel Scheme</button>
              </div>
            )}
          </div>
        )}

        {(() => {
          const pendingOf = (st: string) => st === 'due' || st === 'overdue' || st === 'upcoming'
          const listed = detailInstallments.filter((i) => {
            const st = installmentDisplayStatus(i, detail.status, today)
            return instFilter === 'all' ? true : instFilter === 'paid' ? st === 'paid' : pendingOf(st)
          })
          const counts = {
            pending: detailInstallments.filter((i) => pendingOf(installmentDisplayStatus(i, detail.status, today))).length,
            paid: detailInstallments.filter((i) => installmentDisplayStatus(i, detail.status, today) === 'paid').length,
            all: detailInstallments.length,
          }
          return (
        <div className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-sm font-black uppercase tracking-wider text-[#A88426]">Installments</h4>
            <div className="flex items-center gap-1 rounded-xl bg-[#F3F4F6] p-1">
              {([['pending', 'Pending'], ['paid', 'Paid'], ['all', 'All']] as const).map(([k, label]) => (
                <button key={k} type="button" onClick={() => { setInstFilter(k); setInstShown(8) }}
                  className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer ${instFilter === k ? 'bg-white font-black text-[#111111] shadow-xs' : 'font-bold text-black/55 hover:text-black'}`}>
                  {label} <span className="text-[10px] opacity-60">{counts[k]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 overflow-x-auto rounded-xl border border-black/10">
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="text-[11px] font-black uppercase tracking-wider text-black bg-white"><tr>{['#', 'Due', 'Amount', 'Status', 'Paid On', 'Method', 'Gold Rate', 'Gold (g)', 'Receipt', ''].map((h) => <th key={h} className="px-4 py-3 text-[11px] font-black text-black uppercase tracking-wider text-left">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-black/5">
                {listed.length === 0 && <tr><td colSpan={10} className="px-4 py-6 text-center text-black/50">Nothing here.</td></tr>}
                {listed.slice(0, instShown).map((i) => (
                  <tr key={i.id}>
                    <td className="px-4 py-2 font-bold">{i.installmentNumber}</td>
                    <td className={`px-3 py-2 ${installmentDisplayStatus(i, detail.status, today) === 'overdue' ? 'text-red-600 font-bold' : ''}`}>{fmtDate(i.dueDate)}</td>
                    <td className="px-4 py-2 font-bold">{formatCurrency(i.status === 'paid' ? i.amountPaid : i.amountDue)}</td>
                    <td className="px-4 py-2">{(() => {
                      const st = installmentDisplayStatus(i, detail.status, today)
                      const cls = { paid: 'bg-emerald-50 text-emerald-700', due: 'bg-amber-50 text-amber-800', overdue: 'bg-red-50 text-red-700', upcoming: 'bg-gray-100 text-gray-600', cancelled: 'bg-gray-50 text-gray-400', closed: 'bg-gray-50 text-gray-400' }[st]
                      return <span className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${cls}`}>{INSTALLMENT_STATUS_LABELS[st]}</span>
                    })()}</td>
                    <td className="px-4 py-2">{fmtDate(i.paymentDate)}</td>
                    <td className="px-4 py-2">{i.status === 'paid' ? paymentMethodLabel(i.paymentMethod) : '—'}</td>
                    <td className="px-4 py-2">{i.goldRate ? `${formatCurrency(i.goldRate)}/g` : '—'}</td>
                    <td className="px-4 py-2 font-bold text-amber-700">{i.goldGrams != null ? i.goldGrams.toFixed(3) : '—'}</td>
                    <td className="px-4 py-2 font-bold text-emerald-700">{i.receiptNumber || '—'}</td>
                    <td className="px-4 py-2">{i.status === 'paid' && (
                      <div className="flex gap-1">
                        <button onClick={() => printSchemeReceipt(detail, i, totalsAfterInstallment(detail, detailInstallments, i))} className="w-7 h-7 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center" title="Print Receipt"><Printer size={13} /></button>
                        <button onClick={() => whatsappReceipt(detail, i, totalsAfterInstallment(detail, detailInstallments, i))} className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center" title="WhatsApp Receipt"><MessageCircle size={13} /></button>
                      </div>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {listed.length > instShown && (
            <button type="button" onClick={() => setInstShown((n) => n + 12)} className="mt-2 w-full rounded-xl border border-dashed border-[#A88426]/50 py-2 text-[11px] font-black uppercase tracking-wider text-[#8A6A1E] hover:bg-[#FBF3DE] cursor-pointer">
              Show more ({listed.length - instShown} left)
            </button>
          )}
        </div>
          )
        })()}

        <div className="mt-6">
          <h4 className="text-sm font-black uppercase tracking-wider text-[#A88426]">Redemptions</h4>
          <div className="mt-2 space-y-2">
            {detailRedemptions.length === 0 ? <p className="text-sm text-[#000000]">Not redeemed yet.</p> : detailRedemptions.map((r) => (
              <div key={r.id} className={`flex flex-wrap justify-between gap-2 rounded-xl p-3 text-sm ${r.status === 'reversed' ? 'bg-gray-50 text-gray-400 line-through' : 'bg-emerald-50'}`}>
                <span className="font-bold">{fmtDate(r.redeemedAt)} • {r.invoiceNo || 'No invoice'}{r.mode === 'grams' && r.gramsUsed ? ` • ${r.gramsUsed.toFixed(3)} g @ ${formatCurrency(r.goldRate || 0)}/g` : ''}{r.benefitApplied > 0 ? ` • Benefit ${formatCurrency(r.benefitApplied)}` : ''}</span>
                <span className="font-black">{formatCurrency(r.amountUsed)} used • {formatCurrency(r.balanceAfter)} left</span>
              </div>
            ))}
          </div>
        </div>

        {detail.transferHistory.length > 0 && (
          <div className="mt-6">
            <h4 className="font-black">Transfers</h4>
            <div className="mt-2 space-y-1">
              {detail.transferHistory.map((t, idx) => (
                <p key={idx} className="rounded-xl bg-black/[0.03] p-2.5 text-xs">{fmtDate(String(t.at || ''))}: {String(t.from_name || '')} ({String(t.from_phone || '')}) → {String(t.to_name || '')} ({String(t.to_phone || '')}) by {String(t.by || '')}</p>
              ))}
            </div>
          </div>
        )}

        {detail.statusHistory.length > 0 && (
          <div className="mt-6">
            <h4 className="font-black">Scheme History</h4>
            <div className="mt-2 space-y-1">
              {detail.statusHistory.map((h, idx) => (
                <p key={idx} className={`rounded-xl p-2.5 text-xs ${h.action === 'resumed' ? 'bg-emerald-50' : 'bg-gray-50'}`}>
                  <b>{{ resumed: 'Resumed', cancelled: 'Cancelled', closed_early: 'Closed early', terms_changed: 'Redemption terms changed' }[h.action]}</b> {fmtDate(h.at)} by {h.by || '—'}{h.reason ? `: ${h.reason}` : ''}{h.rescheduledDays ? ` (installments moved ${h.rescheduledDays} days)` : ''}{h.action === 'closed_early' && h.valueOnly !== undefined ? (h.valueOnly ? ' (value only)' : ' (grams allowed)') : ''}
                </p>
              ))}
            </div>
          </div>
        )}

        {isAdmin && detail.status === 'cancelled' && (
          <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4">
            <h4 className="font-black">Resume Scheme</h4>
            <p className="mt-1 text-xs text-[#000000]">Re-opens the scheme so installments can be collected again. Payments already made stay as they are.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] items-end">
              <Field label="Reason for resuming"><input className={inputClass} value={resumeReason} onChange={(e) => setResumeReason(e.target.value)} placeholder="e.g. Customer wants to continue" /></Field>
              <button disabled={saving} onClick={() => void submitResume()} className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-black text-white disabled:opacity-50">{saving ? 'Resuming…' : 'Resume Scheme'}</button>
            </div>
            <label className="mt-3 flex items-start gap-2 text-xs font-semibold text-[#000000]">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={resumeReschedule} onChange={(e) => setResumeReschedule(e.target.checked)} />
              <span>Restart the remaining installments from today (the next one is due today, same plan spacing). The maturity date moves by the same number of days. Untick to keep the original due dates. Missed ones then show as overdue.</span>
            </label>
          </div>
        )}

        </div>
      </div>
    </div></ModalPortal>}

    {/* ── Rules (admin) ── */}
    {rulesOpen && <ModalPortal><div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/55 p-3 sm:p-4">
      <form onSubmit={saveRules} className="flex w-full max-w-2xl max-h-[calc(100dvh-24px)] flex-col overflow-hidden rounded-xl sm:rounded-xl bg-white shadow-2xl">
        <div className="shrink-0 flex items-start justify-between mb-modal-head px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
          <div><h3 className="text-xl font-black text-[#000000] flex items-center gap-2"><Gem size={18} className="text-[var(--accent)]" /> Scheme Rules</h3><p className="text-xs text-[#000000]">Applied to new schemes and to redemptions at billing.</p></div>
          <button type="button" onClick={() => setRulesOpen(false)} className="shrink-0 text-[#000000] hover:text-black"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 space-y-4">
          {modalError && <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{modalError}</div>}
          <div className="rounded-xl border border-black/10 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div><p className="text-sm font-black text-[#000000]">Scheme Types</p><p className="text-[11px] text-[#000000]">Plans offered to customers. Changing a type never changes schemes already created.</p></div>
              <button type="button" onClick={() => setRulesForm((r) => ({ ...r, types: [...r.types, { id: `type-${Date.now()}`, name: 'Monthly Gold Savings', frequency: 'monthly', amount: 5000, installments: 11, durationMonths: 11, benefitType: r.defaultBenefitType, makingBenefitValue: r.defaultMakingBenefitValue, makingBenefitUnit: r.defaultMakingBenefitUnit, wastageBenefitValue: r.defaultWastageBenefitValue, wastageBenefitUnit: r.defaultWastageBenefitUnit, active: true }] }))}
                className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-black text-white"><Plus size={12} className="inline -mt-0.5" /> Add Type</button>
            </div>
            {rulesForm.types.length === 0 && <p className="text-[11px] font-semibold text-[#000000]">No scheme types yet. Without types, only the admin (or staff with permission) can enrol customers with custom terms.</p>}
            {rulesForm.types.map((t, idx) => {
              const setT = (patch: Partial<SchemeType>) => setRulesForm((r) => ({ ...r, types: r.types.map((x, i) => (i === idx ? { ...x, ...patch } : x)) }))
              return (
                <div key={t.id} className={`rounded-xl border p-3 space-y-2 ${t.active ? 'border-black/10 bg-white' : 'border-dashed border-gray-300 bg-gray-50 opacity-70'}`}>
                  <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
                    <input className={inputClass} value={t.name} onChange={(e) => setT({ name: e.target.value })} aria-label="Scheme type name" />
                    <select className={inputClass} value={t.frequency} onChange={(e) => { const f = e.target.value as SchemeFrequency; setT({ frequency: f, installments: f === 'one_time' ? 1 : DEFAULT_INSTALLMENTS[f], durationMonths: f === 'one_time' ? 12 : f === 'monthly' ? DEFAULT_INSTALLMENTS.monthly : 12 }) }} aria-label="Plan">
                      {SCHEME_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>)}
                    </select>
                    <label className="flex items-center gap-1.5 text-xs font-bold text-[#000000] whitespace-nowrap"><input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" checked={t.active} onChange={(e) => setT({ active: e.target.checked })} /> Active</label>
                  </div>
                  <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
                    <Field label={t.frequency === 'one_time' ? 'Deposit (₹)' : 'Installment (₹)'}><input type="number" min="1" className={inputClass} value={t.amount} onChange={(e) => setT({ amount: Number(e.target.value) })} /></Field>
                    <Field label="Installments"><input type="number" min="1" disabled={t.frequency === 'one_time'} className={inputClass} value={t.installments} onChange={(e) => setT({ installments: Number(e.target.value) })} /></Field>
                    <Field label="Duration (months)"><input type="number" min="1" className={inputClass} value={t.durationMonths} onChange={(e) => setT({ durationMonths: Number(e.target.value) })} /></Field>
                    <Field label="Benefit">
                      <select className={inputClass} value={t.benefitType} onChange={(e) => setT({ benefitType: e.target.value as SchemeBenefitType })}>
                        <option value="making">Making</option><option value="wastage">Wastage</option><option value="both">Both</option>
                      </select>
                    </Field>
                    {t.benefitType !== 'wastage' && <Field label="Making discount">
                      <div className="flex gap-1.5"><select className="rounded-xl border border-black/10 bg-white px-2 text-sm font-black" value={t.makingBenefitUnit} onChange={(e) => setT({ makingBenefitUnit: e.target.value as BenefitUnit })}><option value="percent">%</option><option value="fixed">₹</option></select>
                      <input type="number" min="0" className={`${inputClass} flex-1`} value={t.makingBenefitValue} onChange={(e) => setT({ makingBenefitValue: Number(e.target.value) })} /></div>
                    </Field>}
                    {t.benefitType !== 'making' && <Field label="Wastage discount">
                      <div className="flex gap-1.5"><select className="rounded-xl border border-black/10 bg-white px-2 text-sm font-black" value={t.wastageBenefitUnit} onChange={(e) => setT({ wastageBenefitUnit: e.target.value as BenefitUnit })}><option value="percent">%</option><option value="fixed">₹</option></select>
                      <input type="number" min="0" className={`${inputClass} flex-1`} value={t.wastageBenefitValue} onChange={(e) => setT({ wastageBenefitValue: Number(e.target.value) })} /></div>
                    </Field>}
                  </div>
                  <p className="text-[11px] font-bold text-[var(--accent-dark)]">Total commitment: {formatCurrency(t.amount * (t.frequency === 'one_time' ? 1 : t.installments))}</p>
                </div>
              )
            })}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Minimum installments (monthly plans)"><input type="number" min="1" className={inputClass} value={rulesForm.minInstallments} onChange={(e) => setRulesForm((r) => ({ ...r, minInstallments: Number(e.target.value) }))} /></Field>
            <Field label="Maximum installments (monthly plans)"><input type="number" min="1" className={inputClass} value={rulesForm.maxInstallments} onChange={(e) => setRulesForm((r) => ({ ...r, maxInstallments: Number(e.target.value) }))} /></Field>
            <Field label="Minimum monthly installment (₹)"><input type="number" min="0" className={inputClass} value={rulesForm.minMonthlyAmount} onChange={(e) => setRulesForm((r) => ({ ...r, minMonthlyAmount: Number(e.target.value) }))} /></Field>
            <Field label="Maximum monthly installment (₹, 0 = no limit)"><input type="number" min="0" className={inputClass} value={rulesForm.maxMonthlyAmount} onChange={(e) => setRulesForm((r) => ({ ...r, maxMonthlyAmount: Number(e.target.value) }))} /></Field>
            <Field label="Default benefit type">
              <select className={inputClass} value={rulesForm.defaultBenefitType} onChange={(e) => setRulesForm((r) => ({ ...r, defaultBenefitType: e.target.value as SchemeBenefitType }))}>
                {(Object.keys(BENEFIT_TYPE_LABELS) as SchemeBenefitType[]).map((t) => <option key={t} value={t}>{BENEFIT_TYPE_LABELS[t]}</option>)}
              </select>
            </Field>
            <Field label="Redemption expires (months after maturity, 0 = never)"><input type="number" min="0" className={inputClass} value={rulesForm.expiryMonths} onChange={(e) => setRulesForm((r) => ({ ...r, expiryMonths: Number(e.target.value) }))} /></Field>
            <Field label="Months before gram redemption (closed earlier = value only)"><input type="number" min="0" className={inputClass} value={rulesForm.gramRedemptionMinMonths} onChange={(e) => setRulesForm((r) => ({ ...r, gramRedemptionMinMonths: Number(e.target.value) }))} /></Field>
            <Field label="One-time deposit gift voucher (% of deposit, 0 = none)"><input type="number" min="0" max="100" step="0.1" className={inputClass} value={rulesForm.oneTimeVoucherPercent} onChange={(e) => setRulesForm((r) => ({ ...r, oneTimeVoucherPercent: Number(e.target.value) }))} /></Field>
            <Field label="Gift voucher valid for (months)"><input type="number" min="1" className={inputClass} value={rulesForm.voucherValidityMonths} onChange={(e) => setRulesForm((r) => ({ ...r, voucherValidityMonths: Number(e.target.value) }))} /></Field>
            <Field label="Default making discount">
              <div className="flex gap-2">
                <select className="rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm font-black" value={rulesForm.defaultMakingBenefitUnit} onChange={(e) => setRulesForm((r) => ({ ...r, defaultMakingBenefitUnit: e.target.value as BenefitUnit }))}><option value="percent">%</option><option value="fixed">₹</option></select>
                <input type="number" min="0" className={`${inputClass} flex-1`} value={rulesForm.defaultMakingBenefitValue} onChange={(e) => setRulesForm((r) => ({ ...r, defaultMakingBenefitValue: Number(e.target.value) }))} />
              </div>
            </Field>
            <Field label="Default wastage discount">
              <div className="flex gap-2">
                <select className="rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm font-black" value={rulesForm.defaultWastageBenefitUnit} onChange={(e) => setRulesForm((r) => ({ ...r, defaultWastageBenefitUnit: e.target.value as BenefitUnit }))}><option value="percent">%</option><option value="fixed">₹</option></select>
                <input type="number" min="0" className={`${inputClass} flex-1`} value={rulesForm.defaultWastageBenefitValue} onChange={(e) => setRulesForm((r) => ({ ...r, defaultWastageBenefitValue: Number(e.target.value) }))} />
              </div>
            </Field>
          </div>
          <div className="space-y-2">
            {([
              ['requireMaturityForRedemption', 'Redeem only on or after the maturity date', 'Otherwise a scheme can be redeemed as soon as every installment is paid.'],
              ['allowPartialRedemption', 'Allow partial redemption', 'Use part of the balance on one bill and the rest later.'],
              ['allowCancellation', 'Allow cancelling a scheme', 'Admin can cancel a scheme that has not been redeemed.'],
              ['allowTransfer', 'Allow transfer to another customer', 'Admin can move a scheme to a different customer.'],
            ] as const).map(([key, label, hint]) => (
              <label key={key} className="flex items-start justify-between gap-3 rounded-xl border border-black/10 p-3 cursor-pointer">
                <span><span className="block text-sm font-black text-[#000000]">{label}</span><span className="block text-[11px] text-[#000000]">{hint}</span></span>
                <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={rulesForm[key]} onChange={(e) => setRulesForm((r) => ({ ...r, [key]: e.target.checked }))} />
              </label>
            ))}
          </div>
        </div>
        <div className="shrink-0 flex gap-3 border-t border-black/10 bg-white px-4 py-3 sm:px-6">
          <button type="button" onClick={() => setRulesOpen(false)} className="flex-1 rounded-xl border py-3 text-sm font-black">Cancel</button>
          <button disabled={saving} className="flex-[1.5] rounded-xl bg-[var(--accent-dark)] py-3 text-xs font-black uppercase tracking-wider text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save Rules'}</button>
        </div>
      </form>
    </div></ModalPortal>}
  </div>
}
