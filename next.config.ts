import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // Adjuntos (consultas y facturas) viajan por Server Action con FormData.
      // Default de Next = 1 MB. Se sube a 4 MB: es el máximo declarado por
      // lib/consultaAttachments y lib/orderInvoices, y queda debajo del techo
      // de 4,5 MB por request de las funciones de Vercel.
      bodySizeLimit: '4mb',
    },
  },
};

export default nextConfig;
