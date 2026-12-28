import type { NextConfig } from "next";

const config: NextConfig = {
  // Módulo nativo (ODBC): se carga desde node_modules, no se empaqueta
  serverExternalPackages: ["msnodesqlv8"],
  turbopack: { root: __dirname },
};

export default config;
