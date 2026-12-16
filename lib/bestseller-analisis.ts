/**
 * Análisis del cliente Bestseller / Payless a partir de lo que reportan en su
 * Power BI (lib/bestseller.ts) y del kardex de consignación (DP = SB).
 * Módulo puro: no llama a ninguna API.
 */

import type { DatosBestseller, TiendaBS } from './bestseller'
import { codigoTienda } from './bestseller'
import type { MovConsig, ProductoConsig } from './consignacion'

export const DP_BESTSELLER = 'SB'
const DIA = 86_400_000
const SEMANAS_90 = 90 / 7

/** Referencia normalizada para cruzar ERP ↔ Bestseller ("PGS 6204C-01" = "PGS-6204C-01", "VTK-6215Y-C02" = "VTK-6215Y-02"). */
export function normRefBS(ref: string): string {
  return ref.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/YC(\d\d)$/, 'Y$1')
}

function sumarDias(ymd: string, d: number): string {
  return new Date(Date.parse(ymd + 'T00:00:00Z') + d * DIA).toISOString().slice(0, 10)
}

const kAIso = (k: number) => `${Math.floor(k / 10000)}-${String(Math.floor(k / 100) % 100).padStart(2, '0')}-${String(k % 100).padStart(2, '0')}`

/* ───────────────────────────── tipos ───────────────────────────── */

export interface MesBS { mes: string; und: number; valor: number; dto: number; devol: number }

export type EstadoTienda = 'crece' | 'cae' | 'quieta' | 'sin_stock' | 'normal'
export interface TiendaAnalisis {
  codigo: number
  nombre: string
  ciudad: string
  distrito: string
  undTotal: number
  und90: number
  undPrev90: number
  /** Variación 90 días vs 90 anteriores; null sin base */
  crec: number | null
  inv: number
  semanasInv: number | null
  ultimaVenta: string | null
  estado: EstadoTienda
  topRefs: { ref: string; und: number }[]
  /** Pares vendidos por mes en esta tienda */
  meses: { mes: string; und: number }[]
  /** Referencia × talla: stock actual y ventas de la tienda */
  refs: RefTienda[]
}

export interface RefTienda {
  ref: string
  marca: string
  inv: number
  und90: number
  undTotal: number
  /** talla → pares en stock */
  stock: Record<string, number>
  /** talla → pares vendidos en los últimos 90 días */
  venta90: Record<string, number>
  /** talla → pares vendidos desde el inicio */
  ventaTotal: Record<string, number>
}

export type EstadoRef = 'reponer' | 'quieta' | 'normal'
export interface RefAnalisis {
  ref: string
  marca: string
  undTotal: number
  und90: number
  inv: number
  semanasInv: number | null
  tiendasConStock: number
  tiendasVenden90: number
  estado: EstadoRef
}

export interface TallaMarca { marca: string; tallas: { talla: string; ventas: number; inv: number }[] }

export interface QuincenaBS { desde: string; hasta: string; label: string; und: number; valor: number; devol: number }
export interface FacturaERP { doc: string; fecha: string; und: number; valor: number }

export interface ConciliacionRef {
  ref: string
  erp: number
  bs: number
  /** Vendido por Bestseller después del último corte facturado (aún en el ERP) */
  vendidoSinFacturar: number
  /** Devuelto por clientes después del corte (ya en el inventario de Bestseller, aún no en el ERP) */
  devueltoSinNC: number
  /** bs + vendidoSinFacturar − devueltoSinNC − erp. 0 = cuadra */
  diferencia: number
}

export interface AnalisisBestseller {
  ts: number
  hoy: string
  /** Últimos 90 días y los 90 anteriores, para rotular las columnas */
  periodos: { desde90: string; hasta90: string; desdePrev: string; hastaPrev: string }
  resumen: {
    und90: number; undPrev90: number; valor90: number; valorPrev90: number
    inv: number; semanasInv: number | null
    tiendasConMarca: number; tiendasActivas: number
    devolPct: number; dtoPct90: number
    antiguedad: { rango: string; und: number }[]
  }
  meses: MesBS[]
  tiendas: TiendaAnalisis[]
  tiendasSinMarca: TiendaBS[]
  referencias: RefAnalisis[]
  tallas: TallaMarca[]
  asesores: { asesor: string; tienda: string; und90: number; undTotal: number }[]
  cortes: {
    quincenas: QuincenaBS[]
    facturas: FacturaERP[]
    /** Fin de la última quincena facturada */
    corte: string | null
    vendidoSinFacturar: number
    valorSinFacturar: number
  }
  conciliacion: {
    erp: number
    bs: number
    vendidoSinFacturar: number
    devueltoSinNC: number
    diferencia: number
    refsCuadran: number
    refs: ConciliacionRef[]
  }
}

