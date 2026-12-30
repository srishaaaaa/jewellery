-- ============================================================================
-- CUSTOMER SMS BY MSG91: payment reminders, installment reminders, order ready
-- Run after customer_portal.sql. Safe to re-run.
--
-- Builds on what customer_portal.sql already has:
--   * customer OTP login (customer_otps, otp_issue / otp_check: 6 digits, 5 minutes,
--     60-second resend wait, 5 codes an hour, 5 wrong tries) - unchanged here;
--   * generate_credit_reminders / generate_scheme_reminders, which make one
--     customer_notifications row per bill or installment per reminder day
--     (dedupe_key), so a reminder can never be made twice;
--   * notification_deliveries, one row per notification per channel (unique), so
--     a notification can never be sent twice on a channel.
--
-- Adds:
--   1. notification_deliveries becomes the SMS log: customer, mobile, type,
--      related record, status, sent time, failure reason, attempts.
--   2. sms_message_vars: the values for an SMS template, read again from the bill /
--      installment / order at sending time. NULL when it is no longer due
--      (paid, cancelled, collected, date passed), so nothing is sent.
--   3. claim_sms_messages: picks SMS to send and marks them queued (never twice),
--      retries a failed send up to 3 times, 30 minutes apart.
--   4. Order ready: an advance order moved to Ready for Pickup makes one
--      'order_ready' notification (never on create, never twice).
--   5. log_sms: OTP sends are logged too (without the code).
--   6. sms_log view, and the daily / 5-minute schedules (pg_cron + pg_net).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. SMS log columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL;
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS mobile TEXT NOT NULL DEFAULT '';
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT '';
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS related_id TEXT NOT NULL DEFAULT '';
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.notification_deliveries ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
-- 'skipped': the reminder was no longer due when its turn came (paid, cancelled, collected).
ALTER TABLE public.notification_deliveries DROP CONSTRAINT IF EXISTS notification_deliveries_status_check;
ALTER TABLE public.notification_deliveries ADD CONSTRAINT notification_deliveries_status_check
  CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'skipped'));
CREATE INDEX IF NOT EXISTS notification_deliveries_retry_idx ON public.notification_deliveries(channel, updated_at) WHERE status = 'failed';

-- Sent time is stamped by the database, whichever function records the send.
CREATE OR REPLACE FUNCTION public.notification_deliveries_sent_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('sent', 'delivered') AND NEW.sent_at IS NULL THEN NEW.sent_at := NOW(); END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notification_deliveries_sent_at ON public.notification_deliveries;
CREATE TRIGGER notification_deliveries_sent_at BEFORE INSERT OR UPDATE OF status ON public.notification_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.notification_deliveries_sent_at();

-- ---------------------------------------------------------------------------
-- 2. Template values, checked against the live record
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sms_money(p NUMERIC)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT to_char(ROUND(COALESCE(p, 0), 2), 'FM99,99,99,99,990.00');
$$;

CREATE OR REPLACE FUNCTION public.sms_uuid(p TEXT)
RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p::UUID END;
$$;

CREATE OR REPLACE FUNCTION public.sms_message_vars(n public.customer_notifications)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name TEXT;
  v_due NUMERIC;
  o public.orders;
  i public.scheme_installments;
  s public.jewellery_schemes;
  a public.advance_orders;
BEGIN
  SELECT NULLIF(BTRIM(name), '') INTO v_name FROM public.customers WHERE id = n.customer_id;

  -- Pending payment on a credit bill: still outstanding, not cancelled, due today or later.
  IF n.kind IN ('credit_due', 'credit_due_today') THEN
    SELECT * INTO o FROM public.orders WHERE id = public.sms_uuid(n.ref_id);
    IF NOT FOUND OR o.credit_status IS DISTINCT FROM 'outstanding' OR LOWER(COALESCE(o.status, '')) = 'cancelled'
       OR o.credit_due_date IS NULL OR o.credit_due_date::DATE < CURRENT_DATE THEN RETURN NULL; END IF;
    v_due := public.order_outstanding(o);
    IF COALESCE(v_due, 0) <= 0 THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('name', COALESCE(NULLIF(BTRIM(o.customer_name), ''), v_name, 'Customer'), 'amount', public.sms_money(v_due),
      'invoice', COALESCE(o.invoice_no, ''), 'date', to_char(o.credit_due_date::DATE, 'DD Mon YYYY'));
  END IF;

  -- Scheme installment: still unpaid, scheme still running, due today or later.
  -- The installment is named in the reminder's dedupe key: scheme_rem:<installment id>:<stage>.
  IF n.kind IN ('scheme_due', 'scheme_due_today') THEN
    SELECT * INTO i FROM public.scheme_installments WHERE id = public.sms_uuid(split_part(COALESCE(n.dedupe_key, ''), ':', 2));
    IF NOT FOUND OR i.status <> 'pending' OR i.due_date < CURRENT_DATE THEN RETURN NULL; END IF;
    SELECT * INTO s FROM public.jewellery_schemes WHERE id = i.scheme_id;
    IF NOT FOUND OR s.status <> 'active' THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('name', COALESCE(v_name, NULLIF(BTRIM(s.customer_name), ''), 'Customer'), 'amount', public.sms_money(i.amount_due),
      'date', to_char(i.due_date, 'DD Mon YYYY'), 'plan', COALESCE(s.scheme_number, ''));
  END IF;

  -- Order ready: still waiting to be collected.
  IF n.kind = 'order_ready' THEN
    SELECT * INTO a FROM public.advance_orders WHERE id = public.sms_uuid(n.ref_id);
    IF NOT FOUND OR a.status <> 'ready_for_delivery' THEN RETURN NULL; END IF;
    RETURN jsonb_build_object('name', COALESCE(NULLIF(BTRIM(a.customer_name), ''), v_name, 'Customer'), 'order', COALESCE(a.deposit_id, ''));
  END IF;

  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Server only: SMS to send now
