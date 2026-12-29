-- ============================================================================
-- Jewellery POS extension
--
-- Adds jewellery item fields, daily metal rates (with permanent history),
-- the savings "Schema" (scheme) module and scheme redemption on invoices.
--
-- Safe to re-run: everything is additive (ADD COLUMN IF NOT EXISTS / CREATE
-- TABLE IF NOT EXISTS / CREATE OR REPLACE). No existing rows are changed or
-- deleted — existing products, customers, orders and invoices keep working.
-- Apply AFTER production_schema.sql.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Jewellery fields on products
--    The selling price of a jewellery item is NOT stored: it is calculated at
--    billing time from net weight x the current metal rate + charges.
-- ----------------------------------------------------------------------------
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS metal_type TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS purity TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS gross_weight NUMERIC(12,3) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stone_weight NUMERIC(12,3) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS net_weight NUMERIC(12,3) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS making_charge NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS making_charge_type TEXT NOT NULL DEFAULT 'fixed';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS wastage NUMERIC(12,3) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS wastage_type TEXT NOT NULL DEFAULT 'percentage';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stone_charge NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS other_charge NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS huid TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS design_number TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS subcategory TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_metal_type_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_metal_type_check
      CHECK (metal_type IS NULL OR metal_type IN ('gold', 'silver', 'platinum', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_making_charge_type_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_making_charge_type_check
      CHECK (making_charge_type IN ('per_gram', 'percentage', 'fixed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_wastage_type_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_wastage_type_check
      CHECK (wastage_type IN ('percentage', 'grams'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_jewellery_weights_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_jewellery_weights_check
      CHECK (gross_weight >= 0 AND stone_weight >= 0 AND net_weight >= 0
             AND making_charge >= 0 AND wastage >= 0 AND stone_charge >= 0 AND other_charge >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS products_metal_idx ON public.products(metal_type, purity) WHERE metal_type IS NOT NULL;
CREATE INDEX IF NOT EXISTS products_huid_idx ON public.products(huid) WHERE huid IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. Jewellery categories (only added if missing; existing ones untouched)
-- ----------------------------------------------------------------------------
INSERT INTO public.categories (name_en, name_ta, is_active, sort_order)
SELECT v.name_en, v.name_ta, v.is_active, v.sort_order
FROM (VALUES
  ('Gold Jewellery', '', TRUE, 1),
  ('Silver Jewellery', '', TRUE, 2),
  ('Platinum Jewellery', '', TRUE, 3),
  ('Diamond Jewellery', '', TRUE, 4),
  ('Rings', '', TRUE, 5),
  ('Necklaces', '', TRUE, 6),
  ('Chains', '', TRUE, 7),
  ('Bangles', '', TRUE, 8),
  ('Bracelets', '', TRUE, 9),
  ('Earrings', '', TRUE, 10),
  ('Pendants', '', TRUE, 11),
  ('Nose Pins', '', TRUE, 12),
  ('Anklets', '', TRUE, 13),
  ('Mangalsutra', '', TRUE, 14),
  ('Wedding Jewellery', '', TRUE, 15),
  ('Kids Jewellery', '', TRUE, 16),
  ('Coins', '', TRUE, 17),
  ('Other', '', TRUE, 18),
  ('German Silver Products', '', TRUE, 19),
  ('Photo Frames', '', TRUE, 20),
  ('Bars', '', TRUE, 21),
  ('Custom Jewellery', '', TRUE, 22)
) AS v(name_en, name_ta, is_active, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.categories c WHERE LOWER(BTRIM(c.name_en)) = LOWER(v.name_en));

-- ----------------------------------------------------------------------------
-- 3. Daily metal rates — append-only history.
--    The CURRENT rate for a metal/purity is its latest row by effective_from.
--    Rows are never updated or deleted, so every past rate stays on record.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.metal_rates (
  id BIGSERIAL PRIMARY KEY,
  metal_type TEXT NOT NULL,
  purity TEXT NOT NULL,
  rate_per_gram NUMERIC(12,2) NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL DEFAULT 'Admin',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT metal_rates_rate_check CHECK (rate_per_gram > 0),
  CONSTRAINT metal_rates_metal_purity_check CHECK (
    (metal_type = 'gold' AND purity IN ('24K', '22K', '20K', '18K', '14K'))
    OR (metal_type IN ('silver', 'platinum') AND purity = 'STANDARD')
  )
);

CREATE INDEX IF NOT EXISTS metal_rates_lookup_idx
  ON public.metal_rates(metal_type, purity, effective_from DESC, id DESC);

CREATE OR REPLACE VIEW public.current_metal_rates AS
SELECT DISTINCT ON (metal_type, purity) *
FROM public.metal_rates
WHERE effective_from <= NOW()
ORDER BY metal_type, purity, effective_from DESC, id DESC;

CREATE OR REPLACE FUNCTION public.metal_rates_append_only()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Metal rate history cannot be changed. Enter a new rate instead.';
END;
$$;

DROP TRIGGER IF EXISTS metal_rates_no_update ON public.metal_rates;
CREATE TRIGGER metal_rates_no_update
  BEFORE UPDATE OR DELETE ON public.metal_rates
  FOR EACH ROW EXECUTE FUNCTION public.metal_rates_append_only();

-- ----------------------------------------------------------------------------
-- 4. Scheme ("Schema") rules — one small JSON document on store_settings
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS scheme_rules JSONB;

-- ----------------------------------------------------------------------------
-- 5. Savings schemes, installments and redemptions
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.scheme_number_seq START WITH 1;
CREATE SEQUENCE IF NOT EXISTS public.scheme_receipt_seq START WITH 1;

CREATE TABLE IF NOT EXISTS public.jewellery_schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_number TEXT NOT NULL UNIQUE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  scheme_name TEXT NOT NULL,
  monthly_amount NUMERIC(12,2) NOT NULL CHECK (monthly_amount > 0),
  duration_months INTEGER NOT NULL CHECK (duration_months > 0),
  total_installments INTEGER NOT NULL CHECK (total_installments > 0),
  start_date DATE NOT NULL,
  maturity_date DATE NOT NULL,
  benefit_type TEXT NOT NULL DEFAULT 'making' CHECK (benefit_type IN ('making', 'wastage', 'both')),
  making_benefit_value NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (making_benefit_value >= 0),
  making_benefit_unit TEXT NOT NULL DEFAULT 'percent' CHECK (making_benefit_unit IN ('percent', 'fixed')),
  wastage_benefit_value NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (wastage_benefit_value >= 0),
  wastage_benefit_unit TEXT NOT NULL DEFAULT 'percent' CHECK (wastage_benefit_unit IN ('percent', 'fixed')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'matured', 'redeemed', 'cancelled')),
  installments_paid INTEGER NOT NULL DEFAULT 0,
  total_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_redeemed NUMERIC(12,2) NOT NULL DEFAULT 0,
  benefit_used BOOLEAN NOT NULL DEFAULT FALSE,
  next_due_date DATE,
  notes TEXT NOT NULL DEFAULT '',
  transfer_history JSONB NOT NULL DEFAULT '[]'::JSONB,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT jewellery_schemes_balance_check CHECK (amount_redeemed >= 0 AND amount_redeemed <= total_paid)
);

-- Savings plan: installments every day / week / month, or a single one-time deposit.
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'monthly';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jewellery_schemes_frequency_check') THEN
    ALTER TABLE public.jewellery_schemes ADD CONSTRAINT jewellery_schemes_frequency_check
      CHECK (frequency IN ('daily', 'weekly', 'monthly', 'one_time'));
  END IF;
END $$;

-- Gold accumulated: each installment records the gold rate it was paid at and the grams it
-- buys; the scheme keeps the running total. The purity is fixed by the first payment.
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS gold_purity TEXT NOT NULL DEFAULT '22K';
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS total_grams NUMERIC(12,3) NOT NULL DEFAULT 0;
-- Cancel / resume history: [{ action, at, by, reason }]
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS status_history JSONB NOT NULL DEFAULT '[]'::JSONB;
-- Grams already used on bills (kept in step with amount_redeemed).
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS grams_redeemed NUMERIC(12,3) NOT NULL DEFAULT 0;
-- Closed before all installments were paid (see close_scheme_early).
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS closed_early_at TIMESTAMPTZ;
-- Gram-based redemption: NULL = by the rule (scheme at least 6 months old), TRUE / FALSE = set by the admin.
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS allow_gram_redemption BOOLEAN;
-- The making / wastage benefit no longer applies (closed early).
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS benefit_forfeited BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS jewellery_schemes_phone_idx ON public.jewellery_schemes(phone);
CREATE INDEX IF NOT EXISTS jewellery_schemes_status_idx ON public.jewellery_schemes(status);
CREATE INDEX IF NOT EXISTS jewellery_schemes_next_due_idx ON public.jewellery_schemes(next_due_date) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.scheme_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id UUID NOT NULL REFERENCES public.jewellery_schemes(id) ON DELETE RESTRICT,
  installment_number INTEGER NOT NULL CHECK (installment_number > 0),
  due_date DATE NOT NULL,
  amount_due NUMERIC(12,2) NOT NULL CHECK (amount_due > 0),
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_date TIMESTAMPTZ,
  payment_method TEXT,
  receipt_number TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT scheme_installments_unique UNIQUE (scheme_id, installment_number)
);

ALTER TABLE public.scheme_installments ADD COLUMN IF NOT EXISTS gold_rate NUMERIC(12,2);
ALTER TABLE public.scheme_installments ADD COLUMN IF NOT EXISTS gold_purity TEXT;
ALTER TABLE public.scheme_installments ADD COLUMN IF NOT EXISTS gold_grams NUMERIC(12,3);

CREATE INDEX IF NOT EXISTS scheme_installments_scheme_idx ON public.scheme_installments(scheme_id, installment_number);
CREATE INDEX IF NOT EXISTS scheme_installments_paid_idx ON public.scheme_installments(payment_date DESC) WHERE status = 'paid';

-- A paid installment is a permanent payment record: it can never be edited or deleted.
CREATE OR REPLACE FUNCTION public.scheme_installments_protect_paid()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'paid' THEN
    RAISE EXCEPTION 'Installment % of this scheme is already paid and cannot be changed.', OLD.installment_number;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS scheme_installments_protect ON public.scheme_installments;
CREATE TRIGGER scheme_installments_protect
  BEFORE UPDATE OR DELETE ON public.scheme_installments
  FOR EACH ROW EXECUTE FUNCTION public.scheme_installments_protect_paid();

CREATE TABLE IF NOT EXISTS public.scheme_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_id UUID NOT NULL REFERENCES public.jewellery_schemes(id) ON DELETE RESTRICT,
  invoice_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  invoice_no TEXT,
  amount_used NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (amount_used >= 0),
  benefit_applied NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (benefit_applied >= 0),
  balance_after NUMERIC(12,2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'reversed')),
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL DEFAULT 'Admin'
);

CREATE INDEX IF NOT EXISTS scheme_redemptions_scheme_idx ON public.scheme_redemptions(scheme_id, redeemed_at DESC);

-- How the redemption was made: by value, or by grams at today's rate. amount_used is what went on
-- the bill; contribution_used is the part of the money paid in that it used up.
ALTER TABLE public.scheme_redemptions ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'value';
ALTER TABLE public.scheme_redemptions ADD COLUMN IF NOT EXISTS contribution_used NUMERIC(12,2);
ALTER TABLE public.scheme_redemptions ADD COLUMN IF NOT EXISTS grams_used NUMERIC(12,3);
ALTER TABLE public.scheme_redemptions ADD COLUMN IF NOT EXISTS gold_rate NUMERIC(12,2);

-- ----------------------------------------------------------------------------
-- 6. Scheme redemption details on invoices (orders)
-- ----------------------------------------------------------------------------
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_id UUID REFERENCES public.jewellery_schemes(id) ON DELETE SET NULL;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_number TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_amount_used NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_discount NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_balance_after NUMERIC(12,2);

-- ----------------------------------------------------------------------------
-- 7. Scheme RPCs (atomic, row-locked)
-- ----------------------------------------------------------------------------

-- Status for a scheme whose installments are all paid.
CREATE OR REPLACE FUNCTION public.scheme_paid_status(p_maturity DATE)
RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_maturity <= CURRENT_DATE THEN 'matured' ELSE 'completed' END;
$$;

-- Finds the customer by phone (updating the name if given) or creates them.
CREATE OR REPLACE FUNCTION public.jewellery_upsert_customer(p_phone TEXT, p_name TEXT)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id UUID;
  v_name TEXT := COALESCE(BTRIM(p_name), '');
BEGIN
  SELECT id INTO v_id FROM public.customers WHERE phone = p_phone ORDER BY created_at LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_name <> '' THEN
      UPDATE public.customers SET name = v_name, updated_at = NOW() WHERE id = v_id;
    END IF;
    RETURN v_id;
  END IF;
  INSERT INTO public.customers (phone, name) VALUES (p_phone, v_name) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Earlier version without the plan (frequency) parameter.
DROP FUNCTION IF EXISTS public.create_jewellery_scheme(TEXT, TEXT, TEXT, NUMERIC, INTEGER, INTEGER, DATE, DATE, TEXT, NUMERIC, TEXT, NUMERIC, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_jewellery_scheme(
  p_phone TEXT,
  p_customer_name TEXT,
  p_scheme_name TEXT,
  p_monthly_amount NUMERIC,
  p_total_installments INTEGER,
  p_duration_months INTEGER,
  p_start_date DATE,
  p_maturity_date DATE,
  p_benefit_type TEXT,
  p_making_benefit_value NUMERIC,
  p_making_benefit_unit TEXT,
  p_wastage_benefit_value NUMERIC,
  p_wastage_benefit_unit TEXT,
  p_created_by TEXT DEFAULT 'Admin',
  p_notes TEXT DEFAULT '',
  p_frequency TEXT DEFAULT 'monthly'
)
RETURNS public.jewellery_schemes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_phone TEXT := BTRIM(COALESCE(p_phone, ''));
  v_freq TEXT := COALESCE(NULLIF(BTRIM(p_frequency), ''), 'monthly');
  v_customer_id UUID;
  v_scheme public.jewellery_schemes;
  v_number TEXT;
  i INTEGER;
BEGIN
  IF v_phone = '' THEN RAISE EXCEPTION 'Customer phone number is required.'; END IF;
  IF COALESCE(p_monthly_amount, 0) <= 0 THEN RAISE EXCEPTION 'Monthly installment must be greater than zero.'; END IF;
  IF COALESCE(p_total_installments, 0) <= 0 THEN RAISE EXCEPTION 'Number of installments must be at least 1.'; END IF;
  IF v_freq NOT IN ('daily', 'weekly', 'monthly', 'one_time') THEN RAISE EXCEPTION 'Invalid savings plan: %.', v_freq; END IF;
  IF v_freq = 'one_time' AND p_total_installments <> 1 THEN RAISE EXCEPTION 'A one-time deposit has exactly one payment.'; END IF;
  IF p_start_date IS NULL OR p_maturity_date IS NULL OR p_maturity_date < p_start_date THEN
    RAISE EXCEPTION 'Maturity date must be on or after the start date.';
  END IF;

  -- Reuse the existing customer record (keyed by phone) or create it.
  v_customer_id := public.jewellery_upsert_customer(v_phone, p_customer_name);

  LOOP
    v_number := 'SCH' || LPAD(nextval('public.scheme_number_seq')::TEXT, 6, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.jewellery_schemes WHERE scheme_number = v_number);
  END LOOP;

  INSERT INTO public.jewellery_schemes (
    scheme_number, customer_id, customer_name, phone, scheme_name, monthly_amount,
    duration_months, total_installments, start_date, maturity_date, benefit_type,
    making_benefit_value, making_benefit_unit, wastage_benefit_value, wastage_benefit_unit,
    status, next_due_date, notes, created_by, frequency
  ) VALUES (
    v_number, v_customer_id, COALESCE(BTRIM(p_customer_name), ''), v_phone, BTRIM(p_scheme_name), p_monthly_amount,
    COALESCE(p_duration_months, p_total_installments), p_total_installments, p_start_date, p_maturity_date,
    COALESCE(p_benefit_type, 'making'),
    COALESCE(p_making_benefit_value, 0), COALESCE(p_making_benefit_unit, 'percent'),
    COALESCE(p_wastage_benefit_value, 0), COALESCE(p_wastage_benefit_unit, 'percent'),
    'active', p_start_date, COALESCE(p_notes, ''), COALESCE(p_created_by, 'Admin'), v_freq
  ) RETURNING * INTO v_scheme;

  FOR i IN 1..p_total_installments LOOP
    INSERT INTO public.scheme_installments (scheme_id, installment_number, due_date, amount_due)
    VALUES (v_scheme.id, i, CASE v_freq
      WHEN 'daily' THEN p_start_date + (i - 1)
      WHEN 'weekly' THEN p_start_date + 7 * (i - 1)
      ELSE (p_start_date + make_interval(months => i - 1))::DATE
    END, p_monthly_amount);
  END LOOP;

  RETURN v_scheme;
END;
$$;

-- Earlier version without the gold rate parameters.
DROP FUNCTION IF EXISTS public.record_scheme_installment(UUID, TEXT, TEXT, TEXT);

-- Collects the next pending installment and records the gold it buys:
-- grams = amount / gold rate. The rate is the one given (the counter can adjust it),
-- else today's rate for the scheme's purity. The first payment fixes the purity.
CREATE OR REPLACE FUNCTION public.record_scheme_installment(
  p_scheme_id UUID,
  p_payment_method TEXT,
  p_created_by TEXT DEFAULT 'Admin',
  p_notes TEXT DEFAULT '',
  p_gold_rate NUMERIC DEFAULT NULL,
  p_gold_purity TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
  v_inst public.scheme_installments;
  v_receipt TEXT;
  v_next_due DATE;
  v_status TEXT;
  v_purity TEXT;
  v_rate NUMERIC;
  v_grams NUMERIC;
BEGIN
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF v_scheme.status <> 'active' THEN
    RAISE EXCEPTION 'Scheme % is %, no further installments can be collected.', v_scheme.scheme_number, v_scheme.status;
  END IF;

  SELECT * INTO v_inst FROM public.scheme_installments
  WHERE scheme_id = p_scheme_id AND status = 'pending'
  ORDER BY installment_number
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'All installments of this scheme are already paid.'; END IF;

  v_purity := CASE
    WHEN v_scheme.installments_paid = 0 AND UPPER(BTRIM(COALESCE(p_gold_purity, ''))) IN ('24K', '22K', '20K', '18K', '14K')
      THEN UPPER(BTRIM(p_gold_purity))
    ELSE COALESCE(NULLIF(v_scheme.gold_purity, ''), '22K')
  END;
  v_rate := CASE WHEN COALESCE(p_gold_rate, 0) > 0 THEN ROUND(p_gold_rate, 2) END;
  IF v_rate IS NULL THEN
    SELECT rate_per_gram INTO v_rate FROM public.current_metal_rates WHERE metal_type = 'gold' AND purity = v_purity;
  END IF;
  v_grams := CASE WHEN v_rate > 0 THEN ROUND(v_inst.amount_due / v_rate, 3) END;

  LOOP
    v_receipt := 'SR' || LPAD(nextval('public.scheme_receipt_seq')::TEXT, 7, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.scheme_installments WHERE receipt_number = v_receipt);
  END LOOP;

  UPDATE public.scheme_installments
  SET status = 'paid',
      amount_paid = v_inst.amount_due,
      payment_date = NOW(),
      payment_method = COALESCE(NULLIF(BTRIM(p_payment_method), ''), 'cash'),
      receipt_number = v_receipt,
      created_by = COALESCE(p_created_by, 'Admin'),
      notes = COALESCE(p_notes, ''),
      gold_rate = v_rate,
      gold_purity = CASE WHEN v_rate IS NOT NULL THEN v_purity END,
      gold_grams = v_grams
  WHERE id = v_inst.id
  RETURNING * INTO v_inst;

  SELECT MIN(due_date) INTO v_next_due FROM public.scheme_installments
  WHERE scheme_id = p_scheme_id AND status = 'pending';

  v_status := CASE WHEN v_next_due IS NULL THEN public.scheme_paid_status(v_scheme.maturity_date) ELSE 'active' END;

  UPDATE public.jewellery_schemes
  SET installments_paid = installments_paid + 1,
      total_paid = total_paid + v_inst.amount_paid,
      gold_purity = v_purity,
      total_grams = total_grams + COALESCE(v_grams, 0),
      next_due_date = v_next_due,
      status = v_status,
      updated_at = NOW()
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;

  RETURN json_build_object('installment', row_to_json(v_inst), 'scheme', row_to_json(v_scheme));
END;
$$;

-- Reserves scheme balance / benefit for a bill. Called before the order is
-- created; linked to the order afterwards, or reversed if the bill fails.
--   value mode: the amount used comes out of the money paid in.
--   grams mode: the grams saved are valued at today's rate for the scheme's purity, so the
--               customer gets the gold they saved even if the rate has gone up. Allowed when
--               the admin turned it on for the scheme, or (by default) once the scheme is at
--               least p_min_gram_months old: a scheme closed before that is value-only.
-- Both modes keep the rupee and gram balances in step (the part used of one is used of the other).

-- Earlier version without the redemption mode.
DROP FUNCTION IF EXISTS public.redeem_jewellery_scheme(UUID, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, INTEGER, TEXT);

CREATE OR REPLACE FUNCTION public.redeem_jewellery_scheme(
  p_scheme_id UUID,
  p_amount NUMERIC,
  p_benefit_amount NUMERIC,
  p_allow_partial BOOLEAN DEFAULT TRUE,
  p_require_maturity BOOLEAN DEFAULT FALSE,
  p_expiry_months INTEGER DEFAULT 0,
  p_created_by TEXT DEFAULT 'Admin',
  p_mode TEXT DEFAULT 'value',
  p_min_gram_months INTEGER DEFAULT 6
)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
  v_status TEXT;
  v_balance NUMERIC;
  v_grams_left NUMERIC;
  v_amount NUMERIC := ROUND(COALESCE(p_amount, 0), 2);
  v_benefit NUMERIC := ROUND(COALESCE(p_benefit_amount, 0), 2);
  v_mode TEXT := CASE WHEN p_mode = 'grams' THEN 'grams' ELSE 'value' END;
  v_rate NUMERIC;
  v_value_available NUMERIC;
  v_grams_used NUMERIC := 0;
  v_contribution NUMERIC;
  v_redemption public.scheme_redemptions;
BEGIN
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;

  v_status := CASE WHEN v_scheme.status IN ('completed', 'matured')
                   THEN public.scheme_paid_status(v_scheme.maturity_date)
                   ELSE v_scheme.status END;
  IF v_status NOT IN ('completed', 'matured') THEN
    RAISE EXCEPTION 'Scheme % is not eligible for redemption (status: %).', v_scheme.scheme_number, v_scheme.status;
  END IF;
  -- A scheme closed early is redeemable straight away.
  IF p_require_maturity AND v_status <> 'matured' AND v_scheme.closed_early_at IS NULL THEN
    RAISE EXCEPTION 'Scheme % can only be redeemed on or after its maturity date (%).', v_scheme.scheme_number, v_scheme.maturity_date;
  END IF;
  IF COALESCE(p_expiry_months, 0) > 0
     AND (v_scheme.maturity_date + make_interval(months => p_expiry_months))::DATE < CURRENT_DATE THEN
    RAISE EXCEPTION 'Scheme % expired and can no longer be redeemed.', v_scheme.scheme_number;
  END IF;

  v_balance := v_scheme.total_paid - v_scheme.amount_redeemed;
  v_grams_left := GREATEST(0, v_scheme.total_grams - v_scheme.grams_redeemed);
  IF v_amount < 0 OR v_benefit < 0 THEN RAISE EXCEPTION 'Redemption amounts cannot be negative.'; END IF;
  IF v_benefit > 0 AND v_scheme.benefit_used THEN
    RAISE EXCEPTION 'The benefit of scheme % has already been used.', v_scheme.scheme_number;
  END IF;
  IF v_benefit > 0 AND v_scheme.benefit_forfeited THEN
    RAISE EXCEPTION 'Scheme % was closed early, so its benefit does not apply.', v_scheme.scheme_number;
  END IF;
  IF v_amount = 0 AND v_benefit = 0 THEN RAISE EXCEPTION 'Nothing to redeem.'; END IF;

  IF v_mode = 'grams' THEN
    IF NOT (v_scheme.allow_gram_redemption IS TRUE
            OR (v_scheme.allow_gram_redemption IS NULL
                AND (v_scheme.start_date + make_interval(months => GREATEST(0, COALESCE(p_min_gram_months, 6))))::DATE
                    <= COALESCE(v_scheme.closed_early_at::DATE, CURRENT_DATE))) THEN
      RAISE EXCEPTION 'Scheme % can only be redeemed by value (closed before % months).', v_scheme.scheme_number, COALESCE(p_min_gram_months, 6);
    END IF;
    IF v_grams_left <= 0 THEN RAISE EXCEPTION 'Scheme % has no gold grams recorded.', v_scheme.scheme_number; END IF;
    SELECT rate_per_gram INTO v_rate FROM public.current_metal_rates WHERE metal_type = 'gold' AND purity = v_scheme.gold_purity;
    IF COALESCE(v_rate, 0) <= 0 THEN RAISE EXCEPTION 'No % gold rate is set for today.', v_scheme.gold_purity; END IF;
    v_value_available := ROUND(v_grams_left * v_rate, 2);
    IF v_amount > v_value_available THEN
      RAISE EXCEPTION 'Only % (% g at %/g) is available in scheme %.', v_value_available, v_grams_left, v_rate, v_scheme.scheme_number;
    END IF;
    IF NOT p_allow_partial AND v_amount <> v_value_available THEN
      RAISE EXCEPTION 'Partial redemption is not allowed: all % g (%) must be used.', v_grams_left, v_value_available;
    END IF;
    IF v_amount >= v_value_available THEN
      v_grams_used := v_grams_left;
      v_contribution := v_balance;
    ELSE
      v_grams_used := ROUND(v_amount / v_rate, 3);
      v_contribution := ROUND(v_balance * v_grams_used / v_grams_left, 2);
    END IF;
  ELSE
    IF v_amount > v_balance THEN
      RAISE EXCEPTION 'Only % is available in scheme %.', v_balance, v_scheme.scheme_number;
    END IF;
    IF NOT p_allow_partial AND v_amount > 0 AND v_amount <> v_balance THEN
      RAISE EXCEPTION 'Partial redemption is not allowed: the full balance of % must be used.', v_balance;
    END IF;
    v_contribution := v_amount;
    v_grams_used := CASE WHEN v_balance > 0 THEN
                      CASE WHEN v_amount >= v_balance THEN v_grams_left ELSE ROUND(v_grams_left * v_amount / v_balance, 3) END
                    ELSE 0 END;
  END IF;

  UPDATE public.jewellery_schemes
  SET amount_redeemed = amount_redeemed + v_contribution,
      grams_redeemed = LEAST(total_grams, grams_redeemed + v_grams_used),
      benefit_used = benefit_used OR v_benefit > 0,
      status = CASE WHEN total_paid - (amount_redeemed + v_contribution) <= 0 THEN 'redeemed' ELSE v_status END,
      updated_at = NOW()
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;

  INSERT INTO public.scheme_redemptions (scheme_id, amount_used, benefit_applied, balance_after, created_by,
                                         mode, contribution_used, grams_used, gold_rate)
  VALUES (p_scheme_id, v_amount, v_benefit, v_scheme.total_paid - v_scheme.amount_redeemed, COALESCE(p_created_by, 'Admin'),
          v_mode, v_contribution, v_grams_used, v_rate)
  RETURNING * INTO v_redemption;

  RETURN json_build_object('redemption', row_to_json(v_redemption), 'scheme', row_to_json(v_scheme));
END;
$$;

CREATE OR REPLACE FUNCTION public.link_scheme_redemption(p_redemption_id UUID, p_order_id UUID, p_invoice_no TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.scheme_redemptions
  SET invoice_id = p_order_id, invoice_no = p_invoice_no
  WHERE id = p_redemption_id AND status = 'applied';
END;
$$;

-- Releases a reservation whose bill was never created. Linked redemptions
-- (with an invoice) are permanent and cannot be reversed here.
CREATE OR REPLACE FUNCTION public.reverse_scheme_redemption(p_redemption_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_red public.scheme_redemptions;
  v_scheme public.jewellery_schemes;
BEGIN
  SELECT * INTO v_red FROM public.scheme_redemptions WHERE id = p_redemption_id FOR UPDATE;
  IF NOT FOUND OR v_red.status <> 'applied' THEN RETURN; END IF;
  IF v_red.invoice_id IS NOT NULL THEN
    RAISE EXCEPTION 'This redemption is already on an invoice and cannot be reversed.';
  END IF;

  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = v_red.scheme_id FOR UPDATE;

  UPDATE public.jewellery_schemes
  SET amount_redeemed = GREATEST(0, amount_redeemed - COALESCE(v_red.contribution_used, v_red.amount_used)),
      grams_redeemed = GREATEST(0, grams_redeemed - COALESCE(v_red.grams_used, 0)),
      benefit_used = CASE WHEN v_red.benefit_applied > 0 THEN FALSE ELSE benefit_used END,
      status = CASE WHEN status = 'redeemed' THEN public.scheme_paid_status(maturity_date) ELSE status END,
      updated_at = NOW()
  WHERE id = v_red.scheme_id;

  UPDATE public.scheme_redemptions SET status = 'reversed' WHERE id = p_redemption_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_jewellery_scheme(p_scheme_id UUID, p_reason TEXT, p_created_by TEXT DEFAULT 'Admin')
RETURNS public.jewellery_schemes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
BEGIN
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF v_scheme.status IN ('redeemed', 'cancelled') THEN
    RAISE EXCEPTION 'Scheme % is already %.', v_scheme.scheme_number, v_scheme.status;
  END IF;
  IF v_scheme.amount_redeemed > 0 THEN
    RAISE EXCEPTION 'Scheme % has been partly redeemed and cannot be cancelled.', v_scheme.scheme_number;
  END IF;

  UPDATE public.jewellery_schemes
  SET status = 'cancelled', cancelled_at = NOW(),
      cancel_reason = COALESCE(p_reason, '') || CASE WHEN p_created_by IS NOT NULL THEN ' (by ' || p_created_by || ')' ELSE '' END,
      next_due_date = NULL, updated_at = NOW(),
      status_history = status_history || jsonb_build_array(jsonb_build_object(
        'action', 'cancelled', 'at', NOW(), 'by', COALESCE(p_created_by, 'Admin'), 'reason', COALESCE(p_reason, '')))
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;
  RETURN v_scheme;
END;
$$;

-- Re-opens a cancelled scheme. Paid installments stay as they are. With p_reschedule the
-- remaining installments are moved so the next one is due on the resume date (same plan
-- spacing), and the maturity date moves by the same number of days.
CREATE OR REPLACE FUNCTION public.resume_jewellery_scheme(p_scheme_id UUID, p_reason TEXT, p_reschedule BOOLEAN DEFAULT TRUE, p_created_by TEXT DEFAULT 'Admin')
RETURNS public.jewellery_schemes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
  v_first_due DATE;
  v_shift INTEGER := 0;
  v_next_due DATE;
  r RECORD;
  k INTEGER := 0;
BEGIN
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF v_scheme.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Scheme % is %, only a cancelled scheme can be resumed.', v_scheme.scheme_number, v_scheme.status;
  END IF;

  SELECT MIN(due_date) INTO v_first_due FROM public.scheme_installments WHERE scheme_id = p_scheme_id AND status = 'pending';
  IF p_reschedule AND v_first_due IS NOT NULL AND v_first_due < CURRENT_DATE THEN
    v_shift := CURRENT_DATE - v_first_due;
    FOR r IN SELECT id FROM public.scheme_installments WHERE scheme_id = p_scheme_id AND status = 'pending' ORDER BY installment_number FOR UPDATE LOOP
      UPDATE public.scheme_installments
      SET due_date = CASE v_scheme.frequency
        WHEN 'daily' THEN CURRENT_DATE + k
        WHEN 'weekly' THEN CURRENT_DATE + 7 * k
        ELSE (CURRENT_DATE + make_interval(months => k))::DATE
      END
      WHERE id = r.id;
      k := k + 1;
    END LOOP;
  END IF;

  SELECT MIN(due_date) INTO v_next_due FROM public.scheme_installments WHERE scheme_id = p_scheme_id AND status = 'pending';

  UPDATE public.jewellery_schemes
  SET maturity_date = maturity_date + v_shift,
      status = CASE WHEN v_next_due IS NULL THEN public.scheme_paid_status(maturity_date + v_shift) ELSE 'active' END,
      next_due_date = v_next_due,
      cancelled_at = NULL,
      cancel_reason = NULL,
      updated_at = NOW(),
      status_history = status_history || jsonb_build_array(jsonb_build_object(
        'action', 'resumed', 'at', NOW(), 'by', COALESCE(p_created_by, 'Admin'), 'reason', COALESCE(p_reason, ''),
        'rescheduled_days', v_shift))
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;
  RETURN v_scheme;
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_jewellery_scheme(p_scheme_id UUID, p_phone TEXT, p_customer_name TEXT, p_created_by TEXT DEFAULT 'Admin')
RETURNS public.jewellery_schemes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
  v_phone TEXT := BTRIM(COALESCE(p_phone, ''));
  v_customer_id UUID;
BEGIN
  IF v_phone = '' THEN RAISE EXCEPTION 'New customer phone number is required.'; END IF;
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF v_scheme.status IN ('redeemed', 'cancelled') THEN
    RAISE EXCEPTION 'Scheme % is % and cannot be transferred.', v_scheme.scheme_number, v_scheme.status;
  END IF;

  v_customer_id := public.jewellery_upsert_customer(v_phone, p_customer_name);

  UPDATE public.jewellery_schemes
  SET transfer_history = transfer_history || jsonb_build_array(jsonb_build_object(
        'from_phone', phone, 'from_name', customer_name, 'to_phone', v_phone,
        'to_name', COALESCE(BTRIM(p_customer_name), ''), 'at', NOW(), 'by', COALESCE(p_created_by, 'Admin'))),
      customer_id = v_customer_id,
      phone = v_phone,
      customer_name = COALESCE(NULLIF(BTRIM(p_customer_name), ''), customer_name),
      updated_at = NOW()
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;
  RETURN v_scheme;
END;
$$;

-- Promotes paid-up schemes to "matured" once their maturity date arrives.
CREATE OR REPLACE FUNCTION public.refresh_scheme_maturity()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.jewellery_schemes
  SET status = 'matured', updated_at = NOW()
  WHERE status = 'completed' AND maturity_date <= CURRENT_DATE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_jewellery_scheme(TEXT, TEXT, TEXT, NUMERIC, INTEGER, INTEGER, DATE, DATE, TEXT, NUMERIC, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_scheme_installment(UUID, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resume_jewellery_scheme(UUID, TEXT, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_jewellery_scheme(UUID, NUMERIC, NUMERIC, BOOLEAN, BOOLEAN, INTEGER, TEXT, TEXT, INTEGER) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_scheme_redemption(UUID, UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_scheme_redemption(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_jewellery_scheme(UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_jewellery_scheme(UUID, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_scheme_maturity() TO anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8. Row level security — same portal model as the rest of the schema
-- ----------------------------------------------------------------------------
ALTER TABLE public.metal_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jewellery_schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheme_installments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheme_redemptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS metal_rates_portal_manage ON public.metal_rates;
CREATE POLICY metal_rates_portal_manage ON public.metal_rates FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS jewellery_schemes_portal_manage ON public.jewellery_schemes;
CREATE POLICY jewellery_schemes_portal_manage ON public.jewellery_schemes FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS scheme_installments_portal_manage ON public.scheme_installments;
CREATE POLICY scheme_installments_portal_manage ON public.scheme_installments FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS scheme_redemptions_portal_manage ON public.scheme_redemptions;
CREATE POLICY scheme_redemptions_portal_manage ON public.scheme_redemptions FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

GRANT SELECT ON public.current_metal_rates TO anon, authenticated;

-- Live updates for the POS when rates change.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'metal_rates'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.metal_rates;
  END IF;
END $$;

-- ============================================================================
-- 9. More jewellery item details
-- ============================================================================
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS other_weight NUMERIC(12,3) NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS hallmark_status TEXT;
-- Optional stone / diamond details: { type, count, value, carat, clarity, colour, cut, certificate }
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stone_details JSONB;

-- ============================================================================
-- 10. Invoice / permission settings
-- ============================================================================
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS gstin TEXT NOT NULL DEFAULT '';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS state_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS state_code TEXT NOT NULL DEFAULT '';
-- { staffMaxDiscountPercent, staffCanCustomiseSchemes }
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS pos_permissions JSONB;

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_gstin TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS exchange_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS advance_amount_used NUMERIC(12,2) NOT NULL DEFAULT 0;
-- Amount collected at the counter (total minus scheme, advance and old-gold adjustments).
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(12,2);

-- ============================================================================
-- 11. Audit log — append-only record of sensitive changes
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT NOT NULL DEFAULT '',
  old_value JSONB,
  new_value JSONB,
  user_name TEXT NOT NULL DEFAULT 'System',
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON public.audit_logs(created_at DESC);

CREATE OR REPLACE FUNCTION public.audit_logs_append_only()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries cannot be changed or deleted.';
END;
$$;
DROP TRIGGER IF EXISTS audit_logs_no_change ON public.audit_logs;
CREATE TRIGGER audit_logs_no_change
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_append_only();

-- Every metal rate change is logged by the database itself (old -> new).
CREATE OR REPLACE FUNCTION public.audit_metal_rate_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prev NUMERIC;
BEGIN
  SELECT rate_per_gram INTO v_prev FROM public.metal_rates
  WHERE metal_type = NEW.metal_type AND purity = NEW.purity AND id <> NEW.id AND effective_from <= NEW.effective_from
  ORDER BY effective_from DESC, id DESC LIMIT 1;
  INSERT INTO public.audit_logs (action, entity_type, entity_id, old_value, new_value, user_name, note)
  VALUES ('metal_rate_changed', 'metal_rate', NEW.metal_type || ':' || NEW.purity,
          CASE WHEN v_prev IS NULL THEN NULL ELSE jsonb_build_object('rate_per_gram', v_prev) END,
          jsonb_build_object('rate_per_gram', NEW.rate_per_gram, 'effective_from', NEW.effective_from),
          NEW.created_by, NEW.note);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS metal_rates_audit ON public.metal_rates;
CREATE TRIGGER metal_rates_audit AFTER INSERT ON public.metal_rates
  FOR EACH ROW EXECUTE FUNCTION public.audit_metal_rate_insert();

-- ============================================================================
-- 12. Customer advances (advance payments usable on later bills)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.advance_receipt_seq START WITH 1;
CREATE TABLE IF NOT EXISTS public.customer_advances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL UNIQUE DEFAULT ('ADV' || LPAD(nextval('public.advance_receipt_seq')::TEXT, 6, '0')),
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  amount_used NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  purpose TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'payment' CHECK (source IN ('payment', 'exchange')),
  source_ref TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT customer_advances_used_check CHECK (amount_used >= 0 AND amount_used <= amount)
);
CREATE INDEX IF NOT EXISTS customer_advances_phone_idx ON public.customer_advances(phone);

CREATE TABLE IF NOT EXISTS public.advance_usages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advance_id UUID NOT NULL REFERENCES public.customer_advances(id) ON DELETE RESTRICT,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  invoice_no TEXT,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'reversed')),
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS advance_usages_advance_idx ON public.advance_usages(advance_id);

-- Reserves part of an advance for a bill (row-locked so it can never be used twice).
CREATE OR REPLACE FUNCTION public.reserve_customer_advance(p_advance_id UUID, p_amount NUMERIC, p_created_by TEXT DEFAULT 'Admin')
RETURNS public.advance_usages
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_adv public.customer_advances;
  v_amount NUMERIC := ROUND(COALESCE(p_amount, 0), 2);
  v_usage public.advance_usages;
BEGIN
  SELECT * INTO v_adv FROM public.customer_advances WHERE id = p_advance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advance not found.'; END IF;
  IF v_adv.status <> 'active' THEN RAISE EXCEPTION 'Advance % is %.', v_adv.receipt_number, v_adv.status; END IF;
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Advance amount to use must be greater than zero.'; END IF;
  IF v_amount > v_adv.amount - v_adv.amount_used THEN
    RAISE EXCEPTION 'Only % is left on advance %.', v_adv.amount - v_adv.amount_used, v_adv.receipt_number;
  END IF;
  UPDATE public.customer_advances
  SET amount_used = amount_used + v_amount,
      status = CASE WHEN amount_used + v_amount >= amount THEN 'used' ELSE 'active' END,
      updated_at = NOW()
  WHERE id = p_advance_id;
  INSERT INTO public.advance_usages (advance_id, amount, created_by)
  VALUES (p_advance_id, v_amount, COALESCE(p_created_by, 'Admin'))
  RETURNING * INTO v_usage;
  RETURN v_usage;
END;
$$;

CREATE OR REPLACE FUNCTION public.link_advance_usage(p_usage_id UUID, p_order_id UUID, p_invoice_no TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.advance_usages SET order_id = p_order_id, invoice_no = p_invoice_no
  WHERE id = p_usage_id AND status = 'applied';
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_advance_usage(p_usage_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_use public.advance_usages;
BEGIN
  SELECT * INTO v_use FROM public.advance_usages WHERE id = p_usage_id FOR UPDATE;
  IF NOT FOUND OR v_use.status <> 'applied' THEN RETURN; END IF;
  IF v_use.order_id IS NOT NULL THEN RAISE EXCEPTION 'This advance is already on an invoice.'; END IF;
  UPDATE public.customer_advances
  SET amount_used = GREATEST(0, amount_used - v_use.amount), status = 'active', updated_at = NOW()
  WHERE id = v_use.advance_id;
  UPDATE public.advance_usages SET status = 'reversed' WHERE id = p_usage_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_customer_advance(p_advance_id UUID, p_reason TEXT, p_created_by TEXT DEFAULT 'Admin')
RETURNS public.customer_advances
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_adv public.customer_advances;
BEGIN
  SELECT * INTO v_adv FROM public.customer_advances WHERE id = p_advance_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Advance not found.'; END IF;
  IF v_adv.amount_used > 0 THEN RAISE EXCEPTION 'Advance % has already been used on a bill.', v_adv.receipt_number; END IF;
  IF v_adv.status <> 'active' THEN RAISE EXCEPTION 'Advance % is already %.', v_adv.receipt_number, v_adv.status; END IF;
  UPDATE public.customer_advances
  SET status = 'cancelled',
      notes = BTRIM(notes || ' Cancelled: ' || COALESCE(p_reason, '') || ' (by ' || COALESCE(p_created_by, 'Admin') || ')'),
      updated_at = NOW()
  WHERE id = p_advance_id RETURNING * INTO v_adv;
  RETURN v_adv;
END;
$$;

-- ============================================================================
-- 13. Old gold exchange (taken in part-payment, linked to the bill)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.old_gold_seq START WITH 1;
CREATE TABLE IF NOT EXISTS public.old_gold_exchanges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exchange_number TEXT NOT NULL UNIQUE DEFAULT ('OG' || LPAD(nextval('public.old_gold_seq')::TEXT, 6, '0')),
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  invoice_no TEXT,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  metal_type TEXT NOT NULL DEFAULT 'gold',
  purity TEXT NOT NULL DEFAULT '',
  tested_purity NUMERIC(6,2),
  gross_weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  stone_weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  melting_deduction_percent NUMERIC(6,2) NOT NULL DEFAULT 0,
  exchange_rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_value NUMERIC(12,2) NOT NULL CHECK (net_value >= 0),
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS old_gold_exchanges_order_idx ON public.old_gold_exchanges(order_id);
CREATE INDEX IF NOT EXISTS old_gold_exchanges_phone_idx ON public.old_gold_exchanges(phone);

-- Where the old gold came from:
--   billing = taken as part-payment on a bill (linked to that invoice)
--   counter = bought at the Sales Desk without a bill; the customer is either
--             paid now (settlement 'paid') or given store credit (settlement 'credit',
--             an advance they use on a later bill)
ALTER TABLE public.old_gold_exchanges ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'billing';
ALTER TABLE public.old_gold_exchanges ADD COLUMN IF NOT EXISTS settlement TEXT;
ALTER TABLE public.old_gold_exchanges ADD COLUMN IF NOT EXISTS payout_method TEXT;
ALTER TABLE public.old_gold_exchanges ADD COLUMN IF NOT EXISTS advance_id UUID REFERENCES public.customer_advances(id) ON DELETE SET NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'old_gold_exchanges_source_check') THEN
    ALTER TABLE public.old_gold_exchanges ADD CONSTRAINT old_gold_exchanges_source_check CHECK (source IN ('billing', 'counter'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'old_gold_exchanges_settlement_check') THEN
    ALTER TABLE public.old_gold_exchanges ADD CONSTRAINT old_gold_exchanges_settlement_check CHECK (settlement IS NULL OR settlement IN ('paid', 'credit'));
  END IF;
END $$;

-- Store credit can also come from old gold bought at the counter.
ALTER TABLE public.customer_advances DROP CONSTRAINT IF EXISTS customer_advances_source_check;
ALTER TABLE public.customer_advances ADD CONSTRAINT customer_advances_source_check CHECK (source IN ('payment', 'exchange', 'old_gold'));

-- Records old gold bought at the counter (no bill). The value is recalculated here from
-- the weights and rate, and a 'credit' settlement creates the customer's advance in the
-- same transaction.
CREATE OR REPLACE FUNCTION public.record_counter_old_gold(
  p_customer_name TEXT,
  p_phone TEXT,
  p_description TEXT,
  p_metal_type TEXT,
  p_purity TEXT,
  p_tested_purity NUMERIC,
  p_gross_weight NUMERIC,
  p_stone_weight NUMERIC,
  p_melting_deduction_percent NUMERIC,
  p_exchange_rate NUMERIC,
  p_other_deduction NUMERIC,
  p_settlement TEXT,
  p_payout_method TEXT DEFAULT 'cash',
  p_created_by TEXT DEFAULT 'Admin'
)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_phone TEXT := BTRIM(COALESCE(p_phone, ''));
  v_name TEXT := COALESCE(BTRIM(p_customer_name), '');
  v_by TEXT := COALESCE(NULLIF(p_created_by, ''), 'Admin');
  v_net NUMERIC := GREATEST(0, ROUND(COALESCE(p_gross_weight, 0) - COALESCE(p_stone_weight, 0), 3));
  v_melt NUMERIC := LEAST(100, GREATEST(0, COALESCE(p_melting_deduction_percent, 0)));
  v_rate NUMERIC := GREATEST(0, COALESCE(p_exchange_rate, 0));
  v_value NUMERIC;
  v_og public.old_gold_exchanges;
  v_adv public.customer_advances;
BEGIN
  IF v_phone = '' THEN RAISE EXCEPTION 'Customer phone number is required.'; END IF;
  IF p_settlement NOT IN ('paid', 'credit') THEN RAISE EXCEPTION 'Choose how the customer is paid for the old gold.'; END IF;
  IF v_net <= 0 THEN RAISE EXCEPTION 'Enter the old gold weight.'; END IF;
  IF v_rate <= 0 THEN RAISE EXCEPTION 'Enter the exchange rate.'; END IF;
  v_value := GREATEST(0, ROUND(ROUND(v_net * (1 - v_melt / 100), 3) * v_rate, 2) - GREATEST(0, COALESCE(p_other_deduction, 0)));
  IF v_value <= 0 THEN RAISE EXCEPTION 'The old gold value must be more than zero.'; END IF;

  PERFORM public.jewellery_upsert_customer(v_phone, v_name);

  INSERT INTO public.old_gold_exchanges (
    customer_name, phone, description, metal_type, purity, tested_purity, gross_weight, stone_weight, net_weight,
    melting_deduction_percent, exchange_rate, other_deduction, net_value, created_by,
    source, settlement, payout_method
  ) VALUES (
    v_name, v_phone, COALESCE(BTRIM(p_description), ''), COALESCE(NULLIF(p_metal_type, ''), 'gold'), COALESCE(p_purity, ''),
    p_tested_purity, COALESCE(p_gross_weight, 0), COALESCE(p_stone_weight, 0), v_net,
    v_melt, v_rate, GREATEST(0, COALESCE(p_other_deduction, 0)), v_value, v_by,
    'counter', p_settlement, CASE WHEN p_settlement = 'paid' THEN COALESCE(NULLIF(p_payout_method, ''), 'cash') END
  ) RETURNING * INTO v_og;

  IF p_settlement = 'credit' THEN
    INSERT INTO public.customer_advances (customer_name, phone, amount, payment_method, purpose, source, source_ref, created_by)
    VALUES (v_name, v_phone, v_value, 'old_gold', 'Old gold credit ' || v_og.exchange_number, 'old_gold', v_og.exchange_number, v_by)
    RETURNING * INTO v_adv;
    UPDATE public.old_gold_exchanges SET advance_id = v_adv.id WHERE id = v_og.id RETURNING * INTO v_og;
  END IF;

  RETURN json_build_object('exchange', row_to_json(v_og), 'advance', CASE WHEN v_adv.id IS NULL THEN NULL ELSE row_to_json(v_adv) END);
END;
$$;
GRANT EXECUTE ON FUNCTION public.record_counter_old_gold(TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, TEXT, TEXT) TO anon, authenticated;

-- Deleting a counter purchase also removes the store credit it created, unless that
-- credit has already been spent on a bill.
CREATE OR REPLACE FUNCTION public.old_gold_delete_cleanup()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.advance_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.customer_advances WHERE id = OLD.advance_id AND amount_used > 0) THEN
      RAISE EXCEPTION 'The credit from old gold % was already used on a bill. Delete that bill first.', OLD.exchange_number;
    END IF;
    DELETE FROM public.advance_usages WHERE advance_id = OLD.advance_id;
    DELETE FROM public.customer_advances WHERE id = OLD.advance_id;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS old_gold_delete_cleanup ON public.old_gold_exchanges;
CREATE TRIGGER old_gold_delete_cleanup
  AFTER DELETE ON public.old_gold_exchanges
  FOR EACH ROW EXECUTE FUNCTION public.old_gold_delete_cleanup();

-- ============================================================================
-- 14. Returns & exchanges — linked to the original invoice, which is never changed
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.return_number_seq START WITH 1;
CREATE TABLE IF NOT EXISTS public.sales_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_number TEXT NOT NULL UNIQUE DEFAULT ('RT' || LPAD(nextval('public.return_number_seq')::TEXT, 6, '0')),
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  invoice_no TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  -- [{ line, name, quantity, line_total, amount, product_id, variant_id, is_manual, jewellery }]
  items JSONB NOT NULL DEFAULT '[]'::JSONB,
  return_type TEXT NOT NULL DEFAULT 'refund' CHECK (return_type IN ('refund', 'exchange')),
  reason TEXT NOT NULL DEFAULT '',
  refund_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  refund_method TEXT NOT NULL DEFAULT 'cash',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  credit_advance_id UUID REFERENCES public.customer_advances(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL DEFAULT 'Staff',
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sales_returns_order_idx ON public.sales_returns(order_id);

-- Approving a return puts catalogue items back in stock and, for an exchange,
-- creates a customer credit (advance) to use on the new bill.
CREATE OR REPLACE FUNCTION public.approve_sales_return(p_return_id UUID, p_approved_by TEXT DEFAULT 'Admin')
RETURNS public.sales_returns
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ret public.sales_returns;
  v_item JSONB;
  v_pid BIGINT;
  v_vid UUID;
  v_qty NUMERIC;
  v_before NUMERIC;
  v_adv_id UUID;
BEGIN
  SELECT * INTO v_ret FROM public.sales_returns WHERE id = p_return_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found.'; END IF;
  IF v_ret.status <> 'pending' THEN RAISE EXCEPTION 'Return % is already %.', v_ret.return_number, v_ret.status; END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_ret.items) LOOP
    CONTINUE WHEN LOWER(COALESCE(v_item->>'is_manual', 'false')) = 'true';
    CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
    v_pid := (v_item->>'product_id')::BIGINT;
    v_qty := CASE WHEN COALESCE(v_item->>'quantity', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (v_item->>'quantity')::NUMERIC ELSE 0 END;
    CONTINUE WHEN v_qty <= 0;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.products WHERE id = v_pid AND COALESCE(category, '') <> 'Unregistered');
    v_vid := NULL;
    IF COALESCE(v_item->>'variant_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_vid := (v_item->>'variant_id')::UUID;
      UPDATE public.product_variants SET stock = stock + v_qty, updated_at = NOW() WHERE id = v_vid;
    END IF;
    SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
    UPDATE public.products SET stock_quantity = COALESCE(v_before, 0) + v_qty, updated_at = NOW() WHERE id = v_pid;
    INSERT INTO public.inventory_movements (product_id, variant_id, movement_type, quantity_delta, quantity_before, quantity_after, reference_type, reference_id, note, created_by_name)
    VALUES (v_pid, v_vid, 'RETURN', v_qty, COALESCE(v_before, 0), COALESCE(v_before, 0) + v_qty,
            'return', v_ret.return_number, 'Returned from ' || v_ret.invoice_no, COALESCE(p_approved_by, 'Admin'));
  END LOOP;

  IF v_ret.return_type = 'exchange' AND v_ret.refund_amount > 0 THEN
    INSERT INTO public.customer_advances (customer_name, phone, amount, payment_method, purpose, source, source_ref, created_by)
    VALUES (v_ret.customer_name, v_ret.phone, v_ret.refund_amount, 'exchange',
            'Exchange credit for ' || v_ret.invoice_no, 'exchange', v_ret.return_number, COALESCE(p_approved_by, 'Admin'))
    RETURNING id INTO v_adv_id;
  END IF;

  UPDATE public.sales_returns
  SET status = 'approved', approved_by = COALESCE(p_approved_by, 'Admin'), approved_at = NOW(), credit_advance_id = v_adv_id
  WHERE id = p_return_id RETURNING * INTO v_ret;
  RETURN v_ret;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_sales_return(p_return_id UUID, p_rejected_by TEXT DEFAULT 'Admin')
RETURNS public.sales_returns
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ret public.sales_returns;
BEGIN
  UPDATE public.sales_returns SET status = 'rejected', approved_by = COALESCE(p_rejected_by, 'Admin'), approved_at = NOW()
  WHERE id = p_return_id AND status = 'pending' RETURNING * INTO v_ret;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a pending return can be rejected.'; END IF;
  RETURN v_ret;
END;
$$;

-- ============================================================================
-- 15. Quotations (estimates at the current rate — never an invoice)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.quotation_number_seq START WITH 1;
CREATE TABLE IF NOT EXISTS public.quotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_number TEXT NOT NULL UNIQUE DEFAULT ('QT' || LPAD(nextval('public.quotation_number_seq')::TEXT, 6, '0')),
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::JSONB,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  gst NUMERIC(12,2) NOT NULL DEFAULT 0,
  total NUMERIC(12,2) NOT NULL DEFAULT 0,
  valid_until DATE,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'converted', 'cancelled')),
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 16. Repairs
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.repair_number_seq START WITH 1;
CREATE TABLE IF NOT EXISTS public.repairs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  repair_number TEXT NOT NULL UNIQUE DEFAULT ('RP' || LPAD(nextval('public.repair_number_seq')::TEXT, 6, '0')),
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  item_name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  metal_type TEXT NOT NULL DEFAULT '',
  weight NUMERIC(12,3) NOT NULL DEFAULT 0,
  received_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_date DATE,
  repair_charge NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (repair_charge >= 0),
  advance_paid NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (advance_paid >= 0),
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_repair', 'ready', 'delivered', 'cancelled')),
  delivered_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS repairs_phone_idx ON public.repairs(phone);

-- Inspection step, the staff member doing the work, and the bill the item was bought on.
ALTER TABLE public.repairs ADD COLUMN IF NOT EXISTS assigned_to TEXT NOT NULL DEFAULT '';
ALTER TABLE public.repairs ADD COLUMN IF NOT EXISTS invoice_no TEXT;
ALTER TABLE public.repairs DROP CONSTRAINT IF EXISTS repairs_status_check;
ALTER TABLE public.repairs ADD CONSTRAINT repairs_status_check
  CHECK (status IN ('received', 'inspection', 'in_repair', 'ready', 'delivered', 'cancelled'));

-- ============================================================================
-- 17. Access (same portal model) and grants for the new tables / functions
-- ============================================================================
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_logs', 'customer_advances', 'advance_usages', 'old_gold_exchanges', 'sales_returns', 'quotations', 'repairs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_portal_manage', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE)', t || '_portal_manage', t);
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION public.reserve_customer_advance(UUID, NUMERIC, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_advance_usage(UUID, UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_advance_usage(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_customer_advance(UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_sales_return(UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reject_sales_return(UUID, TEXT) TO anon, authenticated;

-- ============================================================================
-- 18. Deleting a bill removes it everywhere
--     Whatever the bill used or created is undone, so nothing deleted is left in
--     balances, stock, records or revenue. (Stock sold on the bill itself is put
--     back by orders_stock_trigger.)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.orders_delete_cleanup()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r RECORD;
  v_item JSONB;
  v_pid BIGINT;
  v_vid UUID;
  v_qty NUMERIC;
  v_before NUMERIC;
BEGIN
  -- Tells the advance-order trigger below that this bill is already being deleted.
  PERFORM set_config('jewellery.deleting_order', OLD.id::TEXT, TRUE);

  -- Scheme balance / benefit used on this bill goes back to the scheme.
  FOR r IN SELECT * FROM public.scheme_redemptions WHERE invoice_id = OLD.id AND status = 'applied' FOR UPDATE LOOP
    UPDATE public.jewellery_schemes
    SET amount_redeemed = GREATEST(0, amount_redeemed - COALESCE(r.contribution_used, r.amount_used)),
        grams_redeemed = GREATEST(0, grams_redeemed - COALESCE(r.grams_used, 0)),
        benefit_used = CASE WHEN r.benefit_applied > 0 THEN FALSE ELSE benefit_used END,
        status = CASE WHEN status = 'redeemed' THEN public.scheme_paid_status(maturity_date) ELSE status END,
        updated_at = NOW()
    WHERE id = r.scheme_id;
    UPDATE public.scheme_redemptions SET status = 'reversed' WHERE id = r.id;
  END LOOP;

  -- Customer advance used on this bill becomes available again.
  FOR r IN SELECT * FROM public.advance_usages WHERE order_id = OLD.id AND status = 'applied' FOR UPDATE LOOP
    UPDATE public.customer_advances
    SET amount_used = GREATEST(0, amount_used - r.amount),
        status = CASE WHEN status = 'used' THEN 'active' ELSE status END,
        updated_at = NOW()
    WHERE id = r.advance_id;
    UPDATE public.advance_usages SET status = 'reversed' WHERE id = r.id;
  END LOOP;

  -- Old gold taken on this bill.
  DELETE FROM public.old_gold_exchanges WHERE order_id = OLD.id;

  -- Returns of this bill: undo their restock and exchange credit, then remove them.
  FOR r IN SELECT * FROM public.sales_returns WHERE order_id = OLD.id FOR UPDATE LOOP
    IF r.status = 'approved' THEN
      IF r.credit_advance_id IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.customer_advances WHERE id = r.credit_advance_id AND amount_used > 0) THEN
          RAISE EXCEPTION 'The exchange credit from return % was already used on another bill. Delete that bill first.', r.return_number;
        END IF;
        DELETE FROM public.advance_usages WHERE advance_id = r.credit_advance_id;
        DELETE FROM public.customer_advances WHERE id = r.credit_advance_id;
      END IF;
      FOR v_item IN SELECT value FROM jsonb_array_elements(r.items) LOOP
        CONTINUE WHEN LOWER(COALESCE(v_item->>'is_manual', 'false')) = 'true';
        CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
        v_pid := (v_item->>'product_id')::BIGINT;
        v_qty := CASE WHEN COALESCE(v_item->>'quantity', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (v_item->>'quantity')::NUMERIC ELSE 0 END;
        CONTINUE WHEN v_qty <= 0;
        -- Only items the return actually put back in stock.
        CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.inventory_movements
                                  WHERE reference_type = 'return' AND reference_id = r.return_number AND product_id = v_pid);
        v_vid := NULL;
        IF COALESCE(v_item->>'variant_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
          v_vid := (v_item->>'variant_id')::UUID;
          UPDATE public.product_variants SET stock = stock - v_qty, updated_at = NOW() WHERE id = v_vid;
        END IF;
        SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
        CONTINUE WHEN NOT FOUND;
        UPDATE public.products SET stock_quantity = COALESCE(v_before, 0) - v_qty, updated_at = NOW() WHERE id = v_pid;
        INSERT INTO public.inventory_movements (product_id, variant_id, movement_type, quantity_delta, quantity_before, quantity_after, reference_type, reference_id, note, created_by_name)
        VALUES (v_pid, CASE WHEN EXISTS (SELECT 1 FROM public.product_variants WHERE id = v_vid) THEN v_vid END,
                'VOID', -v_qty, COALESCE(v_before, 0), COALESCE(v_before, 0) - v_qty,
                'return', r.return_number, 'Return removed with bill ' || COALESCE(OLD.invoice_no, ''), 'POS');
      END LOOP;
    END IF;
    DELETE FROM public.sales_returns WHERE id = r.id;
  END LOOP;

  -- The advance order this bill completed (its deposit is part of this bill).
  DELETE FROM public.advance_orders WHERE completed_order_id = OLD.id;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS orders_delete_cleanup ON public.orders;
CREATE TRIGGER orders_delete_cleanup
  BEFORE DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_delete_cleanup();

-- Deleting a completed advance order also deletes the bill it produced.
CREATE OR REPLACE FUNCTION public.advance_orders_delete_cleanup()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.completed_order_id IS NOT NULL
     AND COALESCE(current_setting('jewellery.deleting_order', TRUE), '') <> OLD.completed_order_id::TEXT THEN
    DELETE FROM public.orders WHERE id = OLD.completed_order_id;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS advance_orders_delete_cleanup ON public.advance_orders;
CREATE TRIGGER advance_orders_delete_cleanup
  AFTER DELETE ON public.advance_orders
  FOR EACH ROW EXECUTE FUNCTION public.advance_orders_delete_cleanup();

-- ============================================================================
-- 19. Cancelling (voiding) a bill — it stays on record, marked cancelled
--     Stock comes back through orders_stock_trigger (the bill leaves 'completed'),
--     scheme / advance amounts used on it are released, and an outstanding credit
--     is cleared. A cancelled bill cannot be reopened.
-- ============================================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancelled_by TEXT;

CREATE OR REPLACE FUNCTION public.cancel_invoice(p_order_id UUID, p_reason TEXT, p_cancelled_by TEXT DEFAULT 'Admin')
RETURNS public.orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order public.orders;
  r RECORD;
BEGIN
  IF BTRIM(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'Enter the reason for cancelling the bill.'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found.'; END IF;
  IF LOWER(COALESCE(v_order.status, '')) = 'cancelled' THEN
    RAISE EXCEPTION 'Bill % is already cancelled.', v_order.invoice_no;
  END IF;
  IF EXISTS (SELECT 1 FROM public.sales_returns WHERE order_id = p_order_id AND status <> 'rejected') THEN
    RAISE EXCEPTION 'Bill % has returns recorded against it, so it cannot be cancelled.', v_order.invoice_no;
  END IF;
  IF EXISTS (SELECT 1 FROM public.advance_orders WHERE completed_order_id = p_order_id) THEN
    RAISE EXCEPTION 'Bill % completed an advance order, so it cannot be cancelled here.', v_order.invoice_no;
  END IF;

  FOR r IN SELECT * FROM public.scheme_redemptions WHERE invoice_id = p_order_id AND status = 'applied' FOR UPDATE LOOP
    UPDATE public.jewellery_schemes
    SET amount_redeemed = GREATEST(0, amount_redeemed - COALESCE(r.contribution_used, r.amount_used)),
        grams_redeemed = GREATEST(0, grams_redeemed - COALESCE(r.grams_used, 0)),
        benefit_used = CASE WHEN r.benefit_applied > 0 THEN FALSE ELSE benefit_used END,
        status = CASE WHEN status = 'redeemed' THEN public.scheme_paid_status(maturity_date) ELSE status END,
        updated_at = NOW()
    WHERE id = r.scheme_id;
    UPDATE public.scheme_redemptions SET status = 'reversed' WHERE id = r.id;
  END LOOP;

  FOR r IN SELECT * FROM public.advance_usages WHERE order_id = p_order_id AND status = 'applied' FOR UPDATE LOOP
    UPDATE public.customer_advances
    SET amount_used = GREATEST(0, amount_used - r.amount),
        status = CASE WHEN status = 'used' THEN 'active' ELSE status END,
        updated_at = NOW()
    WHERE id = r.advance_id;
    UPDATE public.advance_usages SET status = 'reversed' WHERE id = r.id;
  END LOOP;

  UPDATE public.orders
  SET status = 'cancelled',
      cancelled_at = NOW(),
      cancel_reason = BTRIM(p_reason),
      cancelled_by = COALESCE(NULLIF(p_cancelled_by, ''), 'Admin'),
      credit_status = CASE WHEN credit_status = 'outstanding' THEN NULL ELSE credit_status END,
      updated_at = NOW()
  WHERE id = p_order_id
  RETURNING * INTO v_order;
  RETURN v_order;
END;
$$;
GRANT EXECUTE ON FUNCTION public.cancel_invoice(UUID, TEXT, TEXT) TO anon, authenticated;

-- A cancelled bill stays cancelled (reopening it would take stock again without the scheme / advance).
CREATE OR REPLACE FUNCTION public.orders_cancelled_is_final()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF LOWER(COALESCE(OLD.status, '')) = 'cancelled' AND LOWER(COALESCE(NEW.status, '')) <> 'cancelled' THEN
    RAISE EXCEPTION 'Bill % is cancelled and cannot be reopened.', OLD.invoice_no;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS orders_cancelled_is_final ON public.orders;
CREATE TRIGGER orders_cancelled_is_final
  BEFORE UPDATE OF status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.orders_cancelled_is_final();

-- ============================================================================
-- 20. Piece status — only an available jewellery piece can be sold
--     A piece with no stock left has been sold, so "sold" is not a status of
--     its own. Selling a jewellery piece (a product with a metal type) that is
--     not available, or beyond its stock, is refused by the database, so the
--     same piece can never be billed twice. Other products keep their old
--     behaviour. Advance-order bills are not checked: the piece was reserved
--     (or made) for that order.
-- ============================================================================
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS item_status TEXT NOT NULL DEFAULT 'available';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_item_status_check') THEN
    ALTER TABLE public.products ADD CONSTRAINT products_item_status_check
      CHECK (item_status IN ('available', 'reserved', 'under_repair', 'damaged', 'lost', 'in_transit'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.apply_order_sale_stock(p_order public.orders)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_pid BIGINT;
  v_vid UUID;
  v_qty NUMERIC;
  v_before NUMERIC;
  v_after NUMERIC;
  v_name TEXT;
  v_metal TEXT;
  v_status TEXT;
BEGIN
  IF jsonb_typeof(p_order.items) IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;
  -- Already holding stock for this bill (e.g. status set to completed twice).
  IF EXISTS (
    SELECT 1 FROM public.inventory_movements
    WHERE reference_type = 'order' AND reference_id = p_order.id::TEXT
    GROUP BY product_id, variant_id
    HAVING SUM(quantity_delta) <> 0
  ) THEN
    RETURN;
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_order.items) LOOP
    CONTINUE WHEN LOWER(COALESCE(v_item->>'is_manual', 'false')) = 'true'
               OR LOWER(COALESCE(v_item->>'source', '')) = 'manual';
    CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
    v_qty := CASE WHEN COALESCE(v_item->>'quantity', '') ~ '^[0-9]+(\.[0-9]+)?$'
                  THEN (v_item->>'quantity')::NUMERIC ELSE 0 END;
    CONTINUE WHEN v_qty <= 0;
    v_pid := (v_item->>'product_id')::BIGINT;
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM public.products WHERE id = v_pid AND COALESCE(category, '') <> 'Unregistered'
    );
    SELECT name, metal_type, item_status INTO v_name, v_metal, v_status FROM public.products WHERE id = v_pid;

    v_vid := NULL;
    IF COALESCE(v_item->>'variant_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT id INTO v_vid FROM public.product_variants
      WHERE id = (v_item->>'variant_id')::UUID AND product_id = v_pid;
    END IF;

    IF v_vid IS NOT NULL THEN
      SELECT stock INTO v_before FROM public.product_variants WHERE id = v_vid FOR UPDATE;
    ELSE
      SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
    END IF;

    IF v_metal IS NOT NULL AND COALESCE(p_order.order_type, '') <> 'advance_order' THEN
      IF COALESCE(v_status, 'available') <> 'available' THEN
        RAISE EXCEPTION '% is marked % and cannot be sold.', v_name, REPLACE(v_status, '_', ' ');
      END IF;
      IF COALESCE(v_before, 0) < v_qty THEN
        RAISE EXCEPTION '% is out of stock (% left), it may already be sold.', v_name, COALESCE(v_before, 0);
      END IF;
    END IF;

    v_after := COALESCE(v_before, 0) - v_qty;
    IF v_vid IS NOT NULL THEN
      UPDATE public.product_variants SET stock = v_after, updated_at = NOW() WHERE id = v_vid;
      -- The parent product's stock is the total of its variants.
      UPDATE public.products SET stock_quantity = stock_quantity - v_qty, updated_at = NOW() WHERE id = v_pid;
    ELSE
      UPDATE public.products SET stock_quantity = v_after, updated_at = NOW() WHERE id = v_pid;
    END IF;

    INSERT INTO public.inventory_movements (
      product_id, variant_id, movement_type, quantity_delta, quantity_before, quantity_after,
      reference_type, reference_id, note, created_by_name
    ) VALUES (
      v_pid, v_vid, 'SALE', -v_qty, COALESCE(v_before, 0), v_after,
      'order', p_order.id::TEXT, 'Bill ' || COALESCE(p_order.invoice_no, ''), 'POS'
    );
  END LOOP;
END;
$$;

-- ============================================================================
-- 21. Suppliers and jewellery purchases
--     A purchase records the supplier's bill line by line (metal, purity,
--     weights, rate, making / other cost). Lines linked to a catalogue item add
--     its stock (a RESTOCK movement referencing the purchase) and update its cost price.
--     Still owed = total - paid; later payments are recorded separately.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  gstin TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_code_key ON public.suppliers (UPPER(code)) WHERE code <> '';

CREATE SEQUENCE IF NOT EXISTS public.purchase_number_seq START WITH 1;
CREATE TABLE IF NOT EXISTS public.supplier_purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_number TEXT NOT NULL UNIQUE DEFAULT ('PUR' || LPAD(nextval('public.purchase_number_seq')::TEXT, 6, '0')),
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  supplier_invoice_no TEXT NOT NULL DEFAULT '',
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  -- [{ product_id, description, metal_type, purity, gross_weight, stone_weight, net_weight,
  --    rate, making_cost, other_cost, stone_details, quantity, amount }]
  items JSONB NOT NULL DEFAULT '[]'::JSONB,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT supplier_purchases_paid_check CHECK (amount_paid <= total_amount)
);
CREATE INDEX IF NOT EXISTS supplier_purchases_supplier_idx ON public.supplier_purchases(supplier_id, purchase_date DESC);

CREATE TABLE IF NOT EXISTS public.supplier_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  purchase_id UUID REFERENCES public.supplier_purchases(id) ON DELETE CASCADE,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'cash',
  reference TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL DEFAULT 'Admin'
);
CREATE INDEX IF NOT EXISTS supplier_payments_purchase_idx ON public.supplier_payments(purchase_id);

CREATE OR REPLACE FUNCTION public.record_supplier_purchase(
  p_supplier_id UUID,
  p_supplier_invoice_no TEXT,
  p_purchase_date DATE,
  p_items JSONB,
  p_amount_paid NUMERIC DEFAULT 0,
  p_payment_method TEXT DEFAULT 'cash',
  p_reference TEXT DEFAULT '',
  p_notes TEXT DEFAULT '',
  p_created_by TEXT DEFAULT 'Admin'
)
RETURNS public.supplier_purchases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_by TEXT := COALESCE(NULLIF(p_created_by, ''), 'Admin');
  v_item JSONB;
  v_items JSONB := '[]'::JSONB;
  v_total NUMERIC := 0;
  v_qty NUMERIC;
  v_gross NUMERIC;
  v_stone NUMERIC;
  v_net NUMERIC;
  v_rate NUMERIC;
  v_making NUMERIC;
  v_other NUMERIC;
  v_amount NUMERIC;
  v_pid BIGINT;
  v_before NUMERIC;
  v_paid NUMERIC := ROUND(GREATEST(0, COALESCE(p_amount_paid, 0)), 2);
  v_purchase public.supplier_purchases;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = p_supplier_id) THEN RAISE EXCEPTION 'Choose the supplier.'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item to the purchase.';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE(NULLIF(v_item->>'quantity', '')::NUMERIC, 1);
    v_gross := GREATEST(0, COALESCE(NULLIF(v_item->>'gross_weight', '')::NUMERIC, 0));
    v_stone := GREATEST(0, COALESCE(NULLIF(v_item->>'stone_weight', '')::NUMERIC, 0));
    v_rate := GREATEST(0, COALESCE(NULLIF(v_item->>'rate', '')::NUMERIC, 0));
    v_making := GREATEST(0, COALESCE(NULLIF(v_item->>'making_cost', '')::NUMERIC, 0));
    v_other := GREATEST(0, COALESCE(NULLIF(v_item->>'other_cost', '')::NUMERIC, 0));
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero.'; END IF;
    IF v_stone > v_gross AND v_gross > 0 THEN RAISE EXCEPTION 'Stone weight cannot be more than the gross weight.'; END IF;
    v_net := ROUND(GREATEST(0, v_gross - v_stone), 3);
    -- Weighed metal: net weight x rate + making + other for the whole line; otherwise the amount given.
    v_amount := CASE WHEN v_net > 0 AND v_rate > 0
                     THEN ROUND(v_net * v_rate + v_making + v_other, 2)
                     ELSE ROUND(GREATEST(0, COALESCE(NULLIF(v_item->>'amount', '')::NUMERIC, 0)), 2) END;
    IF v_amount <= 0 THEN RAISE EXCEPTION 'Every purchase line needs an amount (or a weight and rate).'; END IF;
    v_total := v_total + v_amount;
    v_items := v_items || jsonb_build_array(v_item || jsonb_build_object(
      'quantity', v_qty, 'gross_weight', v_gross, 'stone_weight', v_stone, 'net_weight', v_net,
      'rate', v_rate, 'making_cost', v_making, 'other_cost', v_other, 'amount', v_amount));
  END LOOP;

  IF v_paid > v_total THEN RAISE EXCEPTION 'Amount paid (%) is more than the purchase total (%).', v_paid, v_total; END IF;

  INSERT INTO public.supplier_purchases (supplier_id, supplier_invoice_no, purchase_date, items, total_amount, amount_paid, notes, created_by)
  VALUES (p_supplier_id, BTRIM(COALESCE(p_supplier_invoice_no, '')), COALESCE(p_purchase_date, CURRENT_DATE), v_items, v_total, v_paid, COALESCE(p_notes, ''), v_by)
  RETURNING * INTO v_purchase;

  -- Stock in for lines linked to a catalogue item; its cost price becomes this purchase's unit cost.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
    v_pid := (v_item->>'product_id')::BIGINT;
    v_qty := (v_item->>'quantity')::NUMERIC;
    v_amount := (v_item->>'amount')::NUMERIC;
    SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    UPDATE public.products
    SET stock_quantity = COALESCE(v_before, 0) + v_qty, purchase_price = ROUND(v_amount / v_qty, 2), updated_at = NOW()
    WHERE id = v_pid;
    INSERT INTO public.inventory_movements (product_id, movement_type, quantity_delta, quantity_before, quantity_after, unit_cost,
                                           reference_type, reference_id, note, created_by_name)
    VALUES (v_pid, 'RESTOCK', v_qty, COALESCE(v_before, 0), COALESCE(v_before, 0) + v_qty, ROUND(v_amount / v_qty, 2),
            'purchase', v_purchase.purchase_number, 'Purchase ' || v_purchase.purchase_number, v_by);
  END LOOP;

  IF v_paid > 0 THEN
    INSERT INTO public.supplier_payments (supplier_id, purchase_id, amount, payment_method, reference, created_by)
    VALUES (p_supplier_id, v_purchase.id, v_paid, COALESCE(NULLIF(p_payment_method, ''), 'cash'), COALESCE(p_reference, ''), v_by);
  END IF;
  RETURN v_purchase;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_supplier_payment(
  p_purchase_id UUID, p_amount NUMERIC, p_payment_method TEXT DEFAULT 'cash', p_reference TEXT DEFAULT '',
  p_notes TEXT DEFAULT '', p_created_by TEXT DEFAULT 'Admin'
)
RETURNS public.supplier_purchases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_purchase public.supplier_purchases;
  v_amount NUMERIC := ROUND(COALESCE(p_amount, 0), 2);
BEGIN
  SELECT * INTO v_purchase FROM public.supplier_purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found.'; END IF;
  IF v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount paid.'; END IF;
  IF v_amount > v_purchase.total_amount - v_purchase.amount_paid THEN
    RAISE EXCEPTION 'Only % is still owed on %.', v_purchase.total_amount - v_purchase.amount_paid, v_purchase.purchase_number;
  END IF;
  INSERT INTO public.supplier_payments (supplier_id, purchase_id, amount, payment_method, reference, notes, created_by)
  VALUES (v_purchase.supplier_id, p_purchase_id, v_amount, COALESCE(NULLIF(p_payment_method, ''), 'cash'),
          COALESCE(p_reference, ''), COALESCE(p_notes, ''), COALESCE(NULLIF(p_created_by, ''), 'Admin'));
  UPDATE public.supplier_purchases SET amount_paid = amount_paid + v_amount WHERE id = p_purchase_id RETURNING * INTO v_purchase;
  RETURN v_purchase;
END;
$$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers', 'supplier_purchases', 'supplier_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_portal_manage', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE)', t || '_portal_manage', t);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.record_supplier_purchase(UUID, TEXT, DATE, JSONB, NUMERIC, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(UUID, NUMERIC, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;

-- ============================================================================
-- 22. Customer KYC and offers, early scheme closure, scheme gifts and
--     one-time deposit gift vouchers
-- ============================================================================

-- Aadhaar / PAN are saved on the customer the first time they are given and
-- filled in again on later bills; PAN is also kept on the bill.
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS aadhaar TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS pan TEXT;
-- Customer agrees to reminders and offers (on unless they ask not to be contacted).
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS allow_offers BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_pan TEXT;

-- Scheme redemption on a bill: how it was redeemed.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_redemption_mode TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_grams_used NUMERIC(12,3);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS scheme_gold_rate NUMERIC(12,2);

-- Customer gift for joining / completing a scheme.
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS gift_given BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS gift_details TEXT NOT NULL DEFAULT '';
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS gift_given_at TIMESTAMPTZ;
ALTER TABLE public.jewellery_schemes ADD COLUMN IF NOT EXISTS gift_given_by TEXT;

-- Installments left unpaid when a scheme is closed early.
ALTER TABLE public.scheme_installments DROP CONSTRAINT IF EXISTS scheme_installments_status_check;
ALTER TABLE public.scheme_installments ADD CONSTRAINT scheme_installments_status_check CHECK (status IN ('pending', 'paid', 'closed'));

-- A one-time deposit's gift voucher is customer credit used like an advance on a later bill.
ALTER TABLE public.customer_advances DROP CONSTRAINT IF EXISTS customer_advances_source_check;
ALTER TABLE public.customer_advances ADD CONSTRAINT customer_advances_source_check CHECK (source IN ('payment', 'exchange', 'old_gold', 'gift_voucher'));

-- Closes a scheme before all installments are paid. Before p_min_gram_months it becomes
-- value-only and loses its making / wastage benefit, unless the admin says otherwise
-- (p_allow_grams / p_keep_benefit). The scheme can then be redeemed on a bill straight away.
CREATE OR REPLACE FUNCTION public.close_scheme_early(
  p_scheme_id UUID, p_reason TEXT, p_allow_grams BOOLEAN DEFAULT NULL, p_keep_benefit BOOLEAN DEFAULT NULL,
  p_min_gram_months INTEGER DEFAULT 6, p_created_by TEXT DEFAULT 'Admin'
)
RETURNS public.jewellery_schemes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
  v_early BOOLEAN;
BEGIN
  IF BTRIM(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'Enter the reason for closing the scheme.'; END IF;
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF v_scheme.status <> 'active' THEN
    RAISE EXCEPTION 'Scheme % is %, only an active scheme can be closed early.', v_scheme.scheme_number, v_scheme.status;
  END IF;
  IF v_scheme.total_paid <= 0 THEN RAISE EXCEPTION 'Scheme % has no payments; cancel it instead.', v_scheme.scheme_number; END IF;

  v_early := (v_scheme.start_date + make_interval(months => GREATEST(0, COALESCE(p_min_gram_months, 6))))::DATE > CURRENT_DATE;

  UPDATE public.scheme_installments SET status = 'closed' WHERE scheme_id = p_scheme_id AND status = 'pending';

  UPDATE public.jewellery_schemes
  SET status = 'completed',
      closed_early_at = NOW(),
      next_due_date = NULL,
      allow_gram_redemption = p_allow_grams,
      benefit_forfeited = CASE WHEN p_keep_benefit IS NULL THEN v_early ELSE NOT p_keep_benefit END,
      updated_at = NOW(),
      status_history = status_history || jsonb_build_array(jsonb_build_object(
        'action', 'closed_early', 'at', NOW(), 'by', COALESCE(p_created_by, 'Admin'), 'reason', BTRIM(p_reason),
        'value_only', CASE WHEN p_allow_grams IS NULL THEN v_early ELSE NOT p_allow_grams END))
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;
  RETURN v_scheme;
END;
$$;

-- Admin change of how a scheme can be redeemed (gram mode, benefit).
CREATE OR REPLACE FUNCTION public.set_scheme_redemption_terms(
  p_scheme_id UUID, p_allow_grams BOOLEAN, p_keep_benefit BOOLEAN, p_created_by TEXT DEFAULT 'Admin'
)
RETURNS public.jewellery_schemes
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
BEGIN
  UPDATE public.jewellery_schemes
  SET allow_gram_redemption = p_allow_grams,
      benefit_forfeited = CASE WHEN p_keep_benefit IS NULL THEN benefit_forfeited ELSE NOT p_keep_benefit END,
      updated_at = NOW(),
      status_history = status_history || jsonb_build_array(jsonb_build_object(
        'action', 'terms_changed', 'at', NOW(), 'by', COALESCE(p_created_by, 'Admin'),
        'reason', 'Gram redemption: ' || COALESCE(CASE WHEN p_allow_grams THEN 'allowed' ELSE 'not allowed' END, 'by rule')
                  || '; benefit: ' || COALESCE(CASE WHEN p_keep_benefit THEN 'kept' ELSE 'not given' END, 'unchanged')))
  WHERE id = p_scheme_id
  RETURNING * INTO v_scheme;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  RETURN v_scheme;
END;
$$;

-- Gift voucher for a paid one-time deposit: p_percent of the deposit (default from the scheme
-- rules, else 2%), issued once per scheme as customer credit for a later bill.
CREATE OR REPLACE FUNCTION public.issue_scheme_gift_voucher(p_scheme_id UUID, p_percent NUMERIC DEFAULT NULL, p_created_by TEXT DEFAULT 'Admin')
RETURNS public.customer_advances
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_scheme public.jewellery_schemes;
  v_pct NUMERIC;
  v_paid NUMERIC;
  v_value NUMERIC;
  v_adv public.customer_advances;
BEGIN
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = p_scheme_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF v_scheme.frequency <> 'one_time' THEN RAISE EXCEPTION 'Gift vouchers are for one-time deposits.'; END IF;
  SELECT * INTO v_adv FROM public.customer_advances WHERE source = 'gift_voucher' AND source_ref = v_scheme.scheme_number LIMIT 1;
  IF FOUND THEN RETURN v_adv; END IF;
  -- Paid installments, not total_paid: this also runs from the installment trigger, before the
  -- scheme's totals are updated.
  SELECT COALESCE(SUM(amount_paid), 0) INTO v_paid FROM public.scheme_installments WHERE scheme_id = p_scheme_id AND status = 'paid';
  IF v_paid <= 0 THEN RAISE EXCEPTION 'The deposit of scheme % is not paid yet.', v_scheme.scheme_number; END IF;
  v_pct := COALESCE(p_percent, (SELECT NULLIF(scheme_rules->>'oneTimeVoucherPercent', '')::NUMERIC FROM public.store_settings WHERE id = 1), 2);
  IF v_pct <= 0 THEN RETURN NULL; END IF;
  v_value := ROUND(v_paid * v_pct / 100, 0);
  IF v_value <= 0 THEN RETURN NULL; END IF;
  INSERT INTO public.customer_advances (customer_id, customer_name, phone, amount, payment_method, purpose, source, source_ref, created_by)
  VALUES (v_scheme.customer_id, v_scheme.customer_name, v_scheme.phone, v_value, 'gift_voucher',
          'Gift voucher ' || v_pct || '% of deposit ' || v_scheme.scheme_number, 'gift_voucher', v_scheme.scheme_number, COALESCE(p_created_by, 'Admin'))
  RETURNING * INTO v_adv;
  RETURN v_adv;
END;
$$;

-- Paying a one-time deposit issues its gift voucher in the same transaction.
CREATE OR REPLACE FUNCTION public.scheme_installment_issue_voucher()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid'
     AND EXISTS (SELECT 1 FROM public.jewellery_schemes WHERE id = NEW.scheme_id AND frequency = 'one_time') THEN
    PERFORM public.issue_scheme_gift_voucher(NEW.scheme_id, NULL, COALESCE(NEW.created_by, 'Admin'));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS scheme_installment_issue_voucher ON public.scheme_installments;
CREATE TRIGGER scheme_installment_issue_voucher
  AFTER UPDATE OF status ON public.scheme_installments
  FOR EACH ROW EXECUTE FUNCTION public.scheme_installment_issue_voucher();

GRANT EXECUTE ON FUNCTION public.close_scheme_early(UUID, TEXT, BOOLEAN, BOOLEAN, INTEGER, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_scheme_redemption_terms(UUID, BOOLEAN, BOOLEAN, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_scheme_gift_voucher(UUID, NUMERIC, TEXT) TO anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════
-- Pay several installments at once (e.g. ₹5,000 on a ₹1,000 plan = the
-- next 5 installments), at the start or partway through. Each installment
-- is recorded exactly as a single collection: own receipt number, gold rate
-- and grams. Runs in one transaction, so it is all or nothing.
-- ═══════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.record_scheme_installments(
  p_scheme_id UUID,
  p_count INTEGER,
  p_payment_method TEXT,
  p_created_by TEXT DEFAULT 'Admin',
  p_notes TEXT DEFAULT '',
  p_gold_rate NUMERIC DEFAULT NULL,
  p_gold_purity TEXT DEFAULT NULL
)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pending INTEGER;
  v_result JSON;
  v_installments JSON[] := ARRAY[]::JSON[];
  i INTEGER;
BEGIN
  IF COALESCE(p_count, 0) < 1 THEN RAISE EXCEPTION 'Choose at least one installment to collect.'; END IF;
  SELECT COUNT(*) INTO v_pending FROM public.scheme_installments WHERE scheme_id = p_scheme_id AND status = 'pending';
  IF p_count > v_pending THEN
    RAISE EXCEPTION 'Only % installment(s) are left on this scheme.', v_pending;
  END IF;

  FOR i IN 1..p_count LOOP
    v_result := public.record_scheme_installment(p_scheme_id, p_payment_method, p_created_by, p_notes, p_gold_rate, p_gold_purity);
    v_installments := v_installments || (v_result -> 'installment');
  END LOOP;

  RETURN json_build_object('installments', array_to_json(v_installments), 'scheme', v_result -> 'scheme');
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_scheme_installments(UUID, INTEGER, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO anon, authenticated;


-- ═══════════════════════════════════════════════════════════════════════
-- Advance orders take every payment mode: cash, UPI, card, bank, cheque
-- and mixed (split; the amounts per mode are kept in the remarks).
-- Same functions as in production_schema.sql with the wider list.
-- ═══════════════════════════════════════════════════════════════════════
ALTER TABLE public.advance_order_payments DROP CONSTRAINT IF EXISTS advance_order_payments_payment_method_check;
ALTER TABLE public.advance_order_payments ADD CONSTRAINT advance_order_payments_payment_method_check
  CHECK (payment_method IN ('cash','upi','card','bank','cheque','mixed'));

CREATE OR REPLACE FUNCTION public.create_advance_order(
  p_customer_name TEXT, p_phone TEXT, p_address TEXT, p_product_name TEXT,
  p_category TEXT, p_description TEXT, p_total_amount NUMERIC,
  p_deposit_amount NUMERIC, p_expected_delivery_date TEXT,
  p_remarks TEXT DEFAULT '', p_payment_method TEXT DEFAULT 'cash',
  p_created_by_name TEXT DEFAULT 'Admin', p_products JSONB DEFAULT '[]'
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.advance_orders;
  v_deposit_id TEXT;
  v_method TEXT;
BEGIN
  v_method := LOWER(COALESCE(p_payment_method, 'cash'));
  IF v_method NOT IN ('cash', 'upi', 'card', 'bank', 'cheque', 'mixed') THEN
    v_method := 'cash';
  END IF;

  LOOP
    v_deposit_id := 'DEP-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || LPAD((FLOOR(RANDOM() * 9000) + 1000)::INT::TEXT, 4, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.advance_orders WHERE deposit_id = v_deposit_id);
  END LOOP;

  INSERT INTO public.advance_orders (
    deposit_id, customer_name, phone, address, product_name, products,
    category, description, total_amount, deposit_amount,
    expected_delivery_date, status, remarks, created_by_name
  ) VALUES (
    v_deposit_id,
    COALESCE(NULLIF(TRIM(p_customer_name), ''), 'Customer'),
    COALESCE(p_phone, ''),
    COALESCE(p_address, ''),
    COALESCE(NULLIF(TRIM(p_product_name), ''), 'Product'),
    COALESCE(p_products, '[]'::JSONB),
    COALESCE(p_category, ''),
    COALESCE(p_description, ''),
    p_total_amount,
    p_deposit_amount,
    NULLIF(TRIM(p_expected_delivery_date), '')::DATE,
    'pending_deposit',
    COALESCE(p_remarks, ''),
    COALESCE(p_created_by_name, 'Admin')
  )
  RETURNING * INTO v_row;

  INSERT INTO public.advance_order_timeline (advance_order_id, event_type, label, remarks)
  VALUES
    (v_row.id, 'created', 'Deposit Created', COALESCE(p_remarks, '')),
    (v_row.id, 'deposit_received', 'Deposit Received', 'Received INR ' || p_deposit_amount || ' via ' || CASE WHEN v_method = 'upi' THEN 'QR' ELSE UPPER(v_method) END);

  INSERT INTO public.advance_order_payments (advance_order_id, payment_type, amount, payment_method, remarks)
  VALUES (v_row.id, 'deposit', p_deposit_amount, v_method, COALESCE(p_remarks, ''))
  ON CONFLICT (advance_order_id, payment_type) DO NOTHING;

  RETURN row_to_json(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_advance_order_v2(
  p_order_id UUID, p_payment_method TEXT, p_final_amount NUMERIC,
  p_coupon_code TEXT DEFAULT NULL, p_coupon_percentage NUMERIC DEFAULT 0,
  p_manual_discount NUMERIC DEFAULT 0, p_remarks TEXT DEFAULT ''
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_adv public.advance_orders;
  v_order_id UUID;
  v_invoice_no TEXT;
  v_now TIMESTAMPTZ := NOW();
  v_method TEXT;
  v_final NUMERIC;
  v_manual NUMERIC;
  v_coupon NUMERIC;
  v_items JSONB;
BEGIN
  SELECT * INTO v_adv FROM public.advance_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Advance order not found';
  END IF;

  -- Already completed: return the existing bill instead of creating another.
  IF v_adv.status = 'completed' AND v_adv.completed_order_id IS NOT NULL THEN
    RETURN json_build_object('order_id', v_adv.completed_order_id::TEXT, 'invoice_no', v_adv.invoice_number, 'completed_at', v_adv.completed_at);
  END IF;
  IF v_adv.status = 'cancelled' THEN
    RAISE EXCEPTION 'Advance order is cancelled';
  END IF;

  v_method := LOWER(COALESCE(p_payment_method, 'cash'));
  IF v_method NOT IN ('cash', 'upi', 'card', 'bank', 'cheque', 'mixed') THEN
    v_method := 'cash';
  END IF;
  v_final  := GREATEST(0, COALESCE(p_final_amount, v_adv.remaining_balance));
  v_manual := GREATEST(0, COALESCE(p_manual_discount, 0));
  v_coupon := GREATEST(0, v_adv.remaining_balance - v_final - v_manual);
  v_items  := CASE WHEN jsonb_typeof(v_adv.products) = 'array' AND jsonb_array_length(v_adv.products) > 0 THEN v_adv.products
                   ELSE jsonb_build_array(jsonb_build_object(
                     'name', v_adv.product_name, 'category', v_adv.category, 'quantity', 1,
                     'base_price', v_adv.total_amount, 'line_total', v_adv.total_amount,
                     'unit', 'piece', 'unit_type', 'unit', 'source', 'advance_order'))
              END;

  v_order_id := gen_random_uuid();
  v_invoice_no := public.next_invoice_no();

  INSERT INTO public.orders (
    id, invoice_no, customer_name, phone, address, items, subtotal, shipping, total,
    status, order_mode, order_type, delivery_charge, discount_amount,
    manual_discount_amount, manual_discount_type, manual_discount_value,
    coupon_code, coupon_percentage, payment_method, payment_mode,
    remarks, billing_date, created_at, updated_at
  ) VALUES (
    v_order_id, v_invoice_no, v_adv.customer_name, v_adv.phone, v_adv.address, v_items,
    v_adv.total_amount, 0, v_adv.deposit_amount + v_final,
    'completed', 'offline', 'advance_order', 0, v_coupon,
    v_manual, 'flat', v_manual,
    p_coupon_code, COALESCE(p_coupon_percentage, 0), v_method, v_method,
    COALESCE(p_remarks, ''), v_now, v_now, v_now
  );

  UPDATE public.advance_orders
  SET status = 'completed',
      completed_at = v_now,
      completed_order_id = v_order_id,
      invoice_number = v_invoice_no,
      final_payment_method = v_method,
      remarks = COALESCE(NULLIF(p_remarks, ''), remarks),
      updated_at = v_now
  WHERE id = p_order_id;

  INSERT INTO public.advance_order_payments (advance_order_id, payment_type, amount, payment_method, remarks, received_at)
  VALUES (p_order_id, 'remaining', v_final, v_method, COALESCE(p_remarks, ''), v_now)
  ON CONFLICT (advance_order_id, payment_type) DO NOTHING;

  INSERT INTO public.advance_order_timeline (advance_order_id, event_type, label, remarks, created_at)
  VALUES
    (p_order_id, 'remaining_payment_received', 'Final Payment Received', COALESCE(p_remarks, ''), v_now),
    (p_order_id, 'delivered', 'Delivered', COALESCE(p_remarks, ''), v_now),
    (p_order_id, 'revenue_posted', 'Revenue Posted (INR ' || (v_adv.deposit_amount + v_final) || ')', COALESCE(p_remarks, ''), v_now),
    (p_order_id, 'invoice_generated', 'Invoice Generated (' || v_invoice_no || ')', COALESCE(p_remarks, ''), v_now);

  RETURN json_build_object('order_id', v_order_id::TEXT, 'invoice_no', v_invoice_no, 'completed_at', v_now);
END;
$$;


-- Date the balance owed to the supplier is due (drives the purchase due alerts).
ALTER TABLE public.supplier_purchases ADD COLUMN IF NOT EXISTS due_date DATE;

-- Paid installments stay locked, except through the two admin functions below
-- (they switch the lock off for their own transaction only).
CREATE OR REPLACE FUNCTION public.scheme_installments_protect_paid()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'paid' AND COALESCE(current_setting('app.scheme_payment_edit', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Installment % of this scheme is already paid and cannot be changed.', OLD.installment_number;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

-- Correct the payment method / notes of a paid installment.
CREATE OR REPLACE FUNCTION public.edit_scheme_payment(p_installment_id UUID, p_payment_method TEXT, p_notes TEXT)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inst public.scheme_installments;
BEGIN
  PERFORM set_config('app.scheme_payment_edit', 'on', true);
  UPDATE public.scheme_installments
  SET payment_method = COALESCE(NULLIF(BTRIM(p_payment_method), ''), payment_method),
      notes = COALESCE(p_notes, '')
  WHERE id = p_installment_id AND status = 'paid'
  RETURNING * INTO v_inst;
  PERFORM set_config('app.scheme_payment_edit', 'off', true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found.'; END IF;
  RETURN row_to_json(v_inst);
END;
$$;

-- Undo a payment entered by mistake. Only the latest paid installment of a scheme
-- can be undone (so the installment numbers stay in order), and never once the
-- scheme has been redeemed or cancelled.
CREATE OR REPLACE FUNCTION public.void_scheme_payment(p_installment_id UUID)
RETURNS JSON
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_inst public.scheme_installments;
  v_scheme public.jewellery_schemes;
  v_next_due DATE;
BEGIN
  SELECT * INTO v_inst FROM public.scheme_installments WHERE id = p_installment_id;
  IF NOT FOUND OR v_inst.status <> 'paid' THEN RAISE EXCEPTION 'Payment not found.'; END IF;
  SELECT * INTO v_scheme FROM public.jewellery_schemes WHERE id = v_inst.scheme_id FOR UPDATE;
  IF v_scheme.status IN ('redeemed', 'cancelled') THEN
    RAISE EXCEPTION 'Scheme % is %, its payments can no longer be removed.', v_scheme.scheme_number, v_scheme.status;
  END IF;
  IF EXISTS (SELECT 1 FROM public.scheme_redemptions WHERE scheme_id = v_scheme.id AND status = 'applied') THEN
    RAISE EXCEPTION 'Scheme % has been redeemed on a bill, its payments can no longer be removed.', v_scheme.scheme_number;
  END IF;
  IF EXISTS (SELECT 1 FROM public.scheme_installments WHERE scheme_id = v_scheme.id AND status = 'paid' AND installment_number > v_inst.installment_number) THEN
    RAISE EXCEPTION 'Only the latest payment of a scheme can be removed. Remove the later payments first.';
  END IF;

  PERFORM set_config('app.scheme_payment_edit', 'on', true);
  UPDATE public.scheme_installments
  SET status = 'pending', amount_paid = 0, payment_date = NULL, payment_method = NULL,
      receipt_number = NULL, notes = '', gold_rate = NULL, gold_purity = NULL, gold_grams = NULL
  WHERE id = v_inst.id;
  PERFORM set_config('app.scheme_payment_edit', 'off', true);

  SELECT MIN(due_date) INTO v_next_due FROM public.scheme_installments
  WHERE scheme_id = v_scheme.id AND status = 'pending';

  UPDATE public.jewellery_schemes
  SET installments_paid = GREATEST(installments_paid - 1, 0),
      total_paid = GREATEST(total_paid - v_inst.amount_paid, 0),
      total_grams = GREATEST(total_grams - COALESCE(v_inst.gold_grams, 0), 0),
      next_due_date = v_next_due,
      status = 'active',
      updated_at = NOW()
  WHERE id = v_scheme.id
  RETURNING * INTO v_scheme;

  RETURN row_to_json(v_scheme);
END;
$$;

GRANT EXECUTE ON FUNCTION public.edit_scheme_payment(UUID, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.void_scheme_payment(UUID) TO anon, authenticated;


-- GST on supplier purchase bills: the rate and amount are kept on the purchase
-- (total_amount includes the GST). A bill with GST counts as a GST purchase in Analytics.
ALTER TABLE public.supplier_purchases ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0;
ALTER TABLE public.supplier_purchases ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(14,2) NOT NULL DEFAULT 0;

DROP FUNCTION IF EXISTS public.record_supplier_purchase(UUID, TEXT, DATE, JSONB, NUMERIC, TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.record_supplier_purchase(
  p_supplier_id UUID,
  p_supplier_invoice_no TEXT,
  p_purchase_date DATE,
  p_items JSONB,
  p_amount_paid NUMERIC DEFAULT 0,
  p_payment_method TEXT DEFAULT 'cash',
  p_reference TEXT DEFAULT '',
  p_notes TEXT DEFAULT '',
  p_created_by TEXT DEFAULT 'Admin',
  p_gst_rate NUMERIC DEFAULT 0
)
RETURNS public.supplier_purchases
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_by TEXT := COALESCE(NULLIF(p_created_by, ''), 'Admin');
  v_item JSONB;
  v_items JSONB := '[]'::JSONB;
  v_total NUMERIC := 0;
  v_qty NUMERIC;
  v_gross NUMERIC;
  v_stone NUMERIC;
  v_net NUMERIC;
  v_rate NUMERIC;
  v_making NUMERIC;
  v_other NUMERIC;
  v_amount NUMERIC;
  v_pid BIGINT;
  v_before NUMERIC;
  v_paid NUMERIC := ROUND(GREATEST(0, COALESCE(p_amount_paid, 0)), 2);
  v_purchase public.supplier_purchases;
  v_taxable NUMERIC;
  v_gst NUMERIC;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = p_supplier_id) THEN RAISE EXCEPTION 'Choose the supplier.'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item to the purchase.';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := COALESCE(NULLIF(v_item->>'quantity', '')::NUMERIC, 1);
    v_gross := GREATEST(0, COALESCE(NULLIF(v_item->>'gross_weight', '')::NUMERIC, 0));
    v_stone := GREATEST(0, COALESCE(NULLIF(v_item->>'stone_weight', '')::NUMERIC, 0));
    v_rate := GREATEST(0, COALESCE(NULLIF(v_item->>'rate', '')::NUMERIC, 0));
    v_making := GREATEST(0, COALESCE(NULLIF(v_item->>'making_cost', '')::NUMERIC, 0));
    v_other := GREATEST(0, COALESCE(NULLIF(v_item->>'other_cost', '')::NUMERIC, 0));
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero.'; END IF;
    IF v_stone > v_gross AND v_gross > 0 THEN RAISE EXCEPTION 'Stone weight cannot be more than the gross weight.'; END IF;
    v_net := ROUND(GREATEST(0, v_gross - v_stone), 3);
    -- Weighed metal: net weight x rate + making + other for the whole line; otherwise the amount given.
    v_amount := CASE WHEN v_net > 0 AND v_rate > 0
                     THEN ROUND(v_net * v_rate + v_making + v_other, 2)
                     ELSE ROUND(GREATEST(0, COALESCE(NULLIF(v_item->>'amount', '')::NUMERIC, 0)), 2) END;
    IF v_amount <= 0 THEN RAISE EXCEPTION 'Every purchase line needs an amount (or a weight and rate).'; END IF;
    v_total := v_total + v_amount;
    v_items := v_items || jsonb_build_array(v_item || jsonb_build_object(
      'quantity', v_qty, 'gross_weight', v_gross, 'stone_weight', v_stone, 'net_weight', v_net,
      'rate', v_rate, 'making_cost', v_making, 'other_cost', v_other, 'amount', v_amount));
  END LOOP;

  -- GST on the supplier bill (CGST + SGST), added on top of the item total.
  v_taxable := v_total;
  v_gst := ROUND(v_taxable * LEAST(GREATEST(0, COALESCE(p_gst_rate, 0)), 100) / 100, 2);
  v_total := v_taxable + v_gst;

  IF v_paid > v_total THEN RAISE EXCEPTION 'Amount paid (%) is more than the purchase total (%).', v_paid, v_total; END IF;

  INSERT INTO public.supplier_purchases (supplier_id, supplier_invoice_no, purchase_date, items, total_amount, amount_paid, notes, created_by, gst_rate, gst_amount)
  VALUES (p_supplier_id, BTRIM(COALESCE(p_supplier_invoice_no, '')), COALESCE(p_purchase_date, CURRENT_DATE), v_items, v_total, v_paid, COALESCE(p_notes, ''), v_by, LEAST(GREATEST(0, COALESCE(p_gst_rate, 0)), 100), v_gst)
  RETURNING * INTO v_purchase;

  -- Stock in for lines linked to a catalogue item; its cost price becomes this purchase's unit cost.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
    v_pid := (v_item->>'product_id')::BIGINT;
    v_qty := (v_item->>'quantity')::NUMERIC;
    v_amount := (v_item->>'amount')::NUMERIC;
    SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    UPDATE public.products
    SET stock_quantity = COALESCE(v_before, 0) + v_qty, purchase_price = ROUND(v_amount / v_qty, 2), updated_at = NOW()
    WHERE id = v_pid;
    INSERT INTO public.inventory_movements (product_id, movement_type, quantity_delta, quantity_before, quantity_after, unit_cost,
                                           reference_type, reference_id, note, created_by_name)
    VALUES (v_pid, 'RESTOCK', v_qty, COALESCE(v_before, 0), COALESCE(v_before, 0) + v_qty, ROUND(v_amount / v_qty, 2),
            'purchase', v_purchase.purchase_number, 'Purchase ' || v_purchase.purchase_number, v_by);
  END LOOP;

  IF v_paid > 0 THEN
    INSERT INTO public.supplier_payments (supplier_id, purchase_id, amount, payment_method, reference, created_by)
    VALUES (p_supplier_id, v_purchase.id, v_paid, COALESCE(NULLIF(p_payment_method, ''), 'cash'), COALESCE(p_reference, ''), v_by);
  END IF;
  RETURN v_purchase;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_supplier_purchase(UUID, TEXT, DATE, JSONB, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC) TO anon, authenticated;

-- How a credit bill was finally paid (any mode, or mixed with the split in the note).
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS credit_paid_method TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS credit_paid_note TEXT NOT NULL DEFAULT '';

CREATE OR REPLACE FUNCTION public.settle_credit_order(p_order_id UUID, p_method TEXT, p_note TEXT DEFAULT '')
RETURNS public.orders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order public.orders;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF v_order.credit_status IS DISTINCT FROM 'outstanding' THEN RAISE EXCEPTION 'Order is not an outstanding credit sale'; END IF;
  UPDATE public.orders
  SET credit_status = 'paid', credit_paid_at = NOW(), updated_at = NOW(),
      credit_paid_method = COALESCE(NULLIF(BTRIM(p_method), ''), 'cash'),
      credit_paid_note = COALESCE(p_note, '')
  WHERE id = p_order_id
  RETURNING * INTO v_order;
  RETURN v_order;
END;
$$;
GRANT EXECUTE ON FUNCTION public.settle_credit_order(UUID, TEXT, TEXT) TO anon, authenticated;

-- ============================================================================
-- 30. Rate management for stones, loose stone stock and certificates
--     Only adds tables / columns. Safe to run more than once.
-- ============================================================================

-- Gold may also be billed at custom purities (e.g. 23K, 9K); palladium is allowed as a metal.
ALTER TABLE public.metal_rates DROP CONSTRAINT IF EXISTS metal_rates_metal_purity_check;
ALTER TABLE public.metal_rates ADD CONSTRAINT metal_rates_metal_purity_check CHECK (
  (metal_type = 'gold' AND purity ~ '^[0-9]{1,2}(\.[0-9]{1,2})?K$')
  OR (metal_type IN ('silver', 'platinum', 'palladium') AND (purity = 'STANDARD' OR purity ~ '^[0-9]{3}$'))
);

-- Price-list entries for diamonds, gemstones, pearls and traditional work (Polki, Kundan, Jadau, Navaratna...).
-- An entry is never edited in place: a price change is a new row with the same rate_key, so the
-- history stays. The current price for a key is the newest active row whose effective_from has passed.
CREATE TABLE IF NOT EXISTS public.material_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_key TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('diamond', 'gemstone', 'pearl', 'traditional')),
  name TEXT NOT NULL,
  variety TEXT NOT NULL DEFAULT '',
  -- natural, lab_grown, simulated, synthetic, imitation, cultured, freshwater ...
  origin_type TEXT NOT NULL DEFAULT '',
  -- shape, colour, clarity, cut, polish, symmetry, fluorescence, size_mm, lustre, overtone, surface, nacre, treatment, origin, lab
  specs JSONB NOT NULL DEFAULT '{}'::JSONB,
  carat_min NUMERIC(10,3),
  carat_max NUMERIC(10,3),
  pricing_unit TEXT NOT NULL CHECK (pricing_unit IN ('per_carat', 'per_stone', 'per_piece', 'per_strand', 'per_set', 'per_gram', 'per_lot', 'fixed')),
  price NUMERIC(14,2) NOT NULL CHECK (price > 0),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  supplier TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT material_rates_carat_range CHECK (carat_min IS NULL OR carat_max IS NULL OR carat_min <= carat_max),
  CONSTRAINT material_rates_carat_positive CHECK ((carat_min IS NULL OR carat_min >= 0) AND (carat_max IS NULL OR carat_max >= 0))
);
CREATE INDEX IF NOT EXISTS material_rates_lookup_idx ON public.material_rates(category, LOWER(name), effective_from DESC);
CREATE INDEX IF NOT EXISTS material_rates_key_idx ON public.material_rates(rate_key, effective_from DESC);

-- Only the status (active / inactive) and updated_at of an entry can change; the price stays as it was.
CREATE OR REPLACE FUNCTION public.material_rates_keep_history()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Rate history cannot be deleted. Mark the rate inactive instead.';
  END IF;
  IF NEW.price IS DISTINCT FROM OLD.price OR NEW.pricing_unit IS DISTINCT FROM OLD.pricing_unit
     OR NEW.rate_key IS DISTINCT FROM OLD.rate_key OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
     OR NEW.category IS DISTINCT FROM OLD.category OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.specs IS DISTINCT FROM OLD.specs OR NEW.carat_min IS DISTINCT FROM OLD.carat_min OR NEW.carat_max IS DISTINCT FROM OLD.carat_max THEN
    RAISE EXCEPTION 'A rate cannot be changed after it is saved. Add a new rate instead (the old one stays in the history).';
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS material_rates_history ON public.material_rates;
CREATE TRIGGER material_rates_history BEFORE UPDATE OR DELETE ON public.material_rates
  FOR EACH ROW EXECUTE FUNCTION public.material_rates_keep_history();

-- Manual / negotiated stone prices: who set them, why, and the list price they replaced.
CREATE TABLE IF NOT EXISTS public.stone_price_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id BIGINT,
  product_name TEXT NOT NULL DEFAULT '',
  order_id UUID,
  invoice_no TEXT NOT NULL DEFAULT '',
  stone_label TEXT NOT NULL DEFAULT '',
  rate_id UUID REFERENCES public.material_rates(id) ON DELETE SET NULL,
  list_price NUMERIC(14,2),
  override_price NUMERIC(14,2) NOT NULL CHECK (override_price >= 0),
  pricing_unit TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL CHECK (BTRIM(reason) <> ''),
  overridden_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS stone_price_overrides_created_idx ON public.stone_price_overrides(created_at DESC);

-- Loose diamonds, gemstones and pearls: one row per stone or per lot.
CREATE TABLE IF NOT EXISTS public.loose_stones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stone_code TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('diamond', 'gemstone', 'pearl', 'traditional')),
  name TEXT NOT NULL,
  variety TEXT NOT NULL DEFAULT '',
  origin_type TEXT NOT NULL DEFAULT '',
  specs JSONB NOT NULL DEFAULT '{}'::JSONB,
  is_lot BOOLEAN NOT NULL DEFAULT FALSE,
  -- what is in stock now (a single stone: 1 / its carat)
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  carat NUMERIC(10,3) NOT NULL DEFAULT 0 CHECK (carat >= 0),
  -- what was bought
  quantity_bought INTEGER NOT NULL DEFAULT 1 CHECK (quantity_bought >= 0),
  carat_bought NUMERIC(10,3) NOT NULL DEFAULT 0 CHECK (carat_bought >= 0),
  cost_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  selling_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  supplier TEXT NOT NULL DEFAULT '',
  purchase_id UUID,
  purchase_date DATE,
  lab TEXT NOT NULL DEFAULT '',
  certificate_no TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'reserved', 'sold', 'used_in_jewellery', 'returned', 'damaged')),
  -- finished piece this stone went into
  product_id BIGINT,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS loose_stones_status_idx ON public.loose_stones(status, category);

CREATE TABLE IF NOT EXISTS public.loose_stone_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stone_id UUID NOT NULL REFERENCES public.loose_stones(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('received', 'reserve', 'unreserve', 'sell', 'use', 'return', 'damage', 'adjust')),
  quantity INTEGER NOT NULL DEFAULT 0,
  carat NUMERIC(10,3) NOT NULL DEFAULT 0,
  product_id BIGINT,
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS loose_stone_movements_stone_idx ON public.loose_stone_movements(stone_id, created_at DESC);

-- Every stock change of a loose stone goes through here, so it is logged and can never go below zero
-- or be counted twice (a stone used in jewellery or sold leaves the loose stock).
CREATE OR REPLACE FUNCTION public.move_loose_stone(
  p_stone_id UUID, p_action TEXT, p_quantity INTEGER DEFAULT NULL, p_carat NUMERIC DEFAULT NULL,
  p_product_id BIGINT DEFAULT NULL, p_reference TEXT DEFAULT '', p_note TEXT DEFAULT '', p_by TEXT DEFAULT 'Admin'
)
RETURNS public.loose_stones
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.loose_stones;
  v_qty INTEGER;
  v_ct NUMERIC;
BEGIN
  SELECT * INTO v FROM public.loose_stones WHERE id = p_stone_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stone not found.'; END IF;
  v_qty := COALESCE(p_quantity, v.quantity);
  v_ct := COALESCE(p_carat, v.carat);
  IF v_qty < 0 OR v_ct < 0 THEN RAISE EXCEPTION 'Quantity and carat cannot be negative.'; END IF;

  IF p_action IN ('sell', 'use', 'damage') THEN
    IF v.status NOT IN ('available', 'reserved') THEN
      RAISE EXCEPTION 'Stone % is %; it is not in stock.', v.stone_code, REPLACE(v.status, '_', ' ');
    END IF;
    IF v_qty > v.quantity OR v_ct > v.carat + 0.0005 THEN
      RAISE EXCEPTION 'Only % stone(s) / % ct of % are in stock.', v.quantity, v.carat, v.stone_code;
    END IF;
    IF v_qty = 0 AND v_ct = 0 THEN RAISE EXCEPTION 'Enter the quantity or carat.'; END IF;
    IF p_action = 'use' AND p_product_id IS NULL THEN RAISE EXCEPTION 'Choose the jewellery item the stone was used in.'; END IF;
    UPDATE public.loose_stones
    SET quantity = quantity - v_qty, carat = ROUND(GREATEST(carat - v_ct, 0), 3),
        status = CASE WHEN quantity - v_qty <= 0 AND GREATEST(carat - v_ct, 0) <= 0.0005
                      THEN CASE p_action WHEN 'sell' THEN 'sold' WHEN 'use' THEN 'used_in_jewellery' ELSE 'damaged' END
                      ELSE status END,
        product_id = CASE WHEN p_action = 'use' THEN p_product_id ELSE product_id END,
        updated_at = NOW()
    WHERE id = p_stone_id RETURNING * INTO v;
  ELSIF p_action = 'reserve' THEN
    IF v.status <> 'available' THEN RAISE EXCEPTION 'Only an available stone can be reserved.'; END IF;
    UPDATE public.loose_stones SET status = 'reserved', updated_at = NOW() WHERE id = p_stone_id RETURNING * INTO v;
    v_qty := 0; v_ct := 0;
  ELSIF p_action = 'unreserve' THEN
    IF v.status <> 'reserved' THEN RAISE EXCEPTION 'The stone is not reserved.'; END IF;
    UPDATE public.loose_stones SET status = 'available', updated_at = NOW() WHERE id = p_stone_id RETURNING * INTO v;
    v_qty := 0; v_ct := 0;
  ELSIF p_action = 'return' THEN
    -- back into stock (customer return, or taken out of a piece)
    UPDATE public.loose_stones
    SET quantity = quantity + v_qty, carat = ROUND(carat + v_ct, 3), status = 'available', updated_at = NOW()
    WHERE id = p_stone_id RETURNING * INTO v;
  ELSIF p_action = 'adjust' THEN
    UPDATE public.loose_stones
    SET quantity = v_qty, carat = ROUND(v_ct, 3),
        status = CASE WHEN v_qty <= 0 AND v_ct <= 0 THEN status ELSE CASE WHEN status IN ('sold', 'used_in_jewellery', 'damaged') THEN 'available' ELSE status END END,
        updated_at = NOW()
    WHERE id = p_stone_id RETURNING * INTO v;
  ELSE
    RAISE EXCEPTION 'Unknown stock action %.', p_action;
  END IF;

  INSERT INTO public.loose_stone_movements (stone_id, action, quantity, carat, product_id, reference, note, created_by)
  VALUES (p_stone_id, p_action, v_qty, v_ct, p_product_id, COALESCE(p_reference, ''), COALESCE(p_note, ''), COALESCE(NULLIF(p_by, ''), 'Admin'));
  RETURN v;
END;
$$;

-- Certificates of stones (loose or set in a piece). Uploading never verifies: only the verify action does.
CREATE TABLE IF NOT EXISTS public.gem_certificates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  certificate_no TEXT NOT NULL CHECK (BTRIM(certificate_no) <> ''),
  lab TEXT NOT NULL DEFAULT '',
  issue_date DATE,
  expiry_date DATE,
  file_url TEXT NOT NULL DEFAULT '',
  lab_url TEXT NOT NULL DEFAULT '',
  loose_stone_id UUID REFERENCES public.loose_stones(id) ON DELETE SET NULL,
  product_id BIGINT,
  stone_description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'uploaded', 'verified', 'rejected', 'expired')),
  verified_by TEXT,
  verified_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS gem_certificates_unique_idx ON public.gem_certificates(UPPER(BTRIM(lab)), UPPER(BTRIM(certificate_no)));

-- Status changes: uploading a file only moves pending -> uploaded; verified / rejected need set_certificate_status.
CREATE OR REPLACE FUNCTION public.gem_certificates_guard()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('verified', 'rejected') THEN NEW.status := CASE WHEN NEW.file_url <> '' THEN 'uploaded' ELSE 'pending' END; END IF;
    NEW.verified_by := NULL; NEW.verified_at := NULL;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('verified', 'rejected')
     AND COALESCE(current_setting('app.certificate_verify', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Use Verify / Reject to change a certificate to verified or rejected.';
  END IF;
  IF NEW.file_url IS DISTINCT FROM OLD.file_url AND NEW.file_url <> '' AND OLD.status = 'pending' THEN
    NEW.status := 'uploaded';
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS gem_certificates_guard ON public.gem_certificates;
CREATE TRIGGER gem_certificates_guard BEFORE INSERT OR UPDATE ON public.gem_certificates
  FOR EACH ROW EXECUTE FUNCTION public.gem_certificates_guard();

CREATE OR REPLACE FUNCTION public.set_certificate_status(p_id UUID, p_status TEXT, p_by TEXT, p_note TEXT DEFAULT '')
RETURNS public.gem_certificates
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.gem_certificates;
BEGIN
  IF p_status NOT IN ('verified', 'rejected', 'expired', 'uploaded', 'pending') THEN RAISE EXCEPTION 'Unknown status %.', p_status; END IF;
  PERFORM set_config('app.certificate_verify', 'on', true);
  UPDATE public.gem_certificates
  SET status = p_status,
      verified_by = CASE WHEN p_status IN ('verified', 'rejected') THEN COALESCE(NULLIF(p_by, ''), 'Admin') ELSE verified_by END,
      verified_at = CASE WHEN p_status IN ('verified', 'rejected') THEN NOW() ELSE verified_at END,
      notes = CASE WHEN COALESCE(p_note, '') <> '' THEN BTRIM(notes || ' ' || p_note) ELSE notes END
  WHERE id = p_id RETURNING * INTO v;
  PERFORM set_config('app.certificate_verify', 'off', true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Certificate not found.'; END IF;
  RETURN v;
END;
$$;

ALTER TABLE public.material_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stone_price_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loose_stones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loose_stone_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gem_certificates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS material_rates_portal_manage ON public.material_rates;
CREATE POLICY material_rates_portal_manage ON public.material_rates FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);
DROP POLICY IF EXISTS stone_price_overrides_portal_manage ON public.stone_price_overrides;
CREATE POLICY stone_price_overrides_portal_manage ON public.stone_price_overrides FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);
DROP POLICY IF EXISTS loose_stones_portal_manage ON public.loose_stones;
CREATE POLICY loose_stones_portal_manage ON public.loose_stones FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);
-- Movements are written only by move_loose_stone; the app just reads them.
DROP POLICY IF EXISTS loose_stone_movements_portal_read ON public.loose_stone_movements;
CREATE POLICY loose_stone_movements_portal_read ON public.loose_stone_movements FOR SELECT TO anon, authenticated USING (TRUE);
DROP POLICY IF EXISTS gem_certificates_portal_manage ON public.gem_certificates;
CREATE POLICY gem_certificates_portal_manage ON public.gem_certificates FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

GRANT SELECT, INSERT, UPDATE ON public.material_rates TO anon, authenticated;
GRANT SELECT, INSERT ON public.stone_price_overrides TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.loose_stones TO anon, authenticated;
GRANT SELECT ON public.loose_stone_movements TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.gem_certificates TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_loose_stone(UUID, TEXT, INTEGER, NUMERIC, BIGINT, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_certificate_status(UUID, TEXT, TEXT, TEXT) TO anon, authenticated;

-- Certificate files (PDF / image).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN RETURN; END IF;
  INSERT INTO storage.buckets (id, name, public) VALUES ('certificates', 'certificates', TRUE)
  ON CONFLICT (id) DO UPDATE SET public = TRUE;
  DROP POLICY IF EXISTS certificate_files_read ON storage.objects;
  CREATE POLICY certificate_files_read ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'certificates');
  DROP POLICY IF EXISTS certificate_files_insert ON storage.objects;
  CREATE POLICY certificate_files_insert ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'certificates');
END $$;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- 31. Login passcodes and staff access
--     Admin passcode, shared staff passcode (+ the panels it opens) and optional
--     personal staff passcodes with their own panels. Passcodes are checked in the
--     database; personal passcodes are stored only as salted hashes.
-- ============================================================================
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS staff_panels JSONB NOT NULL
  DEFAULT '["billing","inventory","metal_rates","schemes","sales_desk","advance_orders","history","customers","customer_events"]'::JSONB;

CREATE TABLE IF NOT EXISTS public.pos_staff_logins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (BTRIM(name) <> ''),
  login_id TEXT NOT NULL CHECK (BTRIM(login_id) <> ''),
  pass_salt TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL DEFAULT '',
  panels JSONB NOT NULL DEFAULT '[]'::JSONB,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS pos_staff_logins_login_idx ON public.pos_staff_logins(LOWER(BTRIM(login_id)));
-- No direct access from the app: only through the functions below.
ALTER TABLE public.pos_staff_logins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_staff_logins FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.pos_pass_hash(p_salt TEXT, p_pass TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(p_salt || ':' || p_pass, 'UTF8')), 'hex');
$$;

-- The current admin passcode must match before anything is changed. When no admin passcode
-- has been saved yet (the app still uses its built-in one) the app checks it first.
CREATE OR REPLACE FUNCTION public.pos_admin_check(p_current TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_pass TEXT;
BEGIN
  SELECT admin_password INTO v_pass FROM public.store_settings WHERE id = 1;
  IF COALESCE(v_pass, '') <> '' AND BTRIM(COALESCE(p_current, '')) <> BTRIM(v_pass) THEN
    RAISE EXCEPTION 'The current admin passcode is not correct.';
  END IF;
END;
$$;

-- Sign in. Returns {role, name, panels} or {role: null}. use_builtin = no passcode saved for that login yet.
CREATE OR REPLACE FUNCTION public.pos_login(p_login TEXT, p_pass TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s public.store_settings;
  st public.pos_staff_logins;
  v_login TEXT := LOWER(BTRIM(COALESCE(p_login, '')));
  v_pass TEXT := BTRIM(COALESCE(p_pass, ''));
BEGIN
  SELECT * INTO s FROM public.store_settings WHERE id = 1;
  IF v_login = LOWER(BTRIM(COALESCE(NULLIF(s.admin_id, ''), 'admin'))) AND COALESCE(s.admin_password, '') <> '' THEN
    IF v_pass = BTRIM(s.admin_password) THEN RETURN jsonb_build_object('role', 'admin', 'name', 'Admin'); END IF;
    RETURN jsonb_build_object('role', NULL);
  END IF;
  SELECT * INTO st FROM public.pos_staff_logins WHERE LOWER(BTRIM(login_id)) = v_login AND active LIMIT 1;
  IF FOUND THEN
    IF st.pass_hash <> '' AND public.pos_pass_hash(st.pass_salt, v_pass) = st.pass_hash THEN
      RETURN jsonb_build_object('role', 'staff', 'name', st.name, 'panels', st.panels);
    END IF;
    RETURN jsonb_build_object('role', NULL);
  END IF;
  IF v_login = LOWER(BTRIM(COALESCE(NULLIF(s.staff_id, ''), 'staff'))) AND COALESCE(s.staff_password, '') <> '' THEN
    IF v_pass = BTRIM(s.staff_password) THEN RETURN jsonb_build_object('role', 'staff', 'name', 'Staff', 'panels', s.staff_panels); END IF;
    RETURN jsonb_build_object('role', NULL);
  END IF;
  RETURN jsonb_build_object('role', NULL, 'use_builtin', TRUE, 'panels', s.staff_panels);
END;
$$;

CREATE OR REPLACE FUNCTION public.change_pos_passcode(p_current_admin TEXT, p_kind TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.pos_admin_check(p_current_admin);
  IF LENGTH(BTRIM(COALESCE(p_new, ''))) < 4 THEN RAISE EXCEPTION 'The new passcode must have at least 4 characters.'; END IF;
  IF p_kind = 'admin' THEN
    UPDATE public.store_settings SET admin_password = BTRIM(p_new), updated_at = NOW() WHERE id = 1;
  ELSIF p_kind = 'staff' THEN
    UPDATE public.store_settings SET staff_password = BTRIM(p_new), updated_at = NOW() WHERE id = 1;
  ELSE
    RAISE EXCEPTION 'Unknown passcode %.', p_kind;
  END IF;
END;
$$;

-- Staff list for Settings (never the passcodes).
CREATE OR REPLACE FUNCTION public.get_staff_access()
RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'shared_panels', (SELECT staff_panels FROM public.store_settings WHERE id = 1),
    'staff', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'login_id', login_id, 'panels', panels,
                         'active', active, 'has_passcode', pass_hash <> '') ORDER BY LOWER(name)) FROM public.pos_staff_logins), '[]'::JSONB));
$$;

-- Saves the shared staff panels and the staff list. p_staff: [{id?, name, login_id, passcode?, panels, active}].
-- A staff member left out of the list is removed; a blank passcode keeps the old one.
CREATE OR REPLACE FUNCTION public.save_staff_access(p_current_admin TEXT, p_shared_panels JSONB, p_staff JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r JSONB;
  v_id UUID;
  v_ids UUID[] := '{}';
  v_salt TEXT;
  v_pass TEXT;
  v_admin_id TEXT;
  v_staff_id TEXT;
BEGIN
  PERFORM public.pos_admin_check(p_current_admin);
  IF jsonb_typeof(p_shared_panels) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Choose the shared staff panels.'; END IF;
  SELECT LOWER(BTRIM(COALESCE(NULLIF(admin_id, ''), 'admin'))), LOWER(BTRIM(COALESCE(NULLIF(staff_id, ''), 'staff')))
    INTO v_admin_id, v_staff_id FROM public.store_settings WHERE id = 1;
  UPDATE public.store_settings SET staff_panels = p_shared_panels, updated_at = NOW() WHERE id = 1;

  FOR r IN SELECT value FROM jsonb_array_elements(COALESCE(p_staff, '[]'::JSONB)) LOOP
    IF BTRIM(COALESCE(r->>'name', '')) = '' OR BTRIM(COALESCE(r->>'login_id', '')) = '' THEN
      RAISE EXCEPTION 'Every staff member needs a name and a login ID.';
    END IF;
    IF LOWER(BTRIM(r->>'login_id')) IN (v_admin_id, v_staff_id) THEN
      RAISE EXCEPTION 'Login ID "%" is already used by the admin or shared staff login.', r->>'login_id';
    END IF;
    v_pass := BTRIM(COALESCE(r->>'passcode', ''));
    IF v_pass <> '' AND LENGTH(v_pass) < 4 THEN RAISE EXCEPTION 'Passcode for % must have at least 4 characters.', r->>'name'; END IF;
    v_id := NULLIF(r->>'id', '')::UUID;
    IF v_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.pos_staff_logins WHERE id = v_id) THEN
      UPDATE public.pos_staff_logins
      SET name = BTRIM(r->>'name'), login_id = BTRIM(r->>'login_id'), panels = COALESCE(r->'panels', '[]'::JSONB),
          active = COALESCE((r->>'active')::BOOLEAN, TRUE), updated_at = NOW()
      WHERE id = v_id;
    ELSE
      IF v_pass = '' THEN RAISE EXCEPTION 'Set a passcode for %.', r->>'name'; END IF;
      INSERT INTO public.pos_staff_logins (name, login_id, panels, active)
      VALUES (BTRIM(r->>'name'), BTRIM(r->>'login_id'), COALESCE(r->'panels', '[]'::JSONB), COALESCE((r->>'active')::BOOLEAN, TRUE))
      RETURNING id INTO v_id;
    END IF;
    IF v_pass <> '' THEN
      v_salt := gen_random_uuid()::TEXT;
      UPDATE public.pos_staff_logins SET pass_salt = v_salt, pass_hash = public.pos_pass_hash(v_salt, v_pass) WHERE id = v_id;
    END IF;
    v_ids := v_ids || v_id;
  END LOOP;
  DELETE FROM public.pos_staff_logins WHERE NOT (id = ANY(v_ids));
  RETURN public.get_staff_access();
END;
$$;

REVOKE ALL ON FUNCTION public.pos_pass_hash(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pos_login(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_pos_passcode(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_access() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_staff_access(TEXT, JSONB, JSONB) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- 32. Delete actions (admin). Each one undoes what the record did; bills already
--     made keep the prices saved on them.
-- ============================================================================

-- Metal rate history stays append-only, except for this admin delete of a wrong entry.
CREATE OR REPLACE FUNCTION public.metal_rates_append_only()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND COALESCE(current_setting('app.rate_delete', true), '') = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Metal rate history cannot be changed. Enter a new rate instead.';
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_metal_rate(p_id BIGINT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('app.rate_delete', 'on', true);
  DELETE FROM public.metal_rates WHERE id = p_id;
  PERFORM set_config('app.rate_delete', 'off', true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate not found.'; END IF;
END;
$$;

-- Stone price-list entries: same idea.
CREATE OR REPLACE FUNCTION public.material_rates_keep_history()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF COALESCE(current_setting('app.rate_delete', true), '') = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Rate history cannot be deleted. Mark the rate inactive instead.';
  END IF;
  IF NEW.price IS DISTINCT FROM OLD.price OR NEW.pricing_unit IS DISTINCT FROM OLD.pricing_unit
     OR NEW.rate_key IS DISTINCT FROM OLD.rate_key OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
     OR NEW.category IS DISTINCT FROM OLD.category OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.specs IS DISTINCT FROM OLD.specs OR NEW.carat_min IS DISTINCT FROM OLD.carat_min OR NEW.carat_max IS DISTINCT FROM OLD.carat_max THEN
    RAISE EXCEPTION 'A rate cannot be changed after it is saved. Add a new rate instead (the old one stays in the history).';
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_material_rate(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('app.rate_delete', 'on', true);
  DELETE FROM public.material_rates WHERE id = p_id;
  PERFORM set_config('app.rate_delete', 'off', true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Rate not found.'; END IF;
END;
$$;

-- Supplier purchase: takes back the stock it added to catalogue items, removes its payments.
CREATE OR REPLACE FUNCTION public.delete_supplier_purchase(p_id UUID, p_by TEXT DEFAULT 'Admin')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.supplier_purchases;
  v_item JSONB;
  v_pid BIGINT;
  v_qty NUMERIC;
  v_before NUMERIC;
BEGIN
  SELECT * INTO v FROM public.supplier_purchases WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found.'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(v.items) LOOP
    CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
    v_pid := (v_item->>'product_id')::BIGINT;
    v_qty := COALESCE(NULLIF(v_item->>'quantity', '')::NUMERIC, 1);
    SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
    CONTINUE WHEN NOT FOUND;
    UPDATE public.products SET stock_quantity = GREATEST(COALESCE(v_before, 0) - v_qty, 0), updated_at = NOW() WHERE id = v_pid;
    INSERT INTO public.inventory_movements (product_id, movement_type, quantity_delta, quantity_before, quantity_after,
                                           reference_type, reference_id, note, created_by_name)
    VALUES (v_pid, 'CORRECTION', -LEAST(v_qty, COALESCE(v_before, 0)), COALESCE(v_before, 0), GREATEST(COALESCE(v_before, 0) - v_qty, 0),
            'purchase', v.purchase_number, 'Purchase ' || v.purchase_number || ' deleted', COALESCE(NULLIF(p_by, ''), 'Admin'));
  END LOOP;
  DELETE FROM public.supplier_payments WHERE purchase_id = p_id;
  DELETE FROM public.supplier_purchases WHERE id = p_id;
END;
$$;

-- Supplier payment entered by mistake: the purchase's paid amount goes back down.
CREATE OR REPLACE FUNCTION public.delete_supplier_payment(p_id UUID)
RETURNS public.supplier_purchases LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  pay public.supplier_payments;
  v public.supplier_purchases;
BEGIN
  SELECT * INTO pay FROM public.supplier_payments WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found.'; END IF;
  DELETE FROM public.supplier_payments WHERE id = p_id;
  IF pay.purchase_id IS NOT NULL THEN
    UPDATE public.supplier_purchases SET amount_paid = GREATEST(amount_paid - pay.amount, 0)
    WHERE id = pay.purchase_id RETURNING * INTO v;
  END IF;
  RETURN v;
END;
$$;

-- A supplier can be deleted once it has no purchases or payments left.
CREATE OR REPLACE FUNCTION public.delete_supplier(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.supplier_purchases WHERE supplier_id = p_id) OR EXISTS (SELECT 1 FROM public.supplier_payments WHERE supplier_id = p_id) THEN
    RAISE EXCEPTION 'This supplier has purchases or payments. Delete those first, or mark the supplier inactive.';
  END IF;
  DELETE FROM public.suppliers WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Supplier not found.'; END IF;
END;
$$;

GRANT DELETE ON public.loose_stones TO anon, authenticated;
GRANT DELETE ON public.gem_certificates TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_metal_rate(BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_material_rate(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_supplier_purchase(UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_supplier_payment(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_supplier(UUID) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- 33. Delete a return / exchange or a scheme, undoing what it did
-- ============================================================================

-- Return / exchange: an approved one takes back the stock it restocked and removes its
-- exchange credit (refused if that credit was already used on a bill).
CREATE OR REPLACE FUNCTION public.delete_sales_return(p_id UUID, p_by TEXT DEFAULT 'Admin')
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.sales_returns;
  v_item JSONB;
  v_pid BIGINT;
  v_vid UUID;
  v_qty NUMERIC;
  v_before NUMERIC;
BEGIN
  SELECT * INTO r FROM public.sales_returns WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found.'; END IF;
  IF r.status = 'approved' THEN
    IF r.credit_advance_id IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM public.customer_advances WHERE id = r.credit_advance_id AND amount_used > 0) THEN
        RAISE EXCEPTION 'The exchange credit from % was already used on a bill. Delete that bill first.', r.return_number;
      END IF;
      UPDATE public.sales_returns SET credit_advance_id = NULL WHERE id = p_id;
      DELETE FROM public.advance_usages WHERE advance_id = r.credit_advance_id;
      DELETE FROM public.customer_advances WHERE id = r.credit_advance_id;
    END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(r.items) LOOP
      CONTINUE WHEN LOWER(COALESCE(v_item->>'is_manual', 'false')) = 'true';
      CONTINUE WHEN COALESCE(v_item->>'product_id', '') !~ '^[0-9]+$';
      v_pid := (v_item->>'product_id')::BIGINT;
      v_qty := CASE WHEN COALESCE(v_item->>'quantity', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN (v_item->>'quantity')::NUMERIC ELSE 0 END;
      CONTINUE WHEN v_qty <= 0;
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.inventory_movements
                                WHERE reference_type = 'return' AND reference_id = r.return_number AND product_id = v_pid);
      v_vid := NULL;
      IF COALESCE(v_item->>'variant_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_vid := (v_item->>'variant_id')::UUID;
        UPDATE public.product_variants SET stock = GREATEST(stock - v_qty, 0), updated_at = NOW() WHERE id = v_vid;
      END IF;
      SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_pid FOR UPDATE;
      CONTINUE WHEN NOT FOUND;
      UPDATE public.products SET stock_quantity = GREATEST(COALESCE(v_before, 0) - v_qty, 0), updated_at = NOW() WHERE id = v_pid;
      INSERT INTO public.inventory_movements (product_id, variant_id, movement_type, quantity_delta, quantity_before, quantity_after, reference_type, reference_id, note, created_by_name)
      VALUES (v_pid, CASE WHEN EXISTS (SELECT 1 FROM public.product_variants WHERE id = v_vid) THEN v_vid END,
              'VOID', -LEAST(v_qty, COALESCE(v_before, 0)), COALESCE(v_before, 0), GREATEST(COALESCE(v_before, 0) - v_qty, 0),
              'return', r.return_number, 'Return ' || r.return_number || ' deleted', COALESCE(NULLIF(p_by, ''), 'Admin'));
    END LOOP;
  END IF;
  DELETE FROM public.sales_returns WHERE id = p_id;
END;
$$;

-- Scheme: removes its installments (paid ones too) and its gift voucher. Refused while the
-- scheme is used on a bill (delete that bill first, which gives the amount back).
CREATE OR REPLACE FUNCTION public.delete_jewellery_scheme(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.jewellery_schemes;
BEGIN
  SELECT * INTO v FROM public.jewellery_schemes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Scheme not found.'; END IF;
  IF EXISTS (SELECT 1 FROM public.scheme_redemptions WHERE scheme_id = p_id AND status = 'applied') THEN
    RAISE EXCEPTION 'Scheme % was used on a bill. Delete that bill first, then the scheme.', v.scheme_number;
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_advances WHERE source = 'gift_voucher' AND source_ref = v.scheme_number AND amount_used > 0) THEN
    RAISE EXCEPTION 'The gift voucher of scheme % was already used on a bill.', v.scheme_number;
  END IF;
  DELETE FROM public.advance_usages WHERE advance_id IN (SELECT id FROM public.customer_advances WHERE source = 'gift_voucher' AND source_ref = v.scheme_number);
  DELETE FROM public.customer_advances WHERE source = 'gift_voucher' AND source_ref = v.scheme_number;
  DELETE FROM public.scheme_redemptions WHERE scheme_id = p_id;
  PERFORM set_config('app.scheme_payment_edit', 'on', true);
  DELETE FROM public.scheme_installments WHERE scheme_id = p_id;
  PERFORM set_config('app.scheme_payment_edit', 'off', true);
  DELETE FROM public.jewellery_schemes WHERE id = p_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_sales_return(UUID, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_jewellery_scheme(UUID) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- 34. Cash received and change given back on a bill (for the Net Profit setting
--     "Subtract change returned")
-- ============================================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cash_received NUMERIC(12,2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS change_returned NUMERIC(12,2) NOT NULL DEFAULT 0;
NOTIFY pgrst, 'reload schema';

-- Once the security lock-down is switched on, keep it on after re-running this file.
DO $$
DECLARE v_locked BOOLEAN := FALSE;
BEGIN
  IF to_regclass('public.security_flags') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE((SELECT locked FROM public.security_flags WHERE id = 1), FALSE)' INTO v_locked;
  END IF;
  IF v_locked THEN
    EXECUTE 'SELECT public.apply_security_lockdown()';
  END IF;
END $$;
