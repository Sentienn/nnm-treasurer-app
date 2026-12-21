import { UserCheck } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
import { getCachedDivisions, getCachedMembers } from "@/lib/reference-cache";
import { MembersManager } from "@/components/MembersManager";
import type {
  DivisionRow,
  FineAndSettlementRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function MembersPage() {
  const user = await requireAuth(["INTI", "DIVISI"]);
  const supabase = getSupabaseAdmin();

  const IMPOSSIBLE_UUID = "00000000-0000-0000-0000-000000000000";

  let waiversQuery = supabase
    .from("member_waivers")
    .select(
      "id, member_id, fee_type, reduced_amount, effective_from_month, reason, created_by, created_at, member:members!inner(division_id)"
    )
    .order("effective_from_month", { ascending: false })
    .order("created_at", { ascending: false });

  let finesQuery = supabase
    .from("fines_and_settlements")
    .select(
      "id, member_id, type, reference_id, original_amount, adjusted_amount, paid_amount, status, notes, created_by, created_at, member:members!inner(division_id)"
    )
    .order("created_at", { ascending: false });

  if (user.role === "DIVISI") {
    if (user.divisionId) {
      waiversQuery = waiversQuery.eq("member.division_id", user.divisionId);
      finesQuery = finesQuery.eq("member.division_id", user.divisionId);
    } else {
      waiversQuery = waiversQuery.eq("id", IMPOSSIBLE_UUID);
      finesQuery = finesQuery.eq("id", IMPOSSIBLE_UUID);
    }
  }

  const [allMembers, divisions, settings, waiversRes, paymentsRes, finesRes] =
    await Promise.all([
      getCachedMembers(),
      getCachedDivisions(),
      getFeeSettingsConfig(),
      waiversQuery,
      user.role === "INTI"
        ? supabase
            .from("member_payments")
            .select(
              "id, member_id, fee_type, period_month, amount, payment_method, cash_account_id, status, settlement_batch_id, is_historical, recorded_by, void_reason, created_at"
            )
            .neq("status", "VOIDED")
        : Promise.resolve({ data: [] }),
      finesQuery,
    ]);

  const members: MemberRow[] =
    user.role === "DIVISI"
      ? allMembers.filter((m) => Boolean(user.divisionId && m.division_id === user.divisionId))
      : allMembers;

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

  const payments: MemberPaymentRow[] = (paymentsRes.data ?? []).map((p) => ({
    ...p,
    amount: Number(p.amount ?? 0),
  }));

  const fines: FineAndSettlementRow[] = (finesRes.data ?? []).map((f) => ({
    id: f.id,
    member_id: f.member_id,
    type: f.type,
    reference_id: f.reference_id,
    original_amount: Number(f.original_amount ?? 0),
    adjusted_amount: Number(f.adjusted_amount ?? 0),
    paid_amount: Number(f.paid_amount ?? 0),
    status: f.status,
    notes: f.notes,
    created_by: f.created_by,
    created_at: f.created_at,
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
          <UserCheck className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Anggota &amp; Keringanan Iuran</h1>
          <p className="text-sm text-slate-600">
            {user.role === "INTI"
              ? "Kelola data anggota lintas divisi, tarif keringanan iuran, dan proses keluar (Exit Settlement)."
              : `Daftar anggota Divisi ${user.divisionName ?? ""} beserta status keringanan dan tagihan keluar (lihat saja).`}
          </p>
        </div>
      </div>

      {finesRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data anggota: {finesRes.error.message}
        </div>
      )}

      <MembersManager
        userRole={user.role}
        userDivisionName={user.divisionName}
        members={members}
        divisions={divisions}
        waivers={waivers}
        payments={payments}
        fines={fines}
        settings={settings}
      />
    </div>
  );
}
