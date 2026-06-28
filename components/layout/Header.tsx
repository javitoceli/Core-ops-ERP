import { Menu } from 'lucide-react';

interface HeaderProps {
  onMenuToggle: () => void;
}

// Barra superior mínima: sólo la hamburguesa de menú en mobile. Los controles
// reales de usuario (cambiar tema + cerrar sesión) ya NO viven acá: pasaron al
// control de cuenta al pie del sidebar (ver AccountMenu). El andamiaje de admin
// "Ver como…" es un chip FLOTANTE (ver AppShell).
export default function Header({ onMenuToggle }: HeaderProps) {
  return (
    <header className="flex h-14 shrink-0 items-center border-b border-line bg-surface px-4">
      {/* Hamburger — solo visible en mobile */}
      <button
        onClick={onMenuToggle}
        className="rounded-input p-1.5 text-muted transition-theme duration-200 hover:bg-raise hover:text-fg lg:hidden"
        aria-label="Abrir menú"
      >
        <Menu size={20} strokeWidth={2} aria-hidden />
      </button>
    </header>
  );
}
