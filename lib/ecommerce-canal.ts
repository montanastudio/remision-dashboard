/**
 * Ecommerce como canal de venta: movimiento de los pedidos de Shopify.
 *
 * Módulo puro (sin llamadas a Shopify): recibe las líneas de pedido de los
 * últimos 60 días (máximo que entrega Shopify sin read_all_orders) y las
 * variantes con su stock, y arma lo que muestran la página /ecommerce y la
 * sección del Resumen.
 *
 * El valor de venta es el de los productos después de descuentos, sin envío,
 * y descuenta lo quitado o reembolsado (currentQuantity).
 */

import type { LineaPedido, VarianteShopify } from './shopify'
import { normRef, partirSku } from './ecommerce'

const ZONA = 'America/Bogota'
const DIA_MS = 86_400_000

/** Colores fijos por canal: el color sigue al canal, nunca a su posición. */
const CANALES_CONOCIDOS: { clave: string; label: string; color: string }[] = [
  { clave: 'Online Store',  label: 'Tienda online',   color: '#257de0' },
  { clave: 'Falabella',     label: 'Falabella',       color: '#f47230' },
  { clave: 'Draft Orders',  label: 'Pedidos manuales', color: '#00b894' },
  { clave: 'Point of Sale', label: 'Punto de venta',  color: '#f2a600' },
  { clave: 'EFFI',          label: 'EFFI',            color: '#ee7fac' },
  { clave: 'Facebook',      label: 'Facebook',        color: '#6a4ce2' },
]
const COLOR_OTROS = '#94a3b8'

export function infoCanal(canal: string): { label: string; color: string } {
  const c = CANALES_CONOCIDOS.find(x => canal.toLowerCase().startsWith(x.clave.toLowerCase()))
  return c ? { label: c.label, color: c.color } : { label: canal, color: COLOR_OTROS }
}

/** Medios de pago (pasarela de Shopify). Colores fijos en el orden categórico. */
const MEDIOS_CONOCIDOS: { clave: string; label: string; color: string }[] = [
  { clave: 'Checkout Mercado Pago', label: 'Mercado Pago · Checkout Pro', color: '#257de0' },
  { clave: 'Mercado Pago Tarjetas', label: 'Mercado Pago · Tarjeta',      color: '#f47230' },
  { clave: 'Addi Payment',          label: 'Addi',                         color: '#00b894' },
  { clave: 'manual',                label: 'Manual / transferencia',      color: '#f2a600' },
  { clave: 'Marketplace',           label: 'Cobrado por el marketplace',  color: '#ee7fac' },
  { clave: 'Sin pago registrado',   label: 'Sin pago registrado',         color: COLOR_OTROS },
]

/**
 * Clave del medio de pago de una línea. Sin pasarela: si viene de un
 * marketplace (Falabella) el cobro lo hace el marketplace.
 */
export function claveMedio(medioPago: string, canal: string): string {
  if (medioPago) return medioPago
  return /falabella|mercado ?libre|amazon|marketplace/i.test(canal) ? 'Marketplace' : 'Sin pago registrado'
}

export function infoMedio(clave: string): { label: string; color: string } {
  const m = MEDIOS_CONOCIDOS.find(x => x.clave.toLowerCase() === clave.toLowerCase())
  if (m) return { label: m.label, color: m.color }
  if (clave.includes(' + ')) return { label: 'Pago mixto (' + clave.split(' + ').map(c => infoMedio(c).label).join(' + ') + ')', color: '#6a4ce2' }
  return { label: clave, color: COLOR_OTROS }
}

export const ESTADO_DESPACHO_LABEL: Record<string, string> = {
  UNFULFILLED: 'Sin despachar',
  PARTIALLY_FULFILLED: 'Despacho parcial',
  IN_PROGRESS: 'En proceso',
  ON_HOLD: 'En espera',
  SCHEDULED: 'Programado',
  PENDING_FULFILLMENT: 'Pendiente',
  OPEN: 'Abierto',
}

export function diaBogota(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONA })
}

