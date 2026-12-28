import type { Metadata } from "next";
import { ProveedorDatos } from "@/components/Datos";
import { Marco } from "@/components/Marco";
import "./globals.css";

export const metadata: Metadata = { title: "Naltech | Extrusora de alimento para camarón", description: "OEE y sensores en tiempo real (demo con datos simulados)" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <ProveedorDatos>
          <Marco>{children}</Marco>
        </ProveedorDatos>
      </body>
    </html>
  );
}
