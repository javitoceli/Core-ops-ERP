import { Menu } from 'lucide-react';
import LogoutButton from '@/components/LogoutButton';
import { ThemeToggle } from '@/components/theme/ThemeToggle';

interface HeaderProps {
  onMenuToggle: () => void;
}

// Barra superior: SÓLO controles reales de usuario (tema + cerrar sesión), fijos
// a la derecha; hamburguesa de menú en mobile. El andamiaje de admin "Ver como…"
// salió de acá a un chip FLOTANTE (ver AppShell): al quitarlo no queda renglón
// vacío ni se mezcla lo temporal de dev con lo de producción.
export default function Header({ onMenuToggle }: HeaderProps) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-surface px-4">
      <div className="flex items-center gap-3">
        {/* Hamburger — solo visible en mobile */}
        <button
          onClick={onMenuToggle}
          className="rounded-input p-1.5 text-muted transition-theme duration-200 hover:bg-raise hover:text-fg lg:hidden"
          aria-label="Abrir menú"
        >
          <Menu size={20} strokeWidth={2} aria-hidden />
        </button>
      </div>

      <div className="flex items-center gap-2">
        <ThemeToggle />
        <LogoutButton />
      </div>
    </header>
  );
}
