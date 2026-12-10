import { ReceiptText } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { CashManager } from "@/components/CashManager";
import type {
  CashAccountRow,
  DivisionRow,
  FineAndSettlementRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function CashPage() {
  const user = await requireAuth(["INTI", "DIVISI"]);
  const supabase = getSupabaseAdmin();

  let membersQuery = supabase
    .from("members")
    .select(
      "id, full_name, nim, division_id, status, exited_at, created_at, division:divisions(id, name)"
    )
    .order("status", { ascending: true })
    .order("full_name", { ascending: true });

  let accountsQuery = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at, division:divisions(id, name)"
    )
    .eq("is_active", true)
    .order("wallet_group", { ascending: true })
    .order("name", { ascending: true });

  if (user.role === "DIVISI") {
    if (user.divisionId) {
      membersQuery = membersQuery.eq("division_id", user.divisionId);
      accountsQuery = accountsQuery
        .eq("wallet_group", "DIVISI_WALLET")
        .eq("division_id", user.divisionId);
    } else {
      membersQuery = membersQuery.eq("id", "00000000-0000-0000-0000-000000000000");
      accountsQuery = accountsQuery.eq("id", "00000000-0000-0000-0000-000000000000");
    }
  } else {
    accountsQuery = accountsQuery.in("wallet_group", ["DIVISI_WALLET", "INTI_WALLET"]);
  }

  const [membersRes, divisionsRes, accountsRes, settings] = await Promise.all([
    membersQuery,
    supabase
      .from("divisions")
      .select("id, name, rab_budget, is_active, created_at")
      .order("name", { ascending: true }),
    accountsQuery,
    getFeeSettingsConfig(),
  ]);

  const members: MemberRow[] = (membersRes.data ?? []).map((row) => ({
    ...row,
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
  }));

  const memberIds = members.map((m) => m.id);

  let waivers: MemberWaiverRow[] = [];
  let payments: MemberPaymentRow[] = [];
  let fines: FineAndSettlementRow[] = [];

  if (memberIds.length > 0) {
    const [waiversRes, paymentsRes, finesRes] = await Promise.all([
      supabase
        .from("member_waivers")
        .select(
          "id, member_id, fee_type, reduced_amount, effective_from_month, reason, created_by, created_at"
        )
        .in("member_id", memberIds)
        .order("effective_from_month", { ascending: false }),
      supabase
        .from("member_payments")
        .select(
          "id, member_id, fee_type, period_month, amount, payment_method, cash_account_id, status, settlement_batch_id, is_historical, recorded_by, void_reason, created_at, member:members(id, full_name, nim, division_id, division:divisions(id, name)), cash_account:cash_accounts(id, name, wallet_group)"
        )
        .in("member_id", memberIds)
        .order("created_at", { ascending: false })
        .limit(500),
      supabase
        .from("fines_and_settlements")
        .select(
          "id, member_id, type, reference_id, original_amount, adjusted_amount, paid_amount, status, notes, created_by, created_at"
        )
        .in("member_id", memberIds)
        .order("created_at", { ascending: false }),
    ]);

    waivers = (waiversRes.data ?? []).map((w) => ({
      ...w,
      reduced_amount: Number(w.reduced_amount ?? 0),
    }));

    payments = (paymentsRes.data ?? []).map((p) => {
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
        member: rawMember ? { ...rawMember, division: memberDiv } : null,
        cash_account: rawAcc,
      };
    });

    fines = (finesRes.data ?? []).map((f) => ({
      ...f,
      original_amount: Number(f.original_amount ?? 0),
      adjusted_amount: Number(f.adjusted_amount ?? 0),
      paid_amount: Number(f.paid_amount ?? 0),
    }));
  }

  const divisions: DivisionRow[] = (divisionsRes.data ?? []).map((d) => ({
    ...d,
    rab_budget: Number(d.rab_budget ?? 0),
  }));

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
            Catat pembayaran Tahap 1 (tanpa unggah foto), pantau matriks iuran {settings.periodMonths}{" "}
            bulan, dan kelola pelunasan Exit Settlement.
          </p>
        </div>
      </div>

      {membersRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data kas anggota: {membersRes.error.message}
        </div>
      )}

      <CashManager
        userRole={user.role}
        members={members}
        divisions={divisions}
        waivers={waivers}
        payments={payments}
        fines={fines}
        accounts={accounts}
        settings={settings}
      />
    </div>
  );
}
