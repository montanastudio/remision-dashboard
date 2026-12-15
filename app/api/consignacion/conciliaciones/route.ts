import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getPermissions, canAccess } from '@/lib/permissions'
import {
  getSheetData, rowsToObjects, appendSheetRow, appendSheetRows,
  createTabIfMissing, setSheetData, clearCache,
} from '@/lib/sheets'
import {
  HEADERS_CONCILIACIONES, HEADERS_CONCILIACION_DET, CLIENTES_CONSIGNACION,
  parseConciliaciones, normalizarFechaIso,
} from '@/lib/consignacion'

/**
 * Conciliaciones de inventario en consignación.
 *   GET    → lista con su detalle
 *   POST   → registra una (Administrador / Gerencia)
 *   DELETE → ?id=… borra una y su detalle (Administrador / Gerencia)
 */

const CAB = 'LS_CONSIG_CONCILIACIONES' as const
const DET = 'LS_CONSIG_CONCILIACION_DET' as const

async function sesion() {
  const session = await getServerSession(authOptions)
  const role = (session?.user as { role?: string })?.role ?? ''
  const nombre = session?.user?.name ?? session?.user?.email ?? ''
  return { session, role, nombre }
}

const puedeEditar = (role: string) => role === 'Administrador' || role === 'Gerencia'

async function leer(sheet: typeof CAB | typeof DET): Promise<string[][]> {
  try { return await getSheetData(sheet) } catch { return [] }
}

/** Crea la hoja con su encabezado si aún no existe o está vacía. */
async function asegurarHoja(sheet: typeof CAB | typeof DET, headers: string[]) {
  await createTabIfMissing(sheet)
  clearCache(sheet)
  const filas = await leer(sheet)
  if (filas.length === 0 || !filas[0]?.length) await appendSheetRow(sheet, headers)
}

export async function GET() {
  const { session, role } = await sesion()
  if (!session) return Response.json({ error: 'No autenticado' }, { status: 401 })
  if (!canAccess(role, 'inventario', await getPermissions())) {
    return Response.json({ error: 'No autorizado' }, { status: 403 })
  }
  const concs = parseConciliaciones(rowsToObjects(await leer(CAB)), rowsToObjects(await leer(DET)))
  return Response.json({ conciliaciones: concs })
}

interface BodyPost {
  fecha?: string
  dp?: string
  unidades?: number | string
  valor?: number | string
  obs?: string
  detalle?: { cod?: string; referencia?: string; unidades?: number | string }[]
}

export async function POST(req: Request) {
  const { session, role, nombre } = await sesion()
  if (!session) return Response.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeEditar(role)) return Response.json({ error: 'Solo Administrador o Gerencia' }, { status: 403 })

  let body: BodyPost
  try { body = await req.json() } catch { return Response.json({ error: 'JSON inválido' }, { status: 400 }) }

  const fecha = normalizarFechaIso(String(body.fecha ?? ''))
  const dp = String(body.dp ?? '').trim()
  const detalle = (Array.isArray(body.detalle) ? body.detalle : [])
    .map(d => ({
      cod: String(d.cod ?? '').trim(),
      referencia: String(d.referencia ?? '').trim(),
      unidades: Number(d.unidades) || 0,
    }))
    .filter(d => (d.cod || d.referencia) && d.unidades !== 0)
  // Si viene detalle, el total es su suma; si no, el número que escribieron.
  const unidades = detalle.length > 0
    ? detalle.reduce((s, d) => s + d.unidades, 0)
    : Number(body.unidades)

  if (!fecha) return Response.json({ error: 'Fecha inválida' }, { status: 400 })
  if (!CLIENTES_CONSIGNACION[dp]) return Response.json({ error: 'Cliente inválido' }, { status: 400 })
  if (!Number.isFinite(unidades)) return Response.json({ error: 'Unidades inválidas' }, { status: 400 })

  const id = `${dp}-${fecha.replace(/-/g, '')}-${Date.now().toString(36)}`
  const ahora = new Date().toISOString().slice(0, 16).replace('T', ' ')

  try {
    await asegurarHoja(CAB, HEADERS_CONCILIACIONES)
    await appendSheetRow(CAB, [
      id, fecha, dp, CLIENTES_CONSIGNACION[dp], String(unidades),
      String(Number(body.valor) || 0), String(body.obs ?? '').trim(), nombre, ahora,
    ])
    if (detalle.length > 0) {
      await asegurarHoja(DET, HEADERS_CONCILIACION_DET)
      await appendSheetRows(DET, detalle.map(d => [id, d.cod, d.referencia, String(d.unidades)]))
    }
    clearCache(CAB); clearCache(DET)
    return Response.json({ ok: true, id, unidades, referencias: detalle.length })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}

/** Reescribe la hoja sin las filas del ID, y limpia el sobrante del final. */
async function quitarFilas(sheet: typeof CAB | typeof DET, id: string): Promise<number> {
  clearCache(sheet)
  const filas = await leer(sheet)
  if (filas.length < 2) return 0
  const [headers, ...data] = filas
  const quedan = data.filter(r => (r[0] ?? '').trim() !== id)
  const quitadas = data.length - quedan.length
  if (quitadas === 0) return 0
  const ancho = Math.max(headers.length, ...data.map(r => r.length))
  const blancos = Array.from({ length: quitadas }, () => Array.from({ length: ancho }, () => ''))
  await setSheetData(sheet, [headers, ...quedan, ...blancos], true)
  clearCache(sheet)
  return quitadas
}

export async function DELETE(req: Request) {
  const { session, role } = await sesion()
  if (!session) return Response.json({ error: 'No autenticado' }, { status: 401 })
  if (!puedeEditar(role)) return Response.json({ error: 'Solo Administrador o Gerencia' }, { status: 403 })

  const id = new URL(req.url).searchParams.get('id')?.trim()
  if (!id) return Response.json({ error: 'Falta id' }, { status: 400 })

  try {
    const n = await quitarFilas(CAB, id)
    if (n === 0) return Response.json({ error: 'No existe' }, { status: 404 })
    await quitarFilas(DET, id)
    return Response.json({ ok: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return Response.json({ error: msg }, { status: 500 })
  }
}
