// Cruce del inventario de Shopify (por talla) con la bodega Ecomerce del ERP
// (FISICOB7, sin tallas).
//
// El SKU de Shopify es la referencia del ERP más la talla: "7016L-01-35" →
// referencia "7016L-01", talla 35. Algunos llevan el prefijo "ATH-" y otros no,
// igual que en el ERP, así que se comparan sin ese prefijo.
//
// Se compara contra el stock FÍSICO de Shopify (on_hand = disponible +
// comprometido): un pedido sin despachar sigue en la bodega, y el ERP lo
// descuenta solo cuando se factura.
//
// Módulo puro: se usa en el server component y en el cliente.

import type { VarianteShopify, LineaPedido } from './shopify'

/** Referencia comparable: mayúsculas, sin espacios y sin prefijo ATH-. */
export function normRef(s: string): string {
  return (s ?? '').toUpperCase().replace(/\s+/g, '').replace(/^ATH-?/, '')
}

/** Talla al final del SKU: 2 dígitos, opcionalmente ".5". */
const RE_TALLA = /^(\d{2}(?:[.,]5)?)$/

export function partirSku(sku: string): { ref: string; talla: string } {
  const partes = (sku ?? '').trim().split('-')
  if (partes.length > 1 && RE_TALLA.test(partes[partes.length - 1])) {
    return { ref: partes.slice(0, -1).join('-'), talla: partes[partes.length - 1] }
  }
  return { ref: (sku ?? '').trim(), talla: '' }
}

export type EstadoCruce = 'cuadra' | 'diferencia' | 'solo_erp' | 'solo_shopify' | 'no_rastreado'

export const ESTADO_LABEL: Record<EstadoCruce, string> = {
  cuadra: 'Cuadra',
  diferencia: 'Diferencia',
  solo_erp: 'Solo en ERP',
  solo_shopify: 'Solo en Shopify',
  no_rastreado: 'Sin control en Shopify',
}

export interface TallaCruce {
  talla: string
  sku: string
  fisico: number
  disponible: number
  comprometido: number
  vendidas: number
  rastreado: boolean
}

export interface FilaCruce {
  /** Referencia para mostrar (la del ERP si existe) */
  referencia: string
  codigo: string
  producto: string
  color: string
  estadoShopify: string
  erpEcom: number
  erpCedi: number
  shopFisico: number
  shopDisponible: number
  shopComprometido: number
  /** Shopify físico − ERP Ecomerce. Positivo = Shopify tiene más. */
  diferencia: number
  estado: EstadoCruce
  tallas: TallaCruce[]
  ventasUnd: number
  ventasValor: number
  ventasPorCanal: Record<string, number>
}

export interface ResumenCanal {
  canal: string
  pedidos: number
  unidades: number
  valor: number
}

export interface DatosEcommerce {
  filas: FilaCruce[]
  canales: ResumenCanal[]
  /** Líneas vendidas con SKU vacío o que no son calzado (regalos, plantillas…) */
  ventasSinReferencia: { sku: string; unidades: number; valor: number }[]
  diasVentas: number
  actualizado: number
}

function num(v: string | undefined): number {
  if (!v) return 0
  const n = parseFloat(String(v).replace(/,/g, ''))
  return isNaN(n) ? 0 : n
}

/**
 * @param inventarioErp filas de RAW_Inventario (Código, Referencia, Producto, Stock ECOMERCE, Stock BODEGA CEDI…)
 */
