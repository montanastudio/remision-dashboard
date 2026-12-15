// Inventario en consignación, separado por cliente.
//
// El INV solo trae el total de la bodega de consignación (FISICOC2). Para
// separarlo por cliente se usa el kardex: los movimientos de Ubicación = 'C2'
// traen en la columna DP un código que identifica al cliente. El mapa de
// abajo se dedujo de los datos (corte 14/12/2026) cruzando el código con el
// nombre del movimiento y con el cliente de la factura en el VTA.
//
// Limitación: el kardex arranca con un SALDO INICIAL (01/01/2025) que no trae
// DP. Por eso lo que se puede calcular por cliente son los MOVIMIENTOS
// (despachos, ventas, devoluciones), no el stock exacto que tiene hoy.
//
// Módulo puro (sin googleapis): se usa en el server component y en el cliente.

import { fechaKey } from './kardex'

/** Código DP del kardex → cliente de consignación. */
export const CLIENTES_CONSIGNACION: Record<string, string> = {
  S6: 'CM Logistics',
  SB: 'Bestseller',
  SC: 'Diego Santacruz',
  S4: 'Price Shoes',
  S2: 'Faby Sport',
  SU: 'Calzaunico',
  FS: 'Fenise / Santorini',
  SI: 'Grupo Cial Intermoda',
}

/** Los demás códigos (SF, SV, S1, S5, S7, S9, vacío) son ventas sueltas o ajustes. */
export const DP_OTROS = 'OTROS'

export function clienteDeDP(dp: string): string {
  return CLIENTES_CONSIGNACION[dp] ?? 'Otros / ajustes'
}

export type CategoriaMov = 'despacho' | 'venta' | 'devVenta' | 'retiro' | 'ajuste'

export const CATEGORIA_LABEL: Record<CategoriaMov, string> = {
  despacho: 'Despachos al cliente',
  venta:    'Ventas facturadas',
  devVenta: 'Devoluciones de venta',
  retiro:   'Retiros a bodega',
  ajuste:   'Ajustes',
}

/**
 * Clasifica un movimiento de la bodega de consignación según su tipo (TR):
 * - TE/EC/ED con entradas: mercancía que se le envía al cliente.
 * - SA: lo que el cliente vendió y se le facturó (corte de consignación).
 * - TD/DV con entradas: devoluciones de mercancía ya facturada que vuelve a consignación.
 * - SC/TS: mercancía que sale de consignación y vuelve a la bodega principal.
 * - Lo demás (AE, AS, SX, EX, SÑ…) son ajustes, garantías y correcciones.
 */
export function categoriaDe(tipo: string, entradas: number, salidas: number): CategoriaMov {
  if (tipo === 'SA' && salidas > 0) return 'venta'
  if ((tipo === 'TE' || tipo === 'EC' || tipo === 'ED') && entradas > 0) return 'despacho'
  if ((tipo === 'TD' || tipo === 'DV') && entradas > 0) return 'devVenta'
  if ((tipo === 'SC' || tipo === 'TS') && salidas > 0) return 'retiro'
  return 'ajuste'
}

/** Movimiento compacto que viaja al cliente. */
export interface MovConsig {
  /** Fecha YYYYMMDD */
  k: number
  /** Fecha DD/MM/YYYY */
  f: string
  /** Código DP normalizado: uno de CLIENTES_CONSIGNACION o DP_OTROS */
  dp: string
  /** Código DP tal como viene en el kardex */
  dpRaw: string
  tipo: string
  cat: CategoriaMov
  doc: string
  cod: string
  ent: number
  sal: number
  /** Valor facturado (Vr. con IVA) de esta salida, si cruzó con una factura del VTA */
  valor: number
  txt: string
}

export interface ProductoConsig {
  referencia: string
  producto: string
  unitario: number
}

export interface DatosConsignacion {
  movs: MovConsig[]
  productos: Record<string, ProductoConsig>
  /** Stock total de la bodega según el kardex (cuadra con FISICOC2 del INV) */
  stockTotal: number
  valorStockTotal: number
  /** Saldo inicial del kardex, sin cliente asignado */
  saldoInicial: number
  fechaSaldoInicial: string
  /** Facturas de venta que no se encontraron en el VTA */
  ventasSinFactura: number
}

function num(v: string | undefined): number {
  if (!v) return 0
  const n = parseFloat(String(v).replace(/,/g, ''))
  return isNaN(n) ? 0 : n
}

export const UBICACION_CONSIGNACION = 'C2'

/**
 * Arma los movimientos de consignación a partir de RAW_Kardex y RAW_Ventas.
 * Las ventas sirven para poner en pesos cada salida SA: el documento del
 * kardex es el número de factura del VTA (cruzan 174 de 178 facturas).
 */
