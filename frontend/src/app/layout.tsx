import type { Metadata } from "next";
import { Libre_Baskerville, Montserrat } from "next/font/google";
import { AuthProvider } from "@/lib/auth";
import { SIDEBAR_INIT_SCRIPT } from "@/lib/sidebar-script";
import "./globals.css";

// Montserrat is the typeface printed on the certificates; Libre Baskerville
// echoes the serif "CERTIFICADO" heading of the template.
const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
});

const baskerville = Libre_Baskerville({
  variable: "--font-baskerville",
  subsets: ["latin"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "Certificados · Rio Pomba Valley",
  description: "Emissão, assinatura e separação dos certificados dos cursos do ecossistema Rio Pomba Valley",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="pt-BR"
      className={`${montserrat.variable} ${baskerville.variable} h-full antialiased`}
      // data-sidebar is set by the script below before hydration
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
