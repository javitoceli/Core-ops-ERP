'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import Sidebar from './Sidebar';
import Header from './Header';
import { NavViewProvider } from './NavViewContext';

export default function AppShell({ children }: { children: React.ReactNode }) {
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
        />

        <div className="flex flex-1 flex-col overflow-hidden min-w-0">
          <Header onMenuToggle={() => setSidebarOpen((prev) => !prev)} />
          <main className="flex-1 overflow-y-auto">
            {children}
          </main>
        </div>
      </div>
    </NavViewProvider>
  );
}
