'use client'

import { useMemo, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import Card from '@/components/Card'
import MetricCard from '@/components/MetricCard'
import { fmt, fmtN } from '@/lib/format'
import { exportToExcel } from '@/lib/exportExcel'
import type { AnalisisBestseller, EstadoTienda, EstadoRef, MesBS } from '@/lib/bestseller-analisis'

const th = 'px-[10px] py-[8px] text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] border-b border-[var(--border)] whitespace-nowrap'
const td = 'px-[10px] py-[7px] border-b border-[var(--border)] whitespace-nowrap'

const AZUL = '#257de0'
const NARANJA = '#f47230'

const ESTADO_TIENDA: Record<EstadoTienda, { label: string; color: string; icono: string }> = {
  crece:     { label: 'Crece',       color: '#16a34a', icono: '▲' },
  cae:       { label: 'Cae',         color: '#dc2626', icono: '▼' },
  quieta:    { label: 'Sin ventas',  color: '#d97706', icono: '■' },
  sin_stock: { label: 'Sin stock',   color: '#ea580c', icono: '!' },
  normal:    { label: 'Estable',     color: 'var(--text-muted)', icono: '·' },
}

const ESTADO_REF: Record<EstadoRef, { label: string; color: string; icono: string }> = {
  reponer: { label: 'Reponer', color: '#ea580c', icono: '!' },
  quieta:  { label: 'Quieta',  color: '#d97706', icono: '■' },
  normal:  { label: 'OK',      color: 'var(--text-muted)', icono: '·' },
}

function Estado({ e }: { e: { label: string; color: string; icono: string } }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: e.color }}>
      <span aria-hidden>{e.icono}</span>{e.label}
    </span>
  )
}

function fmtCorto(n: number): string {
  if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(Math.abs(n) >= 1e7 ? 0 : 1) + ' M'
  if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + ' K'
  return '$' + Math.round(n)
}

const pct = (v: number | null, dec = 0) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(dec)}%`)
const semanas = (v: number | null) => (v == null ? '—' : v >= 999 ? '999+' : Math.round(v).toString())

function nombreMes(mes: string, corto = true): string {
  const [y, m] = mes.split('-').map(Number)
  const s = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('es-CO', { month: corto ? 'short' : 'long', timeZone: 'UTC' }).replace('.', '')
  return `${s} ${String(y).slice(2)}`
}

function fechaCorta(iso: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y.slice(2)}`
}

function TipMes({ active, payload }: { active?: boolean; payload?: { payload: MesBS }[] }) {
  if (!active || !payload?.length) return null
  const m = payload[0].payload
  return (
    <div className="rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 shadow-card text-[11.5px] min-w-[170px]">
      <div className="font-semibold text-[var(--text)] mb-1 capitalize">{nombreMes(m.mes, false)}</div>
      <div className="flex justify-between gap-3"><span className="text-[var(--text-sub)]">Pares vendidos</span><b className="num">{fmtN(m.und)}</b></div>
      <div className="flex justify-between gap-3"><span className="text-[var(--text-sub)]">Venta (PVP)</span><span className="num">{fmt(m.valor)}</span></div>
      {m.dto > 0 && <div className="flex justify-between gap-3"><span className="text-[var(--text-sub)]">Descuentos</span><span className="num">{fmt(m.dto)}</span></div>}
      <div className="flex justify-between gap-3"><span className="text-[var(--text-sub)]">Devoluciones</span><span className="num">{fmtN(m.devol)}</span></div>
    </div>
  )
}

