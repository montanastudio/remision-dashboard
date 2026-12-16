/**
 * Conexión de SOLO LECTURA a la Admin API de Shopify (tienda Athletic).
 *
 * Permisos que necesita la app: read_products, read_inventory, read_locations
 * y read_orders. Sin read_all_orders Shopify solo entrega los pedidos de los
 * últimos 60 días: por eso la ventana de ventas llega hasta 60.
 *
 * Credenciales (variables de entorno), cualquiera de las dos formas:
 *   SHOPIFY_STORE_DOMAIN   = xxxx.myshopify.com              (siempre)
 *   SHOPIFY_ADMIN_TOKEN    = shpat_…                         (app con token fijo), o
 *   SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET                (app del Dev Dashboard:
 *                            el token se pide con client_credentials y dura 24 h)
 *   SHOPIFY_API_VERSION    = 2026-10                         (opcional)
 *
 * Solo para el servidor: nunca importar desde un componente cliente.
 */

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-10'

export class ShopifyError extends Error {}

export function shopifyConfigurado(): boolean {
  return !!envLimpia('SHOPIFY_STORE_DOMAIN') && (
    !!envLimpia('SHOPIFY_ADMIN_TOKEN') ||
    (!!envLimpia('SHOPIFY_CLIENT_ID') && !!envLimpia('SHOPIFY_CLIENT_SECRET'))
  )
}

/**
 * Lee una variable de entorno tolerando errores típicos al pegarla en el
 * panel de Vercel: espacios o saltos de línea, comillas alrededor y el
 * nombre incluido en el valor ("SHOPIFY_CLIENT_ID=abc").
 */
