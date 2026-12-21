import { ReceiptText } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { getCachedDivisions, getCachedMembers } from "@/lib/reference-cache";
import { CashManager } from "@/components/CashManager";
import type {
  CashAccountRow,
  DivisionRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function CashPage() {
  const user = await requireAuth(["INTI", "DIVISI"]);
  const supabase = getSupabaseAdmin();

  const IMPOSSIBLE_UUID = "00000000-0000-0000-0000-000000000000";

  let accountsQuery = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at, division:divisions(id, name)"
    )
    .eq("is_active", true)
    .order("wallet_group", { ascending: true })
    .order("name", { ascending: true });

  let waiversQuery = supabase
    .from("member_waivers")
    .select(
      "id, member_id, fee_type, reduced_amount, effective_from_month, reason, created_by, created_at, member:members!inner(status, division_id)"
    )
    .eq("member.status", "ACTIVE")
    .order("effective_from_month", { ascending: false });

  let paymentsQuery = supabase
    .from("member_payments")
    .select(
      "id, member_id, fee_type, period_month, amount, payment_method, cash_account_id, proof_image_path, status, settlement_batch_id, is_historical, recorded_by, void_reason, created_at, member:members!inner(id, full_name, nim, division_id, status, division:divisions(id, name)), cash_account:cash_accounts(id, name, wallet_group)"
    )
    .eq("member.status", "ACTIVE")
    .in("fee_type", ["KAS_PLENO", "KAS_DIVISI", "SERAGAM"])
    .order("created_at", { ascending: false })
    .limit(1000);

  if (user.role === "DIVISI") {
    if (user.divisionId) {
      accountsQuery = accountsQuery
        .eq("wallet_group", "DIVISI_WALLET")
        .eq("division_id", user.divisionId);
      waiversQuery = waiversQuery.eq("member.division_id", user.divisionId);
      paymentsQuery = paymentsQuery.eq("member.division_id", user.divisionId);
    } else {
      accountsQuery = accountsQuery.eq("id", IMPOSSIBLE_UUID);
      waiversQuery = waiversQuery.eq("id", IMPOSSIBLE_UUID);
      paymentsQuery = paymentsQuery.eq("id", IMPOSSIBLE_UUID);
    }
  } else {
    accountsQuery = accountsQuery.in("wallet_group", ["DIVISI_WALLET", "INTI_WALLET"]);
  }

  const [allMembers, divisions, accountsRes, settings, waiversRes, paymentsRes] =
    await Promise.all([
      getCachedMembers(),
      getCachedDivisions(),
      accountsQuery,
      getFeeSettingsConfig(),
      waiversQuery,
      paymentsQuery,
    ]);

  // Exclude EXITED/inactive members automatically & scope by role
  const members: MemberRow[] = allMembers.filter((m) => {
    if (m.status !== "ACTIVE") return false;
    if (user.role === "DIVISI") {
      return Boolean(user.divisionId && m.division_id === user.divisionId);
    }
    return true;
  });

  const waivers: MemberWaiverRow[] = (waiversRes.data ?? []).map((w) => ({
    id: w.id,
    member_id: w.member_id,
    fee_type: w.fee_type,
    reduced_amount: Number(w.reduced_amount ?? 0),
    effective_from_month: w.effective_from_month,
    reason: w.reason,
    created_by: w.created_by,
    created_at: w.created_at,
  }));

  const payments: MemberPaymentRow[] = (paymentsRes.data ?? []).map((p) => {
    const rawMember = Array.isArray(p.member) ? p.member[0] ?? null : p.member ?? null;
    const memberDiv = rawMember
      ? Array.isArray(rawMember.division)
        ? rawMember.division[0] ?? null
        : rawMember.division ?? null
      : null;
    const rawAcc = Array.isArray(p.cash_account)
      ? p.cash_account[0] ?? null
      : p.cash_account ?? null;

    return {
      ...p,
      amount: Number(p.amount ?? 0),
      proof_image_path: p.proof_image_path ?? null,
      member: rawMember
        ? {
            id: rawMember.id,
            full_name: rawMember.full_name,
            nim: rawMember.nim,
            division_id: rawMember.division_id,
            division: memberDiv,
          }
        : null,
      cash_account: rawAcc,
    };
  });

  const accounts: CashAccountRow[] = (accountsRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
    division: Array.isArray(a.division) ? a.division[0] ?? null : a.division ?? null,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
          <ReceiptText className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Kas Rutin &amp; Buku Iuran Anggota</h1>
          <p className="text-sm text-slate-600">
            Pelunasan Kas Pleno &amp; Kas Divisi multi-periode penuh (tanpa cicilan parsial) untuk{" "}
            {settings.periodMonths} bulan, serta iuran Seragam. Pelunasan denda &amp; Exit
            Settlement terpusat di halaman <strong>Denda &amp; Piutang</strong>.
          </p>
        </div>
      </div>

      {paymentsRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data kas anggota: {paymentsRes.error.message}
        </div>
      )}

      <CashManager
        userRole={user.role}
        members={members}
        divisions={divisions}
        waivers={waivers}
        payments={payments}
        accounts={accounts}
        settings={settings}
      />
    </div>
  );
}
