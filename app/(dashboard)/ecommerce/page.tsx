import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { getPermissions, canAccess } from '@/lib/permissions'
import Card from '@/components/Card'
import { shopifyConfigurado, getVariantesShopify, getPedidosShopify } from '@/lib/shopify'
import { armarMovimiento } from '@/lib/ecommerce-canal'
import EcommerceCanal from './EcommerceCanal'

export const dynamic = 'force-dynamic'

const VENTANAS = [7, 15, 30, 60]

export default async function EcommercePage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>
}) {
  const session = await getServerSession(authOptions)
  const role = (session?.user as { role?: string })?.role ?? ''
  const perms = await getPermissions()
  if (!canAccess(role, 'ecommerce', perms)) redirect('/resumen')

  const sp = (k: string) => (Array.isArray(searchParams[k]) ? searchParams[k]![0] : searchParams[k] ?? undefined)
  const pedido = parseInt(sp('dias') ?? '30', 10)
  const dias = VENTANAS.includes(pedido) ? pedido : 30
  const forzar = !!sp('sfresh')

  let contenido: React.ReactNode
  if (!shopifyConfigurado()) {
    contenido = (
      <Card title="Shopify no está conectado" subtitle="falta configurar las credenciales">
        <div className="text-[12px] text-[var(--text-sub)] leading-relaxed">
          Agrega en las variables de entorno <code>SHOPIFY_STORE_DOMAIN</code>, <code>SHOPIFY_CLIENT_ID</code> y{' '}
          <code>SHOPIFY_CLIENT_SECRET</code> y vuelve a desplegar.
        </div>
      </Card>
    )
  } else {
    try {
      // Siempre se leen 60 días (lo máximo que entrega Shopify): así hay
      // período anterior para comparar y los pedidos por despachar completos.
      const [pedidos, variantes] = await Promise.all([
        getPedidosShopify(60, forzar),
        getVariantesShopify(forzar).catch((e: unknown) => {
          console.error('[Ecommerce] Shopify variantes:', e)
          return { data: null, ts: Date.now(), error: e instanceof Error ? e.message : String(e) }
        }),
      ])
      const datos = armarMovimiento(pedidos.data, variantes.data, dias, pedidos.ts)
      contenido = <EcommerceCanal datos={datos} errorInventario={'error' in variantes ? variantes.error : undefined} />
    } catch (e) {
      console.error('[Ecommerce] Shopify:', e)
      contenido = (
        <Card title="No se pudo leer Shopify" subtitle="revisa la conexión">
          <div className="text-[12px] text-[#ef4444]">{e instanceof Error ? e.message : String(e)}</div>
        </Card>
      )
    }
  }

  return (
    <div className="fade-in-up">
      <div className="text-[11px] font-semibold uppercase tracking-[1px] text-[var(--text-muted)] mb-3">
        Canal ecommerce · Shopify
      </div>
      {contenido}
    </div>
  )
}
