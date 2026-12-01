import crypto from 'crypto'

const WOMPI_PUBLIC_KEY = process.env.WOMPI_PUBLIC_KEY || process.env.NEXT_PUBLIC_WOMPI_PUBLIC_KEY || ''
const WOMPI_PRIVATE_KEY = process.env.WOMPI_PRIVATE_KEY || ''
const WOMPI_INTEGRITY_KEY = process.env.WOMPI_INTEGRITY_KEY || ''

const WOMPI_API_URL = 'https://api.wompi.co/v1'

export interface WompiPaymentSource {
  type: 'CARD' | 'NEQUI' | 'PSE' | 'BANCOLOMBIA_TRANSFER'
  token?: string
  phone_number?: string
  customer_email?: string
  payment_description?: string
  user_type?: 'PERSON' | 'COMPANY'
  financial_institution_code?: string
  user_legal_id?: string
  user_legal_id_type?: string
}

export interface WompiTransaction {
  id: string
  amount_in_cents: number
  reference: string
  customer_email: string
  currency: string
  payment_method_type: string
  payment_method?: {
    type: string
    extra?: {
      external_identifier?: string
      [key: string]: any
    }
    [key: string]: any
  }
  payment_link_id?: string | null
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'VOIDED' | 'ERROR'
  status_message?: string
  created_at: string
  finalized_at?: string
}

// Generate signature for integrity verification
// Docs Wompi: <Referencia><Monto><Moneda>[<FechaExpiracion>]<SecretoIntegridad>
export function generateWompiSignature(
  reference: string,
  amountInCents: number,
  currency: string = 'COP',
  expirationTime?: string
): string {
  const concatenated = `${reference}${amountInCents}${currency}${expirationTime ?? ''}${WOMPI_INTEGRITY_KEY}`
  return crypto.createHash('sha256').update(concatenated).digest('hex')
}

// Get acceptance token from Wompi
export async function getAcceptanceToken(): Promise<string> {
  const response = await wompiFetch(`${WOMPI_API_URL}/merchants/${WOMPI_PUBLIC_KEY}`)
  const data = await response.json()
  return data.data.presigned_acceptance.acceptance_token
}

// Create a card token
export async function createCardToken(cardData: {
  number: string
  cvc: string
  exp_month: string
  exp_year: string
  card_holder: string
}): Promise<string> {
  const response = await wompiFetch(`${WOMPI_API_URL}/tokens/cards`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${WOMPI_PUBLIC_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cardData),
  })

  if (!response.ok) {
    const error = await response.json()
    throw new Error(error.error?.messages?.[0] || 'Error al procesar la tarjeta')
  }

  const data = await response.json()
  return data.data.id
}

