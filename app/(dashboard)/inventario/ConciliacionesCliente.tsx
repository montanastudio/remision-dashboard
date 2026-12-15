'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import * as XLSX from 'xlsx'
import Card from '@/components/Card'
import { fmt, fmtN } from '@/lib/format'
import {
  type EstadoConciliacion, type ProductoConsig, type DetalleConciliacion,
} from '@/lib/consignacion'

interface Props {
  dp: string
  cliente: string
  estado: EstadoConciliacion
  productos: Record<string, ProductoConsig>
  puedeEditar: boolean
  /** Fecha (YYYY-MM-DD) del último dato del kardex, para sugerirla en el formulario */
  fechaSugerida: string
}

const th = 'px-[10px] py-[8px] text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] border-b border-[var(--border)] whitespace-nowrap'
const td = 'px-[10px] py-[7px] border-b border-[var(--border)] whitespace-nowrap'
const input = 'text-[12px] px-2.5 py-[6px] rounded-[7px] border border-[var(--border)] bg-[var(--card)] text-[var(--text)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-blue)]'

const fechaCorta = (iso: string) => iso.split('-').reverse().join('/')

/** Normaliza para comparar encabezados y referencias: sin tildes, mayúsculas, sin espacios. */
const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, '')

function pickCol(headers: string[], ...candidatos: string[]): number {
  const h = headers.map(norm)
  for (const c of candidatos) {
    const i = h.findIndex(x => x === norm(c) || x.includes(norm(c)))
    if (i >= 0) return i
  }
  return -1
}