function sumarDias(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z')
  return new Date(d.getTime() + n * DIA_MS).toISOString().slice(0, 10)
}

export interface Totales { ventas: number; pedidos: number; unidades: number; ticket: number }

export interface CanalMov extends Totales {
  canal: string
  label: string
  color: string
  pct: number
  ventasPrev: number | null
}

export interface PuntoDia {
  fecha: string
  total: number
  pedidos: number
  /** ventas por canal (clave = canal) */
  [canal: string]: number | string
}

export interface MedioMov {
  medio: string
  label: string
  color: string
  pedidos: number
  ventas: number
  ticket: number
  pct: number
  /** Canales donde se usó */
  canales: string[]
  /** Pedidos del período con al menos un intento fallido en esta pasarela */
  intentosFallidos: number
  /** Pedidos pagados con este medio, del más reciente al más antiguo */
  detalle: PedidoMedio[]
  /** Pedidos donde esta pasarela falló, con el medio con que se pagaron */
  detalleFallidos: { pedido: string; fecha: string; canal: string; valor: number; pagadoCon: string }[]
}

export interface PedidoMedio {
  pedido: string
  fecha: string
  canal: string
  unidades: number
  valor: number
  productos: string[]
}

export interface ProductoMov {
  ref: string
  producto: string
  unidades: number
  ventas: number
  pedidos: number
  canales: string[]
  tallas: { talla: string; unidades: number }[]
  /** Disponible hoy en Shopify; null si la referencia no está en el catálogo */
  disponible: number | null
}

export interface PedidoPendiente {
  pedido: string
  fecha: string
  canal: string
  estado: string
  unidades: number
  valor: number
  dias: number
}

export interface InventarioEcom {
  fisico: number
  disponible: number
  comprometido: number
  referencias: number
  agotadas: number
}

export interface MovimientoEcommerce {
  dias: number
  desde: string
  hasta: string
  ts: number
  actual: Totales
  /** Período anterior de igual duración; null si se sale de los 60 días */
  anterior: Totales | null
  canales: CanalMov[]
  medios: MedioMov[]
  serie: PuntoDia[]
  productos: ProductoMov[]
  pendientes: PedidoPendiente[]
  pendientesTotal: { pedidos: number; unidades: number; valor: number }
  inventario: InventarioEcom | null
}

function totales(lineas: LineaPedido[]): Totales {
  const pedidos = new Set(lineas.map(l => l.pedido)).size
  const ventas = lineas.reduce((s, l) => s + l.valor, 0)
  return {
    ventas,
    pedidos,
    unidades: lineas.reduce((s, l) => s + l.unidades, 0),
    ticket: pedidos > 0 ? ventas / pedidos : 0,
  }
}

function nombreBase(nombreLinea: string): string {
  // "Tenis Running X - 38" → "Tenis Running X"
  return nombreLinea.replace(/\s+-\s+[^-]+$/, '').trim() || nombreLinea
}

