import Link from "next/link";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-fg">
          IEC Obras &amp; Servicios
        </h1>
        <p className="mt-3 text-lg text-muted">
          ERP modular para cómputo, presupuestos, precios y compras
        </p>
        <div className="mt-8">
          <Link
            href="/dashboard"
            className="inline-block rounded-lg bg-cta-bg border border-cta-border px-6 py-3 text-sm font-medium text-white transition-theme hover:brightness-110"
          >
            Ingresar al sistema
          </Link>
        </div>
      </div>
    </main>
  );
}