export default function ConciliacionesCliente({ dp, cliente, estado, productos, puedeEditar, fechaSugerida }: Props) {
  const router = useRouter()
  const [abierto, setAbierto] = useState(false)
  const [fecha, setFecha] = useState(fechaSugerida)
  const [unidades, setUnidades] = useState('')
  const [valor, setValor] = useState('')
  const [obs, setObs] = useState('')
  const [detalle, setDetalle] = useState<DetalleConciliacion[]>([])
  const [sinMatch, setSinMatch] = useState<string[]>([])
  const [archivo, setArchivo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  // Referencia (normalizada) → código, para cruzar el Excel del cliente
  const refACodigo = useMemo(() => {
    const m = new Map<string, string>()
    for (const [cod, p] of Object.entries(productos)) {
      if (p.referencia) m.set(norm(p.referencia), cod)
      m.set(norm(cod), cod)
    }
    return m
  }, [productos])

  const leerExcel = async (file: File) => {
    setError(''); setArchivo(file.name)
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
      const filas = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
      // Primera fila que tenga una columna de cantidad = encabezado
      const iHead = filas.findIndex(f => pickCol(f.map(String), 'unidades', 'cantidad', 'saldo', 'pares', 'existencia') >= 0)
      if (iHead < 0) { setError('No encontré una columna de Unidades / Cantidad / Saldo en el archivo.'); return }
      const headers = filas[iHead].map(String)
      const cCod = pickCol(headers, 'código', 'codigo', 'cod')
      const cRef = pickCol(headers, 'referencia', 'ref')
      const cQty = pickCol(headers, 'unidades', 'cantidad', 'saldo', 'pares', 'existencia')
      const det: DetalleConciliacion[] = []
      const faltan: string[] = []
      for (const f of filas.slice(iHead + 1)) {
        const qty = Number(String(f[cQty] ?? '').replace(/[^0-9.-]/g, '')) || 0
        const codTxt = cCod >= 0 ? String(f[cCod] ?? '').trim() : ''
        const refTxt = cRef >= 0 ? String(f[cRef] ?? '').trim() : ''
        if (!codTxt && !refTxt) continue
        if (qty === 0) continue
        const cod = refACodigo.get(norm(codTxt)) ?? refACodigo.get(norm(refTxt)) ?? ''
        if (!cod) faltan.push(refTxt || codTxt)
        det.push({ cod, referencia: cod ? (productos[cod]?.referencia || refTxt) : (refTxt || codTxt), unidades: qty })
      }
      if (det.length === 0) { setError('El archivo no tiene filas con referencia y cantidad.'); return }
      setDetalle(det)
      setSinMatch(faltan)
      setUnidades(String(det.reduce((s, d) => s + d.unidades, 0)))
    } catch (e) {
      setError(`No pude leer el archivo: ${e instanceof Error ? e.message : e}`)
    }
  }

  const limpiar = () => {
    setUnidades(''); setValor(''); setObs(''); setDetalle([]); setSinMatch([]); setArchivo(''); setError('')
  }

  const guardar = async () => {
    setError('')
    if (!fecha) { setError('Falta la fecha.'); return }
    if (detalle.length === 0 && unidades.trim() === '') { setError('Escribe las unidades o carga el archivo.'); return }
    setGuardando(true)
    try {
      const res = await fetch('/api/consignacion/conciliaciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fecha, dp, unidades: Number(unidades), valor: Number(valor) || 0, obs, detalle }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'Error al guardar')
      limpiar(); setAbierto(false)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setGuardando(false)
    }
  }

  const borrar = async (id: string, f: string) => {
    if (!window.confirm(`¿Borrar la conciliación del ${fechaCorta(f)}?`)) return
    const res = await fetch(`/api/consignacion/conciliaciones?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (res.ok) router.refresh()
    else setError((await res.json()).error ?? 'No se pudo borrar')
  }

  const { historial, ultima, stockEstimado, netoPosterior, diasDesdeUltima } = estado
  const colorDias = diasDesdeUltima === null ? 'var(--text-muted)' : diasDesdeUltima > 60 ? '#ef4444' : diasDesdeUltima > 30 ? '#f59e0b' : '#22c55e'

  return (
    <Card
      title={`Conciliaciones — ${cliente}`}
      subtitle={ultima ? `última el ${fechaCorta(ultima.fecha)}` : 'sin conciliaciones registradas'}
      className="mb-4"
      action={puedeEditar && (
        <button onClick={() => setAbierto(a => !a)}
          className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium bg-[var(--brand-blue)] text-white">
          {abierto ? 'Cancelar' : '+ Registrar conciliación'}
        </button>
      )}
    >
      {/* Resumen */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div className="rounded-[8px] border border-[var(--border)] px-3 py-2.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">Última conciliación</div>
          <div className="text-[15px] font-bold text-[var(--text)] num">{ultima ? fechaCorta(ultima.fecha) : '—'}</div>
          {diasDesdeUltima !== null && (
            <div className="text-[10.5px] font-semibold" style={{ color: colorDias }}>hace {diasDesdeUltima} días</div>
          )}
        </div>
        <div className="rounded-[8px] border border-[var(--border)] px-3 py-2.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">Unidades conciliadas</div>
          <div className="text-[15px] font-bold text-[var(--text)] num">{ultima ? fmtN(ultima.unidades) : '—'}</div>
          {ultima && ultima.valor > 0 && <div className="text-[10.5px] text-[var(--text-muted)] num">{fmt(ultima.valor)}</div>}
        </div>
        <div className="rounded-[8px] border border-[var(--border)] px-3 py-2.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">Movimiento desde entonces</div>
          <div className={`text-[15px] font-bold num ${netoPosterior < 0 ? 'text-[#ef4444]' : 'text-[var(--text)]'}`}>
            {ultima ? `${netoPosterior > 0 ? '+' : ''}${fmtN(netoPosterior)}` : '—'}
          </div>
          <div className="text-[10.5px] text-[var(--text-muted)]">según kardex</div>
        </div>
        <div className="rounded-[8px] border-2 border-[var(--brand-blue)] px-3 py-2.5">
          <div className="text-[10.5px] text-[var(--text-muted)]">Stock estimado hoy</div>
          <div className="text-[18px] font-bold text-[var(--brand-blue)] num">{stockEstimado !== null ? `${fmtN(stockEstimado)} und` : '—'}</div>
          <div className="text-[10.5px] text-[var(--text-muted)]">conciliado + movimientos</div>
        </div>
      </div>

      {/* Formulario */}
      {abierto && puedeEditar && (
        <div className="rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-3 mb-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mb-2">
            <label className="text-[11px] text-[var(--text-sub)]">Fecha de corte
              <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} className={`${input} w-full mt-1`} />
            </label>
            <label className="text-[11px] text-[var(--text-sub)]">Unidades (pares)
              <input type="number" value={unidades} onChange={e => setUnidades(e.target.value)} disabled={detalle.length > 0}
                placeholder="Total conciliado" className={`${input} w-full mt-1 disabled:opacity-60`} />
            </label>
            <label className="text-[11px] text-[var(--text-sub)]">Valor ($) <span className="text-[var(--text-muted)]">opcional</span>
              <input type="number" value={valor} onChange={e => setValor(e.target.value)} className={`${input} w-full mt-1`} />
            </label>
            <label className="text-[11px] text-[var(--text-sub)]">Detalle por referencia <span className="text-[var(--text-muted)]">opcional</span>
              <input type="file" accept=".xlsx,.xls,.csv"
                onChange={e => { const f = e.target.files?.[0]; if (f) leerExcel(f) }}
                className="block w-full mt-1 text-[11px] text-[var(--text-sub)] file:mr-2 file:px-2 file:py-1 file:rounded-[6px] file:border file:border-[var(--border)] file:bg-[var(--card)] file:text-[11px] file:text-[var(--text)]" />
            </label>
          </div>
          <input type="text" value={obs} onChange={e => setObs(e.target.value)} placeholder="Observación (quién concilió, acta, novedades…)"
            className={`${input} w-full mb-2`} />
          {archivo && detalle.length > 0 && (
            <div className="text-[11px] text-[var(--text-sub)] mb-2">
              <b>{archivo}</b>: {fmtN(detalle.length)} referencias · {fmtN(detalle.reduce((s, d) => s + d.unidades, 0))} und.
              {sinMatch.length > 0 && (
                <span className="text-[#f59e0b]"> {sinMatch.length} no se encontraron en el kardex y se guardan solo con su referencia: {sinMatch.slice(0, 6).join(', ')}{sinMatch.length > 6 ? '…' : ''}</span>
              )}
              <button onClick={() => { setDetalle([]); setSinMatch([]); setArchivo('') }} className="ml-2 underline text-[var(--text-muted)]">quitar archivo</button>
            </div>
          )}
          <div className="text-[10.5px] text-[var(--text-muted)] mb-2">
            El archivo debe tener una columna de <i>Referencia</i> o <i>Código</i> y otra de <i>Unidades</i>, <i>Cantidad</i> o <i>Saldo</i>.
            Los movimientos del mismo día de corte se consideran incluidos en el conteo.
          </div>
          <div className="flex items-center gap-2">
            <button onClick={guardar} disabled={guardando}
              className="px-3 py-1.5 rounded-[7px] text-[12px] font-medium bg-[var(--brand-blue)] text-white disabled:opacity-60">
              {guardando ? 'Guardando…' : 'Guardar conciliación'}
            </button>
          </div>
        </div>
      )}
      {error && <div className="text-[11.5px] text-[#ef4444] mb-3">{error}</div>}

      {/* Historial */}
      {historial.length > 0 ? (
        <div className="table-scroll">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr>
                <th className={`${th} text-left`}>Fecha</th>
                <th className={`${th} text-right`}>Conciliado</th>
                <th className={`${th} text-right`}>Mov. desde anterior</th>
                <th className={`${th} text-right`}>Esperado</th>
                <th className={`${th} text-right`}>Diferencia</th>
                <th className={`${th} text-right`}>Refs</th>
                <th className={`${th} text-left`}>Observación</th>
                <th className={`${th} text-left`}>Registró</th>
                {puedeEditar && <th className={th} />}
              </tr>
            </thead>
            <tbody>
              {[...historial].reverse().map(c => (
                <tr key={c.id} className="hover:bg-[var(--nav-hover)]">
                  <td className={`${td} num font-medium text-[var(--text)]`}>{fechaCorta(c.fecha)}</td>
                  <td className={`${td} text-right num font-semibold`}>{fmtN(c.unidades)}</td>
                  <td className={`${td} text-right num text-[var(--text-muted)]`}>{c.netoDesdeAnterior === null ? '—' : fmtN(c.netoDesdeAnterior)}</td>
                  <td className={`${td} text-right num text-[var(--text-muted)]`}>{c.esperado === null ? '—' : fmtN(c.esperado)}</td>
                  <td className={`${td} text-right num font-semibold ${c.diferencia === null ? 'text-[var(--text-muted)]' : c.diferencia < 0 ? 'text-[#ef4444]' : c.diferencia > 0 ? 'text-[#f59e0b]' : 'text-[#22c55e]'}`}>
                    {c.diferencia === null ? 'base' : c.diferencia === 0 ? 'cuadra' : `${c.diferencia > 0 ? '+' : ''}${fmtN(c.diferencia)}`}
                  </td>
                  <td className={`${td} text-right num text-[var(--text-muted)]`}>{c.detalle.length || '—'}</td>
                  <td className={`${td} text-[var(--text-sub)] max-w-[260px] truncate`} title={c.obs}>{c.obs}</td>
                  <td className={`${td} text-[var(--text-muted)]`}>{c.usuario}</td>
                  {puedeEditar && (
                    <td className={`${td} text-right`}>
                      <button onClick={() => borrar(c.id, c.fecha)} className="text-[11px] text-[var(--text-muted)] hover:text-[#ef4444]">Borrar</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-[10.5px] text-[var(--text-muted)] mt-2">
            <b>Esperado</b> = conciliación anterior + movimientos del kardex entre ambas fechas.
            Diferencia negativa = faltan pares frente a lo que dice el sistema; positiva = sobran.
          </div>
        </div>
      ) : (
        <div className="text-[12px] text-[var(--text-muted)] py-2">
          Aún no hay conciliaciones para {cliente}.{puedeEditar ? ' Registra la primera para tener su stock estimado.' : ''}
        </div>
      )}
    </Card>
  )
}
