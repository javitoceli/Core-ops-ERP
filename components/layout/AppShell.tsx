'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import Header from './Header';
import NavViewSwitcher from './NavViewSwitcher';
import { NavViewProvider } from './NavViewContext';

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
    return <>{children}</>;
  }

  return (
    <NavViewProvider>
      <div className="flex h-screen overflow-hidden bg-bg">
        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          userEmail={userEmail}
        />

        <div className="flex flex-1 flex-col overflow-hidden min-w-0">
          <Header onMenuToggle={() => setSidebarOpen((prev) => !prev)} />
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
