-- Scheme installments: the purity can be chosen on every payment (not only the first).
-- grams = amount / the rate given (or today's rate for that purity).
CREATE OR REPLACE FUNCTION public.record_scheme_installment(p_scheme_id uuid, p_payment_method text, p_created_by text DEFAULT 'Admin'::text, p_notes text DEFAULT ''::text, p_gold_rate numeric DEFAULT NULL::numeric, p_gold_purity text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    WHEN UPPER(BTRIM(COALESCE(p_gold_purity, ''))) IN ('24K', '22K', '20K', '18K', '14K')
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
$function$
;
