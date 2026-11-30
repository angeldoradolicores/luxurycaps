-- Constancia de aceptación de Términos y Condiciones y autorización de tratamiento
-- de datos (Ley 1581 de 2012) por cada pedido. Ejecutar en el SQL Editor de Supabase
-- ANTES de desplegar el código que la escribe.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS terms_version text;