-- ---------------------------------------------------------------------------
-- p_kinds: the message types whose MSG91 template is set up. The others are left
-- waiting (not lost) until their template is added.
CREATE OR REPLACE FUNCTION public.claim_sms_messages(p_kinds TEXT[], p_limit INTEGER DEFAULT 100)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_kinds TEXT[] := ARRAY(SELECT unnest(ARRAY['credit_due', 'credit_due_today', 'scheme_due', 'scheme_due_today', 'order_ready'])
                          INTERSECT SELECT unnest(COALESCE(p_kinds, '{}'::TEXT[])));
  v_lim INTEGER := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
  v_new UUID[];
  v_retry UUID[];
  v_out JSONB;
BEGIN
  IF COALESCE(cardinality(v_kinds), 0) = 0 THEN RETURN '[]'::JSONB; END IF;
  IF NOT COALESCE((SELECT sms_reminders_enabled FROM public.store_settings WHERE id = 1), FALSE) THEN RETURN '[]'::JSONB; END IF;

  -- No longer due: logged as skipped, never sent.
  INSERT INTO public.notification_deliveries (notification_id, channel, status, error, customer_id, kind, related_id)
  SELECT n.id, 'sms', 'skipped', 'No longer due', n.customer_id, n.kind, n.ref_id
  FROM public.customer_notifications n
  WHERE n.created_at > NOW() - INTERVAL '3 days' AND n.kind = ANY(v_kinds)
    AND NOT EXISTS (SELECT 1 FROM public.notification_deliveries d WHERE d.notification_id = n.id AND d.channel = 'sms')
    AND public.sms_message_vars(n) IS NULL
  ON CONFLICT (notification_id, channel) DO NOTHING;

  -- New ones.
  WITH picked AS (
    SELECT n.id, n.customer_id, n.kind, n.ref_id, public.phone_key(c.phone) AS mobile
    FROM public.customer_notifications n JOIN public.customers c ON c.id = n.customer_id
    WHERE n.created_at > NOW() - INTERVAL '3 days' AND n.kind = ANY(v_kinds)
      AND NOT c.reminders_opt_out AND LENGTH(public.phone_key(c.phone)) = 10
      AND NOT EXISTS (SELECT 1 FROM public.notification_deliveries d WHERE d.notification_id = n.id AND d.channel = 'sms')
    ORDER BY n.created_at LIMIT v_lim
    FOR UPDATE OF n SKIP LOCKED
  ), queued AS (
    INSERT INTO public.notification_deliveries (notification_id, channel, status, customer_id, mobile, kind, related_id)
    SELECT id, 'sms', 'queued', customer_id, mobile, kind, ref_id FROM picked
    ON CONFLICT (notification_id, channel) DO NOTHING
    RETURNING id
  )
  SELECT array_agg(id) INTO v_new FROM queued;

  -- Failed sends, again: at most 3 tries, 30 minutes apart. A message left 'queued'
  -- (the sender stopped mid-way) is never retried, because it may have gone out.
  WITH again AS (
    UPDATE public.notification_deliveries d SET status = 'queued', attempts = d.attempts + 1, updated_at = NOW()
    WHERE d.id IN (
      SELECT d2.id FROM public.notification_deliveries d2
      JOIN public.customer_notifications n ON n.id = d2.notification_id
      JOIN public.customers c ON c.id = n.customer_id
      WHERE d2.channel = 'sms' AND d2.status = 'failed' AND d2.attempts < 3 AND d2.updated_at < NOW() - INTERVAL '30 minutes'
        AND n.created_at > NOW() - INTERVAL '3 days' AND n.kind = ANY(v_kinds) AND NOT c.reminders_opt_out
      ORDER BY d2.updated_at LIMIT v_lim
      FOR UPDATE OF d2 SKIP LOCKED)
    RETURNING d.id
  )
  SELECT array_agg(id) INTO v_retry FROM again;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('delivery_id', d.id, 'kind', n.kind, 'phone', public.phone_key(c.phone),
           'body', n.body, 'vars', public.sms_message_vars(n))), '[]'::JSONB)
  INTO v_out
  FROM public.notification_deliveries d
  JOIN public.customer_notifications n ON n.id = d.notification_id
  JOIN public.customers c ON c.id = n.customer_id
  WHERE d.id = ANY(COALESCE(v_new, '{}'::UUID[]) || COALESCE(v_retry, '{}'::UUID[]));
  RETURN v_out;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Order ready for collection (advance orders)