// Create a payment transaction
export async function createTransaction(params: {
  amountInCents: number
  reference: string
  customerEmail: string
  customerName: string
  paymentSource: WompiPaymentSource
  acceptanceToken: string
  redirectUrl?: string
}): Promise<WompiTransaction> {
  const signature = generateWompiSignature(
    params.reference,
    params.amountInCents
  )

  const body: Record<string, unknown> = {
    amount_in_cents: params.amountInCents,
    currency: 'COP',
    signature: signature,
    customer_email: params.customerEmail,
    reference: params.reference,
    payment_method: params.paymentSource,
    acceptance_token: params.acceptanceToken,
  }

  if (params.redirectUrl) {
    body.redirect_url = params.redirectUrl
  }

  const response = await wompiFetch(`${WOMPI_API_URL}/transactions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${WOMPI_PRIVATE_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    const error = await response.json()
    console.error('[wompi] Transaction error:', error?.error?.type || response.status)
    throw new Error(error.error?.messages?.[0] || 'Error al procesar el pago')
  }

  const data = await response.json()
  return data.data
}

// fetch con timeout y sin cache para todas las llamadas a Wompi
function wompiFetch(url: string, init: RequestInit = {}, timeoutMs = 8000) {
  return fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
}

const PAYMENT_LINK_ID_RE = /^[A-Za-z0-9_-]{3,64}$/

export function paymentLinkUrl(linkId: string): string {
  return `https://checkout.wompi.co/l/${encodeURIComponent(linkId)}`
}

/**
 * Crea un link de pago de un solo uso para UN pedido. El monto sale del pedido (servidor),
 * nunca del navegador. No se reintenta: la creación no es idempotente y un reintento tras
 * un timeout podría dejar links huérfanos. El llamador debe tener un plan B.
 */
export async function createPaymentLink(params: {
  /** Nombre del comercio que ve el cliente en el checkout de Wompi */
  brandName: string
  orderNumber: string
  amountInCents: number
  expiresAt: Date
  redirectUrl: string
  imageUrl?: string
}): Promise<{ id: string; url: string }> {
  if (!WOMPI_PRIVATE_KEY) throw new Error('WOMPI_PRIVATE_KEY no configurada')
  if (!Number.isSafeInteger(params.amountInCents) || params.amountInCents < 150000) {
    throw new Error('Monto inválido para el link de pago')
  }
  const body: Record<string, unknown> = {
    name: params.brandName,
    description: `Pedido ${params.orderNumber}`.slice(0, 120),
    single_use: true,
    collect_shipping: false,
    currency: 'COP',
    amount_in_cents: params.amountInCents,
    sku: params.orderNumber.slice(0, 36),
    // ISO 8601 UTC sin milisegundos
    expires_at: params.expiresAt.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    redirect_url: params.redirectUrl,
  }
  if (params.imageUrl) body.image_url = params.imageUrl

  const response = await wompiFetch(`${WOMPI_API_URL}/payment_links`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WOMPI_PRIVATE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    console.error('[wompi] Payment link error', { status: response.status, type: error?.error?.type })
    throw new Error(`Wompi respondió ${response.status} al crear el link de pago`)
  }
  const data = await response.json().catch(() => null)
  const d = data?.data
  // Se valida todo lo que viene de Wompi antes de usarlo en una URL o guardarlo.
  if (
    typeof d?.id !== 'string' || !PAYMENT_LINK_ID_RE.test(d.id) ||
    d.amount_in_cents !== params.amountInCents || d.single_use !== true || d.active === false
  ) {
    throw new Error('Respuesta inesperada de Wompi al crear el link de pago')
  }
  return { id: d.id, url: paymentLinkUrl(d.id) }
}

// Get transaction status (fuente de verdad: API de Wompi)
export async function getTransaction(transactionId: string): Promise<WompiTransaction> {
  if (!/^[\w-]{5,64}$/.test(transactionId)) {
    throw new Error('ID de transacción inválido')
  }
  const response = await wompiFetch(`${WOMPI_API_URL}/transactions/${encodeURIComponent(transactionId)}`, {
    headers: { Authorization: `Bearer ${WOMPI_PRIVATE_KEY}` },
  })
  if (!response.ok) {
    throw new Error(`Wompi respondió ${response.status}`)
  }
  const data = await response.json()
  return data.data
}

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<any>((o, k) => (o == null ? undefined : o[k]), obj)
}

/**
 * Verifica el checksum oficial de eventos de Wompi:
 * SHA256(valores de signature.properties (relativos a data) + timestamp + WOMPI_EVENTS_SECRET)
 * Devuelve false si falta el secreto o la firma: nunca se procesa un evento sin verificar.
 */
export function verifyWompiEventChecksum(event: any): boolean {
  const secret = process.env.WOMPI_EVENTS_SECRET || ''
  if (!secret) {
    console.error('[wompi] WOMPI_EVENTS_SECRET no está configurado')
    return false
  }
  const props = event?.signature?.properties
  const checksum = event?.signature?.checksum
  if (!Array.isArray(props) || props.length === 0 || props.length > 20) return false
  // Propiedades deben ser rutas de texto ("transaction.id"); cualquier otra cosa es una firma inválida
  if (!props.every((p: unknown) => typeof p === 'string' && /^[\w.]{1,100}$/.test(p))) return false
  // El ID de transacción es lo único que el webhook usa del evento: debe estar cubierto por la firma
  if (!props.includes('transaction.id')) return false
  if (typeof checksum !== 'string' || event?.timestamp == null) return false
  if (!/^[0-9a-fA-F]{64}$/.test(checksum)) return false

  const concatenated =
    props.map((p: string) => String(getPath(event.data, p) ?? '')).join('') +
    String(event.timestamp) +
    secret
  const expected = crypto.createHash('sha256').update(concatenated).digest()
  const received = Buffer.from(checksum, 'hex')
  return received.length === expected.length && crypto.timingSafeEqual(received, expected)
}

// Generate order reference
export function generateOrderReference(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 8)
  return `LH-${timestamp}-${random}`.toUpperCase()
}

// Get PSE financial institutions
export async function getPSEInstitutions(): Promise<{ financial_institution_code: string; financial_institution_name: string }[]> {
  const response = await wompiFetch(`${WOMPI_API_URL}/pse/financial_institutions`, {
    headers: {
      'Authorization': `Bearer ${WOMPI_PUBLIC_KEY}`,
    },
  })

  if (!response.ok) {
    throw new Error('Error al obtener instituciones financieras')
  }

  const data = await response.json()
  return data.data
}
