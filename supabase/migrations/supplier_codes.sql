-- Supplier codes (V-001, V-002, ...), as in the Sri Saraswathy vendors page.
-- Existing suppliers get codes in the order they were added. Safe to re-run.
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS code TEXT NOT NULL DEFAULT '';

WITH taken AS (
  SELECT COALESCE(MAX((substring(code FROM '^V-(\d+)$'))::INT), 0) AS n FROM public.suppliers
), numbered AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, name) AS rn FROM public.suppliers WHERE code = ''
)
UPDATE public.suppliers s
SET code = 'V-' || LPAD((taken.n + numbered.rn)::TEXT, 3, '0')
FROM numbered, taken
WHERE s.id = numbered.id;

CREATE UNIQUE INDEX IF NOT EXISTS suppliers_code_key ON public.suppliers (UPPER(code)) WHERE code <> '';
NOTIFY pgrst, 'reload schema';
