'use client'

import { Fragment, useMemo, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts'
import Card from '@/components/Card'
import MetricCard from '@/components/MetricCard'
import { fmt, fmtN } from '@/lib/format'
import { exportToExcel } from '@/lib/exportExcel'
import {
  ESTADO_DESPACHO_LABEL, variacion, diaBogota,
  type MovimientoEcommerce, type CanalMov,
} from '@/lib/ecommerce-canal'

const th = 'px-[10px] py-[8px] text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] border-b border-[var(--border)] whitespace-nowrap'
const td = 'px-[10px] py-[7px] border-b border-[var(--border)] whitespace-nowrap'

const VENTANAS = [7, 15, 30, 60]

function fmtCorto(n: number): string {
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + ' M'
  if (n >= 1e3) return '$' + Math.round(n / 1e3) + ' K'
  return '$' + Math.round(n)
}

function fmtVar(v: number | null): string {
  if (v == null) return ''
  return `${v >= 0 ? '▲' : '▼'} ${Math.abs(v * 100).toFixed(0)}%`
}

function fechaCorta(ymd: string): string {
  const [, m, d] = ymd.split('-')
  return `${d}/${m}`
}

function fechaLarga(ymd: string): string {
  return new Date(ymd + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' })
}

interface TipProps {
  active?: boolean
  label?: string
  payload?: { dataKey: string; value: number; payload: Record<string, number | string> }[]
  canales: CanalMov[]
}

function Tip({ active, label, payload, canales }: TipProps) {
  if (!active || !payload?.length || !label) return null
  const p = payload[0].payload
  return (
    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 shadow-card text-[11.5px] min-w-[180px]">
      <div className="font-semibold text-[var(--text)] mb-1 capitalize">{fechaLarga(label)}</div>
      {canales.filter(c => (p[c.canal] as number) > 0).map(c => (
        <div key={c.canal} className="flex items-center gap-2 text-[var(--text-sub)]">
          <span className="w-2 h-2 rounded-[2px]" style={{ background: c.color }} />
          <span className="flex-1">{c.label}</span>
          <span className="num text-[var(--text)]">{fmt(p[c.canal] as number)}</span>
        </div>
      ))}
      <div className="flex justify-between gap-2 mt-1 pt-1 border-t border-[var(--border)] text-[var(--text)]">
        <span>{fmtN(p.pedidos as number)} pedidos</span>
        <b className="num">{fmt(p.total as number)}</b>
      </div>
    </div>
  )
}

export default function EcommerceCanal({ datos, errorInventario }: { datos: MovimientoEcommerce; errorInventario?: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const [cargando, startTransition] = useTransition()
  const [abierto, setAbierto] = useState<string | null>(null)
  const [medioAbierto, setMedioAbierto] = useState<string | null>(null)
  const [verTodos, setVerTodos] = useState(false)
  const [q, setQ] = useState('')

  const { actual, anterior, canales, medios, serie, productos, pendientes, pendientesTotal, inventario, dias } = datos
  const colorDe = (canal: string) => canales.find(c => c.canal === canal)?.color ?? '#94a3b8'
  const labelDe = (canal: string) => canales.find(c => c.canal === canal)?.label ?? canal

  const irA = (params: Record<string, string>) => {
    const p = new URLSearchParams(params)
    startTransition(() => router.push(`${pathname}?${p.toString()}`))
  }

  const prods = useMemo(() => {
    const qq = q.trim().toLowerCase()
    const f = productos.filter(p => !qq || `${p.ref} ${p.producto}`.toLowerCase().includes(qq))
    return verTodos || qq ? f : f.slice(0, 15)
  }, [productos, q, verTodos])

  const diasConVenta = serie.filter(p => p.total > 0).length
  const mejorDia = serie.reduce<typeof serie[number] | null>((m, p) => (!m || p.total > m.total ? p : m), null)
  const minutos = Math.max(0, Math.round((Date.now() - datos.ts) / 60000))
  const pendientesViejos = pendientes.filter(p => p.dias >= 2).length

  const exportar = () => {
    const filas: Record<string, string | number>[] = []
    for (const p of productos) {
      const base = { 'Referencia': p.ref, 'Producto': p.producto, 'Canales': p.canales.map(labelDe).join(', ') }
      if (p.tallas.length === 0) filas.push({ ...base, 'Talla': '', 'Unidades': p.unidades, 'Ventas ($)': Math.round(p.ventas), 'Disponible Shopify (ref)': p.disponible ?? '' })
      p.tallas.forEach(t => filas.push({ ...base, 'Talla': t.talla, 'Unidades': t.unidades, 'Ventas ($)': '', 'Disponible Shopify (ref)': p.disponible ?? '' }))
    }
    exportToExcel(filas, `ecommerce-ventas-${datos.desde}-a-${datos.hasta}`, 'Ventas ecommerce')
  }

  return (
    <div>
      {/* Barra superior */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-[11px] text-[var(--text-muted)]">Últimos</span>
        <div className="flex gap-1 p-1 rounded-[10px] bg-[var(--bg)] border border-[var(--border)]">
          {VENTANAS.map(d => (
            <button key={d} onClick={() => irA({ dias: String(d) })}
              className={`px-3 py-1 rounded-[7px] text-[12px] font-medium transition-colors ${
                dias === d ? 'bg-[var(--card)] text-[var(--text)] shadow-sm border border-[var(--border)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}>{d} días</button>
          ))}
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">{fechaCorta(datos.desde)} – {fechaCorta(datos.hasta)}</span>
        <span className="ml-auto text-[11px] text-[var(--text-muted)]">
          Shopify leído {minutos === 0 ? 'hace un momento' : `hace ${minutos} min`}
        </span>
        <button onClick={() => irA({ dias: String(dias), sfresh: String(Date.now()) })} disabled={cargando}
          className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)] disabled:opacity-60">
          {cargando ? 'Actualizando…' : '↻ Actualizar'}
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <MetricCard label={`Ventas · ${dias} días`} value={fmt(actual.ventas)} variant="good"
          sub={anterior ? `${fmtVar(variacion(actual.ventas, anterior.ventas)) || 'sin base'} vs ${dias} días anteriores (${fmtCorto(anterior.ventas)})` : 'productos después de descuentos, sin envío'} />
        <MetricCard label="Pedidos" value={fmtN(actual.pedidos)}
          sub={anterior ? `${fmtVar(variacion(actual.pedidos, anterior.pedidos)) || 'sin base'} · antes ${fmtN(anterior.pedidos)}` : `${diasConVenta} días con venta`} />
        <MetricCard label="Unidades" value={fmtN(actual.unidades)}
          sub={`${actual.pedidos > 0 ? (actual.unidades / actual.pedidos).toFixed(1) : '0'} und por pedido`} />
        <MetricCard label="Ticket promedio" value={fmt(actual.ticket)}
          sub={anterior && anterior.ticket > 0 ? `${fmtVar(variacion(actual.ticket, anterior.ticket))} · antes ${fmt(anterior.ticket)}` : 'valor por pedido'} />
        <MetricCard label="Por despachar" value={`${fmtN(pendientesTotal.pedidos)} pedidos`}
          variant={pendientesViejos > 0 ? 'alert' : pendientesTotal.pedidos > 0 ? 'warn' : 'good'}
          sub={pendientesTotal.pedidos > 0
            ? `${fmtN(pendientesTotal.unidades)} und · ${pendientesViejos} con 2+ días`
            : 'todo despachado'} />
      </div>

      {/* Ventas por día */}
      <Card title="Ventas por día" subtitle={mejorDia && mejorDia.total > 0 ? `mejor día: ${fechaLarga(mejorDia.fecha)} con ${fmt(mejorDia.total)}` : 'sin ventas en el período'} className="mb-4">
        {canales.length > 1 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2 text-[11px] text-[var(--text-sub)]">
            {canales.map(c => (
              <span key={c.canal} className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: c.color }} />{c.label}
              </span>
            ))}
          </div>
        )}
        <div className="h-[240px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={serie} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap={dias > 30 ? 1 : 3}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="fecha" tickFormatter={fechaCorta} tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
                axisLine={false} tickLine={false} minTickGap={14} />
              <YAxis tickFormatter={fmtCorto} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={52} />
              <Tooltip content={<Tip canales={canales} />} cursor={{ fill: 'var(--bar-bg)' }} />
              {canales.map((c, i) => (
                <Bar key={c.canal} dataKey={c.canal} stackId="v" fill={c.color} stroke="var(--card)" strokeWidth={1}
                  radius={i === canales.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid lg:grid-cols-2 gap-4 mb-4">
        {/* Canales */}
        <Card title="Canales" subtitle="mismo inventario de Shopify">
          {canales.length === 0 ? (
            <div className="text-[12px] text-[var(--text-muted)]">Sin ventas en el período.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr>
                    <th className={`${th} text-left`}>Canal</th>
                    <th className={`${th} text-right`}>Pedidos</th>
                    <th className={`${th} text-right`}>Und</th>
                    <th className={`${th} text-right`}>Ticket</th>
                    <th className={`${th} text-right`}>Ventas</th>
                    {anterior && <th className={`${th} text-right`}>vs ant.</th>}
                  </tr>
                </thead>
                <tbody>
                  {canales.map(c => {
                    const v = variacion(c.ventas, c.ventasPrev)
                    return (
                      <tr key={c.canal}>
                        <td className={td}>
                          <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-[3px] flex-shrink-0" style={{ background: c.color }} />
                            <span className="font-semibold text-[var(--text)]">{c.label}</span>
                          </div>
                          <div className="mt-1 ml-[18px] h-[4px] w-[120px] bg-[var(--bar-bg)] rounded-full overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${c.pct * 100}%`, background: c.color }} />
                          </div>
                        </td>
                        <td className={`${td} text-right num`}>{fmtN(c.pedidos)}</td>
                        <td className={`${td} text-right num`}>{fmtN(c.unidades)}</td>
                        <td className={`${td} text-right num`}>{fmt(c.ticket)}</td>
                        <td className={`${td} text-right num font-semibold text-[var(--text)]`}>
                          {fmt(c.ventas)}
                          <div className="text-[10px] font-normal text-[var(--text-muted)]">{(c.pct * 100).toFixed(0)}%</div>
                        </td>
                        {anterior && (
                          <td className={`${td} text-right num text-[11px]`}>
                            {v == null
                              ? <span className="text-[var(--text-muted)]">nuevo</span>
                              : <span style={{ color: v >= 0 ? '#16a34a' : '#dc2626' }}>{fmtVar(v)}</span>}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Pedidos por despachar */}
        <Card title="Pedidos por despachar" subtitle="estado actual en Shopify · últimos 60 días">
          {pendientes.length === 0 ? (
            <div className="text-[12px] text-[var(--text-muted)]">No hay pedidos pendientes de despacho. ✓</div>
          ) : (
            <div className="overflow-auto max-h-[300px]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-[var(--card)]">
                  <tr>
                    <th className={`${th} text-left`}>Pedido</th>
                    <th className={`${th} text-left`}>Canal</th>
                    <th className={`${th} text-left`}>Estado</th>
                    <th className={`${th} text-right`}>Und</th>
                    <th className={`${th} text-right`}>Valor</th>
                    <th className={`${th} text-right`}>Días</th>
                  </tr>
                </thead>
                <tbody>
                  {pendientes.map(p => (
                    <tr key={p.pedido}>
                      <td className={`${td} font-semibold text-[var(--text)]`}>{p.pedido}</td>
                      <td className={td}>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-[2px]" style={{ background: colorDe(p.canal) }} />{labelDe(p.canal)}
                        </span>
                      </td>
                      <td className={`${td} text-[var(--text-sub)]`}>{ESTADO_DESPACHO_LABEL[p.estado] ?? p.estado}</td>
                      <td className={`${td} text-right num`}>{fmtN(p.unidades)}</td>
                      <td className={`${td} text-right num`}>{fmt(p.valor)}</td>
                      <td className={`${td} text-right num font-semibold`} style={{ color: p.dias >= 3 ? '#dc2626' : p.dias >= 2 ? '#d97706' : 'var(--text-sub)' }}>
                        {p.dias === 0 ? 'hoy' : p.dias}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Medios de pago */}
      <Card title="Medios de pago" subtitle="pasarela con la que se cobró cada pedido · clic en un medio para ver sus pedidos" className="mb-4">
        {medios.length === 0 ? (
          <div className="text-[12px] text-[var(--text-muted)]">Sin ventas en el período.</div>
        ) : (
          <>
            <div className="flex h-[12px] rounded-[4px] overflow-hidden gap-[2px] mb-2" role="img"
              aria-label={medios.filter(m => m.ventas > 0).map(m => `${m.label} ${(m.pct * 100).toFixed(0)}%`).join(', ')}>
              {medios.filter(m => m.ventas > 0).map(m => (
                <div key={m.medio} title={`${m.label}: ${fmt(m.ventas)} (${(m.pct * 100).toFixed(0)}%)`}
                  style={{ width: `${m.pct * 100}%`, background: m.color }} />
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr>
                    <th className={`${th} text-left`}>Medio de pago</th>
                    <th className={`${th} text-left`}>Canales</th>
                    <th className={`${th} text-right`}>Pedidos</th>
                    <th className={`${th} text-right`}>Ticket</th>
                    <th className={`${th} text-right`}>Ventas</th>
                    <th className={`${th} text-right`} title="Pedidos del período en los que esta pasarela falló o dio error antes de pagarse por otro medio">Intentos fallidos</th>
                  </tr>
                </thead>
                <tbody>
                  {medios.map(m => {
                    const open = medioAbierto === m.medio
                    return (
                    <Fragment key={m.medio}>
                    <tr onClick={() => setMedioAbierto(open ? null : m.medio)} className="cursor-pointer hover:bg-[var(--nav-hover)]">
                      <td className={td}>
                        <span className="inline-flex items-center gap-2">
                          <span className="text-[var(--text-muted)] w-2">{open ? '▾' : '▸'}</span>
                          <span className="w-2.5 h-2.5 rounded-[3px] flex-shrink-0" style={{ background: m.color }} />
                          <span className="font-semibold text-[var(--text)]">{m.label}</span>
                        </span>
                      </td>
                      <td className={`${td} text-[var(--text-sub)]`}>{m.canales.map(labelDe).join(', ') || '—'}</td>
                      <td className={`${td} text-right num`}>{fmtN(m.pedidos)}</td>
                      <td className={`${td} text-right num`}>{m.pedidos > 0 ? fmt(m.ticket) : '—'}</td>
                      <td className={`${td} text-right num font-semibold text-[var(--text)]`}>
                        {fmt(m.ventas)}
                        <div className="text-[10px] font-normal text-[var(--text-muted)]">{(m.pct * 100).toFixed(0)}%</div>
                      </td>
                      <td className={`${td} text-right num`} style={{ color: m.intentosFallidos > 0 ? '#d97706' : 'var(--text-muted)' }}>
                        {m.intentosFallidos > 0 ? `${fmtN(m.intentosFallidos)} pedidos` : '—'}
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={6} className="px-[10px] py-2.5 border-b border-[var(--border)] bg-[var(--bg)]">
                          {m.detalle.length > 0 && (
                            <div className="overflow-auto max-h-[320px] rounded-[8px] border border-[var(--border)] bg-[var(--card)]">
                              <table className="w-full text-[11.5px]">
                                <thead className="sticky top-0 bg-[var(--card)]">
                                  <tr>
                                    <th className={`${th} text-left`}>Pedido</th>
                                    <th className={`${th} text-left`}>Fecha</th>
                                    <th className={`${th} text-left`}>Canal</th>
                                    <th className={`${th} text-left`}>Productos</th>
                                    <th className={`${th} text-right`}>Und</th>
                                    <th className={`${th} text-right`}>Valor</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {m.detalle.map(p => (
                                    <tr key={p.pedido}>
                                      <td className={`${td} font-semibold text-[var(--text)]`}>{p.pedido}</td>
                                      <td className={`${td} capitalize`}>{fechaLarga(diaBogota(p.fecha))}</td>
                                      <td className={td}>
                                        <span className="inline-flex items-center gap-1.5">
                                          <span className="w-2 h-2 rounded-[2px]" style={{ background: colorDe(p.canal) }} />{labelDe(p.canal)}
                                        </span>
                                      </td>
                                      <td className={`${td} max-w-[340px] truncate`} title={p.productos.join('\n')}>{p.productos.join(' · ')}</td>
                                      <td className={`${td} text-right num`}>{fmtN(p.unidades)}</td>
                                      <td className={`${td} text-right num font-semibold text-[var(--text)]`}>{fmt(p.valor)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                                <tfoot>
                                  <tr>
                                    <td colSpan={4} className="px-[10px] py-[7px] font-semibold text-[var(--text)]">Total {m.label}</td>
                                    <td className="px-[10px] py-[7px] text-right num font-semibold">{fmtN(m.detalle.reduce((t, p) => t + p.unidades, 0))}</td>
                                    <td className="px-[10px] py-[7px] text-right num font-bold text-[var(--text)]">{fmt(m.ventas)}</td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          )}
                          {m.detalleFallidos.length > 0 && (
                            <div className={m.detalle.length > 0 ? 'mt-3' : ''}>
                              <div className="text-[11px] font-semibold text-[#d97706] mb-1">
                                ⚠ Intentos fallidos con {m.label}: el cliente terminó pagando con otro medio
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {m.detalleFallidos.map(f => (
                                  <span key={f.pedido} className="px-2 py-1 rounded-[6px] border border-[var(--border)] bg-[var(--card)] text-[11px] text-[var(--text-sub)]">
                                    <b className="text-[var(--text)]">{f.pedido}</b> · {fechaCorta(diaBogota(f.fecha))} · {fmt(f.valor)} → pagó con <b className="text-[var(--text)]">{f.pagadoCon}</b>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {/* Productos */}
      <Card title="Productos vendidos" subtitle={`${fmtN(productos.length)} referencias en ${dias} días · clic para ver tallas`} className="mb-4"
        action={
          <div className="flex items-center gap-2">
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar referencia…"
              className="px-2.5 py-1 rounded-[6px] text-[11.5px] border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] w-[160px]" />
            <button onClick={exportar} className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">
              ⬇ Excel
            </button>
          </div>
        }>
        {prods.length === 0 ? (
          <div className="text-[12px] text-[var(--text-muted)]">Sin productos.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr>
                  <th className={`${th} text-left`}>Referencia</th>
                  <th className={`${th} text-left`}>Producto</th>
                  <th className={`${th} text-left`}>Canales</th>
                  <th className={`${th} text-right`}>Pedidos</th>
                  <th className={`${th} text-right`}>Und</th>
                  <th className={`${th} text-right`}>Ventas</th>
                  <th className={`${th} text-right`} title="Disponible hoy en Shopify, todas las tallas">Disponible</th>
                </tr>
              </thead>
              <tbody>
                {prods.map(p => {
                  const clave = p.ref || p.producto
                  const open = abierto === clave
                  return (
                    <Fragment key={clave}>
                      <tr onClick={() => setAbierto(open ? null : clave)} className="cursor-pointer hover:bg-[var(--nav-hover)]">
                        <td className={`${td} font-semibold text-[var(--text)]`}>{open ? '▾' : '▸'} {p.ref || '—'}</td>
                        <td className={`${td} max-w-[260px] truncate`} title={p.producto}>{p.producto}</td>
                        <td className={td}>
                          {p.canales.map(c => (
                            <span key={c} title={labelDe(c)} className="inline-block w-2.5 h-2.5 rounded-[3px] mr-1" style={{ background: colorDe(c) }} />
                          ))}
                        </td>
                        <td className={`${td} text-right num`}>{fmtN(p.pedidos)}</td>
                        <td className={`${td} text-right num`}>{fmtN(p.unidades)}</td>
                        <td className={`${td} text-right num font-semibold text-[var(--text)]`}>{fmt(p.ventas)}</td>
                        <td className={`${td} text-right num`} style={{ color: p.disponible != null && p.disponible <= 0 ? '#dc2626' : undefined }}>
                          {p.disponible == null ? '—' : fmtN(p.disponible)}
                        </td>
                      </tr>
                      {open && (
                        <tr>
                          <td colSpan={7} className="px-[10px] py-2 border-b border-[var(--border)] bg-[var(--bg)]">
                            {p.tallas.length === 0 ? (
                              <span className="text-[11px] text-[var(--text-muted)]">Sin talla en el SKU.</span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {p.tallas.map(t => (
                                  <span key={t.talla} className="px-2 py-0.5 rounded-[6px] border border-[var(--border)] bg-[var(--card)] text-[11px]">
                                    T{t.talla}: <b className="num">{t.unidades}</b>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {!verTodos && !q && productos.length > 15 && (
              <button onClick={() => setVerTodos(true)} className="mt-2 text-[11.5px] font-medium text-[#3b82f6]">
                Ver las {productos.length} referencias
              </button>
            )}
          </div>
        )}
      </Card>

      {/* Inventario Shopify */}
      <Card title="Inventario en Shopify" subtitle="productos activos con control de inventario · stock compartido por todos los canales">
        {inventario ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              { l: 'Stock físico', v: `${fmtN(inventario.fisico)} und` },
              { l: 'Disponible para vender', v: `${fmtN(inventario.disponible)} und` },
              { l: 'Comprometido en pedidos', v: `${fmtN(inventario.comprometido)} und` },
              { l: 'Referencias agotadas', v: `${fmtN(inventario.agotadas)} de ${fmtN(inventario.referencias)}` },
            ].map(x => (
              <div key={x.l} className="rounded-[8px] border border-[var(--border)] px-3 py-2.5">
                <div className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--text-muted)]">{x.l}</div>
                <div className="text-[16px] font-bold num text-[var(--text)]">{x.v}</div>
              </div>
            ))}
            <div className="col-span-2 md:col-span-4 text-[11px] text-[var(--text-muted)]">
              El cruce talla por talla contra el ERP está en Inventario → Ecommerce vs ERP.
            </div>
          </div>
        ) : (
          <div className="text-[12px] text-[var(--text-muted)]">No se pudo leer el inventario de Shopify{errorInventario ? `: ${errorInventario}` : ''}.</div>
        )}
      </Card>
    </div>
  )
}
