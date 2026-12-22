-- ============================================================================
-- Shop-added metals (Rose Gold, White Gold, Palladium, Diamond...)
-- Run once in the Supabase SQL Editor. Safe to re-run.
--
--   * store_settings.custom_metals : the list edited in Store Settings > Metal Types
--   * products.metal_name          : the metal of one item (its metal_type stays 'other',
--                                    so it is priced from the item's own price)
-- ============================================================================

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS custom_metals JSONB NOT NULL
  DEFAULT '["Rose Gold", "White Gold", "Palladium", "Diamond"]'::JSONB;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS metal_name TEXT;

-- Make the new columns visible to the app straight away.
NOTIFY pgrst, 'reload schema';
