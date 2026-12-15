'use client'

import Link from 'next/link'

const TABS = [
  { key: 'bodegas',   label: 'Bodegas',         href: '/inventario' },
  { key: 'saldos',    label: 'Saldos Físicos',  href: '/inventario?tab=saldos' },
  { key: 'sin-rotar', label: 'Sin Rotar',       href: '/inventario?tab=sin-rotar' },
  { key: 'kardex',    label: 'Kardex',          href: '/inventario?tab=kardex' },
  { key: 'consignacion', label: 'Consignación', href: '/inventario?tab=consignacion' },
  { key: 'ecommerce', label: 'Ecommerce vs ERP', href: '/inventario?tab=ecommerce' },
]

export default function TabsInventario({ activeTab }: { activeTab: string }) {
  return (
    <div className="flex gap-1 mb-4 p-1 rounded-[10px] bg-[var(--bg)] border border-[var(--border)] w-fit">
      {TABS.map(t => (
        <Link
          key={t.key}
          href={t.href}
          className={`px-4 py-1.5 rounded-[7px] text-[12px] font-medium transition-colors whitespace-nowrap ${
            activeTab === t.key
              ? 'bg-[var(--card)] text-[var(--text)] shadow-sm border border-[var(--border)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text)]'
          }`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  )
}
