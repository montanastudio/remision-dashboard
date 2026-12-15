'use client'

import { useMemo, useState } from 'react'
import Card from '@/components/Card'
import MetricCard from '@/components/MetricCard'
import { fmt, fmtN } from '@/lib/format'
import { exportToExcel } from '@/lib/exportExcel'
import ConciliacionesCliente from './ConciliacionesCliente'
import {
  CLIENTES_CONSIGNACION, DP_OTROS, CATEGORIA_LABEL, clienteDeDP,
  totalesVacios, sumar, keyAFecha, evaluarConciliaciones, stockPorReferencia,
  type DatosConsignacion, type TotalesConsig, type CategoriaMov,
  type Conciliacion, type EstadoConciliacion,
} from '@/lib/consignacion'

type Preset = 'mes' | '3m' | 'año' | 'todo' | 'rango'

const PALETTE = ['#3b82f6', '#f59e0b', '#a855f7', '#22c55e', '#ef4444', '#06b6d4', '#ec4899', '#84cc16', '#94a3b8']
const ORDEN_DP = [...Object.keys(CLIENTES_CONSIGNACION), DP_OTROS]
const colorDe = (dp: string) => PALETTE[ORDEN_DP.indexOf(dp) % PALETTE.length]

const CAT_COLOR: Record<CategoriaMov, string> = {
  despacho: '#3b82f6', venta: '#22c55e', devVenta: '#f59e0b', retiro: '#a855f7', ajuste: '#94a3b8',
}

function isoAKey(iso: string): number {
  const n = parseInt(iso.replace(/-/g, ''), 10)
  return isNaN(n) ? 0 : n
}
function keyAIso(k: number): string {
  const s = String(k)
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
}
function restarMeses(k: number, meses: number): number {
  const y = Math.floor(k / 10000), m = Math.floor(k / 100) % 100
  const total = y * 12 + (m - 1) - meses
  return Math.floor(total / 12) * 10000 + ((total % 12) + 1) * 100 + 1
}

const th = 'px-[10px] py-[8px] text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] border-b border-[var(--border)] whitespace-nowrap'
const td = 'px-[10px] py-[7px] border-b border-[var(--border)] whitespace-nowrap'

interface Props {
  datos: DatosConsignacion
  conciliaciones: Conciliacion[]
  puedeEditar: boolean
}

