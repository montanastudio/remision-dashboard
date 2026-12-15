import Link from 'next/link'
import Card from '@/components/Card'
import { fmt, fmtN } from '@/lib/format'
import { shopifyConfigurado, getPedidosShopify } from '@/lib/shopify'
import { armarMovimiento, variacion } from '@/lib/ecommerce-canal'

/**
 * Sección "Ecommerce" del Resumen: últimos 30 días de Shopify.
 * Se renderiza dentro de un <Suspense> para que el Resumen no espere a Shopify.
 * No usa el filtro de período del Resumen: Shopify solo entrega 60 días.
 */
export default async function SeccionEcommerce() {
  if (!shopifyConfigurado()) return null

  let datos
  try {
    const pedidos = await Promise.race([
      getPedidosShopify(60),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Shopify tardó demasiado')), 15_000)),
    ])
    datos = armarMovimiento(pedidos.data, null, 30, pedidos.ts)
  } catch (e) {
    console.error('[Resumen] Ecommerce:', e)
    return (
      <Card title="Ecommerce" subtitle="no se pudo leer Shopify" className="mb-4">
        <div className="text-[12px] text-[var(--text-muted)]">{e instanceof Error ? e.message : String(e)}</div>
      </Card>
    )
  }

  const { actual, anterior, canales, pendientesTotal, pendientes } = datos
  const v = variacion(actual.ventas, anterior?.ventas)
  const viejos = pendientes.filter(p => p.dias >= 2).length

  const stats = [
    {
      l: 'Ventas', v: fmt(actual.ventas),
      s: v == null ? 'sin base de comparación' : `${v >= 0 ? '▲' : '▼'} ${Math.abs(v * 100).toFixed(0)}% vs 30 días anteriores`,
      c: v == null ? undefined : v >= 0 ? '#16a34a' : '#dc2626',
    },
    { l: 'Pedidos', v: fmtN(actual.pedidos), s: `${fmtN(actual.unidades)} unidades` },
    { l: 'Ticket promedio', v: fmt(actual.ticket), s: 'por pedido' },
    {
      l: 'Por despachar', v: `${fmtN(pendientesTotal.pedidos)} pedidos`,
      s: pendientesTotal.pedidos === 0 ? 'todo despachado' : `${viejos} con 2+ días`,
      c: viejos > 0 ? '#dc2626' : undefined,
    },
  ]

  return (
    <Card title="Ecommerce" subtitle="Shopify · últimos 30 días · no usa el filtro de período"
      className="mb-4"
      action={<Link href="/ecommerce" className="text-[11.5px] font-semibold text-[#3b82f6] hover:underline">Ver canal →</Link>}>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        {stats.map(x => (
          <div key={x.l} className="rounded-[10px] bg-[var(--bg)] px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{x.l}</div>
            <div className="text-[16px] font-bold num text-[var(--text)] truncate">{x.v}</div>
            <div className="text-[10.5px] font-medium" style={{ color: x.c ?? 'var(--text-muted)' }}>{x.s}</div>
          </div>
        ))}
      </div>

      {canales.length > 0 && (
        <>
          <div className="flex h-[10px] rounded-full overflow-hidden gap-[2px] mb-3" role="img"
            aria-label={canales.map(c => `${c.label} ${(c.pct * 100).toFixed(0)}%`).join(', ')}>
            {canales.map(c => (
              <div key={c.canal} style={{ width: `${c.pct * 100}%`, background: c.color }} title={`${c.label}: ${fmt(c.ventas)}`} />
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5">
            {canales.map(c => (
              <div key={c.canal} className="flex items-center gap-2 text-[12px]">
                <span className="w-2.5 h-2.5 rounded-[3px] flex-shrink-0" style={{ background: c.color }} />
                <span className="text-[var(--text-sub)] flex-1 truncate">{c.label}</span>
                <span className="num text-[var(--text-muted)] text-[11px]">{fmtN(c.pedidos)} ped.</span>
                <span className="num font-semibold text-[var(--text)] w-[92px] text-right">{fmt(c.ventas)}</span>
                <span className="num text-[var(--text-muted)] text-[11px] w-[34px] text-right">{(c.pct * 100).toFixed(0)}%</span>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  )
}
