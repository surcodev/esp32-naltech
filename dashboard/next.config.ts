import type { NextConfig } from "next";

const config: NextConfig = {
  // Módulo nativo (ODBC): se carga desde node_modules, no se empaqueta
  serverExternalPackages: ["msnodesqlv8"],
  turbopack: { root: __dirname },
  // Oculta el botón «N» de Next.js, que tapa textos. Los errores se siguen mostrando.
  devIndicators: false,
  // En desarrollo Next.js solo acepta "localhost". Sin esto la página queda en "Conectando" al abrirla por
  // 127.0.0.1 o desde otro equipo de la red. Si la red cambia, actualizar el rango.
  allowedDevOrigins: ["127.0.0.1", "192.168.100.*"],
};

export default config;