export function cruzarEcommerce(
  inventarioErp: Record<string, string>[],
  variantes: VarianteShopify[],
  lineas: LineaPedido[],
  diasVentas: number,
  actualizado: number
): DatosEcommerce {
  const filas = new Map<string, FilaCruce>()
  const nueva = (referencia: string): FilaCruce => ({
    referencia, codigo: '', producto: '', color: '', estadoShopify: '',
    erpEcom: 0, erpCedi: 0, shopFisico: 0, shopDisponible: 0, shopComprometido: 0,
    diferencia: 0, estado: 'cuadra', tallas: [], ventasUnd: 0, ventasValor: 0, ventasPorCanal: {},
  })

  // 1) ERP
  for (const r of inventarioErp) {
    const ref = (r['Referencia'] ?? '').trim()
    if (!ref) continue
    const k = normRef(ref)
    const f = filas.get(k) ?? nueva(ref)
    f.referencia = ref
    f.codigo = f.codigo || (r['Código'] ?? '').trim()
    f.producto = f.producto || (r['Producto'] ?? '').trim()
    f.erpEcom += num(r['Stock ECOMERCE'])
    f.erpCedi += num(r['Stock BODEGA CEDI'])
    filas.set(k, f)
  }
  const enErp = new Set(filas.keys())

  // 2) Shopify
  const tallaPorSku = new Map<string, TallaCruce>()
  const algunaRastreada = new Set<string>()
  for (const v of variantes) {
    if (!v.sku) continue
    const { ref, talla } = partirSku(v.sku)
    const k = normRef(ref)
    const f = filas.get(k) ?? nueva(ref)
    if (!enErp.has(k)) f.producto = f.producto || v.producto
    f.color = f.color || v.color
    f.estadoShopify = f.estadoShopify || v.estado
    const t: TallaCruce = {
      talla: v.talla || talla || '—', sku: v.sku,
      fisico: v.rastreado ? v.fisico : 0,
      disponible: v.rastreado ? v.disponible : 0,
      comprometido: v.rastreado ? v.comprometido : 0,
      vendidas: 0, rastreado: v.rastreado,
    }
    f.tallas.push(t)
    tallaPorSku.set(v.sku.toUpperCase(), t)
    if (v.rastreado) {
      f.shopFisico += v.fisico
      f.shopDisponible += v.disponible
      f.shopComprometido += v.comprometido
      algunaRastreada.add(k)
    }
    filas.set(k, f)
  }
  const enShopify = new Set<string>()
  variantes.forEach(v => { if (v.sku) enShopify.add(normRef(partirSku(v.sku).ref)) })

  // 3) Ventas por canal
  const canales = new Map<string, ResumenCanal & { _pedidos: Set<string> }>()
  const sinRef = new Map<string, { sku: string; unidades: number; valor: number }>()
  for (const l of lineas) {
    const c = canales.get(l.canal) ?? { canal: l.canal, pedidos: 0, unidades: 0, valor: 0, _pedidos: new Set<string>() }
    c._pedidos.add(l.pedido); c.unidades += l.unidades; c.valor += l.valor
    canales.set(l.canal, c)

    const k = normRef(partirSku(l.sku).ref)
    const f = l.sku ? filas.get(k) : undefined
    if (!f || (!enErp.has(k) && !enShopify.has(k))) {
      const s = sinRef.get(l.sku || '(sin SKU)') ?? { sku: l.sku || '(sin SKU)', unidades: 0, valor: 0 }
      s.unidades += l.unidades; s.valor += l.valor
      sinRef.set(s.sku, s)
      continue
    }
    f.ventasUnd += l.unidades
    f.ventasValor += l.valor
    f.ventasPorCanal[l.canal] = (f.ventasPorCanal[l.canal] ?? 0) + l.unidades
    const t = tallaPorSku.get(l.sku.toUpperCase())
    if (t) t.vendidas += l.unidades
  }

  // 4) Estado de cada referencia
  const out: FilaCruce[] = []
  filas.forEach((f, k) => {
    const estaEnShopify = enShopify.has(k)
    // Fuera del cruce: referencias del ERP que nunca estuvieron en Ecomerce ni en Shopify
    if (!estaEnShopify && f.erpEcom === 0 && f.ventasUnd === 0) return
    f.diferencia = f.shopFisico - f.erpEcom
    if (!estaEnShopify) f.estado = 'solo_erp'
    else if (!algunaRastreada.has(k)) f.estado = 'no_rastreado'
    else if (!enErp.has(k)) f.estado = f.shopFisico !== 0 ? 'solo_shopify' : 'cuadra'
    else f.estado = f.diferencia === 0 ? 'cuadra' : 'diferencia'
    // En Shopify sin stock y en ERP sin stock: no aporta nada
    if (f.estado === 'cuadra' && f.erpEcom === 0 && f.shopFisico === 0 && f.ventasUnd === 0) return
    f.tallas.sort((a, b) => a.talla.localeCompare(b.talla, 'es', { numeric: true }))
    out.push(f)
  })

  out.sort((a, b) => Math.abs(b.diferencia) - Math.abs(a.diferencia) || b.ventasUnd - a.ventasUnd)

  return {
    filas: out,
    canales: Array.from(canales.values())
      .map(({ _pedidos, ...c }) => ({ ...c, pedidos: _pedidos.size }))
      .sort((a, b) => b.valor - a.valor),
    ventasSinReferencia: Array.from(sinRef.values()).sort((a, b) => b.unidades - a.unidades),
    diasVentas,
    actualizado,
  }
}
