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
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-sm">
            <Wallet className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">NNM Treasurer</h1>
          <p className="mt-1 text-sm text-slate-600">
            Masuk dengan username dan PIN 6 digit pengurus.
          </p>
        </div>

        <LoginForm />

        <p className="mt-5 text-center text-xs text-slate-500">
          Salah PIN 5 kali berturut-turut akan mengunci akun selama 15 menit.
        </p>
      </div>
    </main>
  );
}
