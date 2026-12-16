/**
 * Bestseller / Payless (cliente de consignación, DP = SB): lectura del
 * reporte Power BI que ellos nos comparten ("publish to web").
 *
 * Se consulta la misma API pública que usa el visor del reporte. SOLO se
 * piden datos de nuestras marcas: el modelo tiene también información de
 * otros proveedores y una tabla de usuarios, que nunca se consultan.
 *
 * Variable de entorno: BESTSELLER_PBI_KEY (el valor "k" del link del reporte).
 */

const CLUSTER = 'https://wabi-south-central-us-api.analysis.windows.net/public/reports'

/** Nuestras marcas. Todas las consultas van filtradas por esta lista. */
export const MARCAS_MONTANA = ['Athletic', 'Marie-Sophie', 'Pegasus', 'Vitek'] as const

export class BestsellerError extends Error {}

export function bestsellerConfigurado(): boolean {
  return !!(process.env.BESTSELLER_PBI_KEY ?? '').trim()
}

function clave(): string {
  const k = (process.env.BESTSELLER_PBI_KEY ?? '').trim().replace(/^["']|["']$/g, '')
  if (!k) throw new BestsellerError('Falta la variable BESTSELLER_PBI_KEY')
  return k
}

/* ───────────────────────────── API de Power BI ───────────────────────────── */

async function llamar<T>(ruta: string, body?: unknown): Promise<T> {
  const r = await fetch(`${CLUSTER}/${ruta}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-PowerBI-ResourceKey': clave(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  })
  if (!r.ok) throw new BestsellerError(`Power BI respondió ${r.status} en ${ruta.split('?')[0]}`)
  return r.json() as Promise<T>
}

let _modelId: number | null = null
async function modelId(): Promise<number> {
  if (_modelId) return _modelId
  const d = await llamar<{ models: { id: number }[] }>(`${clave()}/modelsAndExploration?preferReadOnlySession=true`)
  const id = d.models?.[0]?.id
  if (!id) throw new BestsellerError('El reporte de Bestseller no devolvió el modelo de datos')
  _modelId = id
  return id
}

type Expr = Record<string, unknown>
const col = (src: string, prop: string): Expr => ({ Column: { Expression: { SourceRef: { Source: src } }, Property: prop } })
const suma = (src: string, prop: string, name: string) => ({ Aggregation: { Expression: col(src, prop), Function: 0 }, Name: name })
const campo = (src: string, prop: string, name: string) => ({ ...col(src, prop), Name: name })

/** Filtro obligatorio: Marca ∈ nuestras marcas. */
function filtroMarcas(src: string, prop = 'Marca') {
  return [{
    Condition: {
      In: {
        Expressions: [col(src, prop)],
        Values: MARCAS_MONTANA.map(m => [{ Literal: { Value: `'${m}'` } }]),
      },
    },
  }]
}

type Valor = string | number | null

interface DsrFila { S?: { N: string; DN?: string }[]; C?: Valor[]; R?: number; 'Ø'?: number }
interface DsrRespuesta {
  results?: { result?: { data?: { dsr?: { DS?: { PH?: Record<string, DsrFila[]>[]; ValueDicts?: Record<string, Valor[]> }[] } } } }[]
  error?: unknown
}

/** Decodifica el formato comprimido DSR (bits R = repetido, Ø = nulo, DN = diccionario). */
function decodificar(resp: DsrRespuesta, columnas: number): Valor[][] {
  const ds = resp.results?.[0]?.result?.data?.dsr?.DS?.[0]
  if (!ds) throw new BestsellerError('Respuesta inesperada de Power BI')
  const dicts = ds.ValueDicts ?? {}
  const filas = ds.PH?.[0] ? Object.values(ds.PH[0])[0] ?? [] : []
  const out: Valor[][] = []
  let prev: Valor[] = new Array(columnas).fill(null)
  let esquema: { N: string; DN?: string }[] = []
  for (const f of filas) {
    if (f.S) esquema = f.S
    const vals = f.C ?? []
    const rep = f.R ?? 0
    const nul = f['Ø'] ?? 0
    const cur: Valor[] = []
    let vi = 0
    esquema.forEach((s, i) => {
      if ((rep >> i) & 1) { cur.push(prev[i]); return }
      if ((nul >> i) & 1) { cur.push(null); return }
      let v = vals[vi++]
      if (s.DN && typeof v === 'number') v = dicts[s.DN]?.[v] ?? null
      cur.push(v)
    })
    prev = cur
    out.push(cur)
  }
  return out
}

async function consultar(from: { Name: string; Entity: string }[], select: Expr[], where: unknown[]): Promise<Valor[][]> {
  const body = {
    version: '1.0.0',
    queries: [{
      Query: {
        Commands: [{
          SemanticQueryDataShapeCommand: {
            Query: { Version: 2, From: from.map(f => ({ ...f, Type: 0 })), Select: select, Where: where },
            Binding: {
              Primary: { Groupings: [{ Projections: select.map((_, i) => i) }] },
              DataReduction: { DataVolume: 4, Primary: { Window: { Count: 200000 } } },
              Version: 1,
            },
          },
        }],
      },
    }],
    cancelQueries: [],
    modelId: await modelId(),
  }
  const resp = await llamar<DsrRespuesta>('querydata?synchronous=true', body)
  if (resp.error) throw new BestsellerError('Power BI rechazó la consulta')
  return decodificar(resp, select.length)
}

/* ───────────────────────────── datos ───────────────────────────── */

export interface VentaBS {
  fecha: string          // YYYY-MM-DD
  tienda: string         // "207305 Portal 80 - Bogotá"
  factura: string
  ref: string
  marca: string
  talla: string
  asesor: string
  und: number
  valor: number          // precio de venta al público, con IVA
  dto: number
}

export interface DevolucionBS {
  fecha: string
  tienda: string         // "7324 Mercurio"
  nc: string
  ref: string
  talla: string
  und: number
  valor: number
}

export interface InventarioBS {
  ref: string
  marca: string
  talla: string
  tienda: string
  /** Días desde la creación de la referencia en su sistema */
  antiguedad: number | null
  und: number
}

export interface TiendaBS {
  codigo: number         // 4 dígitos: 7305
  distrito: string
  nombre: string
  ciudad: string
  apertura: string
}

export interface DatosBestseller {
  ventas: VentaBS[]
  devoluciones: DevolucionBS[]
  inventario: InventarioBS[]
  tiendas: TiendaBS[]
  ts: number
}

const fechaIso = (v: Valor) => (typeof v === 'number' ? new Date(v).toISOString().slice(0, 10) : String(v ?? ''))
const n = (v: Valor) => (typeof v === 'number' ? v : parseFloat(String(v ?? '')) || 0)
const s = (v: Valor) => (v == null ? '' : String(v).trim())

async function leerVentas(): Promise<VentaBS[]> {
  const rows = await consultar(
    [{ Name: 'v', Entity: 'Ventas Py' }, { Name: 'i', Entity: 'Item Py' }],
    [
      campo('v', 'Fecha', 'fecha'), campo('v', 'Nombre Bodega', 'tienda'), campo('v', '# Factura', 'factura'),
      campo('i', 'Referencia', 'ref'), campo('i', 'Marca', 'marca'), campo('i', 'Talla', 'talla'),
      campo('v', 'Nombre Vendedor', 'asesor'),
      suma('v', 'Cantidad', 'und'), suma('v', 'Valor', 'valor'), suma('v', 'Total Dto', 'dto'),
    ],
    filtroMarcas('i'),
  )
  return rows.map(r => ({
    fecha: fechaIso(r[0]), tienda: s(r[1]), factura: s(r[2]), ref: s(r[3]), marca: s(r[4]), talla: s(r[5]),
    asesor: s(r[6]), und: n(r[7]), valor: n(r[8]), dto: n(r[9]),
  }))
}

async function leerDevoluciones(): Promise<DevolucionBS[]> {
  const rows = await consultar(
    [{ Name: 'c', Entity: 'NC Py' }, { Name: 'i', Entity: 'Item Py' }],
    [
      campo('c', 'date', 'fecha'), campo('c', 'warehouse.costCenter.name', 'tienda'), campo('c', '# Nota Credito', 'nc'),
      campo('i', 'Referencia', 'ref'), campo('i', 'Talla', 'talla'),
      suma('c', 'Cantidad', 'und'), suma('c', 'Valor', 'valor'),
    ],
    filtroMarcas('i'),
  )
  return rows.map(r => ({
    fecha: fechaIso(r[0]), tienda: s(r[1]), nc: s(r[2]), ref: s(r[3]), talla: s(r[4]), und: n(r[5]), valor: n(r[6]),
  }))
}

async function leerInventario(): Promise<InventarioBS[]> {
  const rows = await consultar(
    [{ Name: 't', Entity: 'Inventairo Py' }],
    [
      campo('t', 'reference', 'ref'), campo('t', 'Marca', 'marca'), campo('t', 'Talla', 'talla'),
      campo('t', 'Bodega', 'tienda'), campo('t', 'Antigüedad', 'antig'), suma('t', 'Inv', 'und'),
    ],
    filtroMarcas('t'),
  )
  return rows
    .map(r => ({
      ref: s(r[0]), marca: s(r[1]), talla: s(r[2]), tienda: s(r[3]),
      antiguedad: r[4] == null ? null : n(r[4]), und: n(r[5]),
    }))
    .filter(x => x.und !== 0)
}

/** Directorio de tiendas de Payless (no trae datos de otras marcas). */
async function leerTiendas(): Promise<TiendaBS[]> {
  const rows = await consultar(
    [{ Name: 's', Entity: 'Tiendas' }],
    ['ID_Tienda', 'District', 'Mall', 'City', 'Opened'].map(p => campo('s', p, p)),
    [],
  )
  return rows.map(r => {
    const id = n(r[0])
    return {
      codigo: id < 100 ? 7400 + id : id,   // 67 → 7467 (Carnaval), 68 → 7468 (Pitalito)
      distrito: s(r[1]),
      nombre: s(r[2]).replace(/^\d{4}\s+/, ''),
      ciudad: s(r[3]),
      apertura: s(r[4]),
    }
  })
}

/** Código de tienda de 4 dígitos a partir del nombre de bodega ("207305 Portal 80" → 7305). */
export function codigoTienda(nombre: string): number | null {
  const m = nombre.match(/^\s*(\d{4,6})/)
  return m ? parseInt(m[1], 10) % 10000 : null
}

/* ───────────────────────────── caché ───────────────────────────── */

const TTL = 30 * 60_000
let _cache: DatosBestseller | null = null
let _enCurso: Promise<DatosBestseller> | null = null

export async function getDatosBestseller(forzar = false): Promise<DatosBestseller> {
  if (!forzar && _cache && Date.now() - _cache.ts < TTL) return _cache
  if (_enCurso) return _enCurso
  _enCurso = (async () => {
    const [ventas, devoluciones, inventario, tiendas] = await Promise.all([
      leerVentas(), leerDevoluciones(), leerInventario(), leerTiendas(),
    ])
    _cache = { ventas, devoluciones, inventario, tiendas, ts: Date.now() }
    return _cache
  })()
  try { return await _enCurso } finally { _enCurso = null }
}