function envLimpia(nombre: string): string {
  let v = (process.env[nombre] ?? '').trim()
  if (v.toUpperCase().startsWith(nombre + '=')) v = v.slice(nombre.length + 1).trim()
  v = v.replace(/^["']+|["']+$/g, '').trim()
  return v.replace(/\s+/g, '')
}

function dominio(): string {
  const d = envLimpia('SHOPIFY_STORE_DOMAIN').replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (!d) throw new ShopifyError('Falta SHOPIFY_STORE_DOMAIN')
  return d
}

/* ───────────────────────────── token ───────────────────────────── */

let _token: { valor: string; vence: number } | null = null

async function token(): Promise<string> {
  const fijo = envLimpia('SHOPIFY_ADMIN_TOKEN')
  if (fijo) return fijo
  if (_token && Date.now() < _token.vence) return _token.valor

  const id = envLimpia('SHOPIFY_CLIENT_ID')
  const secret = envLimpia('SHOPIFY_CLIENT_SECRET')
  if (!id || !secret) throw new ShopifyError('Faltan las credenciales de Shopify')

  const res = await fetch(`https://${dominio()}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
    cache: 'no-store',
  })
  if (!res.ok) {
    // Shopify responde con una página HTML: se extrae solo el título.
    const cuerpo = await res.text()
    const titulo = cuerpo.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? cuerpo.slice(0, 120)
    // Diagnóstico sin exponer valores: solo longitudes y formato esperado
    // (el ID de cliente tiene 32 caracteres hexadecimales; el secreto empieza por "shpss_").
    const pistas: string[] = []
    if (!/^[a-f0-9]{32}$/i.test(id)) pistas.push(`SHOPIFY_CLIENT_ID tiene ${id.length} caracteres y no parece un ID de cliente (32 caracteres hexadecimales)`)
    if (!secret.startsWith('shpss_')) pistas.push(`SHOPIFY_CLIENT_SECRET tiene ${secret.length} caracteres y no empieza por "shpss_"`)
    if (!/^[a-z0-9-]+\.myshopify\.com$/i.test(dominio())) pistas.push('SHOPIFY_STORE_DOMAIN debería ser del tipo xxxx.myshopify.com')
    throw new ShopifyError(
      `Shopify rechazó las credenciales (${res.status}: ${titulo}). ` +
      (pistas.length ? `Revisa en Vercel: ${pistas.join('; ')}.` : 'El ID o el secreto no corresponden a la app; cópialos de nuevo desde el Dev Dashboard.'),
    )
  }
  const j = await res.json() as { access_token: string; expires_in?: number }
  // Se renueva 10 minutos antes de que venza
  _token = { valor: j.access_token, vence: Date.now() + Math.max(60, (j.expires_in ?? 86399) - 600) * 1000 }
  return _token.valor
}

/* ───────────────────────────── GraphQL ───────────────────────────── */

interface GqlRespuesta<T> {
  data?: T
  errors?: { message: string; extensions?: { code?: string } }[]
}

async function gql<T>(query: string, variables: Record<string, unknown> = {}, intento = 0): Promise<T> {
  const res = await fetch(`https://${dominio()}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': await token() },
    body: JSON.stringify({ query, variables }),
    cache: 'no-store',
  })
  if (res.status === 401 || res.status === 403) {
    _token = null
    throw new ShopifyError(`Shopify negó el acceso (${res.status}). Revisa el token y los permisos de la app.`)
  }
  if (res.status === 429 && intento < 4) {
    await new Promise(r => setTimeout(r, 1000 * (intento + 1)))
    return gql<T>(query, variables, intento + 1)
  }
  if (!res.ok) throw new ShopifyError(`Shopify respondió ${res.status}: ${(await res.text()).slice(0, 200)}`)

  const j = await res.json() as GqlRespuesta<T>
  if (j.errors?.length) {
    if (j.errors.some(e => e.extensions?.code === 'THROTTLED') && intento < 4) {
      await new Promise(r => setTimeout(r, 1500 * (intento + 1)))
      return gql<T>(query, variables, intento + 1)
    }
    throw new ShopifyError(j.errors.map(e => e.message).join(' · '))
  }
  if (!j.data) throw new ShopifyError('Respuesta vacía de Shopify')
  return j.data
}

/* ───────────────────────────── variantes ───────────────────────────── */

export interface VarianteShopify {
  sku: string
  producto: string
  estado: string           // ACTIVE, DRAFT, ARCHIVED
  talla: string
  color: string
  rastreado: boolean
  disponible: number       // available
  comprometido: number     // committed: pedidos sin despachar
  fisico: number           // on_hand = disponible + comprometido
}

const Q_VARIANTES = `
query Variantes($after: String) {
  productVariants(first: 100, after: $after) {
    nodes {
      sku
      selectedOptions { name value }
      product { title status }
      inventoryItem {
        tracked
        inventoryLevels(first: 5) {
          nodes { quantities(names: ["available", "committed", "on_hand"]) { name quantity } }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`

interface NodoVariante {
  sku: string | null
  selectedOptions: { name: string; value: string }[]
  product: { title: string; status: string }
  inventoryItem: {
    tracked: boolean
    inventoryLevels: { nodes: { quantities: { name: string; quantity: number }[] }[] }
  }
}

function opcion(opts: { name: string; value: string }[], ...nombres: string[]): string {
  const o = opts.find(x => nombres.some(n => x.name.toLowerCase().startsWith(n)))
  return o?.value ?? ''
}

async function leerVariantes(): Promise<VarianteShopify[]> {
  const out: VarianteShopify[] = []
  let after: string | null = null
  for (let pagina = 0; pagina < 200; pagina++) {
    type R = { productVariants: { nodes: NodoVariante[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }
    const data: R = await gql<R>(Q_VARIANTES, { after })
    for (const v of data.productVariants.nodes) {
      const q = { available: 0, committed: 0, on_hand: 0 }
      for (const nivel of v.inventoryItem.inventoryLevels.nodes) {
        for (const x of nivel.quantities) {
          if (x.name in q) q[x.name as keyof typeof q] += x.quantity
        }
      }
      out.push({
        sku: (v.sku ?? '').trim(),
        producto: v.product.title,
        estado: v.product.status,
        talla: opcion(v.selectedOptions, 'talla', 'size', 'tama'),
        color: opcion(v.selectedOptions, 'color', 'colour'),
        rastreado: v.inventoryItem.tracked,
        disponible: q.available,
        comprometido: q.committed,
        fisico: q.on_hand,
      })
    }
    if (!data.productVariants.pageInfo.hasNextPage) break
    after = data.productVariants.pageInfo.endCursor
  }
  return out
}

/* ───────────────────────────── pedidos ───────────────────────────── */

export interface LineaPedido {
  pedido: string
  fecha: string            // ISO
  canal: string            // Online Store, Falabella, Point of Sale, Draft Orders…
  sku: string
  /** Nombre del producto en la línea del pedido */
  producto: string
  /** Unidades vigentes (descuenta las quitadas o reembolsadas) */
  unidades: number
  /** Valor vigente después de descuentos, en COP */
  valor: number
  despachado: boolean
  /** UNFULFILLED, PARTIALLY_FULFILLED, FULFILLED, IN_PROGRESS… */
  estadoDespacho: string
  /**
   * Pasarela con la que se pagó el pedido (transacciones SALE/CAPTURE exitosas).
   * '' si no hay pago registrado (p. ej. marketplace); varias separadas por ' + '.
   */
  medioPago: string
  /** Pasarelas que tuvieron intentos fallidos o con error en el pedido */
  pagosFallidos: string[]
}

const Q_PEDIDOS = `
query Pedidos($after: String, $q: String) {
  orders(first: 25, after: $after, query: $q, sortKey: CREATED_AT, reverse: true) {
    nodes {
      name
      createdAt
      cancelledAt
      test
      sourceName
      app { name }
      displayFulfillmentStatus
      transactions(first: 20) { gateway kind status }
      lineItems(first: 30) {
        nodes {
          sku
          name
          currentQuantity
          discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`

interface NodoPedido {
  name: string
  createdAt: string
  cancelledAt: string | null
  test: boolean
  sourceName: string | null
  app: { name: string } | null
  displayFulfillmentStatus: string
  transactions: { gateway: string | null; kind: string; status: string }[]
  lineItems: { nodes: { sku: string | null; name: string; currentQuantity: number; discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: string } } }[] }
}

/**
 * paymentGatewayNames incluye los intentos fallidos (p. ej. Addi con error y
 * luego pagado con Mercado Pago), por eso el medio sale de las transacciones
 * de cobro exitosas.
 */
function medioDePago(txs: NodoPedido['transactions']): { medio: string; fallidos: string[] } {
  const cobro = (t: NodoPedido['transactions'][number]) => t.kind === 'SALE' || t.kind === 'CAPTURE' || t.kind === 'AUTHORIZATION'
  const ok = new Set<string>()
  const malos = new Set<string>()
  for (const t of txs) {
    if (!cobro(t)) continue
    const g = (t.gateway ?? '').trim()
    if (t.status === 'SUCCESS') ok.add(g)
    else if (t.status === 'FAILURE' || t.status === 'ERROR') malos.add(g)
  }
  const medio = Array.from(ok).filter(Boolean).sort().join(' + ')
  return { medio, fallidos: Array.from(malos).filter(g => g && !ok.has(g)) }
}

async function leerPedidos(dias: number): Promise<LineaPedido[]> {
  const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10)
  const q = `created_at:>='${desde}'`
  const out: LineaPedido[] = []
  let after: string | null = null
  for (let pagina = 0; pagina < 400; pagina++) {
    type R = { orders: { nodes: NodoPedido[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }
    const data: R = await gql<R>(Q_PEDIDOS, { after, q })
    for (const o of data.orders.nodes) {
      if (o.test || o.cancelledAt) continue
      const canal = o.app?.name || o.sourceName || 'Sin canal'
      const { medio, fallidos } = medioDePago(o.transactions ?? [])
      for (const li of o.lineItems.nodes) {
        if (!li.currentQuantity) continue
        out.push({
          pedido: o.name,
          fecha: o.createdAt,
          canal,
          sku: (li.sku ?? '').trim(),
          producto: li.name ?? '',
          unidades: li.currentQuantity,
          valor: li.currentQuantity * (parseFloat(li.discountedUnitPriceAfterAllDiscountsSet.shopMoney.amount) || 0),
          despachado: o.displayFulfillmentStatus === 'FULFILLED',
          estadoDespacho: o.displayFulfillmentStatus,
          medioPago: medio,
          pagosFallidos: fallidos,
        })
      }
    }
    if (!data.orders.pageInfo.hasNextPage) break
    after = data.orders.pageInfo.endCursor
  }
  return out
}

/* ───────────────────────────── caché ───────────────────────────── */

const TTL = 5 * 60_000
let _variantes: { data: VarianteShopify[]; ts: number } | null = null
const _pedidos = new Map<number, { data: LineaPedido[]; ts: number }>()

export async function getVariantesShopify(forzar = false): Promise<{ data: VarianteShopify[]; ts: number }> {
  if (!forzar && _variantes && Date.now() - _variantes.ts < TTL) return _variantes
  _variantes = { data: await leerVariantes(), ts: Date.now() }
  return _variantes
}

export async function getPedidosShopify(dias: number, forzar = false): Promise<{ data: LineaPedido[]; ts: number }> {
  const d = Math.min(60, Math.max(1, Math.round(dias)))
  const hit = _pedidos.get(d)
  if (!forzar && hit && Date.now() - hit.ts < TTL) return hit
  const nuevo = { data: await leerPedidos(d), ts: Date.now() }
  _pedidos.set(d, nuevo)
  return nuevo
}
