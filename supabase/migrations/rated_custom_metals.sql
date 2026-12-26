-- Shop-added metals (Rose Gold, Palladium...) can be priced from their own daily rate.
-- store_settings.rated_metals lists the metals that use a rate (Store Settings > Metal Types);
-- their rate is saved in metal_rates as metal_type 'other' with the metal name (upper case) as purity.
alter table public.store_settings add column if not exists rated_metals jsonb not null default '[]'::jsonb;

alter table public.metal_rates drop constraint if exists metal_rates_metal_purity_check;
alter table public.metal_rates add constraint metal_rates_metal_purity_check check (
  (metal_type = 'gold' and purity ~ '^[0-9]{1,2}(\.[0-9]{1,2})?K$')
  or (metal_type = any (array['silver', 'platinum', 'palladium']) and (purity = 'STANDARD' or purity ~ '^[0-9]{3}$'))
  or (metal_type = 'other' and purity ~ '^[A-Z0-9][A-Z0-9 &./()-]{0,39}$')
);
