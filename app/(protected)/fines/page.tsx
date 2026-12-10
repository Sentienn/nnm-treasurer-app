import { Scale } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { FinesManager } from "@/components/FinesManager";
import type {
  CashAccountRow,
  DivisionRow,
  FineWithMemberRow,
  MemberRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function FinesPage() {
  // Strictly follow AGENTS.md: role DANUS has NO access to /fines
  const user = await requireAuth(["INTI", "DIVISI"]);
  const supabase = getSupabaseAdmin();

  let accountsQuery = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
    )
    .in("wallet_group", ["INTI_WALLET", "DIVISI_WALLET"])
    .eq("is_active", true)
    .order("name", { ascending: true });

  if (user.role === "DIVISI") {
    accountsQuery = accountsQuery
      .eq("wallet_group", "DIVISI_WALLET")
      .eq("division_id", user.divisionId ?? "00000000-0000-0000-0000-000000000000");
  }

  const [finesRes, membersRes, divisionsRes, accountsRes] = await Promise.all([
    supabase
      .from("fines_and_settlements")
      .select(
        "id, member_id, type, reference_id, original_amount, adjusted_amount, paid_amount, status, notes, created_by, created_at, member:members!inner(id, full_name, nim, division_id, status, division:divisions(id, name)), creator:users!fines_and_settlements_created_by_fkey(id, full_name)"
      )
      .order("created_at", { ascending: false })
      .limit(200),
    user.role === "INTI"
      ? supabase
          .from("members")
          .select(
            "id, full_name, nim, division_id, status, exited_at, created_at, division:divisions(id, name)"
          )
          .order("full_name", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("divisions")
      .select("id, name, rab_budget, is_active, created_at")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    accountsQuery,
  ]);

  const fines: FineWithMemberRow[] = (finesRes.data ?? [])
    .map((f) => {
      const rawMember = Array.isArray(f.member) ? f.member[0] ?? null : f.member ?? null;
      const memberDiv = rawMember
        ? Array.isArray(rawMember.division)
          ? rawMember.division[0] ?? null
          : rawMember.division ?? null
        : null;
      const creator = Array.isArray(f.creator) ? f.creator[0] ?? null : f.creator ?? null;

      return {
        ...f,
        original_amount: Number(f.original_amount ?? 0),
        adjusted_amount: Number(f.adjusted_amount ?? 0),
        paid_amount: Number(f.paid_amount ?? 0),
        member: rawMember ? { ...rawMember, division: memberDiv } : null,
        creator,
      };
    })
    .filter((f) => (user.role === "DIVISI" ? f.member?.division_id === user.divisionId : true));

  const members: MemberRow[] = (membersRes.data ?? []).map((m) => ({
    ...m,
    division: Array.isArray(m.division) ? m.division[0] ?? null : m.division ?? null,
  }));

  const divisions: DivisionRow[] = (divisionsRes.data ?? []).map((d) => ({
    ...d,
    rab_budget: Number(d.rab_budget ?? 0),
  }));

  const cashAccounts: CashAccountRow[] = (accountsRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
          <Scale className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Denda, Piutang Danus &amp; Exit Settlement</h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? "Kelola seluruh tagihan denda telat Danus, piutang Danus, denda manual, exit settlement, pelunasan, serta keringanan/penghapusan."
              : `Daftar tagihan denda & piutang anggota Divisi ${user.divisionName ?? ""} beserta pencatatan pelunasan.`}
          </p>
        </div>
      </div>

      {finesRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data denda &amp; piutang: {finesRes.error.message}
        </div>
      )}

      <FinesManager
        userRole={user.role}
        fines={fines}
        members={members}
        divisions={divisions}
        cashAccounts={cashAccounts}
      />
    </div>
  );
}
