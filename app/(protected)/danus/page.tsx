import { ShoppingBag } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getDanusSettingsConfig } from "@/lib/settings-server";
import { DanusManager } from "@/components/DanusManager";
import type {
  CashAccountRow,
  DanusParticipantRow,
  DanusSessionRow,
  DivisionRow,
  MemberRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function DanusPage() {
  const user = await requireAuth(["DANUS", "INTI"]);
  const supabase = getSupabaseAdmin();

  const [sessionsRes, membersRes, divisionsRes, intiAccRes, danusAccRes, danusSettings] =
    await Promise.all([
      supabase
        .from("danus_sessions")
        .select(
          "id, title, session_date, cutoff_at, unit_price, late_fine_amount, capital_source, capital_account_id, capital_amount, capital_owner_name, total_gross_revenue, capital_reimbursed, capital_shortfall, status, closed_at, created_by, created_at, capital_account:cash_accounts!danus_sessions_capital_account_id_fkey(id, name), creator:users!danus_sessions_created_by_fkey(id, full_name)"
        )
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("members")
        .select("id, full_name, nim, division_id, status, exited_at, created_at, division:divisions(id, name)")
        .eq("status", "ACTIVE")
        .order("full_name", { ascending: true }),
      supabase
        .from("divisions")
        .select("id, name, rab_budget, is_active, created_at")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("cash_accounts")
        .select("id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at")
        .eq("wallet_group", "INTI_WALLET")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      supabase
        .from("cash_accounts")
        .select("id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at")
        .eq("wallet_group", "DANUS_WALLET")
        .eq("is_active", true)
        .order("name", { ascending: true }),
      getDanusSettingsConfig(),
    ]);

  const rawSessions = sessionsRes.data ?? [];
  const sessionIds = rawSessions.map((s) => s.id);

  const participantsBySession = new Map<string, DanusParticipantRow[]>();
  if (sessionIds.length > 0) {
    const { data: rawParticipants } = await supabase
      .from("danus_participants")
      .select(
        "id, session_id, member_id, pickup_status, payment_status, amount_paid, fine_generated, member:members(id, full_name, nim, division_id, division:divisions(id, name))"
      )
      .in("session_id", sessionIds);

    for (const row of rawParticipants ?? []) {
      const rawMember = Array.isArray(row.member) ? row.member[0] ?? null : row.member ?? null;
      const memberDiv = rawMember
        ? Array.isArray(rawMember.division)
          ? rawMember.division[0] ?? null
          : rawMember.division ?? null
        : null;

      const participant: DanusParticipantRow = {
        ...row,
        amount_paid: Number(row.amount_paid ?? 0),
        member: rawMember ? { ...rawMember, division: memberDiv } : null,
      };

      const existing = participantsBySession.get(row.session_id) ?? [];
      existing.push(participant);
      participantsBySession.set(row.session_id, existing);
    }
  }

  const sessions: DanusSessionRow[] = rawSessions.map((s) => {
    const list = (participantsBySession.get(s.id) ?? []).sort((a, b) =>
      (a.member?.full_name ?? "").localeCompare(b.member?.full_name ?? "")
    );
    return {
      ...s,
      unit_price: Number(s.unit_price ?? 0),
      late_fine_amount: Number(s.late_fine_amount ?? 0),
      capital_amount: Number(s.capital_amount ?? 0),
      total_gross_revenue: Number(s.total_gross_revenue ?? 0),
      capital_reimbursed: Number(s.capital_reimbursed ?? 0),
      capital_shortfall: Number(s.capital_shortfall ?? 0),
      capital_account: Array.isArray(s.capital_account)
        ? s.capital_account[0] ?? null
        : s.capital_account ?? null,
      creator: Array.isArray(s.creator) ? s.creator[0] ?? null : s.creator ?? null,
      participants: list,
    };
  });

  const activeMembers: MemberRow[] = (membersRes.data ?? []).map((m) => ({
    ...m,
    division: Array.isArray(m.division) ? m.division[0] ?? null : m.division ?? null,
  }));

  const divisions: DivisionRow[] = (divisionsRes.data ?? []).map((d) => ({
    ...d,
    rab_budget: Number(d.rab_budget ?? 0),
  }));

  const intiAccounts: CashAccountRow[] = (intiAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const danusAccounts: CashAccountRow[] = (danusAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const now = new Date();
  const serverNowIso = now.toISOString();
  const todayWib = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
          <ShoppingBag className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Modul Dana Usaha (Danus)</h1>
          <p className="text-sm text-slate-600">
            Kelola sesi Danus, checklist pengambilan &amp; pembayaran paket (cutoff{" "}
            <strong>{danusSettings.danusCutoffTime} WIB</strong>), serta tutup sesi &amp; rekonsiliasi modal.
          </p>
        </div>
      </div>

      {sessionsRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat data sesi Danus: {sessionsRes.error.message}
        </div>
      )}

      <DanusManager
        userRole={user.role}
        todayWib={todayWib}
        serverNowIso={serverNowIso}
        danusSettings={danusSettings}
        sessions={sessions}
        activeMembers={activeMembers}
        divisions={divisions}
        intiAccounts={intiAccounts}
        danusAccounts={danusAccounts}
      />
    </div>
  );
}
