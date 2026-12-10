import { Users } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { UsersManager } from "@/components/UsersManager";
import type { DivisionRow, UserListRow } from "@/lib/types";

export const dynamic = "force-dynamic";

async function loadUsersAndDivisions(): Promise<{
  users: UserListRow[];
  activeDivisions: DivisionRow[];
  errorMessage: string | null;
}> {
  const supabase = getSupabaseAdmin();

  const [usersRes, divisionsRes] = await Promise.all([
    supabase
      .from("users")
      .select(
        "id, username, full_name, role, division_id, pin_version, failed_attempts, locked_until, is_active, created_at, division:divisions(id, name)"
      )
      .order("is_active", { ascending: false })
      .order("created_at", { ascending: true }),
    supabase
      .from("divisions")
      .select("id, name, rab_budget, is_active, created_at")
      .eq("is_active", true)
      .order("name", { ascending: true }),
  ]);

  const nowMs = Date.now();
  const users: UserListRow[] = (usersRes.data ?? []).map((row) => ({
    ...row,
    is_locked:
      row.locked_until !== null && new Date(row.locked_until).getTime() > nowMs,
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
  }));

  const activeDivisions: DivisionRow[] = (divisionsRes.data ?? []).map((row) => ({
    ...row,
    rab_budget: Number(row.rab_budget ?? 0),
  }));

  return {
    users,
    activeDivisions,
    errorMessage: usersRes.error?.message ?? null,
  };
}

export default async function UsersPage() {
  const currentUser = await requireAuth(["INTI"]);
  const { users, activeDivisions, errorMessage } = await loadUsersAndDivisions();

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
          <Users className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Master Pengurus</h1>
          <p className="text-sm text-slate-600">
            Kelola akun bendahara, reset PIN (memutus sesi lama otomatis), dan nonaktifkan pengurus tanpa mengubah nama akun lama.
          </p>
        </div>
      </div>

      {errorMessage && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data pengurus: {errorMessage}
        </div>
      )}

      <UsersManager
        users={users}
        activeDivisions={activeDivisions}
        currentUserId={currentUser.id}
      />
    </div>
  );
}