export function armarConsignacion(
  kardex: Record<string, string>[],
  ventas: Record<string, string>[]
): DatosConsignacion {
  // Precio unitario facturado por factura × código
  const acumulado = new Map<string, { qty: number; valor: number }>()
  for (const v of ventas) {
    const key = `${(v['Factura'] ?? '').trim()}|${(v['Código'] ?? '').trim()}`
    const e = acumulado.get(key) ?? { qty: 0, valor: 0 }
    e.qty += num(v['Cantidad'])
    e.valor += num(v['Vr. con IVA ($)'] ?? v['Vr. Total ($)'])
    acumulado.set(key, e)
  }

  const movs: MovConsig[] = []
  const productos: Record<string, ProductoConsig> = {}
  const saldoPorCodigo = new Map<string, { k: number; saldo: number; valor: number }>()
  let saldoInicial = 0
  let fechaSaldoInicial = ''
  let ventasSinFactura = 0

  for (const r of kardex) {
    if ((r['Ubicación'] ?? '').trim() !== UBICACION_CONSIGNACION) continue
    const cod = (r['Código'] ?? '').trim()
    if (!cod) continue
    const unitario = num(r['Vr. Unitario ($)'])
    if (!productos[cod]) {
      productos[cod] = {
        referencia: (r['Referencia'] ?? '').trim(),
        producto: (r['Producto'] ?? '').trim(),
        unitario,
      }
    } else if (unitario > 0) {
      productos[cod].unitario = unitario
    }

    const fecha = (r['Fecha'] ?? '').trim()
    const k = fechaKey(fecha)
    const saldo = num(r['Saldo'])
    const valorExist = num(r['Vr. Existencia ($)'])

    // Último saldo corrido por producto (el kardex viene en orden, pero se
    // compara por fecha por si acaso; a igual fecha gana la fila posterior).
    const prev = saldoPorCodigo.get(cod)
    if (!prev || k >= prev.k) saldoPorCodigo.set(cod, { k, saldo, valor: valorExist })

    const tipo = (r['Tipo'] ?? '').trim()
    const txt = (r['Transacción'] ?? '').trim()
    if (!tipo && txt === 'SALDO INICIAL') {
      saldoInicial += saldo
      if (!fechaSaldoInicial) fechaSaldoInicial = fecha
      continue
    }

    const ent = num(r['Entradas'])
    const sal = num(r['Salidas'])
    const dpRaw = (r['DP'] ?? '').trim()
    const doc = (r['Documento'] ?? '').trim()
    const cat = categoriaDe(tipo, ent, sal)

    let valor = 0
    if (cat === 'venta') {
      const f = acumulado.get(`${doc}|${cod}`)
      if (f && f.qty > 0) valor = (f.valor / f.qty) * sal
      else ventasSinFactura++
    }

    movs.push({
      k, f: fecha,
      dp: CLIENTES_CONSIGNACION[dpRaw] ? dpRaw : DP_OTROS,
      dpRaw, tipo, cat, doc, cod, ent, sal, valor, txt,
    })
  }

  let stockTotal = 0, valorStockTotal = 0
  saldoPorCodigo.forEach(s => { stockTotal += s.saldo; valorStockTotal += s.valor })

  movs.sort((a, b) => b.k - a.k)
  return { movs, productos, stockTotal, valorStockTotal, saldoInicial, fechaSaldoInicial, ventasSinFactura }
}

/* ───────────────────────────── agregados ───────────────────────────── */

export interface TotalesConsig {
  despacho: number
  venta: number
  devVenta: number
  retiro: number
  ajuste: number
  /** Unidades netas: entradas − salidas */
  neto: number
  valorVenta: number
  movimientos: number
  ultimo: number
}

export function totalesVacios(): TotalesConsig {
  return { despacho: 0, venta: 0, devVenta: 0, retiro: 0, ajuste: 0, neto: 0, valorVenta: 0, movimientos: 0, ultimo: 0 }
}

export function sumar(t: TotalesConsig, m: MovConsig) {
  const und = m.ent - m.sal
  if (m.cat === 'ajuste') t.ajuste += und
  else t[m.cat] += m.ent > 0 ? m.ent : m.sal
  t.neto += und
  t.valorVenta += m.valor
  t.movimientos++
  if (m.k > t.ultimo) t.ultimo = m.k
}

/** YYYYMMDD → DD/MM/YYYY */
export function keyAFecha(k: number): string {
  if (!k) return '—'
  const s = String(k)
  return `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}`
}

/* ─────────────────────────── conciliaciones ─────────────────────────── */
//
// Cada conciliación con un cliente es un conteo acordado de lo que tiene en
// consignación a una fecha. Sirve de punto de partida: el stock estimado del
// cliente es la última conciliación más los movimientos del kardex POSTERIORES
// a esa fecha (los del mismo día se asumen incluidos en el conteo).
//
// Se guardan en el spreadsheet de configuración:
//   LS_CONSIG_CONCILIACIONES   una fila por conciliación
//   LS_CONSIG_CONCILIACION_DET detalle opcional por referencia

export const HEADERS_CONCILIACIONES = [
  'ID', 'Fecha', 'DP', 'Cliente', 'Unidades', 'Valor ($)', 'Observación', 'Registrado por', 'Fecha registro',
]
export const HEADERS_CONCILIACION_DET = ['ID', 'Código', 'Referencia', 'Unidades']