function Chips<T extends string>({ opciones, valor, onChange }: { opciones: { v: T; l: string; n?: number }[]; valor: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {opciones.map(o => (
        <button key={o.v} onClick={() => onChange(o.v)}
          className={`px-2.5 py-1 rounded-[7px] text-[11.5px] font-medium border transition-colors ${
            valor === o.v ? 'bg-[var(--card)] text-[var(--text)] border-[var(--border)] shadow-sm' : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}>
          {o.l}{o.n != null && <span className="ml-1 text-[10.5px] text-[var(--text-muted)]">{o.n}</span>}
        </button>
      ))}
    </div>
  )
}

type Pestana = 'resumen' | 'tiendas' | 'referencias' | 'cortes'

export default function BestsellerCliente({ datos, sinKardex }: { datos: AnalisisBestseller; sinKardex?: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const [cargando, startTransition] = useTransition()
  const [tab, setTab] = useState<Pestana>('resumen')
  const [filtroT, setFiltroT] = useState<'todas' | EstadoTienda>('todas')
  const [filtroR, setFiltroR] = useState<'todas' | EstadoRef>('todas')
  const [marcaTalla, setMarcaTalla] = useState(datos.tallas[0]?.marca ?? '')
  const [verTodasConc, setVerTodasConc] = useState(false)
  const [abierta, setAbierta] = useState<number | null>(null)

  const { resumen: r, meses, tiendas, referencias, tallas, cortes, conciliacion: conc } = datos
  const minutos = Math.max(0, Math.round((Date.now() - datos.ts) / 60000))
  const crec90 = r.undPrev90 > 0 ? (r.und90 - r.undPrev90) / r.undPrev90 : null

  const actualizar = () => startTransition(() => router.push(`${pathname}?bfresh=${Date.now()}`))

  const cuentaT = (e: EstadoTienda) => tiendas.filter(t => t.estado === e).length
  const cuentaR = (e: EstadoRef) => referencias.filter(x => x.estado === e).length
  const tiendasF = filtroT === 'todas' ? tiendas : tiendas.filter(t => t.estado === filtroT)
  const refsF = filtroR === 'todas' ? referencias : referencias.filter(x => x.estado === filtroR)
  const concF = verTodasConc ? conc.refs : conc.refs.filter(c => c.diferencia !== 0)

  const tallaSel = tallas.find(t => t.marca === marcaTalla) ?? tallas[0]
  const tallaData = useMemo(() => {
    if (!tallaSel) return []
    const tv = tallaSel.tallas.reduce((s, x) => s + x.ventas, 0) || 1
    const ti = tallaSel.tallas.reduce((s, x) => s + x.inv, 0) || 1
    return tallaSel.tallas.map(x => ({ talla: x.talla, ventas: x.ventas / tv * 100, inv: x.inv / ti * 100, uv: x.ventas, ui: x.inv }))
  }, [tallaSel])

  const mesActual = datos.hoy.slice(0, 7)
  const ultimos = meses.slice(-13)

  const alertas = [
    ...tiendas.filter(t => t.estado === 'sin_stock').map(t => `${t.nombre} vendió ${t.undPrev90 + t.und90} pares en 6 meses y hoy no tiene stock`),
    ...referencias.filter(x => x.estado === 'reponer').map(x => `${x.ref}: ${x.inv} pares para ${fmtN(x.und90)} vendidos en 90 días${x.semanasInv != null ? ` (${semanas(x.semanasInv)} semanas)` : ''}`),
  ]
  const quietas = tiendas.filter(t => t.estado === 'quieta')

  const exportarTiendas = () => exportToExcel(tiendas.map(t => ({
    'Código': t.codigo, 'Tienda': t.nombre, 'Ciudad': t.ciudad, 'Distrito': t.distrito,
    'Pares 90 días': t.und90, 'Pares 90 días anteriores': t.undPrev90, 'Variación %': t.crec == null ? '' : Math.round(t.crec * 100),
    'Inventario': t.inv, 'Semanas de inventario': t.semanasInv == null ? '' : Math.round(t.semanasInv),
    'Última venta': t.ultimaVenta ?? '', 'Total vendido': t.undTotal, 'Estado': ESTADO_TIENDA[t.estado].label,
  })), `bestseller-tiendas-${datos.hoy}`, 'Tiendas')
  const exportarRefs = () => exportToExcel(referencias.map(x => ({
    'Referencia': x.ref, 'Marca': x.marca, 'Pares 90 días': x.und90, 'Total vendido': x.undTotal, 'Inventario': x.inv,
    'Semanas de inventario': x.semanasInv == null ? '' : Math.round(x.semanasInv),
    'Tiendas con stock': x.tiendasConStock, 'Tiendas que vendieron (90 d)': x.tiendasVenden90, 'Estado': ESTADO_REF[x.estado].label,
  })), `bestseller-referencias-${datos.hoy}`, 'Referencias')
  const exportarConc = () => exportToExcel(conc.refs.map(c => ({
    'Referencia': c.ref, 'ERP': c.erp, 'Bestseller': c.bs, 'Vendido sin facturar': c.vendidoSinFacturar,
    'Devuelto sin NC': c.devueltoSinNC, 'Diferencia': c.diferencia,
  })), `bestseller-conciliacion-${datos.hoy}`, 'Conciliación')

  return (
    <div>
      {/* Barra superior */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex gap-1 p-1 rounded-[10px] bg-[var(--bg)] border border-[var(--border)]">
          {([['resumen', 'Resumen'], ['tiendas', 'Tiendas'], ['referencias', 'Referencias y tallas'], ['cortes', 'Cortes y conciliación']] as [Pestana, string][]).map(([v, l]) => (
            <button key={v} onClick={() => setTab(v)}
              className={`px-3 py-1 rounded-[7px] text-[12px] font-medium transition-colors ${
                tab === v ? 'bg-[var(--card)] text-[var(--text)] shadow-sm border border-[var(--border)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}>{l}</button>
          ))}
        </div>
        <span className="ml-auto text-[11px] text-[var(--text-muted)]">
          Power BI de Bestseller leído {minutos === 0 ? 'hace un momento' : `hace ${minutos} min`}
        </span>
        <button onClick={actualizar} disabled={cargando}
          className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)] disabled:opacity-60">
          {cargando ? 'Actualizando…' : '↻ Actualizar'}
        </button>
      </div>

      {sinKardex && (
        <div className="mb-4 rounded-[8px] border border-[#f59e0b] px-3 py-2 text-[12px] text-[var(--text-sub)]">
          No se pudo leer el kardex del ERP: los cortes y la conciliación salen incompletos.
        </div>
      )}

      {/* KPIs (siempre visibles) */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <MetricCard label="Pares vendidos · 90 días" value={fmtN(r.und90)}
          variant={crec90 != null && crec90 < -0.1 ? 'alert' : crec90 != null && crec90 > 0.1 ? 'good' : 'default'}
          sub={`${pct(crec90)} vs 90 días anteriores (${fmtN(r.undPrev90)})`} />
        <MetricCard label="Venta al público · 90 días" value={fmtCorto(r.valor90)}
          sub={`antes ${fmtCorto(r.valorPrev90)} · descuentos ${(r.dtoPct90 * 100).toFixed(1)}%`} />
        <MetricCard label="Inventario en tiendas" value={`${fmtN(r.inv)} pares`}
          variant={r.semanasInv != null && r.semanasInv > 40 ? 'warn' : 'default'}
          sub={`${semanas(r.semanasInv)} semanas al ritmo actual`} />
        <MetricCard label="Tiendas con nuestra marca" value={`${r.tiendasConMarca} de ${r.tiendasActivas}`}
          sub={`${datos.tiendasSinMarca.length} tiendas Payless sin producto nuestro`} />
        <MetricCard label="Vendido sin facturar" value={`${fmtN(cortes.vendidoSinFacturar)} pares`}
          variant={cortes.vendidoSinFacturar > 0 ? 'warn' : 'good'}
          sub={cortes.corte ? `desde el corte del ${fechaCorta(cortes.corte)} · ${fmtCorto(cortes.valorSinFacturar)} PVP` : 'sin facturas en el ERP'} />
      </div>

      {/* ───────────── RESUMEN ───────────── */}
      {tab === 'resumen' && (
        <>
          <Card title="Pares vendidos por mes" subtitle={`según Bestseller · ${nombreMes(mesActual)} va al ${datos.hoy.slice(8)}`} className="mb-4">
            <div className="h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ultimos} margin={{ top: 16, right: 4, left: 0, bottom: 0 }} barCategoryGap={6}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="mes" tickFormatter={m => nombreMes(m)} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={36} />
                  <Tooltip content={<TipMes />} cursor={{ fill: 'var(--bar-bg)' }} />
                  <Bar dataKey="und" fill={AZUL} radius={[4, 4, 0, 0]} isAnimationActive={false}
                    label={{ position: 'top', fontSize: 10, fill: 'var(--text-sub)' }} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid lg:grid-cols-2 gap-4 mb-4">
            <Card title="Para actuar" subtitle="reposición y oportunidades">
              {alertas.length === 0 && quietas.length === 0 ? (
                <div className="text-[12px] text-[var(--text-muted)]">Sin alertas. ✓</div>
              ) : (
                <ul className="space-y-1.5 text-[12px] text-[var(--text-sub)]">
                  {alertas.map(a => <li key={a} className="flex gap-2"><span className="text-[#ea580c] font-bold" aria-hidden>!</span><span>{a}</span></li>)}
                  {quietas.length > 0 && (
                    <li className="flex gap-2">
                      <span className="text-[#d97706] font-bold" aria-hidden>■</span>
                      <span>
                        {fmtN(quietas.reduce((s, t) => s + t.inv, 0))} pares quietos en {quietas.length} tiendas sin ventas en 90 días
                        ({quietas.map(t => `${t.nombre} ${t.inv}`).join(', ')}): trasladar o retirar.
                      </span>
                    </li>
                  )}
                  {datos.tiendasSinMarca.length > 0 && (
                    <li className="flex gap-2">
                      <span className="text-[#16a34a] font-bold" aria-hidden>+</span>
                      <span>{datos.tiendasSinMarca.length} tiendas Payless abiertas sin nuestra marca. Detalle en la pestaña Tiendas.</span>
                    </li>
                  )}
                </ul>
              )}
            </Card>

            <Card title="Antigüedad del inventario" subtitle="días desde que la referencia se creó en Bestseller">
              <div className="space-y-2">
                {r.antiguedad.map(a => (
                  <div key={a.rango} className="flex items-center gap-3 text-[12px]">
                    <span className="w-[120px] text-[var(--text-sub)]">{a.rango}</span>
                    <div className="flex-1 h-[10px] bg-[var(--bar-bg)] rounded-full overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${r.inv ? a.und / r.inv * 100 : 0}%`, background: AZUL }} />
                    </div>
                    <span className="w-[90px] text-right num text-[var(--text)]">{fmtN(a.und)} <span className="text-[var(--text-muted)]">({r.inv ? Math.round(a.und / r.inv * 100) : 0}%)</span></span>
                  </div>
                ))}
                <div className="pt-1 text-[11px] text-[var(--text-muted)]">
                  Devoluciones de clientes: {(r.devolPct * 100).toFixed(1)}% de lo vendido.
                </div>
              </div>
            </Card>
          </div>

          <Card title="Mejores asesores" subtitle="pares de nuestras marcas · últimos 90 días">
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead><tr>
                  <th className={`${th} text-left`}>Asesor</th><th className={`${th} text-left`}>Tienda</th>
                  <th className={`${th} text-right`}>90 días</th><th className={`${th} text-right`}>Total</th>
                </tr></thead>
                <tbody>
                  {datos.asesores.map(a => (
                    <tr key={a.asesor}>
                      <td className={`${td} font-semibold text-[var(--text)]`}>{a.asesor}</td>
                      <td className={`${td} text-[var(--text-sub)]`}>{a.tienda}</td>
                      <td className={`${td} text-right num`}>{fmtN(a.und90)}</td>
                      <td className={`${td} text-right num`}>{fmtN(a.undTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {/* ───────────── TIENDAS ───────────── */}
      {tab === 'tiendas' && (
        <>
          <Card title="Tiendas" subtitle="pares vendidos en los últimos 90 días contra los 90 días anteriores · clic en una tienda para ver su stock y ventas por referencia y talla" className="mb-4"
            action={<button onClick={exportarTiendas} className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">⬇ Excel</button>}>
            <div className="mb-3">
              <Chips valor={filtroT} onChange={setFiltroT} opciones={[
                { v: 'todas', l: 'Todas', n: tiendas.length },
                { v: 'crece', l: 'Crecen', n: cuentaT('crece') },
                { v: 'cae', l: 'Caen', n: cuentaT('cae') },
                { v: 'quieta', l: 'Sin ventas', n: cuentaT('quieta') },
                { v: 'sin_stock', l: 'Sin stock', n: cuentaT('sin_stock') },
              ]} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead><tr>
                  <th className={`${th} text-left`}>Tienda</th>
                  <th className={`${th} text-left`}>Distrito</th>
                  <th className={`${th} text-right`} title="Pares vendidos en los últimos 90 días">
                    Últimos 90 días<div className="normal-case font-normal tracking-normal">{fechaCorta(datos.periodos.desde90)} – {fechaCorta(datos.periodos.hasta90)}</div>
                  </th>
                  <th className={`${th} text-right`} title="Pares vendidos en los 90 días anteriores">
                    90 días antes<div className="normal-case font-normal tracking-normal">{fechaCorta(datos.periodos.desdePrev)} – {fechaCorta(datos.periodos.hastaPrev)}</div>
                  </th>
                  <th className={`${th} text-right`}>Variación</th>
                  <th className={`${th} text-right`}>Stock hoy</th>
                  <th className={`${th} text-right`} title="Semanas que dura el stock al ritmo de venta de los últimos 90 días">Semanas</th>
                  <th className={`${th} text-right`}>Última venta</th>
                  <th className={`${th} text-left`}>Estado</th>
                </tr></thead>
                <tbody>
                  {tiendasF.map(t => {
                    const open = abierta === t.codigo
                    return (
                      <FilaTienda key={t.codigo} t={t} open={open} hoy={datos.hoy} onClick={() => setAbierta(open ? null : t.codigo)} />
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Tiendas Payless sin nuestra marca" subtitle="abiertas según su directorio · oportunidad de expansión">
            {datos.tiendasSinMarca.length === 0 ? (
              <div className="text-[12px] text-[var(--text-muted)]">Estamos en todas las tiendas abiertas.</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {datos.tiendasSinMarca.map(t => (
                  <span key={t.codigo} className="px-2 py-1 rounded-[6px] border border-[var(--border)] text-[11.5px] text-[var(--text-sub)]">
                    <b className="text-[var(--text)]">{t.nombre}</b> · {t.ciudad} <span className="text-[var(--text-muted)]">({t.distrito})</span>
                  </span>
                ))}
              </div>
            )}
          </Card>
        </>
      )}

      {/* ───────────── REFERENCIAS Y TALLAS ───────────── */}
      {tab === 'referencias' && (
        <>
          <Card title="Referencias" subtitle="rotación en las tiendas de Bestseller" className="mb-4"
            action={<button onClick={exportarRefs} className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">⬇ Excel</button>}>
            <div className="mb-3">
              <Chips valor={filtroR} onChange={setFiltroR} opciones={[
                { v: 'todas', l: 'Todas', n: referencias.length },
                { v: 'reponer', l: 'Reponer', n: cuentaR('reponer') },
                { v: 'quieta', l: 'Quietas', n: cuentaR('quieta') },
              ]} />
            </div>
            <div className="overflow-auto max-h-[520px]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-[var(--card)]"><tr>
                  <th className={`${th} text-left`}>Referencia</th>
                  <th className={`${th} text-left`}>Marca</th>
                  <th className={`${th} text-right`}>90 días</th>
                  <th className={`${th} text-right`}>Total</th>
                  <th className={`${th} text-right`}>Inventario</th>
                  <th className={`${th} text-right`}>Semanas</th>
                  <th className={`${th} text-right`} title="Tiendas con stock / tiendas que la vendieron en 90 días">Tiendas</th>
                  <th className={`${th} text-left`}>Estado</th>
                </tr></thead>
                <tbody>
                  {refsF.map(x => (
                    <tr key={x.ref}>
                      <td className={`${td} font-semibold text-[var(--text)]`}>{x.ref}</td>
                      <td className={`${td} text-[var(--text-sub)]`}>{x.marca}</td>
                      <td className={`${td} text-right num font-semibold text-[var(--text)]`}>{fmtN(x.und90)}</td>
                      <td className={`${td} text-right num`}>{fmtN(x.undTotal)}</td>
                      <td className={`${td} text-right num`}>{fmtN(x.inv)}</td>
                      <td className={`${td} text-right num`}>{semanas(x.semanasInv)}</td>
                      <td className={`${td} text-right num text-[var(--text-sub)]`}>{x.tiendasConStock} / {x.tiendasVenden90}</td>
                      <td className={td}><Estado e={ESTADO_REF[x.estado]} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Curva de tallas" subtitle="% de lo vendido (180 días) contra % del inventario en tiendas"
            action={<Chips valor={marcaTalla} onChange={setMarcaTalla} opciones={tallas.map(t => ({ v: t.marca, l: t.marca }))} />}>
            <div className="flex gap-4 mb-2 text-[11px] text-[var(--text-sub)]">
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: AZUL }} />Vendido</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px]" style={{ background: NARANJA }} />Inventario</span>
            </div>
            <div className="h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={tallaData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="20%">
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="talla" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={v => `${Math.round(v)}%`} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={36} />
                  <Tooltip cursor={{ fill: 'var(--bar-bg)' }} content={({ active, payload }) => {
                    if (!active || !payload?.length) return null
                    const p = payload[0].payload as { talla: string; ventas: number; inv: number; uv: number; ui: number }
                    return (
                      <div className="rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 shadow-card text-[11.5px]">
                        <div className="font-semibold mb-1">Talla {p.talla}</div>
                        <div>Vendido: <b className="num">{fmtN(p.uv)}</b> ({p.ventas.toFixed(0)}%)</div>
                        <div>Inventario: <b className="num">{fmtN(p.ui)}</b> ({p.inv.toFixed(0)}%)</div>
                      </div>
                    )
                  }} />
                  <Bar dataKey="ventas" fill={AZUL} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="inv" fill={NARANJA} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-muted)]">
              Si la barra naranja supera a la azul, esa talla sobra en las tiendas; si es al revés, falta. Sirve para la curva de los próximos despachos.
            </div>
          </Card>
        </>
      )}

      {/* ───────────── CORTES Y CONCILIACIÓN ───────────── */}
      {tab === 'cortes' && (
        <>
          <Card title="Conciliación de inventario" subtitle="ERP (bodega consignación, cliente SB) contra el inventario que reporta Bestseller" className="mb-4"
            action={<button onClick={exportarConc} className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">⬇ Excel</button>}>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-3">
              {[
                { l: 'Inventario Bestseller', v: fmtN(conc.bs) },
                { l: '+ Vendido sin facturar', v: fmtN(conc.vendidoSinFacturar) },
                { l: '− Devuelto sin nota crédito', v: fmtN(conc.devueltoSinNC) },
                { l: '− Stock según ERP', v: fmtN(conc.erp) },
                { l: '= Diferencia', v: `${conc.diferencia > 0 ? '+' : ''}${fmtN(conc.diferencia)}`, fuerte: true },
              ].map(x => (
                <div key={x.l} className="rounded-[8px] border border-[var(--border)] px-3 py-2.5">
                  <div className="text-[10.5px] uppercase tracking-[0.05em] text-[var(--text-muted)]">{x.l}</div>
                  <div className="text-[16px] font-bold num" style={{ color: x.fuerte ? (conc.diferencia === 0 ? '#16a34a' : '#dc2626') : 'var(--text)' }}>{x.v}</div>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3 mb-2 text-[11.5px] text-[var(--text-sub)]">
              <span>{conc.refsCuadran} de {conc.refs.length} referencias cuadran exacto.</span>
              <button onClick={() => setVerTodasConc(v => !v)} className="font-medium text-[#3b82f6]">
                {verTodasConc ? 'Ver solo diferencias' : 'Ver todas'}
              </button>
            </div>
            <div className="overflow-auto max-h-[420px]">
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-[var(--card)]"><tr>
                  <th className={`${th} text-left`}>Referencia</th>
                  <th className={`${th} text-right`}>ERP</th>
                  <th className={`${th} text-right`}>Bestseller</th>
                  <th className={`${th} text-right`}>Vendido sin facturar</th>
                  <th className={`${th} text-right`}>Devuelto sin NC</th>
                  <th className={`${th} text-right`}>Diferencia</th>
                </tr></thead>
                <tbody>
                  {concF.map(c => (
                    <tr key={c.ref}>
                      <td className={`${td} font-semibold text-[var(--text)]`}>{c.ref}</td>
                      <td className={`${td} text-right num`}>{fmtN(c.erp)}</td>
                      <td className={`${td} text-right num`}>{fmtN(c.bs)}</td>
                      <td className={`${td} text-right num text-[var(--text-sub)]`}>{c.vendidoSinFacturar ? fmtN(c.vendidoSinFacturar) : '—'}</td>
                      <td className={`${td} text-right num text-[var(--text-sub)]`}>{c.devueltoSinNC ? fmtN(c.devueltoSinNC) : '—'}</td>
                      <td className={`${td} text-right num font-semibold`} style={{ color: c.diferencia === 0 ? 'var(--text-muted)' : c.diferencia < 0 ? '#dc2626' : '#d97706' }}>
                        {c.diferencia > 0 ? '+' : ''}{fmtN(c.diferencia)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-muted)]">
              Negativo: el ERP tiene más pares de los que Bestseller reporta (faltante en tiendas). Positivo: Bestseller tiene más de lo que dice el ERP.
            </div>
          </Card>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card title="Ventas por quincena" subtitle="lo que reporta Bestseller · base de cada corte">
              <div className="overflow-auto max-h-[420px]">
                <table className="w-full text-[12px]">
                  <thead className="sticky top-0 bg-[var(--card)]"><tr>
                    <th className={`${th} text-left`}>Quincena</th>
                    <th className={`${th} text-right`}>Pares</th>
                    <th className={`${th} text-right`}>Devol.</th>
                    <th className={`${th} text-right`}>Venta PVP</th>
                    <th className={`${th} text-left`}>Estado</th>
                  </tr></thead>
                  <tbody>
                    {cortes.quincenas.map(q => {
                      const facturada = cortes.corte != null && q.hasta <= cortes.corte
                      return (
                        <tr key={q.desde}>
                          <td className={`${td} font-semibold text-[var(--text)] capitalize`}>{q.label}</td>
                          <td className={`${td} text-right num`}>{fmtN(q.und)}</td>
                          <td className={`${td} text-right num text-[var(--text-sub)]`}>{q.devol ? fmtN(q.devol) : '—'}</td>
                          <td className={`${td} text-right num`}>{fmt(q.valor)}</td>
                          <td className={td}>
                            {facturada
                              ? <span className="text-[11px] text-[var(--text-muted)]">✓ Facturada</span>
                              : <span className="text-[11px] font-semibold text-[#d97706]">■ Por facturar</span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card title="Facturas al cliente en el ERP" subtitle="salidas de la bodega de consignación (cliente SB)">
              <div className="overflow-auto max-h-[420px]">
                <table className="w-full text-[12px]">
                  <thead className="sticky top-0 bg-[var(--card)]"><tr>
                    <th className={`${th} text-left`}>Factura</th>
                    <th className={`${th} text-left`}>Fecha</th>
                    <th className={`${th} text-right`}>Pares</th>
                    <th className={`${th} text-right`}>Valor</th>
                  </tr></thead>
                  <tbody>
                    {cortes.facturas.map(f => (
                      <tr key={f.doc}>
                        <td className={`${td} font-semibold text-[var(--text)]`}>{f.doc}</td>
                        <td className={td}>{fechaCorta(f.fecha)}</td>
                        <td className={`${td} text-right num`}>{fmtN(f.und)}</td>
                        <td className={`${td} text-right num`}>{f.valor ? fmt(f.valor) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

function ordenTalla(a: string, b: string) {
  return (parseFloat(a) || 999) - (parseFloat(b) || 999) || a.localeCompare(b)
}

type VistaTienda = 'stock' | 'venta90' | 'ventaTotal'

function DetalleTienda({ t, hoy }: { t: AnalisisBestseller['tiendas'][number]; hoy: string }) {
  const [vista, setVista] = useState<VistaTienda>('stock')
  const [marca, setMarca] = useState('todas')
  const marcas = Array.from(new Set(t.refs.map(r => r.marca))).sort()
  const filas = t.refs
    .filter(r => marca === 'todas' || r.marca === marca)
    .filter(r => vista === 'stock' ? r.inv > 0 : vista === 'venta90' ? r.und90 > 0 : r.undTotal > 0)
    .sort((a, b) => vista === 'stock' ? b.inv - a.inv : vista === 'venta90' ? b.und90 - a.und90 : b.undTotal - a.undTotal)
  const tallas = Array.from(new Set(filas.flatMap(r => Object.keys(r[vista])))).sort(ordenTalla)
  const totalFila = (r: typeof filas[number]) => vista === 'stock' ? r.inv : vista === 'venta90' ? r.und90 : r.undTotal
  const totalTalla = (ta: string) => filas.reduce((s, r) => s + (r[vista][ta] ?? 0), 0)
  const meses = t.meses.slice(-12)
  const maxMes = Math.max(1, ...meses.map(m => m.und))

  const exportar = () => {
    const out: Record<string, string | number>[] = []
    t.refs.forEach(r => {
      const ts = Array.from(new Set([...Object.keys(r.stock), ...Object.keys(r.venta90), ...Object.keys(r.ventaTotal)])).sort(ordenTalla)
      ts.forEach(ta => out.push({
        'Tienda': t.nombre, 'Referencia': r.ref, 'Marca': r.marca, 'Talla': ta,
        'Stock hoy': r.stock[ta] ?? 0, 'Vendido 90 días': r.venta90[ta] ?? 0, 'Vendido total': r.ventaTotal[ta] ?? 0,
      }))
    })
    exportToExcel(out, `bestseller-${t.nombre.replace(/\s+/g, '-').toLowerCase()}-${hoy}`, 'Tienda')
  }

  return (
    <div className="py-1">
      {/* Ventas por mes de la tienda */}
      <div className="mb-3">
        <div className="text-[11px] font-semibold text-[var(--text)] mb-1.5">Pares vendidos por mes</div>
        {meses.length === 0 ? (
          <div className="text-[11.5px] text-[var(--text-muted)]">Sin ventas registradas.</div>
        ) : (
          <div className="flex items-end gap-[3px] h-[64px]">
            {meses.map(m => (
              <div key={m.mes} className="flex flex-col items-center justify-end h-full min-w-[34px] flex-1 max-w-[56px]" title={`${nombreMes(m.mes, false)}: ${m.und} pares`}>
                <span className="text-[9.5px] text-[var(--text-sub)] num">{m.und}</span>
                <div className="w-full rounded-t-[3px]" style={{ height: `${Math.max(2, m.und / maxMes * 40)}px`, background: AZUL }} />
                <span className="text-[9px] text-[var(--text-muted)] mt-0.5 capitalize whitespace-nowrap">{nombreMes(m.mes)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Matriz referencia × talla */}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <Chips valor={vista} onChange={setVista} opciones={[
          { v: 'stock', l: 'Stock hoy', n: t.inv },
          { v: 'venta90', l: 'Vendido 90 días', n: t.und90 },
          { v: 'ventaTotal', l: 'Vendido total', n: t.undTotal },
        ]} />
        {marcas.length > 1 && (
          <Chips valor={marca} onChange={setMarca} opciones={[{ v: 'todas', l: 'Todas las marcas' }, ...marcas.map(m => ({ v: m, l: m }))]} />
        )}
        <button onClick={exportar} className="ml-auto px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--card)] text-[var(--text)]">
          ⬇ Excel de la tienda
        </button>
      </div>
      {filas.length === 0 ? (
        <div className="text-[11.5px] text-[var(--text-muted)]">
          {vista === 'stock' ? 'La tienda no tiene stock de nuestras marcas.' : 'Sin ventas en este período.'}
        </div>
      ) : (
        <div className="overflow-auto max-h-[380px] rounded-[8px] border border-[var(--border)] bg-[var(--card)]">
          <table className="w-full text-[11.5px]">
            <thead className="sticky top-0 bg-[var(--card)]">
              <tr>
                <th className={`${th} text-left`}>Referencia</th>
                {tallas.map(ta => <th key={ta} className={`${th} text-center`}>{ta}</th>)}
                <th className={`${th} text-right`}>Total</th>
                {vista === 'stock' && <th className={`${th} text-right`} title="Pares vendidos de esta referencia en la tienda en los últimos 90 días">Vend. 90 d</th>}
              </tr>
            </thead>
            <tbody>
              {filas.map(r => (
                <tr key={r.ref}>
                  <td className={`${td} font-semibold text-[var(--text)]`}>{r.ref} <span className="font-normal text-[var(--text-muted)]">{r.marca}</span></td>
                  {tallas.map(ta => {
                    const v = r[vista][ta] ?? 0
                    const vendioSinStock = vista === 'stock' && v === 0 && (r.venta90[ta] ?? 0) > 0
                    return (
                      <td key={ta} className={`${td} text-center num`}
                        title={vendioSinStock ? `Talla ${ta}: sin stock y vendió ${r.venta90[ta]} en 90 días` : undefined}
                        style={{ color: vendioSinStock ? '#ea580c' : v === 0 ? 'var(--text-muted)' : 'var(--text)', fontWeight: vendioSinStock ? 700 : undefined }}>
                        {v === 0 ? (vendioSinStock ? '0!' : '·') : v}
                      </td>
                    )
                  })}
                  <td className={`${td} text-right num font-semibold text-[var(--text)]`}>{fmtN(totalFila(r))}</td>
                  {vista === 'stock' && <td className={`${td} text-right num text-[var(--text-sub)]`}>{r.und90 || '—'}</td>}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="px-[10px] py-[7px] font-semibold text-[var(--text)]">Total</td>
                {tallas.map(ta => <td key={ta} className="px-[10px] py-[7px] text-center num font-semibold">{fmtN(totalTalla(ta))}</td>)}
                <td className="px-[10px] py-[7px] text-right num font-bold text-[var(--text)]">{fmtN(filas.reduce((s, r) => s + totalFila(r), 0))}</td>
                {vista === 'stock' && <td className="px-[10px] py-[7px] text-right num font-semibold">{fmtN(filas.reduce((s, r) => s + r.und90, 0))}</td>}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {vista === 'stock' && (
        <div className="mt-1.5 text-[10.5px] text-[var(--text-muted)]">
          <b className="text-[#ea580c]">0!</b> = talla sin stock que sí se vendió en los últimos 90 días (reponer).
        </div>
      )}
    </div>
  )
}

function FilaTienda({ t, open, hoy, onClick }: { t: AnalisisBestseller['tiendas'][number]; open: boolean; hoy: string; onClick: () => void }) {
  return (
    <>
      <tr onClick={onClick} className="cursor-pointer hover:bg-[var(--nav-hover)]">
        <td className={td}>
          <span className="text-[var(--text-muted)] mr-1">{open ? '▾' : '▸'}</span>
          <span className="font-semibold text-[var(--text)]">{t.nombre}</span>
          {t.ciudad && <span className="text-[var(--text-muted)]"> · {t.ciudad}</span>}
        </td>
        <td className={`${td} text-[var(--text-sub)]`}>{t.distrito}</td>
        <td className={`${td} text-right num font-semibold text-[var(--text)]`}>{fmtN(t.und90)}</td>
        <td className={`${td} text-right num text-[var(--text-sub)]`}>{fmtN(t.undPrev90)}</td>
        <td className={`${td} text-right num`} style={{ color: t.crec == null ? 'var(--text-muted)' : t.crec >= 0 ? '#16a34a' : '#dc2626' }}>
          {t.crec == null ? (t.und90 > 0 ? 'nueva' : '—') : pct(t.crec)}
        </td>
        <td className={`${td} text-right num`}>{fmtN(t.inv)}</td>
        <td className={`${td} text-right num`}>{semanas(t.semanasInv)}</td>
        <td className={`${td} text-right`}>{fechaCorta(t.ultimaVenta)}</td>
        <td className={td}><Estado e={ESTADO_TIENDA[t.estado]} /></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="px-[10px] py-2 border-b border-[var(--border)] bg-[var(--bg)]">
            <DetalleTienda t={t} hoy={hoy} />
          </td>
        </tr>
      )}
    </>
  )
}
