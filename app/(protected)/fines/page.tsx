import { Scale } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { getCachedDivisions, getCachedMembers } from "@/lib/reference-cache";
import { FinesManager } from "@/components/FinesManager";
import type {
  CashAccountRow,
  DivisionRow,
  FineApprovalStatus,
  FineFundDestination,
  FineTargetType,
  FineWithMemberRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const IMPOSSIBLE_UUID = "00000000-0000-0000-0000-000000000000";

export default async function FinesPage() {
  // Strictly follow AGENTS.md: role DANUS has NO access to /fines
  const user = await requireAuth(["INTI", "DIVISI"]);
  const supabase = getSupabaseAdmin();
  const safeDivId = user.divisionId ?? IMPOSSIBLE_UUID;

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
      .eq("division_id", safeDivId);
  }

  const FINES_BASE_SELECT =
    "id, member_id, type, target_type, issuer_division_id, target_division_id, fund_destination, approval_status, reference_id, danus_session_id, payment_method, cash_account_id, original_amount, adjusted_amount, paid_amount, status, notes, reason, evidence_url, review_note, reviewed_by, reviewed_at, created_by, created_at, issuer_division:divisions!fines_and_settlements_issuer_division_id_fkey(id, name), target_division:divisions!fines_and_settlements_target_division_id_fkey(id, name), creator:users!fines_and_settlements_created_by_fkey(id, full_name), reviewer:users!fines_and_settlements_reviewed_by_fkey(id, full_name), danus_session:danus_sessions(id, title, session_date), cash_account:cash_accounts(id, name, wallet_group)";

  // Push DIVISI filtering directly to DB to avoid fetching other divisions' member fines
  const [
    finesRes,
    divisiInterDivFinesRes,
    allMembers,
    allDivisions,
    accountsRes,
    settings,
    waiversRes,
    paymentsRes,
  ] = await Promise.all([
    user.role === "INTI"
      ? supabase
          .from("fines_and_settlements")
          .select(
            `${FINES_BASE_SELECT}, member:members(id, full_name, nim, division_id, status, division:divisions(id, name))`
          )
          .order("created_at", { ascending: false })
          .limit(400)
      : supabase
          .from("fines_and_settlements")
          .select(
            `${FINES_BASE_SELECT}, member:members!inner(id, full_name, nim, division_id, status, division:divisions(id, name))`
          )
          .eq("target_type", "MEMBER")
          .eq("member.division_id", safeDivId)
          .order("created_at", { ascending: false })
          .limit(250),
    user.role === "DIVISI"
      ? supabase
          .from("fines_and_settlements")
          .select(
            `${FINES_BASE_SELECT}, member:members(id, full_name, nim, division_id, status, division:divisions(id, name))`
          )
          .eq("target_type", "DIVISION")
          .order("created_at", { ascending: false })
          .limit(150)
      : Promise.resolve({ data: [], error: null }),
    getCachedMembers(),
    getCachedDivisions(),
    accountsQuery,
    getFeeSettingsConfig(),
    user.role === "INTI"
      ? supabase
          .from("member_waivers")
          .select(
            "id, member_id, fee_type, reduced_amount, effective_from_month, reason, created_by, created_at"
          )
      : Promise.resolve({ data: [], error: null }),
    user.role === "INTI"
      ? supabase
          .from("member_payments")
          .select(
            "id, member_id, fee_type, period_month, amount, payment_method, cash_account_id, status, settlement_batch_id, is_historical, recorded_by, void_reason, created_at"
          )
          .neq("status", "VOIDED")
          .in("fee_type", ["KAS_PLENO", "KAS_DIVISI", "SERAGAM"])
          .limit(3000)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const rawCombinedFines =
    user.role === "INTI"
      ? finesRes.data ?? []
      : [...(finesRes.data ?? []), ...(divisiInterDivFinesRes.data ?? [])].sort((a, b) =>
          b.created_at.localeCompare(a.created_at)
        );

  const allMappedFines: FineWithMemberRow[] = rawCombinedFines.map((f) => {
    const rawMember = Array.isArray(f.member) ? f.member[0] ?? null : f.member ?? null;
    const memberDiv = rawMember
      ? Array.isArray(rawMember.division)
        ? rawMember.division[0] ?? null
        : rawMember.division ?? null
      : null;
    const issuerDivision = Array.isArray(f.issuer_division)
      ? f.issuer_division[0] ?? null
      : f.issuer_division ?? null;
    const targetDivision = Array.isArray(f.target_division)
      ? f.target_division[0] ?? null
      : f.target_division ?? null;
    const creator = Array.isArray(f.creator) ? f.creator[0] ?? null : f.creator ?? null;
    const reviewer = Array.isArray(f.reviewer) ? f.reviewer[0] ?? null : f.reviewer ?? null;
    const danusSession = Array.isArray(f.danus_session)
      ? f.danus_session[0] ?? null
      : f.danus_session ?? null;
    const cashAccount = Array.isArray(f.cash_account)
      ? f.cash_account[0] ?? null
      : f.cash_account ?? null;

    return {
      ...f,
      member_id: f.member_id ?? null,
      target_type: (f.target_type as FineTargetType | undefined) ?? "MEMBER",
      fund_destination: (f.fund_destination as FineFundDestination | undefined) ?? "INTI",
      approval_status: (f.approval_status as FineApprovalStatus | undefined) ?? "APPROVED",
      original_amount: Number(f.original_amount ?? 0),
      adjusted_amount: Number(f.adjusted_amount ?? 0),
      paid_amount: Number(f.paid_amount ?? 0),
      member: rawMember ? { ...rawMember, division: memberDiv } : null,
      issuer_division: issuerDivision,
      target_division: targetDivision,
      creator,
      reviewer,
      danus_session: danusSession,
      cash_account: cashAccount,
    };
  });

  // Scoped fines for billing/ledger:
  // - INTI: all fines
  // - DIVISI: member fines in own division + approved inter-division fines targeting own division
  const fines: FineWithMemberRow[] =
    user.role === "INTI"
      ? allMappedFines
      : allMappedFines.filter((f) => {
          if (f.target_type === "DIVISION") {
            return f.target_division_id === user.divisionId;
          }
          return f.member?.division_id === user.divisionId;
        });

  // Transparent social-control audit log: ALL inter-division fines (read-only for DIVISI & INTI)
  const interDivisionAuditFines: FineWithMemberRow[] = allMappedFines.filter(
    (f) => f.target_type === "DIVISION"
  );

  const members: MemberRow[] =
    user.role === "DIVISI"
      ? allMembers.filter((m) => m.division_id === safeDivId && m.status === "ACTIVE")
      : allMembers;

  const divisions: DivisionRow[] = allDivisions.filter((d) => d.is_active);

  const cashAccounts: CashAccountRow[] = (accountsRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const waivers: MemberWaiverRow[] = (waiversRes.data ?? []).map((w) => ({
    ...w,
    reduced_amount: Number(w.reduced_amount ?? 0),
  }));

  const payments: MemberPaymentRow[] = (paymentsRes.data ?? []).map((p) => ({
    ...p,
    amount: Number(p.amount ?? 0),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
          <Scale className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Denda Anggota, Denda Antar-Divisi &amp; Piutang
          </h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? "Kelola denda anggota (Setor Pusat & Kas Internal Divisi), antrean approval denda antar-divisi, piutang Danus, serta Exit Settlement."
              : `Kelola denda anggota Divisi ${user.divisionName ?? ""}, Kas Internal Divisi terpisah, ajukan denda antar-divisi, dan pantau audit transparan.`}
          </p>
        </div>
      </div>

      {finesRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data denda &amp; piutang: {finesRes.error.message}
          <p className="mt-1 text-xs">
            Pastikan migrasi <code>supabase/schema_fase7_fines.sql</code> sudah dijalankan di
            Supabase SQL Editor.
          </p>
        </div>
      )}

      <FinesManager
        userRole={user.role}
        userDivisionId={user.divisionId}
        userDivisionName={user.divisionName}
        fines={fines}
        interDivisionAuditFines={interDivisionAuditFines}
        members={members}
        divisions={divisions}
        cashAccounts={cashAccounts}
        settings={settings}
        waivers={waivers}
        payments={payments}
      />
    </div>
  );
}
