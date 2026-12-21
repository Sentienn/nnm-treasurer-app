import { ArrowLeftRight } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { getCachedDivisions } from "@/lib/reference-cache";
import { SettlementsManager } from "@/components/SettlementsManager";
import type {
  CashAccountRow,
  DivisionRow,
  ExternalIncomeRow,
  MemberPaymentRow,
  SettlementBatchRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SettlementsPage() {
  const user = await requireAuth(["INTI", "DIVISI", "DANUS"]);
  const supabase = getSupabaseAdmin();

  let batchesQuery = supabase
    .from("settlement_batches")
    .select(
      "id, source_wallet, division_id, source_account_id, target_account_id, submitted_by, total_amount, admin_fee_deduction, net_received, method, proof_image_path, status, verified_by, verified_at, rejection_reason, ai_verification_status, ai_detected_amount, created_at, division:divisions(id, name), source_account:cash_accounts!settlement_batches_source_account_id_fkey(id, name, current_balance), target_account:cash_accounts!settlement_batches_target_account_id_fkey(id, name, account_type), submitter:users!settlement_batches_submitted_by_fkey(id, full_name), verifier:users!settlement_batches_verified_by_fkey(id, full_name)"
    )
    .order("created_at", { ascending: false })
    .limit(100);

  let divisiAccountsQuery = supabase
    .from("cash_accounts")
    .select(
      "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
    )
    .eq("wallet_group", "DIVISI_WALLET")
    .eq("is_active", true)
    .order("name", { ascending: true });

  if (user.role === "DIVISI") {
    batchesQuery = batchesQuery.eq("source_wallet", "DIVISI_WALLET");
    if (user.divisionId) {
      batchesQuery = batchesQuery.eq("division_id", user.divisionId);
      divisiAccountsQuery = divisiAccountsQuery.eq("division_id", user.divisionId);
    } else {
      batchesQuery = batchesQuery.eq("id", "00000000-0000-0000-0000-000000000000");
      divisiAccountsQuery = divisiAccountsQuery.eq("id", "00000000-0000-0000-0000-000000000000");
    }
  } else if (user.role === "DANUS") {
    batchesQuery = batchesQuery.eq("source_wallet", "DANUS_WALLET");
  }

  const [
    batchesRes,
    collectedRes,
    divisiAccRes,
    danusAccRes,
    intiAccRes,
    allDivisions,
    settings,
    externalIncomesRes,
    batchPaymentsRes,
  ] = await Promise.all([
    batchesQuery,
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("member_payments")
            .select(
              "id, member_id, fee_type, period_month, amount, payment_method, cash_account_id, status, settlement_batch_id, is_historical, recorded_by, void_reason, created_at, member:members!inner(id, full_name, nim, division_id, division:divisions(id, name))"
            )
            .eq("status", "COLLECTED_DIVISI")
            .is("settlement_batch_id", null)
            .order("created_at", { ascending: true });
          if (user.role === "DIVISI") {
            q = q.eq("member.division_id", user.divisionId ?? "00000000-0000-0000-0000-000000000000");
          }
          return q;
        })(),
    user.role === "DANUS" ? Promise.resolve({ data: [], error: null }) : divisiAccountsQuery,
    user.role === "DIVISI"
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("cash_accounts")
          .select(
            "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
          )
          .eq("wallet_group", "DANUS_WALLET")
          .eq("is_active", true)
          .order("name", { ascending: true }),
    supabase
      .from("cash_accounts")
      .select(
        "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
      )
      .eq("wallet_group", "INTI_WALLET")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    getCachedDivisions(),
    getFeeSettingsConfig(),
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("external_incomes")
            .select(
              "id, source_name, category, amount, income_date, notes, receipt_image_path, division_id, target_account_id, status, submitted_by, verified_by, verified_at, rejection_reason, created_at, division:divisions(id, name), target_account:cash_accounts!external_incomes_target_account_id_fkey(id, name, wallet_group), submitter:users!external_incomes_submitted_by_fkey(id, full_name, role), verifier:users!external_incomes_verified_by_fkey(id, full_name)"
            )
            .not("division_id", "is", null)
            .order("created_at", { ascending: false })
            .limit(100);
          if (user.role === "DIVISI") {
            q = q.eq("division_id", user.divisionId ?? "00000000-0000-0000-0000-000000000000");
          }
          return q;
        })(),
    user.role === "DANUS"
      ? Promise.resolve({ data: [], error: null })
      : (() => {
          let q = supabase
            .from("member_payments")
            .select("settlement_batch_id, member:members!inner(division_id)")
            .not("settlement_batch_id", "is", null);
          if (user.role === "DIVISI") {
            q = q.eq("member.division_id", user.divisionId ?? "00000000-0000-0000-0000-000000000000");
          }
          return q;
        })(),
  ]);

  // Count payments per DIVISI batch (computed from parallel query — zero 2nd DB waterfall)
  const rawBatches = batchesRes.data ?? [];
  const paymentCountMap = new Map<string, number>();

  for (const row of batchPaymentsRes.data ?? []) {
    if (row.settlement_batch_id) {
      paymentCountMap.set(
        row.settlement_batch_id,
        (paymentCountMap.get(row.settlement_batch_id) ?? 0) + 1
      );
    }
  }

  const batches: SettlementBatchRow[] = rawBatches.map((b) => ({
    ...b,
    total_amount: Number(b.total_amount ?? 0),
    admin_fee_deduction: Number(b.admin_fee_deduction ?? 0),
    net_received: Number(b.net_received ?? 0),
    ai_verification_status: (b.ai_verification_status as SettlementBatchRow["ai_verification_status"]) ?? null,
    ai_detected_amount:
      b.ai_detected_amount !== null && b.ai_detected_amount !== undefined
        ? Number(b.ai_detected_amount)
        : null,
    division: Array.isArray(b.division) ? b.division[0] ?? null : b.division ?? null,
    source_account: Array.isArray(b.source_account)
      ? b.source_account[0] ?? null
      : b.source_account ?? null,
    target_account: Array.isArray(b.target_account)
      ? b.target_account[0] ?? null
      : b.target_account ?? null,
    submitter: Array.isArray(b.submitter) ? b.submitter[0] ?? null : b.submitter ?? null,
    verifier: Array.isArray(b.verifier) ? b.verifier[0] ?? null : b.verifier ?? null,
    payment_count:
      b.source_wallet === "DIVISI_WALLET" ? paymentCountMap.get(b.id) ?? 0 : undefined,
  }));

  const collectedPayments: MemberPaymentRow[] = (collectedRes.data ?? [])
    .map((p) => {
      const rawMember = Array.isArray(p.member) ? p.member[0] ?? null : p.member ?? null;
      const memberDiv = rawMember
        ? Array.isArray(rawMember.division)
          ? rawMember.division[0] ?? null
          : rawMember.division ?? null
        : null;
      return {
        ...p,
        amount: Number(p.amount ?? 0),
        member: rawMember ? { ...rawMember, division: memberDiv } : null,
      };
    })
    .filter((p) => (user.role === "DIVISI" ? p.member?.division_id === user.divisionId : true));

  const divisiAccounts: CashAccountRow[] = (divisiAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const danusAccounts: CashAccountRow[] = (danusAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const intiAccounts: CashAccountRow[] = (intiAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const divisions: DivisionRow[] = allDivisions.filter((d) => d.is_active);

  const externalIncomes: ExternalIncomeRow[] = (externalIncomesRes.data ?? []).map((row) => ({
    ...row,
    amount: Number(row.amount ?? 0),
    division: Array.isArray(row.division) ? row.division[0] ?? null : row.division ?? null,
    target_account: Array.isArray(row.target_account)
      ? row.target_account[0] ?? null
      : row.target_account ?? null,
    submitter: Array.isArray(row.submitter) ? row.submitter[0] ?? null : row.submitter ?? null,
    verifier: Array.isArray(row.verifier) ? row.verifier[0] ?? null : row.verifier ?? null,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
          <ArrowLeftRight className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {user.role === "DANUS"
              ? "Setoran Profit Danus (Danus → Inti)"
              : "Setoran Tahap 2 (Divisi & Danus → Inti)"}
          </h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? "Verifikasi antrean setoran Divisi & Profit Danus via bukti transfer privat (Signed URL), potongan admin bank, atau terima tunai darurat."
              : user.role === "DANUS"
                ? "Kirim setoran profit bersih dari DANUS_WALLET ke rekening Bank Jago Inti dengan 1 foto bukti terkompresi (< 200 KB)."
                : `Kirim setoran kas Divisi ${user.divisionName ?? ""} ke rekening Bank Jago Inti dengan 1 foto bukti terkompresi (< 200 KB).`}
          </p>
        </div>
      </div>

      {batchesRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data setoran: {batchesRes.error.message}
        </div>
      )}

      <SettlementsManager
        userRole={user.role}
        userDivisionId={user.divisionId}
        jagoAccountInfo={settings.jagoAccountInfo}
        collectedPayments={collectedPayments}
        batches={batches}
        externalIncomes={externalIncomes}
        divisiAccounts={divisiAccounts}
        danusAccounts={danusAccounts}
        intiAccounts={intiAccounts}
        divisions={divisions}
      />
    </div>
  );
}
