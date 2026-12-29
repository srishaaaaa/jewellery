-- Keep storage small: every bucket takes files of at most 1 MB (photos are shrunk in the app first), enforced by Supabase itself.
-- The app no longer stores invoice PDFs (invoices are rendered live from the order), so the
-- "invoices" bucket accepts nothing new; files already in it stay readable for old links.
-- Safe to re-run.
UPDATE storage.buckets SET file_size_limit = 1048576,  allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp']                   WHERE id = 'product-images';
UPDATE storage.buckets SET file_size_limit = 1048576,  allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp','image/svg+xml']   WHERE id = 'branding';
UPDATE storage.buckets SET file_size_limit = 1048576,  allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp','application/pdf'] WHERE id = 'certificates';
UPDATE storage.buckets SET file_size_limit = 1048576,  allowed_mime_types = ARRAY['image/png','image/jpeg','image/webp','application/pdf'] WHERE id = 'payment-proofs';
UPDATE storage.buckets SET file_size_limit = 1,        allowed_mime_types = ARRAY['application/x-uploads-disabled']                         WHERE id = 'invoices';

-- No new invoice PDF links are written; clear the column on new rows if any old client still sends one.
CREATE OR REPLACE FUNCTION public.orders_no_pdf_url() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.invoice_pdf_url := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS orders_no_pdf_url ON public.orders;
CREATE TRIGGER orders_no_pdf_url BEFORE INSERT OR UPDATE OF invoice_pdf_url ON public.orders
  FOR EACH ROW WHEN (NEW.invoice_pdf_url IS NOT NULL AND NEW.invoice_pdf_url <> '') EXECUTE FUNCTION public.orders_no_pdf_url();
