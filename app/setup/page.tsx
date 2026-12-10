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
    <main className="flex min-h-screen flex-col items-center justify-center bg-akiba-canvas px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border-2 border-[#181a63]/20 bg-white shadow-[5px_5px_0px_#181a63]">
        <div className="h-2 w-full akiba-stripe" />
        <div className="p-6 sm:p-8">
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#181a63] text-[#84d4ea] shadow-[3px_3px_0px_#f43f8e]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <span className="inline-flex items-center rounded-full bg-[#e0f5fb] border border-[#84d4ea] px-3 py-0.5 text-[11px] font-bold text-[#181a63] mb-2">
              NNM 18 · Bootstrap Sekali Pakai
            </span>
            <h1 className="akiba-display text-xl text-[#181a63]">Inisialisasi Akun INTI</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Buat akun Bendahara Inti pertama. Setelah akun dibuat, halaman ini otomatis terkunci
              permanen.
            </p>
          </div>

          <SetupForm />
        </div>
      </div>
    </main>
  );
}
