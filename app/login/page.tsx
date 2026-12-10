import { redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { getSession, hasAnyUser } from "@/lib/auth";
import { LoginForm } from "@/components/LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getSession();
  if (session) {
    redirect("/");
  }

  const initialized = await hasAnyUser();
  if (!initialized) {
    redirect("/setup");
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-akiba-canvas px-4 py-10">
      <div className="w-full max-w-sm overflow-hidden rounded-2xl border-2 border-[#181a63]/20 bg-white shadow-[5px_5px_0px_#181a63]">
        <div className="h-2 w-full akiba-stripe" />
        <div className="p-6 sm:p-8">
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#181a63] text-[#84d4ea] shadow-[3px_3px_0px_#f43f8e]">
              <Wallet className="h-6 w-6" />
            </div>
            <span className="mb-1.5 inline-flex items-center rounded-full bg-[#e0f5fb] border border-[#84d4ea] px-2.5 py-0.5 text-[10px] font-bold text-[#181a63]">
              NNM 18 · AKIBA NO YUME (平成22年)
            </span>
            <h1 className="akiba-display text-xl text-[#181a63]">NNM Treasurer</h1>
            <p className="mt-1 text-sm text-slate-600">
              Masuk dengan username dan PIN 6 digit pengurus.
            </p>
          </div>

          <LoginForm />

          <p className="mt-5 text-center text-xs text-slate-500">
            Salah PIN 5 kali berturut-turut akan mengunci akun selama 15 menit.
          </p>
        </div>
      </div>
    </main>
  );
}
