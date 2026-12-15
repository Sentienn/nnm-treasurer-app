import { UserCheck } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getFeeSettingsConfig } from "@/lib/settings-server";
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

  let membersQuery = supabase
    .from("members")
    .select(
      "id, full_name, nim, division_id, status, exited_at, created_at, division:divisions(id, name)"
    )
    .order("status", { ascending: true })
    .order("full_name", { ascending: true });

  if (user.role === "DIVISI") {
    if (user.divisionId) {
      membersQuery = membersQuery.eq("division_id", user.divisionId);
    } else {
      membersQuery = membersQuery.eq("id", "00000000-0000-0000-0000-000000000000");
    }
  }

  const [membersRes, divisionsRes, settings] = await Promise.all([
    membersQuery,
    supabase
      .from("divisions")
      .select("id, name, rab_budget, kas_divisi_nominal, is_active, created_at")
      .order("name", { ascending: true }),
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
        .order("effective_from_month", { ascending: false })
        .order("created_at", { ascending: false }),
      user.role === "INTI"
        ? supabase
            .from("member_payments")
            .select(
              "id, member_id, fee_type, period_month, amount, payment_method, cash_account_id, status, settlement_batch_id, is_historical, recorded_by, void_reason, created_at"
            )
            .in("member_id", memberIds)
            .neq("status", "VOIDED")
        : Promise.resolve({ data: [] }),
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

    payments = (paymentsRes.data ?? []).map((p) => ({
      ...p,
      amount: Number(p.amount ?? 0),
    }));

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
    kas_divisi_nominal: Number(d.kas_divisi_nominal ?? 0),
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

      {membersRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data anggota: {membersRes.error.message}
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