/* ───────────────────────────── helpers ───────────────────────────── */

/** Fin de la quincena anterior a una fecha de factura (el corte que esa factura cobra). */
export function corteDeFactura(fecha: string): string {
  const [y, m, d] = fecha.split('-').map(Number)
  if (d >= 16) return `${y}-${String(m).padStart(2, '0')}-15`
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10)   // último día del mes anterior
}

function quincenaDe(fecha: string): { desde: string; hasta: string; label: string } {
  const [y, m, d] = fecha.split('-').map(Number)
  const mm = String(m).padStart(2, '0')
  const mesNom = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('es-CO', { month: 'short', timeZone: 'UTC' }).replace('.', '')
  if (d <= 15) return { desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-15`, label: `1–15 ${mesNom} ${String(y).slice(2)}` }
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { desde: `${y}-${mm}-16`, hasta: `${y}-${mm}-${fin}`, label: `16–${fin} ${mesNom} ${String(y).slice(2)}` }
}

function refDeProducto(cod: string, productos: Record<string, ProductoConsig>): string {
  const p = productos[cod]
  if (!p) return cod
  if (p.referencia) return p.referencia
  return p.producto.match(/REF\.(\S+)/)?.[1] ?? cod
}

/* ───────────────────────────── análisis ───────────────────────────── */

export function analizarBestseller(
  bs: DatosBestseller,
  movsSB: MovConsig[],
  productos: Record<string, ProductoConsig>,
): AnalisisBestseller {
  const hoy = new Date(bs.ts).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
  const d90 = sumarDias(hoy, -89)
  const d180 = sumarDias(hoy, -179)
  const en90 = (f: string) => f >= d90 && f <= hoy
  const enPrev90 = (f: string) => f >= d180 && f < d90

  const { ventas, devoluciones, inventario } = bs
  const directorio = new Map(bs.tiendas.map(t => [t.codigo, t]))

  // ── Meses ──────────────────────────────────────────────────────────
  const mesMap = new Map<string, MesBS>()
  const mesDe = (m: string) => mesMap.get(m) ?? (mesMap.set(m, { mes: m, und: 0, valor: 0, dto: 0, devol: 0 }), mesMap.get(m)!)
  ventas.forEach(v => { const x = mesDe(v.fecha.slice(0, 7)); x.und += v.und; x.valor += v.valor; x.dto += v.dto })
  devoluciones.forEach(c => { mesDe(c.fecha.slice(0, 7)).devol += c.und })
  const meses = Array.from(mesMap.values()).sort((a, b) => a.mes.localeCompare(b.mes))

  // ── Tiendas ────────────────────────────────────────────────────────
  type AccT = {
    nombre: string; undTotal: number; und90: number; undPrev90: number; inv: number; ultima: string | null
    refs90: Map<string, number>; meses: Map<string, number>; refs: Map<string, RefTienda>
  }
  const tMap = new Map<number, AccT>()
  const tDe = (cod: number, nombre: string) => {
    let t = tMap.get(cod)
    if (!t) { t = { nombre, undTotal: 0, und90: 0, undPrev90: 0, inv: 0, ultima: null, refs90: new Map(), meses: new Map(), refs: new Map() }; tMap.set(cod, t) }
    return t
  }
  const refT = (t: AccT, ref: string, marca: string) => {
    let r = t.refs.get(ref)
    if (!r) { r = { ref, marca, inv: 0, und90: 0, undTotal: 0, stock: {}, venta90: {}, ventaTotal: {} }; t.refs.set(ref, r) }
    return r
  }
  const sumar = (o: Record<string, number>, k: string, v: number) => { o[k || '—'] = (o[k || '—'] ?? 0) + v }
  ventas.forEach(v => {
    const cod = codigoTienda(v.tienda); if (cod == null) return
    const t = tDe(cod, v.tienda)
    t.undTotal += v.und
    if (en90(v.fecha)) { t.und90 += v.und; t.refs90.set(v.ref, (t.refs90.get(v.ref) ?? 0) + v.und) }
    t.meses.set(v.fecha.slice(0, 7), (t.meses.get(v.fecha.slice(0, 7)) ?? 0) + v.und)
    const r = refT(t, v.ref, v.marca)
    r.undTotal += v.und; sumar(r.ventaTotal, v.talla, v.und)
    if (en90(v.fecha)) { r.und90 += v.und; sumar(r.venta90, v.talla, v.und) }
    else if (enPrev90(v.fecha)) t.undPrev90 += v.und
    if (!t.ultima || v.fecha > t.ultima) t.ultima = v.fecha
  })
  inventario.forEach(i => {
    const cod = codigoTienda(i.tienda); if (cod == null) return
    const t = tDe(cod, i.tienda)
    t.inv += i.und
    const r = refT(t, i.ref, i.marca)
    r.inv += i.und; sumar(r.stock, i.talla, i.und)
  })

  const tiendas: TiendaAnalisis[] = Array.from(tMap.entries()).map(([codigo, t]) => {
    const dir = directorio.get(codigo)
    const nombreCrudo = t.nombre.replace(/^\s*\d+\s*/, '').trim()
    const crec = t.undPrev90 > 0 ? (t.und90 - t.undPrev90) / t.undPrev90 : null
    const semanasInv = t.und90 > 0 ? t.inv / (t.und90 / SEMANAS_90) : null
    let estado: EstadoTienda = 'normal'
    if (t.inv <= 0 && t.und90 + t.undPrev90 >= 5) estado = 'sin_stock'
    else if (t.inv > 0 && t.und90 === 0) estado = 'quieta'
    else if ((crec != null && t.undPrev90 >= 5 && crec >= 0.2) || (crec == null && t.und90 >= 5)) estado = 'crece'
    else if (crec != null && t.undPrev90 >= 10 && crec <= -0.4) estado = 'cae'
    return {
      codigo,
      nombre: dir?.nombre || nombreCrudo,
      ciudad: dir?.ciudad || (nombreCrudo.split(' - ')[1] ?? ''),
      distrito: dir?.distrito ?? '',
      undTotal: t.undTotal, und90: t.und90, undPrev90: t.undPrev90, crec,
      inv: t.inv, semanasInv, ultimaVenta: t.ultima, estado,
      topRefs: Array.from(t.refs90.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([ref, und]) => ({ ref, und })),
      meses: Array.from(t.meses.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([mes, und]) => ({ mes, und })),
      refs: Array.from(t.refs.values()).sort((a, b) => b.inv - a.inv || b.und90 - a.und90 || b.undTotal - a.undTotal),
    }
  }).sort((a, b) => b.und90 - a.und90 || b.undTotal - a.undTotal)

  // Tiendas abiertas (con fecha de apertura) donde no hay nuestra marca
  const conMarca = new Set(tiendas.map(t => t.codigo))
  const activas = bs.tiendas.filter(t => t.apertura)
  const tiendasSinMarca = activas.filter(t => !conMarca.has(t.codigo)).sort((a, b) => a.ciudad.localeCompare(b.ciudad))

  // ── Referencias ────────────────────────────────────────────────────
  type AccR = { marca: string; undTotal: number; und90: number; inv: number; tStock: Set<number>; tVenden: Set<number> }
  const rMap = new Map<string, AccR>()
  const rDe = (ref: string, marca: string) => rMap.get(ref) ?? (rMap.set(ref, { marca, undTotal: 0, und90: 0, inv: 0, tStock: new Set(), tVenden: new Set() }), rMap.get(ref)!)
  ventas.forEach(v => {
    const r = rDe(v.ref, v.marca); r.undTotal += v.und
    if (en90(v.fecha)) { r.und90 += v.und; const c = codigoTienda(v.tienda); if (c != null) r.tVenden.add(c) }
  })
  inventario.forEach(i => {
    const r = rDe(i.ref, i.marca); r.inv += i.und
    const c = codigoTienda(i.tienda); if (c != null && i.und > 0) r.tStock.add(c)
  })
  const referencias: RefAnalisis[] = Array.from(rMap.entries()).map(([ref, r]) => {
    const semanasInv = r.und90 > 0 ? r.inv / (r.und90 / SEMANAS_90) : null
    let estado: EstadoRef = 'normal'
    if (r.und90 > 0 && (r.inv <= 0 || (semanasInv != null && semanasInv < 10))) estado = 'reponer'
    else if (r.inv > 0 && (r.und90 === 0 || (semanasInv != null && semanasInv > 104))) estado = 'quieta'
    return {
      ref, marca: r.marca, undTotal: r.undTotal, und90: r.und90, inv: r.inv, semanasInv,
      tiendasConStock: r.tStock.size, tiendasVenden90: r.tVenden.size, estado,
    }
  }).sort((a, b) => b.und90 - a.und90 || b.undTotal - a.undTotal)

  // ── Tallas por marca (ventas 180 días vs inventario) ─────────────
  const tallaMap = new Map<string, Map<string, { ventas: number; inv: number }>>()
  const tallaDe = (marca: string, talla: string) => {
    const m = tallaMap.get(marca) ?? (tallaMap.set(marca, new Map()), tallaMap.get(marca)!)
    return m.get(talla) ?? (m.set(talla, { ventas: 0, inv: 0 }), m.get(talla)!)
  }
  ventas.forEach(v => { if (v.fecha >= d180 && v.talla) tallaDe(v.marca, v.talla).ventas += v.und })
  inventario.forEach(i => { if (i.talla) tallaDe(i.marca, i.talla).inv += i.und })
  const tallas: TallaMarca[] = Array.from(tallaMap.entries()).map(([marca, m]) => ({
    marca,
    tallas: Array.from(m.entries()).map(([talla, x]) => ({ talla, ...x }))
      .sort((a, b) => (parseFloat(a.talla) || 0) - (parseFloat(b.talla) || 0)),
  })).filter(t => t.tallas.some(x => x.ventas > 0 || x.inv > 0))
    .sort((a, b) => b.tallas.reduce((s, x) => s + x.ventas, 0) - a.tallas.reduce((s, x) => s + x.ventas, 0))

  // ── Asesores ───────────────────────────────────────────────────────
  const aMap = new Map<string, { und90: number; undTotal: number; tiendas: Map<string, number> }>()
  ventas.forEach(v => {
    const nombre = v.asesor || 'Sin asesor'
    const a = aMap.get(nombre) ?? (aMap.set(nombre, { und90: 0, undTotal: 0, tiendas: new Map() }), aMap.get(nombre)!)
    a.undTotal += v.und
    if (en90(v.fecha)) a.und90 += v.und
    const tn = v.tienda.replace(/^\s*\d+\s*/, '')
    a.tiendas.set(tn, (a.tiendas.get(tn) ?? 0) + v.und)
  })
  const asesores = Array.from(aMap.entries())
    .filter(([n]) => n !== 'Sin asesor')
    .map(([asesor, a]) => ({
      asesor: asesor.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' '),
      tienda: Array.from(a.tiendas.entries()).sort((x, y) => y[1] - x[1])[0]?.[0] ?? '',
      und90: a.und90, undTotal: a.undTotal,
    }))
    .sort((a, b) => b.und90 - a.und90 || b.undTotal - a.undTotal)
    .slice(0, 10)

  // ── ERP: facturas, corte y stock por referencia ────────────────────
  const factMap = new Map<string, FacturaERP>()
  movsSB.forEach(m => {
    if (m.cat !== 'venta') return
    const f = factMap.get(m.doc) ?? { doc: m.doc, fecha: kAIso(m.k), und: 0, valor: 0 }
    f.und += m.sal; f.valor += m.valor
    factMap.set(m.doc, f)
  })
  const facturas = Array.from(factMap.values()).sort((a, b) => b.fecha.localeCompare(a.fecha))
  const corte = facturas[0] ? corteDeFactura(facturas[0].fecha) : null

  const qMap = new Map<string, QuincenaBS>()
  ventas.forEach(v => {
    const q = quincenaDe(v.fecha)
    const x = qMap.get(q.desde) ?? (qMap.set(q.desde, { ...q, und: 0, valor: 0, devol: 0 }), qMap.get(q.desde)!)
    x.und += v.und; x.valor += v.valor
  })
  devoluciones.forEach(c => { const x = qMap.get(quincenaDe(c.fecha).desde); if (x) x.devol += c.und })
  const quincenas = Array.from(qMap.values()).sort((a, b) => b.desde.localeCompare(a.desde))

  const despuesCorte = (f: string) => corte != null && f > corte
  const vendidoSinFacturar = ventas.filter(v => despuesCorte(v.fecha)).reduce((s, v) => s + v.und, 0)
  const valorSinFacturar = ventas.filter(v => despuesCorte(v.fecha)).reduce((s, v) => s + v.valor, 0)

  // ── Conciliación de inventario por referencia ──────────────────────
  type AccC = { ref: string; erp: number; bs: number; vsf: number; dsn: number }
  const cMap = new Map<string, AccC>()
  const cDe = (ref: string) => {
    const k = normRefBS(ref)
    return cMap.get(k) ?? (cMap.set(k, { ref, erp: 0, bs: 0, vsf: 0, dsn: 0 }), cMap.get(k)!)
  }
  movsSB.forEach(m => { cDe(refDeProducto(m.cod, productos)).erp += m.ent - m.sal })
  inventario.forEach(i => { const c = cDe(i.ref); c.bs += i.und; c.ref = i.ref })
  ventas.forEach(v => { if (despuesCorte(v.fecha)) cDe(v.ref).vsf += v.und })
  devoluciones.forEach(c => { if (despuesCorte(c.fecha)) cDe(c.ref).dsn += c.und })
  const refsConc: ConciliacionRef[] = Array.from(cMap.values())
    .map(c => ({ ref: c.ref, erp: c.erp, bs: c.bs, vendidoSinFacturar: c.vsf, devueltoSinNC: c.dsn, diferencia: c.bs + c.vsf - c.dsn - c.erp }))
    .filter(c => c.erp !== 0 || c.bs !== 0 || c.vendidoSinFacturar !== 0)
    .sort((a, b) => Math.abs(b.diferencia) - Math.abs(a.diferencia) || a.ref.localeCompare(b.ref))
  const sum = (f: (c: ConciliacionRef) => number) => refsConc.reduce((s, c) => s + f(c), 0)

  // ── Resumen ────────────────────────────────────────────────────────
  const v90 = ventas.filter(v => en90(v.fecha))
  const vPrev = ventas.filter(v => enPrev90(v.fecha))
  const und90 = v90.reduce((s, v) => s + v.und, 0)
  const valor90 = v90.reduce((s, v) => s + v.valor, 0)
  const invTotal = inventario.reduce((s, i) => s + i.und, 0)
  const undTotal = ventas.reduce((s, v) => s + v.und, 0)
  const rangos = [
    { rango: 'Menos de 90 días', max: 90 }, { rango: '90 a 180 días', max: 180 },
    { rango: '180 a 365 días', max: 365 }, { rango: 'Más de un año', max: Infinity },
  ]
  const antiguedad = rangos.map(r => ({ rango: r.rango, und: 0 }))
  inventario.forEach(i => {
    const idx = rangos.findIndex(r => (i.antiguedad ?? Infinity) < r.max)
    antiguedad[idx === -1 ? rangos.length - 1 : idx].und += i.und
  })

  return {
    ts: bs.ts,
    hoy,
    periodos: { desde90: d90, hasta90: hoy, desdePrev: d180, hastaPrev: sumarDias(d90, -1) },
    resumen: {
      und90, undPrev90: vPrev.reduce((s, v) => s + v.und, 0),
      valor90, valorPrev90: vPrev.reduce((s, v) => s + v.valor, 0),
      inv: invTotal,
      semanasInv: und90 > 0 ? invTotal / (und90 / SEMANAS_90) : null,
      tiendasConMarca: tiendas.filter(t => t.inv > 0 || t.und90 > 0).length,
      tiendasActivas: activas.length,
      devolPct: undTotal > 0 ? devoluciones.reduce((s, c) => s + c.und, 0) / undTotal : 0,
      dtoPct90: valor90 > 0 ? v90.reduce((s, v) => s + v.dto, 0) / (valor90 + v90.reduce((s, v) => s + v.dto, 0)) : 0,
      antiguedad,
    },
    meses,
    tiendas,
    tiendasSinMarca,
    referencias,
    tallas,
    asesores,
    cortes: { quincenas, facturas, corte, vendidoSinFacturar, valorSinFacturar },
    conciliacion: {
      erp: sum(c => c.erp),
      bs: sum(c => c.bs),
      vendidoSinFacturar: sum(c => c.vendidoSinFacturar),
      devueltoSinNC: sum(c => c.devueltoSinNC),
      diferencia: sum(c => c.diferencia),
      refsCuadran: refsConc.filter(c => c.diferencia === 0).length,
      refs: refsConc,
    },
  }
}
