import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { hasAnyUser } from "@/lib/auth";
import { SetupForm } from "@/components/SetupForm";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const alreadyInitialized = await hasAnyUser();
  if (alreadyInitialized) {
    redirect("/login");
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-sm">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <span className="inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 mb-2">
            Bootstrap Sekali Pakai
          </span>
          <h1 className="text-xl font-bold text-slate-900">Inisialisasi Akun INTI</h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Buat akun Bendahara Inti pertama. Setelah akun dibuat, halaman ini otomatis terkunci permanen.
          </p>
        </div>

        <SetupForm />
      </div>
    </main>
  );
}
