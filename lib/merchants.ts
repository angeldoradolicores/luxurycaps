import { z } from 'zod'

/**
 * Comercios (marcas) que venden sobre este mismo backend y cobran en la misma cuenta de Wompi.
 * Cada comercio tiene su nombre y logo, y se identifica por el dominio desde el que se compra.
 *
 * Se configura con la variable WOMPI_MERCHANTS (JSON). El PRIMERO es el comercio por defecto:
 * se usa si el dominio no está en la lista. Ejemplo:
 *   WOMPI_MERCHANTS=[{"key":"urban-crown","name":"Urban Crown","hosts":["urbancrown.co","www.urbancrown.co"],"logo":"/urban-crown-icon.png"},
 *                    {"key":"otra-marca","name":"Otra Marca","hosts":["otramarca.co"],"logo":"/merchants/otra-marca.png"}]
 * Los logos son archivos de /public (PNG/JPG cuadrado, URL pública).
 */
const MerchantSchema = z.object({
  key: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().trim().min(2).max(40),
  hosts: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+$/)).min(1).max(10),
  logo: z.string().regex(/^\/[\w./-]+\.(png|jpe?g|webp)$/i).refine((p) => !p.includes('..')),
})
export type Merchant = z.infer<typeof MerchantSchema> & { siteUrl: string }

const FALLBACK = [
  { key: 'urban-crown', name: 'Urban Crown', hosts: [] as string[], logo: '/urban-crown-icon.png' },
]

let cached: Merchant[] | null = null

function load(): Merchant[] {
  if (cached) return cached
  const defaultSite = (process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')).replace(/\/$/, '')
  let list: z.infer<typeof MerchantSchema>[] | typeof FALLBACK = FALLBACK
  const raw = process.env.WOMPI_MERCHANTS
  if (raw) {
    const parsed = z.array(MerchantSchema).min(1).max(20).safeParse(safeJson(raw))
    if (parsed.success) list = parsed.data
    else console.error('[merchants] WOMPI_MERCHANTS inválido, se usa el comercio por defecto')
  }
  cached = list.map((m) => ({
    ...m,
    // Sitio al que vuelve el cliente tras pagar: el dominio propio del comercio
    siteUrl: m.hosts[0] ? `https://${m.hosts[0]}` : defaultSite,
  }))
  return cached
}

function safeJson(raw: string): unknown {
  try { return JSON.parse(raw) } catch { return null }
}

/**
 * Comercio de la petición. Sólo se acepta un dominio de la lista (nunca texto libre del cliente);
 * cualquier otro host cae al comercio por defecto. En Vercel x-forwarded-host lo fija la plataforma.
 */
export function resolveMerchant(request: Request): Merchant {
  const merchants = load()
  const raw = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').split(',')[0]
  const host = raw.trim().toLowerCase().replace(/:\d+$/, '')
  return merchants.find((m) => m.hosts.includes(host)) ?? merchants[0]
}

/** Para reconstruir el link de un pedido ya creado a partir de su clave guardada. */
export function merchantByKey(key: string | null | undefined): Merchant {
  const merchants = load()
  return merchants.find((m) => m.key === key) ?? merchants[0]
}
