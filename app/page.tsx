import Link from "next/link";

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold tracking-tight text-gray-900">
          IEC Obras &amp; Servicios
        </h1>
        <p className="mt-3 text-lg text-gray-500">
          ERP modular para cómputo, presupuestos, precios y compras
        </p>
        <div className="mt-8">
          <Link
            href="/dashboard"
            className="inline-block rounded-lg bg-gray-900 px-6 py-3 text-sm font-medium text-white transition-colors hover:bg-gray-700"
          >
            Ingresar al sistema
          </Link>
        </div>
      </div>
    </main>
  );
}