export interface DetalleConciliacion {
  cod: string
  referencia: string
  unidades: number
}

export interface Conciliacion {
  id: string
  /** YYYY-MM-DD */
  fecha: string
  /** YYYYMMDD */
  k: number
  dp: string
  cliente: string
  unidades: number
  valor: number
  obs: string
  usuario: string
  registrado: string
  detalle: DetalleConciliacion[]
}

/** Acepta YYYY-MM-DD o DD/MM/YYYY y devuelve YYYY-MM-DD ('' si no parsea). */
export function normalizarFechaIso(v: string): string {
  const s = (v ?? '').trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return ''
}

export function parseConciliaciones(
  cabeceras: Record<string, string>[],
  detalles: Record<string, string>[]
): Conciliacion[] {
  const detPorId = new Map<string, DetalleConciliacion[]>()
  for (const d of detalles) {
    const id = (d['ID'] ?? '').trim()
    if (!id) continue
    const lista = detPorId.get(id) ?? []
    lista.push({
      cod: (d['Código'] ?? '').trim(),
      referencia: (d['Referencia'] ?? '').trim(),
      unidades: num(d['Unidades']),
    })
    detPorId.set(id, lista)
  }
  const out: Conciliacion[] = []
  for (const c of cabeceras) {
    const id = (c['ID'] ?? '').trim()
    const fecha = normalizarFechaIso(c['Fecha'] ?? '')
    if (!id || !fecha) continue
    out.push({
      id, fecha,
      k: parseInt(fecha.replace(/-/g, ''), 10),
      dp: (c['DP'] ?? '').trim(),
      cliente: (c['Cliente'] ?? '').trim(),
      unidades: num(c['Unidades']),
      valor: num(c['Valor ($)']),
      obs: (c['Observación'] ?? '').trim(),
      usuario: (c['Registrado por'] ?? '').trim(),
      registrado: (c['Fecha registro'] ?? '').trim(),
      detalle: detPorId.get(id) ?? [],
    })
  }
  return out.sort((a, b) => a.k - b.k)
}

export interface ConciliacionEvaluada extends Conciliacion {
  /** Lo que debía tener según la conciliación anterior + movimientos intermedios */
  esperado: number | null
  /** unidades − esperado (negativo = faltante) */
  diferencia: number | null
  /** Movimiento neto del kardex entre la conciliación anterior y esta */
  netoDesdeAnterior: number | null
}

export interface EstadoConciliacion {
  historial: ConciliacionEvaluada[]
  ultima: ConciliacionEvaluada | null
  /** Neto del kardex después de la última conciliación */
  netoPosterior: number
  /** Stock estimado hoy = última conciliación + neto posterior */
  stockEstimado: number | null
  /** Días entre la última conciliación y el último dato del kardex */
  diasDesdeUltima: number | null
}

function diasEntre(k1: number, k2: number): number {
  const d = (k: number) => Date.UTC(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100)
  return Math.round((d(k2) - d(k1)) / 86400000)
}

/** Movimientos del cliente → estado de sus conciliaciones. `movs` ya filtrados por dp. */
export function evaluarConciliaciones(
  concs: Conciliacion[],
  movs: MovConsig[],
  hoyK: number
): EstadoConciliacion {
  const neto = (desde: number, hasta: number) => {
    let n = 0
    for (const m of movs) if (m.k > desde && m.k <= hasta) n += m.ent - m.sal
    return n
  }
  const orden = [...concs].sort((a, b) => a.k - b.k)
  const historial: ConciliacionEvaluada[] = orden.map((c, i) => {
    if (i === 0) return { ...c, esperado: null, diferencia: null, netoDesdeAnterior: null }
    const prev = orden[i - 1]
    const n = neto(prev.k, c.k)
    const esperado = prev.unidades + n
    return { ...c, esperado, diferencia: c.unidades - esperado, netoDesdeAnterior: n }
  })
  const ultima = historial[historial.length - 1] ?? null
  const netoPosterior = ultima ? neto(ultima.k, Infinity) : 0
  return {
    historial,
    ultima,
    netoPosterior,
    stockEstimado: ultima ? ultima.unidades + netoPosterior : null,
    diasDesdeUltima: ultima && hoyK ? Math.max(0, diasEntre(ultima.k, hoyK)) : null,
  }
}

/**
 * Stock estimado por referencia, si la última conciliación trae detalle:
 * unidades conciliadas por código + neto posterior del kardex por código.
 */
export function stockPorReferencia(ultima: Conciliacion, movs: MovConsig[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const d of ultima.detalle) if (d.cod) out.set(d.cod, (out.get(d.cod) ?? 0) + d.unidades)
  for (const m of movs) {
    if (m.k <= ultima.k) continue
    out.set(m.cod, (out.get(m.cod) ?? 0) + m.ent - m.sal)
  }
  return out
}