-- ---------------------------------------------------------------------------
-- Only on a change of status to Ready for Pickup, never when an order is created.
-- The dedupe key means moving it back and forth sends nothing more.
CREATE OR REPLACE FUNCTION public.advance_order_ready_notify()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_cid UUID;
BEGIN
  IF NEW.status = 'ready_for_delivery' AND OLD.status IS DISTINCT FROM 'ready_for_delivery' THEN
    v_cid := public.customer_id_for_phone(NEW.phone);
    PERFORM public.notify_customer(v_cid, 'order_ready', 'Order ready for collection',
      'Dear ' || COALESCE(NULLIF(BTRIM(NEW.customer_name), ''), 'Customer') || ', your jewellery order ' || COALESCE(NEW.deposit_id, '')
        || ' is ready for collection. Thank you for choosing us!',
      'advance', NEW.id::TEXT, 'order_ready:' || NEW.id);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- A message problem must never stop the shop changing an order's status.
  RAISE WARNING 'order ready notification skipped: %', SQLERRM;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS advance_order_ready_notify ON public.advance_orders;
CREATE TRIGGER advance_order_ready_notify AFTER UPDATE OF status ON public.advance_orders
  FOR EACH ROW EXECUTE FUNCTION public.advance_order_ready_notify();

-- ---------------------------------------------------------------------------
-- 5. Server only: log an OTP SMS (the code itself is never stored here)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_sms(p_phone TEXT, p_kind TEXT, p_status TEXT, p_ref TEXT, p_error TEXT)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.notification_deliveries (notification_id, channel, status, provider_ref, error, customer_id, mobile, kind)
  VALUES (NULL, 'sms', CASE WHEN p_status = 'sent' THEN 'sent' ELSE 'failed' END, COALESCE(p_ref, ''), LEFT(COALESCE(p_error, ''), 500),
          public.customer_id_for_phone(p_phone), public.phone_key(p_phone), COALESCE(NULLIF(p_kind, ''), 'otp'));
$$;

-- ---------------------------------------------------------------------------
-- 6. SMS log, for reading
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.sms_log WITH (security_invoker = true) AS
SELECT d.id, d.customer_id, d.mobile, d.kind AS sms_type, d.related_id, d.status, d.sent_at,
       NULLIF(d.error, '') AS failure_reason, d.attempts, d.provider_ref, d.created_at, d.updated_at
FROM public.notification_deliveries d
WHERE d.channel = 'sms';
REVOKE ALL ON public.sms_log FROM anon;

REVOKE ALL ON FUNCTION public.sms_message_vars(public.customer_notifications) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_sms_messages(TEXT[], INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.log_sms(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.sms_message_vars(public.customer_notifications) TO service_role;
    GRANT EXECUTE ON FUNCTION public.claim_sms_messages(TEXT[], INTEGER) TO service_role;
    GRANT EXECUTE ON FUNCTION public.log_sms(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
    GRANT SELECT ON public.sms_log TO service_role;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Schedules (Supabase Cron)
-- ---------------------------------------------------------------------------
-- Daily 09:00 IST: make the day's reminders. Every 5 minutes: send-reminders sends
-- what is waiting (SMS only between 9 AM and 8 PM IST). The cron secret is read from
-- Vault ('reminder_cron_secret'); it must equal the Edge Function secret REMINDER_CRON_SECRET.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('scheme-reminders', 'send-reminders');
  PERFORM cron.schedule('scheme-reminders', '30 3 * * *', 'SELECT public.generate_scheme_reminders(); SELECT public.generate_credit_reminders()');
  PERFORM cron.schedule('send-reminders', '*/5 * * * *', $job$
    SELECT net.http_post(
      url := 'https://rpotmwupbxhgnekbzcns.supabase.co/functions/v1/send-reminders',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'reminder_cron_secret' LIMIT 1), '')),
      body := '{}'::jsonb)
  $job$);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Cron schedule skipped: %', SQLERRM;
END $$;
