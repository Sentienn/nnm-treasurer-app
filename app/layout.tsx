import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NNM Treasurer — Manajemen Keuangan Organisasi",
  description: "Sistem manajemen keuangan organisasi periode 7 bulan (mobile-first).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900 flex flex-col">
        {children}
      </body>
    </html>
  );
}
