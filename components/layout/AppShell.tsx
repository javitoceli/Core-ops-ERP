'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Menu } from 'lucide-react';
import Sidebar from './Sidebar';
import NavViewSwitcher from './NavViewSwitcher';
import { NavViewProvider } from './NavViewContext';
import { EditableFieldsBehavior } from '@/components/EditableFieldsBehavior';

export default function AppShell({
  children,
  userEmail,
}: {
  children: React.ReactNode;
  userEmail: string | null;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const pathname = usePathname();

  // El workspace de cómputo de revisión tiene su propio layout sin sidebar
  if (pathname.includes('/revisiones/')) {
    return (
      <>
        <EditableFieldsBehavior />
        {children}
      </>
    );
  }

  return (
    <NavViewProvider>
      <EditableFieldsBehavior />
      <div className="flex h-screen overflow-hidden bg-bg">
        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          userEmail={userEmail}
        />

        <div className="relative flex flex-1 flex-col overflow-hidden min-w-0">
          {/* Sin barra superior: el área de trabajo ocupa todo el alto. La
              hamburguesa de mobile pasa a un botón FLOTANTE (en desktop el sidebar
              es fijo y no hace falta), así no queda una barra vacía en desktop. */}
          <button
            type="button"
            onClick={() => setSidebarOpen((prev) => !prev)}
            aria-label="Abrir menú"
            className="fixed left-3 top-3 z-30 rounded-input border border-line-2 bg-surface/90 p-1.5 text-muted shadow-pop backdrop-blur transition-theme hover:bg-raise hover:text-fg lg:hidden"
          >
            <Menu size={20} strokeWidth={2} aria-hidden />
          </button>
          <main className="flex-1 overflow-y-auto">
            {children}
          </main>
        </div>
      </div>

      {/* Andamiaje de admin: "Ver como…" como chip FLOTANTE (sólo-dev), separado
          de los controles reales de usuario de la barra superior. */}
      <NavViewSwitcher />
    </NavViewProvider>
  );
}
