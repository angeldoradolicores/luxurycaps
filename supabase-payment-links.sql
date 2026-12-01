-- Links de pago dinámicos de Wompi (marca "Urban Crown").
-- Ejecutar ANTES de desplegar el código. No modifica pedidos existentes.
-- Las transacciones pagadas por un link NO traen nuestro id de pedido como reference:
-- se asocian por payment_link_id, que guardamos aquí al crear el link.
BEGIN;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS wompi_payment_link_id text;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS merchant text; -- comercio (marca) del pedido
CREATE UNIQUE INDEX IF NOT EXISTS orders_wompi_payment_link_id_key
  ON public.orders(wompi_payment_link_id) WHERE wompi_payment_link_id IS NOT NULL;
COMMIT;
