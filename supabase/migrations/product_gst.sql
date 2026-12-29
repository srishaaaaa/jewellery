-- Product-wise GST (as in RNR Trading). Safe to re-run.
-- Each product may carry its own GST rate and Inclusive / Exclusive mode; a product with no rate
-- (NULL) uses the shop default below. Bills save each line's rate, mode, taxable value and GST.
ALTER TABLE public.products ALTER COLUMN gst_percent DROP DEFAULT;
ALTER TABLE public.products ALTER COLUMN gst_percent DROP NOT NULL;

DO $$
BEGIN
  -- First run only: the column was never used by the app (every product held 0), so 0 becomes
  -- NULL = "use the shop default". Later runs leave rates the shop has set alone.
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'gst_mode') THEN
    UPDATE public.products SET gst_percent = NULL WHERE gst_percent = 0;
  END IF;
END $$;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS gst_mode TEXT;
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_gst_mode_check;
ALTER TABLE public.products ADD CONSTRAINT products_gst_mode_check CHECK (gst_mode IS NULL OR gst_mode IN ('inclusive', 'exclusive'));
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_gst_percent_check;
ALTER TABLE public.products ADD CONSTRAINT products_gst_percent_check CHECK (gst_percent IS NULL OR (gst_percent >= 0 AND gst_percent <= 100));

ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS default_gst_rate NUMERIC(5,2) NOT NULL DEFAULT 3;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS default_gst_mode TEXT NOT NULL DEFAULT 'exclusive';
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_default_gst_mode_check;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_default_gst_mode_check CHECK (default_gst_mode IN ('inclusive', 'exclusive'));

NOTIFY pgrst, 'reload schema';