export default function InventarioConsignacion({ datos, conciliaciones, puedeEditar }: Props) {
  const { movs, productos } = datos
  const maxK = movs[0]?.k ?? 0
  const minK = movs.length ? movs[movs.length - 1].k : 0

  const [preset, setPreset] = useState<Preset>('año')
  const [desde, setDesde] = useState(minK ? keyAIso(minK) : '')
  const [hasta, setHasta] = useState(maxK ? keyAIso(maxK) : '')
  const [sel, setSel] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [verMovs, setVerMovs] = useState(false)

  const periodo = useMemo(() => {
    if (!maxK) return { d: 0, h: Infinity }
    switch (preset) {
      case 'mes':  return { d: Math.floor(maxK / 100) * 100 + 1, h: maxK }
      case '3m':   return { d: restarMeses(maxK, 2), h: maxK }
      case 'año':  return { d: Math.floor(maxK / 10000) * 10000 + 101, h: maxK }
      case 'todo': return { d: 0, h: Infinity }
      case 'rango': return { d: isoAKey(desde) || 0, h: isoAKey(hasta) || Infinity }
    }
  }, [preset, desde, hasta, maxK])

  // Totales por cliente: en el período y acumulado desde el inicio del kardex
  const { porCliente, acumPorCliente, totalPeriodo } = useMemo(() => {
    const porCliente: Record<string, TotalesConsig> = {}
    const acumPorCliente: Record<string, TotalesConsig> = {}
    const totalPeriodo = totalesVacios()
    for (const dp of ORDEN_DP) { porCliente[dp] = totalesVacios(); acumPorCliente[dp] = totalesVacios() }
    for (const m of movs) {
      sumar(acumPorCliente[m.dp], m)
      if (m.k >= periodo.d && m.k <= periodo.h) { sumar(porCliente[m.dp], m); sumar(totalPeriodo, m) }
    }
    return { porCliente, acumPorCliente, totalPeriodo }
  }, [movs, periodo])

  // Estado de conciliación por cliente (no depende del período)
  const estados = useMemo(() => {
    const out: Record<string, EstadoConciliacion> = {}
    for (const dp of Object.keys(CLIENTES_CONSIGNACION)) {
      out[dp] = evaluarConciliaciones(
        conciliaciones.filter(c => c.dp === dp),
        movs.filter(m => m.dp === dp),
        maxK
      )
    }
    return out
  }, [conciliaciones, movs, maxK])

  // Stock estimado por referencia: solo si la última conciliación trae detalle
  const stockRef = useMemo(() => {
    const ult = sel ? estados[sel]?.ultima : null
    if (!sel || !ult || ult.detalle.length === 0) return null
    return stockPorReferencia(ult, movs.filter(m => m.dp === sel))
  }, [sel, estados, movs])

  const clientesConciliados = Object.values(estados).filter(e => e.ultima)
  const stockEstimadoTotal = clientesConciliados.reduce((s, e) => s + (e.stockEstimado ?? 0), 0)

  const filas = ORDEN_DP
    .map(dp => ({ dp, nombre: clienteDeDP(dp), t: porCliente[dp], acum: acumPorCliente[dp] }))
    .filter(f => f.acum.movimientos > 0)
    .sort((a, b) => b.t.valorVenta - a.t.valorVenta || b.t.movimientos - a.t.movimientos)

  // Detalle del cliente seleccionado, por referencia
  const detalle = useMemo(() => {
    if (!sel) return []
    const map = new Map<string, { cod: string; t: TotalesConsig; acum: TotalesConsig }>()
    for (const m of movs) {
      if (m.dp !== sel) continue
      let e = map.get(m.cod)
      if (!e) { e = { cod: m.cod, t: totalesVacios(), acum: totalesVacios() }; map.set(m.cod, e) }
      sumar(e.acum, m)
      if (m.k >= periodo.d && m.k <= periodo.h) sumar(e.t, m)
    }
    // Referencias conciliadas que no tuvieron movimiento también cuentan
    stockRef?.forEach((_, cod) => {
      if (!map.has(cod)) map.set(cod, { cod, t: totalesVacios(), acum: totalesVacios() })
    })
    const qq = q.trim().toLowerCase()
    return Array.from(map.values())
      .filter(e => e.t.movimientos > 0 || (stockRef?.get(e.cod) ?? 0) !== 0)
      .filter(e => {
        if (!qq) return true
        const p = productos[e.cod]
        return `${e.cod} ${p?.referencia ?? ''} ${p?.producto ?? ''}`.toLowerCase().includes(qq)
      })
      .sort((a, b) => b.t.venta - a.t.venta || b.t.despacho - a.t.despacho)
  }, [sel, movs, periodo, q, productos, stockRef])

  const movsCliente = useMemo(
    () => (sel ? movs.filter(m => m.dp === sel && m.k >= periodo.d && m.k <= periodo.h) : []),
    [sel, movs, periodo]
  )

  const exportar = () => {
    if (!sel) return
    exportToExcel(
      detalle.map(e => {
        const p = productos[e.cod]
        return {
          'Código': e.cod,
          'Referencia': p?.referencia ?? '',
          'Producto': p?.producto ?? '',
          'Despachado': e.t.despacho,
          'Vendido': e.t.venta,
          'Valor vendido ($)': Math.round(e.t.valorVenta),
          'Dev. de venta': e.t.devVenta,
          'Retiros a bodega': e.t.retiro,
          'Ajustes': e.t.ajuste,
          'Neto período': e.t.neto,
          'Neto desde inicio kardex': e.acum.neto,
          ...(stockRef ? { 'Stock estimado': stockRef.get(e.cod) ?? 0 } : {}),
        }
      }),
      `consignacion-${clienteDeDP(sel).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
      'Consignación'
    )
  }

  const labelPeriodo = periodo.d === 0 && periodo.h === Infinity
    ? `todo el kardex (${keyAFecha(minK)} — ${keyAFecha(maxK)})`
    : `${keyAFecha(Math.max(periodo.d, minK))} — ${keyAFecha(Math.min(periodo.h, maxK))}`

  if (movs.length === 0) {
    return (
      <div className="rounded-card border border-[var(--border)] bg-[var(--card)] shadow-card px-5 py-8 text-center text-[12px] text-[var(--text-muted)]">
        No se encontraron movimientos de la bodega de consignación (C2) en el kardex.
      </div>
    )
  }

  const nombreSel = sel ? clienteDeDP(sel) : ''

  return (
    <div>
      {/* Selector de período */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex gap-1 p-1 rounded-[10px] bg-[var(--bg)] border border-[var(--border)]">
          {([['mes', 'Último mes'], ['3m', '3 meses'], ['año', 'Este año'], ['todo', 'Todo'], ['rango', 'Rango']] as [Preset, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setPreset(k)}
              className={`px-3 py-1 rounded-[7px] text-[12px] font-medium transition-colors ${
                preset === k ? 'bg-[var(--card)] text-[var(--text)] shadow-sm border border-[var(--border)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}>{l}</button>
          ))}
        </div>
        {preset === 'rango' && (
          <div className="flex items-center gap-1.5">
            <input type="date" value={desde} onChange={e => setDesde(e.target.value)}
              className="text-[12px] px-2.5 py-[5px] rounded-[7px] border border-[var(--border)] bg-[var(--card)] text-[var(--text)]" />
            <span className="text-[11px] text-[var(--text-muted)]">a</span>
            <input type="date" value={hasta} onChange={e => setHasta(e.target.value)}
              className="text-[12px] px-2.5 py-[5px] rounded-[7px] border border-[var(--border)] bg-[var(--card)] text-[var(--text)]" />
          </div>
        )}
        <span className="text-[11px] text-[var(--text-muted)]">{labelPeriodo}</span>
      </div>

      {/* KPIs del período */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <MetricCard label="Stock total en consignación" value={`${fmtN(datos.stockTotal)} und`}
          sub={`${fmt(datos.valorStockTotal)} a costo · todos los clientes`} />
        <MetricCard label="Despachado a clientes" value={`${fmtN(totalPeriodo.despacho)} und`}
          sub="en el período" />
        <MetricCard label="Vendido por los clientes" value={fmt(totalPeriodo.valorVenta)} variant="good"
          sub={`${fmtN(totalPeriodo.venta)} und facturadas`} />
        <MetricCard label="Devuelto / retirado" value={`${fmtN(totalPeriodo.devVenta + totalPeriodo.retiro)} und`}
          sub={`${fmtN(totalPeriodo.devVenta)} dev. de venta · ${fmtN(totalPeriodo.retiro)} retiros`} />
      </div>

      {/* Aviso: el stock por cliente sale de las conciliaciones */}
      <div className="rounded-[10px] border border-[#f59e0b55] bg-[#f59e0b14] px-4 py-3 mb-4 text-[11.5px] leading-relaxed text-[var(--text-sub)]">
        <b className="text-[var(--text)]">El stock de cada cliente sale de sus conciliaciones.</b>{' '}
        El ERP no reparte por cliente el saldo inicial del kardex ({fmtN(datos.saldoInicial)} und al {datos.fechaSaldoInicial || '01/01/2025'}).
        Por eso, el <i>Stock estimado</i> de un cliente es su última conciliación más los movimientos del kardex desde esa fecha.
        {clientesConciliados.length > 0 ? (
          <> Hay {clientesConciliados.length} de {Object.keys(CLIENTES_CONSIGNACION).length} clientes conciliados,
          con <b className="num">{fmtN(stockEstimadoTotal)} und</b> estimadas de las {fmtN(datos.stockTotal)} que hay en la bodega.</>
        ) : (
          <> Todavía no hay conciliaciones registradas: selecciona un cliente para cargar la primera.</>
        )}
      </div>

      {/* Tabla por cliente */}
      <Card title="Consignación por cliente" subtitle="clic en un cliente para ver sus referencias" className="mb-4">
        <div className="table-scroll">
          <table className="w-full border-collapse text-[12px]">
            <thead className="sticky top-0 bg-[var(--card)] z-10">
              <tr>
                <th className={`${th} text-left`}>Cliente</th>
                <th className={`${th} text-right`}>Despachado</th>
                <th className={`${th} text-right`}>Vendido</th>
                <th className={`${th} text-right`}>Valor vendido</th>
                <th className={`${th} text-right`}>Dev. venta</th>
                <th className={`${th} text-right`}>Retiros</th>
                <th className={`${th} text-right`}>Ajustes</th>
                <th className={`${th} text-right`}>Neto período</th>
                <th className={`${th} text-right`}>Últ. conciliación</th>
                <th className={`${th} text-right`}>Stock estimado</th>
              </tr>
            </thead>
            <tbody>
              {filas.map(f => {
                const activo = sel === f.dp
                return (
                  <tr key={f.dp} onClick={() => { setSel(activo ? null : f.dp); setQ(''); setVerMovs(false) }}
                    className={`cursor-pointer transition-colors ${activo ? 'bg-[var(--bar-bg)]' : 'hover:bg-[var(--nav-hover)]'}`}>
                    <td className={`${td} font-semibold text-[var(--text)]`}>
                      <span className="inline-block w-2.5 h-2.5 rounded-full mr-2 align-middle" style={{ background: colorDe(f.dp) }} />
                      {f.nombre}
                      {f.dp !== DP_OTROS && <span className="ml-1.5 text-[10px] font-normal text-[var(--text-muted)]">{f.dp}</span>}
                    </td>
                    <td className={`${td} text-right num`}>{fmtN(f.t.despacho)}</td>
                    <td className={`${td} text-right num`}>{fmtN(f.t.venta)}</td>
                    <td className={`${td} text-right num font-semibold text-[var(--text)]`}>{fmt(f.t.valorVenta)}</td>
                    <td className={`${td} text-right num`}>{fmtN(f.t.devVenta)}</td>
                    <td className={`${td} text-right num`}>{fmtN(f.t.retiro)}</td>
                    <td className={`${td} text-right num text-[var(--text-muted)]`}>{fmtN(f.t.ajuste)}</td>
                    <td className={`${td} text-right num ${f.t.neto < 0 ? 'text-[#ef4444]' : 'text-[var(--text)]'}`}>{fmtN(f.t.neto)}</td>
                    <td className={`${td} text-right num`}>
                      {(() => {
                        const e = estados[f.dp]
                        if (!e?.ultima) return <span className="text-[var(--text-muted)]">{f.dp === DP_OTROS ? '' : 'sin conciliar'}</span>
                        const d = e.diasDesdeUltima ?? 0
                        const color = d > 60 ? '#ef4444' : d > 30 ? '#f59e0b' : '#22c55e'
                        return (
                          <span title={`hace ${d} días`}>
                            {e.ultima.fecha.split('-').reverse().join('/')}
                            <span className="ml-1 text-[10px] font-semibold" style={{ color }}>{d}d</span>
                          </span>
                        )
                      })()}
                    </td>
                    <td className={`${td} text-right num font-semibold text-[var(--brand-blue)]`}>
                      {estados[f.dp]?.stockEstimado != null ? fmtN(estados[f.dp].stockEstimado as number) : <span className="font-normal text-[var(--text-muted)]">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr className="font-semibold text-[var(--text)]">
                <td className={td}>Total</td>
                <td className={`${td} text-right num`}>{fmtN(totalPeriodo.despacho)}</td>
                <td className={`${td} text-right num`}>{fmtN(totalPeriodo.venta)}</td>
                <td className={`${td} text-right num`}>{fmt(totalPeriodo.valorVenta)}</td>
                <td className={`${td} text-right num`}>{fmtN(totalPeriodo.devVenta)}</td>
                <td className={`${td} text-right num`}>{fmtN(totalPeriodo.retiro)}</td>
                <td className={`${td} text-right num`}>{fmtN(totalPeriodo.ajuste)}</td>
                <td className={`${td} text-right num`}>{fmtN(totalPeriodo.neto)}</td>
                <td className={td} />
                <td className={`${td} text-right num text-[var(--brand-blue)]`}>{clientesConciliados.length ? fmtN(stockEstimadoTotal) : ''}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {/* Detalle del cliente */}
      {!sel ? (
        <div className="rounded-card border border-[var(--border)] bg-[var(--card)] shadow-card px-5 py-8 text-center">
          <div className="text-[12px] text-[var(--text-muted)]">👆 Selecciona un cliente para ver el detalle por referencia</div>
        </div>
      ) : (
        <>
        {sel !== DP_OTROS && estados[sel] && (
          <ConciliacionesCliente
            key={sel}
            dp={sel}
            cliente={nombreSel}
            estado={estados[sel]}
            productos={productos}
            puedeEditar={puedeEditar}
            fechaSugerida={maxK ? keyAIso(maxK) : ''}
          />
        )}
        <Card
          title={`${nombreSel} — por referencia`}
          subtitle={`${fmtN(detalle.length)} referencias con movimiento en el período`}
          action={
            <div className="flex gap-1.5">
              <button onClick={() => setVerMovs(v => !v)}
                className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">
                {verMovs ? 'Ver por referencia' : 'Ver movimientos'}
              </button>
              <button onClick={exportar}
                className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">
                Exportar Excel
              </button>
            </div>
          }
        >
          {!verMovs ? (
            <>
              <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar código, referencia o modelo…"
                className="w-full mb-3 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-blue)]" />
              <div className="table-scroll" style={{ maxHeight: 460 }}>
                <table className="w-full border-collapse text-[12px]">
                  <thead className="sticky top-0 bg-[var(--card)] z-10">
                    <tr>
                      <th className={`${th} text-left`}>Referencia</th>
                      <th className={`${th} text-left`}>Producto</th>
                      <th className={`${th} text-right`}>Despachado</th>
                      <th className={`${th} text-right`}>Vendido</th>
                      <th className={`${th} text-right`}>Valor vendido</th>
                      <th className={`${th} text-right`}>Dev. venta</th>
                      <th className={`${th} text-right`}>Retiros</th>
                      <th className={`${th} text-right`}>Ajustes</th>
                      <th className={`${th} text-right`}>Neto período</th>
                      {stockRef && <th className={`${th} text-right`}>Stock estimado</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {detalle.map(e => {
                      const p = productos[e.cod]
                      return (
                        <tr key={e.cod} className="hover:bg-[var(--nav-hover)]">
                          <td className={`${td} font-medium text-[var(--text)]`}>{p?.referencia || e.cod}</td>
                          <td className={`${td} text-[var(--text-sub)] max-w-[260px] truncate`} title={p?.producto}>{p?.producto}</td>
                          <td className={`${td} text-right num`}>{fmtN(e.t.despacho)}</td>
                          <td className={`${td} text-right num`}>{fmtN(e.t.venta)}</td>
                          <td className={`${td} text-right num`}>{fmt(e.t.valorVenta)}</td>
                          <td className={`${td} text-right num`}>{fmtN(e.t.devVenta)}</td>
                          <td className={`${td} text-right num`}>{fmtN(e.t.retiro)}</td>
                          <td className={`${td} text-right num text-[var(--text-muted)]`}>{fmtN(e.t.ajuste)}</td>
                          <td className={`${td} text-right num ${e.t.neto < 0 ? 'text-[#ef4444]' : 'text-[var(--text)]'}`}>{fmtN(e.t.neto)}</td>
                          {stockRef && (
                            <td className={`${td} text-right num font-semibold ${(stockRef.get(e.cod) ?? 0) < 0 ? 'text-[#ef4444]' : 'text-[var(--brand-blue)]'}`}>
                              {fmtN(stockRef.get(e.cod) ?? 0)}
                            </td>
                          )}
                        </tr>
                      )
                    })}
                    {detalle.length === 0 && (
                      <tr><td colSpan={stockRef ? 10 : 9} className="px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">Sin movimientos en el período</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="table-scroll" style={{ maxHeight: 460 }}>
              <table className="w-full border-collapse text-[12px]">
                <thead className="sticky top-0 bg-[var(--card)] z-10">
                  <tr>
                    <th className={`${th} text-left`}>Fecha</th>
                    <th className={`${th} text-left`}>Tipo</th>
                    <th className={`${th} text-left`}>Documento</th>
                    <th className={`${th} text-left`}>Referencia</th>
                    <th className={`${th} text-left`}>Detalle ERP</th>
                    <th className={`${th} text-right`}>Entra</th>
                    <th className={`${th} text-right`}>Sale</th>
                    <th className={`${th} text-right`}>Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {movsCliente.slice(0, 500).map((m, i) => (
                    <tr key={i} className="hover:bg-[var(--nav-hover)]">
                      <td className={`${td} num`}>{m.f}</td>
                      <td className={td}>
                        <span className="inline-block px-2 py-0.5 rounded-pill text-[10px] font-semibold"
                          style={{ background: `${CAT_COLOR[m.cat]}22`, color: CAT_COLOR[m.cat] }}>
                          {CATEGORIA_LABEL[m.cat]}
                        </span>
                        <span className="ml-1 text-[10px] text-[var(--text-muted)]">{m.tipo}</span>
                      </td>
                      <td className={`${td} num`}>{m.doc}</td>
                      <td className={td}>{productos[m.cod]?.referencia || m.cod}</td>
                      <td className={`${td} text-[var(--text-muted)]`}>{m.txt}</td>
                      <td className={`${td} text-right num`}>{m.ent ? fmtN(m.ent) : ''}</td>
                      <td className={`${td} text-right num`}>{m.sal ? fmtN(m.sal) : ''}</td>
                      <td className={`${td} text-right num`}>{m.valor ? fmt(m.valor) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {movsCliente.length > 500 && (
                <div className="text-[11px] text-[var(--text-muted)] mt-2">Mostrando los 500 más recientes de {fmtN(movsCliente.length)}.</div>
              )}
            </div>
          )}
        </Card>
        </>
      )}
    </div>
  )
}
