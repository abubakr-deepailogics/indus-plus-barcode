import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/features/auth/context/auth-context";
import { AuthGuard } from "@/features/auth/components/AuthGuard";
import { WorkOrderProvider } from "@/lib/work-order-context";
import { DepartmentProvider } from "@/lib/department-context";

// Self-hosted (variable fonts from google/fonts, OFL; licenses beside them) so
// the build never fetches from Google: Google sometimes serves /l/font?kit=
// URLs that Turbopack's next/font/google fails on (vercel/next.js#99114), and
// the factory server's build shouldn't depend on internet access anyway.
const plusJakartaSans = localFont({
  src: "../assets/fonts/PlusJakartaSans-Variable.ttf",
  variable: "--font-sans",
  weight: "200 800",
  display: "swap",
});

const geistMono = localFont({
  src: "../assets/fonts/GeistMono-Variable.ttf",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Indus Plus Ltd Dashboard",
  description: "Indus Plus Ltd apparel industrial engineering system.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#f8fafc]">
        <DepartmentProvider>
          <AuthProvider>
            <WorkOrderProvider>
              <AuthGuard>{children}</AuthGuard>
            </WorkOrderProvider>
          </AuthProvider>
        </DepartmentProvider>
      </body>
    </html>
  );
}
