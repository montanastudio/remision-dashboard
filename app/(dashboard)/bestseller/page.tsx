import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { getPermissions, canAccess } from '@/lib/permissions'
import { getSheetData, rowsToObjects } from '@/lib/sheets'
import Card from '@/components/Card'
import { bestsellerConfigurado, getDatosBestseller } from '@/lib/bestseller'
import { analizarBestseller, DP_BESTSELLER } from '@/lib/bestseller-analisis'
import { armarConsignacion } from '@/lib/consignacion'
import BestsellerCliente from './BestsellerCliente'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export default async function BestsellerPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>
}) {
  const session = await getServerSession(authOptions)
  const role = (session?.user as { role?: string })?.role ?? ''
  if (!canAccess(role, 'bestseller', await getPermissions())) redirect('/resumen')

  const forzar = !!searchParams.bfresh

  let contenido: React.ReactNode
  if (!bestsellerConfigurado()) {
    contenido = (
      <Card title="Bestseller no está conectado" subtitle="falta configurar el reporte">
        <div className="text-[12px] text-[var(--text-sub)] leading-relaxed">
          Agrega en las variables de entorno <code>BESTSELLER_PBI_KEY</code> (el valor &quot;k&quot; del link del
          reporte de Power BI de Bestseller) y vuelve a desplegar.
        </div>
      </Card>
    )
  } else {
    try {
      const [bs, kardex, ventas] = await Promise.all([
        getDatosBestseller(forzar),
        getSheetData('RAW_Kardex').then(rowsToObjects).catch(e => { console.error('[Bestseller] RAW_Kardex:', e); return [] }),
        getSheetData('RAW_Ventas').then(rowsToObjects).catch(e => { console.error('[Bestseller] RAW_Ventas:', e); return [] }),
      ])
      const consig = armarConsignacion(kardex, ventas)
      const movsSB = consig.movs.filter(m => m.dpRaw === DP_BESTSELLER)
      const datos = analizarBestseller(bs, movsSB, consig.productos)
      contenido = <BestsellerCliente datos={datos} sinKardex={kardex.length === 0} />
    } catch (e) {
      console.error('[Bestseller]', e)
      contenido = (
        <Card title="No se pudo leer el reporte de Bestseller" subtitle="revisa el link de Power BI">
          <div className="text-[12px] text-[#ef4444]">{e instanceof Error ? e.message : String(e)}</div>
        </Card>
      )
    }
  }

  return (
    <div className="fade-in-up">
      <div className="text-[11px] font-semibold uppercase tracking-[1px] text-[var(--text-muted)] mb-3">
        Cliente consignación · Bestseller / Payless
      </div>
      {contenido}
    </div>
  )
}