export function armarMovimiento(
  lineas60: LineaPedido[],
  variantes: VarianteShopify[] | null,
  dias: number,
  ts: number,
): MovimientoEcommerce {
  const d = Math.min(60, Math.max(1, Math.round(dias)))
  const hasta = new Date(ts).toLocaleDateString('en-CA', { timeZone: ZONA })
  const desde = sumarDias(hasta, -(d - 1))
  const desdePrev = sumarDias(desde, -d)
  const hayPrev = 2 * d <= 60

  const conDia = lineas60.map(l => ({ l, dia: diaBogota(l.fecha) }))
  const actuales = conDia.filter(x => x.dia >= desde && x.dia <= hasta).map(x => x.l)
  const previas = hayPrev ? conDia.filter(x => x.dia >= desdePrev && x.dia < desde).map(x => x.l) : []

  const actual = totales(actuales)
  const anterior = hayPrev ? totales(previas) : null

  // ── Canales ─────────────────────────────────────────────────────────
  const porCanal = new Map<string, LineaPedido[]>()
  actuales.forEach(l => { const a = porCanal.get(l.canal) ?? []; a.push(l); porCanal.set(l.canal, a) })
  const prevCanal = new Map<string, number>()
  previas.forEach(l => prevCanal.set(l.canal, (prevCanal.get(l.canal) ?? 0) + l.valor))
  const canales: CanalMov[] = Array.from(porCanal.entries()).map(([canal, ls]) => {
    const t = totales(ls)
    return {
      canal, ...infoCanal(canal), ...t,
      pct: actual.ventas > 0 ? t.ventas / actual.ventas : 0,
      ventasPrev: hayPrev ? (prevCanal.get(canal) ?? 0) : null,
    }
  }).sort((a, b) => b.ventas - a.ventas)

  // ── Medios de pago ──────────────────────────────────────────────────
  type AccM = { pedidos: Map<string, PedidoMedio> }
  const porMedio = new Map<string, AccM>()
  const fallidos = new Map<string, Map<string, MedioMov['detalleFallidos'][number]>>()
  actuales.forEach(l => {
    const k = claveMedio(l.medioPago, l.canal)
    const a = porMedio.get(k) ?? { pedidos: new Map() }
    const ped = a.pedidos.get(l.pedido) ?? { pedido: l.pedido, fecha: l.fecha, canal: l.canal, unidades: 0, valor: 0, productos: [] }
    ped.unidades += l.unidades; ped.valor += l.valor
    ped.productos.push(l.unidades > 1 ? `${l.producto} ×${l.unidades}` : l.producto)
    a.pedidos.set(l.pedido, ped)
    porMedio.set(k, a)
    l.pagosFallidos.forEach(g => {
      const m = fallidos.get(g) ?? new Map()
      const f = m.get(l.pedido) ?? { pedido: l.pedido, fecha: l.fecha, canal: l.canal, valor: 0, pagadoCon: infoMedio(k).label }
      f.valor += l.valor
      m.set(l.pedido, f); fallidos.set(g, m)
    })
  })
  const porFechaDesc = (x: { fecha: string }, y: { fecha: string }) => y.fecha.localeCompare(x.fecha)
  const medios: MedioMov[] = Array.from(new Set([...Array.from(porMedio.keys()), ...Array.from(fallidos.keys())])).map(medio => {
    const detalle = Array.from(porMedio.get(medio)?.pedidos.values() ?? []).sort(porFechaDesc)
    const detalleFallidos = Array.from(fallidos.get(medio)?.values() ?? []).sort(porFechaDesc)
    const pedidos = detalle.length
    const ventas = detalle.reduce((t, x) => t + x.valor, 0)
    return {
      medio, ...infoMedio(medio), pedidos, ventas,
      ticket: pedidos > 0 ? ventas / pedidos : 0,
      pct: actual.ventas > 0 ? ventas / actual.ventas : 0,
      canales: Array.from(new Set(detalle.map(x => x.canal))),
      intentosFallidos: detalleFallidos.length,
      detalle, detalleFallidos,
    }
  }).sort((x, y) => y.ventas - x.ventas || y.intentosFallidos - x.intentosFallidos)

  // ── Serie diaria (todos los días, también los de cero ventas) ────────
  const serieMap = new Map<string, PuntoDia>()
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    const p: PuntoDia = { fecha: f, total: 0, pedidos: 0 }
    canales.forEach(c => { p[c.canal] = 0 })
    serieMap.set(f, p)
  }
  const pedidosDia = new Map<string, Set<string>>()
  conDia.forEach(({ l, dia }) => {
    const p = serieMap.get(dia)
    if (!p) return
    p[l.canal] = ((p[l.canal] as number) ?? 0) + l.valor
    p.total += l.valor
    const s = pedidosDia.get(dia) ?? new Set<string>()
    s.add(l.pedido); pedidosDia.set(dia, s)
  })
  pedidosDia.forEach((s, dia) => { const p = serieMap.get(dia); if (p) p.pedidos = s.size })
  const serie = Array.from(serieMap.values())

  // ── Stock por referencia (Shopify) ───────────────────────────────────
  const stockRef = new Map<string, number>()
  const nombreRef = new Map<string, string>()
  const nombreSku = new Map<string, string>()
  let inventario: InventarioEcom | null = null
  if (variantes) {
    const agot = new Map<string, number>()
    let fisico = 0, disponible = 0, comprometido = 0
    variantes.forEach(v => {
      if (!v.sku) return
      nombreSku.set(v.sku.toUpperCase(), v.producto)
      if (!v.rastreado || v.estado !== 'ACTIVE') return
      const ref = normRef(partirSku(v.sku).ref)
      stockRef.set(ref, (stockRef.get(ref) ?? 0) + v.disponible)
      nombreRef.set(ref, v.producto)
      agot.set(ref, (agot.get(ref) ?? 0) + Math.max(0, v.disponible))
      fisico += v.fisico; disponible += v.disponible; comprometido += v.comprometido
    })
    inventario = {
      fisico, disponible, comprometido,
      referencias: agot.size,
      agotadas: Array.from(agot.values()).filter(x => x <= 0).length,
    }
  }

  // ── Productos vendidos en la ventana ─────────────────────────────────
  type Acc = { producto: string; unidades: number; ventas: number; pedidos: Set<string>; canales: Set<string>; tallas: Map<string, number> }
  const prods = new Map<string, Acc>()
  actuales.forEach(l => {
    const { ref: r, talla } = partirSku(l.sku)
    const ref = l.sku ? normRef(r) : `· ${nombreBase(l.producto)}`
    const a = prods.get(ref) ?? {
      producto: nombreSku.get(l.sku.toUpperCase()) ?? nombreRef.get(ref) ?? nombreBase(l.producto),
      unidades: 0, ventas: 0, pedidos: new Set(), canales: new Set(), tallas: new Map(),
    }
    a.unidades += l.unidades; a.ventas += l.valor
    a.pedidos.add(l.pedido); a.canales.add(l.canal)
    if (talla) a.tallas.set(talla, (a.tallas.get(talla) ?? 0) + l.unidades)
    prods.set(ref, a)
  })
  const productos: ProductoMov[] = Array.from(prods.entries()).map(([ref, a]) => ({
    ref: ref.startsWith('· ') ? '' : ref,
    producto: a.producto,
    unidades: a.unidades,
    ventas: a.ventas,
    pedidos: a.pedidos.size,
    canales: Array.from(a.canales),
    tallas: Array.from(a.tallas.entries()).map(([talla, unidades]) => ({ talla, unidades }))
      .sort((x, y) => parseFloat(x.talla) - parseFloat(y.talla)),
    disponible: ref.startsWith('· ') || !variantes ? null : (stockRef.get(ref) ?? null),
  })).sort((a, b) => b.ventas - a.ventas)

  // ── Pedidos por despachar (estado actual, toda la ventana de 60 días) ──
  const pend = new Map<string, PedidoPendiente>()
  lineas60.forEach(l => {
    if (l.despachado) return
    const p = pend.get(l.pedido) ?? {
      pedido: l.pedido, fecha: l.fecha, canal: l.canal, estado: l.estadoDespacho,
      unidades: 0, valor: 0,
      dias: Math.max(0, Math.floor((ts - new Date(l.fecha).getTime()) / DIA_MS)),
    }
    p.unidades += l.unidades; p.valor += l.valor
    pend.set(l.pedido, p)
  })
  const pendientes = Array.from(pend.values()).sort((a, b) => b.dias - a.dias)

  return {
    dias: d, desde, hasta, ts,
    actual, anterior, canales, medios, serie, productos, pendientes,
    pendientesTotal: {
      pedidos: pendientes.length,
      unidades: pendientes.reduce((s, p) => s + p.unidades, 0),
      valor: pendientes.reduce((s, p) => s + p.valor, 0),
    },
    inventario,
  }
}

/** Variación porcentual; null si no hay base para comparar. */
export function variacion(actual: number, anterior: number | null | undefined): number | null {
  if (anterior == null || anterior <= 0) return null
  return (actual - anterior) / anterior
}
