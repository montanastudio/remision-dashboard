'use client'

import { Fragment, useMemo, useState, useTransition } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import Card from '@/components/Card'
import MetricCard from '@/components/MetricCard'
import { fmt, fmtN } from '@/lib/format'
import { exportToExcel } from '@/lib/exportExcel'
import { ESTADO_LABEL, type DatosEcommerce, type EstadoCruce } from '@/lib/ecommerce'

const ESTADO_COLOR: Record<EstadoCruce, string> = {
  cuadra: '#22c55e',
  diferencia: '#ef4444',
  solo_erp: '#f59e0b',
  solo_shopify: '#a855f7',
  no_rastreado: '#94a3b8',
}
const CANAL_COLOR = ['#3b82f6', '#f59e0b', '#22c55e', '#a855f7', '#ef4444', '#06b6d4', '#ec4899', '#84cc16']

const th = 'px-[10px] py-[8px] text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)] border-b border-[var(--border)] whitespace-nowrap'
const td = 'px-[10px] py-[7px] border-b border-[var(--border)] whitespace-nowrap'

type Filtro = 'todos' | EstadoCruce

export default function InventarioEcommerce({ datos, errorPedidos }: { datos: DatosEcommerce; errorPedidos?: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [filtro, setFiltro] = useState<Filtro>('diferencia')
  const [q, setQ] = useState('')
  const [abierta, setAbierta] = useState<string | null>(null)
  const [cargando, startTransition] = useTransition()

  const { filas, canales, diasVentas } = datos

  const irA = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams(searchParams.toString())
    p.set('tab', 'ecommerce')
    for (const [k, v] of Object.entries(cambios)) { if (v === null) p.delete(k); else p.set(k, v) }
    startTransition(() => router.push(`${pathname}?${p.toString()}`))
  }

  const conteo = useMemo(() => {
    const c: Record<Filtro, number> = { todos: filas.length, cuadra: 0, diferencia: 0, solo_erp: 0, solo_shopify: 0, no_rastreado: 0 }
    filas.forEach(f => { c[f.estado]++ })
    return c
  }, [filas])

  const totales = useMemo(() => {
    let erp = 0, shop = 0, disp = 0, comp = 0, difAbs = 0
    for (const f of filas) {
      erp += f.erpEcom; shop += f.shopFisico; disp += f.shopDisponible; comp += f.shopComprometido
      if (f.estado === 'diferencia' || f.estado === 'solo_erp' || f.estado === 'solo_shopify') difAbs += Math.abs(f.diferencia)
    }
    return { erp, shop, disp, comp, difAbs }
  }, [filas])

  const ventasTotal = canales.reduce((s, c) => s + c.valor, 0)
  const ventasUnd = canales.reduce((s, c) => s + c.unidades, 0)
  const pedidosTotal = canales.reduce((s, c) => s + c.pedidos, 0)
  const colorCanal = (c: string) => CANAL_COLOR[Math.max(0, canales.findIndex(x => x.canal === c)) % CANAL_COLOR.length]

  const visibles = useMemo(() => {
    const qq = q.trim().toLowerCase()
    return filas
      .filter(f => filtro === 'todos' || f.estado === filtro)
      .filter(f => !qq || `${f.referencia} ${f.codigo} ${f.producto} ${f.color}`.toLowerCase().includes(qq))
  }, [filas, filtro, q])

  const exportar = () => {
    const rows: Record<string, string | number>[] = []
    for (const f of visibles) {
      const base = {
        'Referencia': f.referencia, 'Código ERP': f.codigo, 'Producto': f.producto, 'Color': f.color,
        'Estado': ESTADO_LABEL[f.estado], 'ERP Ecomerce (ref)': f.erpEcom, 'Shopify físico (ref)': f.shopFisico,
        'Diferencia (ref)': f.diferencia,
      }
      if (f.tallas.length === 0) rows.push({ ...base, 'Talla': '', 'SKU': '', 'Shopify físico talla': '', 'Comprometido talla': '', [`Vendidas ${diasVentas}d talla`]: '' })
      for (const t of f.tallas) {
        rows.push({ ...base, 'Talla': t.talla, 'SKU': t.sku, 'Shopify físico talla': t.fisico, 'Comprometido talla': t.comprometido, [`Vendidas ${diasVentas}d talla`]: t.vendidas })
      }
    }
    exportToExcel(rows, `ecommerce-vs-erp-${new Date().toISOString().slice(0, 10)}`, 'Ecommerce vs ERP')
  }

  const minutos = Math.max(0, Math.round((Date.now() - datos.actualizado) / 60000))

  return (
    <div>
      {/* Barra superior */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-[11px] text-[var(--text-muted)]">Ventas de los últimos</span>
        <div className="flex gap-1 p-1 rounded-[10px] bg-[var(--bg)] border border-[var(--border)]">
          {[7, 30, 60].map(d => (
            <button key={d} onClick={() => irA({ dias: String(d), sfresh: null })}
              className={`px-3 py-1 rounded-[7px] text-[12px] font-medium transition-colors ${
                diasVentas === d ? 'bg-[var(--card)] text-[var(--text)] shadow-sm border border-[var(--border)]' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}>{d} días</button>
          ))}
        </div>
        <span className="ml-auto text-[11px] text-[var(--text-muted)]">
          Shopify leído {minutos === 0 ? 'hace un momento' : `hace ${minutos} min`}
        </span>
        <button onClick={() => irA({ sfresh: String(Date.now()) })} disabled={cargando}
          className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)] disabled:opacity-60">
          {cargando ? 'Actualizando…' : '↻ Actualizar'}
        </button>
      </div>

      {errorPedidos && (
        <div className="rounded-[10px] border border-[#f59e0b55] bg-[#f59e0b14] px-4 py-3 mb-4 text-[11.5px] leading-relaxed text-[var(--text-sub)]">
          <b className="text-[var(--text)]">No se pudieron leer los pedidos de Shopify</b>, así que no se muestran las ventas por canal.
          El cruce de inventario sí está completo. Detalle: <span className="text-[var(--text-muted)]">{errorPedidos}</span>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <MetricCard label="ERP · bodega Ecomerce" value={`${fmtN(totales.erp)} und`} sub="sin tallas (FISICOB7)" />
        <MetricCard label="Shopify · stock físico" value={`${fmtN(totales.shop)} und`}
          sub={`${fmtN(totales.disp)} disponibles · ${fmtN(totales.comp)} en pedidos sin despachar`} />
        <MetricCard label="Pares en diferencia" value={`${fmtN(totales.difAbs)} und`}
          variant={totales.difAbs > 0 ? 'alert' : 'good'}
          sub={`${fmtN(conteo.diferencia + conteo.solo_erp + conteo.solo_shopify)} referencias no cuadran · neto ${totales.shop - totales.erp > 0 ? '+' : ''}${fmtN(totales.shop - totales.erp)}`} />
        <MetricCard label={`Ventas Shopify · ${diasVentas} días`} value={fmt(ventasTotal)} variant="good"
          sub={`${fmtN(ventasUnd)} und · ${fmtN(pedidosTotal)} pedidos`} />
      </div>

      {/* Canales */}
      {canales.length > 0 && (
        <Card title="Ventas por canal" subtitle={`últimos ${diasVentas} días · sin pedidos cancelados ni reembolsados`} className="mb-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {canales.map(c => {
              const pct = ventasTotal > 0 ? (c.valor / ventasTotal) * 100 : 0
              return (
                <div key={c.canal} className="rounded-[8px] border border-[var(--border)] px-3 py-2.5">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: colorCanal(c.canal) }} />
                    <span className="text-[12px] font-semibold text-[var(--text)] truncate">{c.canal}</span>
                  </div>
                  <div className="text-[16px] font-bold num text-[var(--text)]">{fmt(c.valor)}</div>
                  <div className="text-[10.5px] text-[var(--text-muted)] num">{fmtN(c.unidades)} und · {fmtN(c.pedidos)} pedidos</div>
                  <div className="mt-1.5 h-[4px] bg-[var(--bar-bg)] rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: colorCanal(c.canal) }} />
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-0.5">{pct.toFixed(0)}% del valor</div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* Cruce por referencia */}
      <Card
        title="Cruce por referencia"
        subtitle="Shopify físico (disponible + comprometido) vs ERP Ecomerce · clic para ver tallas"
        action={
          <button onClick={exportar}
            className="px-2.5 py-1 rounded-[6px] text-[11px] font-medium border border-[var(--border)] bg-[var(--bar-bg)] text-[var(--text)]">
            Exportar Excel (por talla)
          </button>
        }
      >
        <div className="flex flex-wrap gap-1.5 mb-3">
          {(['diferencia', 'solo_erp', 'solo_shopify', 'no_rastreado', 'cuadra', 'todos'] as Filtro[]).map(k => (
            <button key={k} onClick={() => setFiltro(k)}
              className={`px-2.5 py-1 rounded-pill text-[11px] font-medium border transition-colors ${
                filtro === k ? 'text-white border-transparent' : 'border-[var(--border)] text-[var(--text-sub)] hover:bg-[var(--nav-hover)]'
              }`}
              style={filtro === k ? { background: k === 'todos' ? 'var(--brand-blue)' : ESTADO_COLOR[k as EstadoCruce] } : undefined}>
              {k === 'todos' ? 'Todas' : ESTADO_LABEL[k as EstadoCruce]} · {fmtN(conteo[k])}
            </button>
          ))}
        </div>
        <input type="text" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar referencia, modelo o color…"
          className="w-full mb-3 rounded-[8px] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[12px] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--brand-blue)]" />

        <div className="table-scroll" style={{ maxHeight: 560 }}>
          <table className="w-full border-collapse text-[12px]">
            <thead className="sticky top-0 bg-[var(--card)] z-10">
              <tr>
                <th className={`${th} text-left`}>Referencia</th>
                <th className={`${th} text-left`}>Producto</th>
                <th className={`${th} text-right`}>ERP Ecomerce</th>
                <th className={`${th} text-right`}>Shopify físico</th>
                <th className={`${th} text-right`}>Comprometido</th>
                <th className={`${th} text-right`}>Diferencia</th>
                <th className={`${th} text-right`}>ERP CEDI</th>
                <th className={`${th} text-right`}>Vendidas {diasVentas}d</th>
                <th className={`${th} text-left`}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map(f => {
                const key = `${f.referencia}|${f.codigo}`
                const open = abierta === key
                return (
                  <Fragment key={key}>
                    <tr onClick={() => setAbierta(open ? null : key)}
                      className={`cursor-pointer transition-colors ${open ? 'bg-[var(--bar-bg)]' : 'hover:bg-[var(--nav-hover)]'}`}>
                      <td className={`${td} font-semibold text-[var(--text)]`}>
                        <span className="text-[var(--text-muted)] mr-1">{open ? '▾' : '▸'}</span>{f.referencia}
                      </td>
                      <td className={`${td} text-[var(--text-sub)] max-w-[240px] truncate`} title={f.producto}>
                        {f.producto}{f.color && <span className="text-[var(--text-muted)]"> · {f.color}</span>}
                      </td>
                      <td className={`${td} text-right num`}>{fmtN(f.erpEcom)}</td>
                      <td className={`${td} text-right num`}>{f.estado === 'solo_erp' || f.estado === 'no_rastreado' ? '—' : fmtN(f.shopFisico)}</td>
                      <td className={`${td} text-right num text-[var(--text-muted)]`}>{f.shopComprometido ? fmtN(f.shopComprometido) : ''}</td>
                      <td className={`${td} text-right num font-semibold ${f.diferencia < 0 ? 'text-[#ef4444]' : f.diferencia > 0 ? 'text-[#a855f7]' : 'text-[#22c55e]'}`}>
                        {f.estado === 'no_rastreado' ? '—' : f.diferencia === 0 ? '0' : `${f.diferencia > 0 ? '+' : ''}${fmtN(f.diferencia)}`}
                      </td>
                      <td className={`${td} text-right num text-[var(--text-muted)]`}>{fmtN(f.erpCedi)}</td>
                      <td className={`${td} text-right num`}>{f.ventasUnd ? fmtN(f.ventasUnd) : ''}</td>
                      <td className={td}>
                        <span className="inline-block px-2 py-0.5 rounded-pill text-[10px] font-semibold"
                          style={{ background: `${ESTADO_COLOR[f.estado]}22`, color: ESTADO_COLOR[f.estado] }}>
                          {ESTADO_LABEL[f.estado]}
                        </span>
                      </td>
                    </tr>
                    {open && (
                      <tr>
                        <td colSpan={9} className="px-[10px] py-3 border-b border-[var(--border)] bg-[var(--bg)]">
                          {f.tallas.length === 0 ? (
                            <div className="text-[11.5px] text-[var(--text-muted)]">
                              Esta referencia no está publicada en Shopify. El ERP tiene {fmtN(f.erpEcom)} und en Ecomerce.
                            </div>
                          ) : (
                            <>
                              <div className="flex flex-wrap gap-2">
                                {f.tallas.map(t => (
                                  <div key={t.sku} className="rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-2.5 py-1.5 min-w-[78px]">
                                    <div className="text-[10px] text-[var(--text-muted)]">Talla</div>
                                    <div className="text-[14px] font-bold text-[var(--text)] num">{t.talla}</div>
                                    {t.rastreado ? (
                                      <>
                                        <div className={`text-[11px] num ${t.fisico <= 0 ? 'text-[#ef4444]' : 'text-[var(--text-sub)]'}`}>{fmtN(t.fisico)} und</div>
                                        {t.comprometido > 0 && <div className="text-[10px] text-[#f59e0b] num">{t.comprometido} en pedido</div>}
                                        {t.vendidas > 0 && <div className="text-[10px] text-[#22c55e] num">{t.vendidas} vendidas</div>}
                                      </>
                                    ) : (
                                      <div className="text-[10px] text-[var(--text-muted)]">sin control</div>
                                    )}
                                  </div>
                                ))}
                              </div>
                              {Object.keys(f.ventasPorCanal).length > 0 && (
                                <div className="mt-2 text-[11px] text-[var(--text-sub)]">
                                  Ventas {diasVentas}d por canal:{' '}
                                  {Object.entries(f.ventasPorCanal).sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                                    <span key={c} className="mr-3"><span style={{ color: colorCanal(c) }}>●</span> {c}: <b className="num">{n}</b></span>
                                  ))}
                                  <span className="text-[var(--text-muted)]">· {fmt(f.ventasValor)}</span>
                                </div>
                              )}
                              <div className="mt-1 text-[10.5px] text-[var(--text-muted)]">
                                Código ERP {f.codigo || '—'} · estado en Shopify: {f.estadoShopify || '—'}
                              </div>
                            </>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
              {visibles.length === 0 && (
                <tr><td colSpan={9} className="px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">No hay referencias en este filtro</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="text-[10.5px] text-[var(--text-muted)] mt-2 leading-relaxed">
          <b>Diferencia</b> = Shopify físico − ERP Ecomerce. Negativo (rojo): el ERP tiene más pares de los que Shopify ofrece.
          Positivo (morado): Shopify ofrece pares que el ERP no tiene en Ecomerce, con riesgo de vender sin existencia.
          El ERP se actualiza con el corte diario; Shopify, en tiempo real.
        </div>
        {datos.ventasSinReferencia.length > 0 && (
          <div className="text-[10.5px] text-[var(--text-muted)] mt-1">
            Ventas que no son de una referencia del ERP:{' '}
            {datos.ventasSinReferencia.slice(0, 6).map(s => `${s.sku} (${s.unidades})`).join(', ')}
            {datos.ventasSinReferencia.length > 6 ? '…' : ''}
          </div>
        )}
      </Card>
    </div>
  )
}
