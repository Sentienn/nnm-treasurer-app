import { ShoppingBag } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getDanusSettingsConfig } from "@/lib/settings-server";
import { sortDivisionsForDanus } from "@/lib/danus-constants";
import { DanusManager } from "@/components/DanusManager";
import type {
  CashAccountRow,
  DanusDay,
  DanusDayMenuRow,
  DanusDayQuotaRow,
  DanusParticipantRow,
  DanusPaymentMethod,
  DanusSessionFinanceSummary,
  DanusSessionRow,
  DivisionRow,
  MemberRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function DanusPage() {
  const user = await requireAuth(["DANUS", "INTI"]);
  const supabase = getSupabaseAdmin();

  const [
    sessionsRes,
    membersRes,
    divisionsRes,
    intiAccRes,
    danusAccRes,
    danusSettings,
    quotasRes,
    menusRes,
  ] = await Promise.all([
    supabase
      .from("danus_sessions")
      .select(
        "id, title, session_date, session_day, cutoff_at, unit_price, late_fine_amount, capital_source, capital_account_id, capital_amount, product_capital_amount, packaging_capital_amount, capital_owner_name, total_gross_revenue, capital_reimbursed, capital_shortfall, status, closed_at, created_by, created_at, capital_account:cash_accounts!danus_sessions_capital_account_id_fkey(id, name), creator:users!danus_sessions_created_by_fkey(id, full_name)"
      )
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("members")
      .select(
        "id, full_name, nim, division_id, status, danus_day, exited_at, created_at, division:divisions(id, name)"
      )
      .eq("status", "ACTIVE")
      .order("full_name", { ascending: true }),
    supabase
      .from("divisions")
      .select("id, name, rab_budget, is_active, created_at")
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
    supabase
      .from("cash_accounts")
      .select(
        "id, name, wallet_group, account_type, division_id, current_balance, is_active, created_at"
      )
      .eq("wallet_group", "DANUS_WALLET")
      .eq("is_active", true)
      .order("name", { ascending: true }),
    getDanusSettingsConfig(),
    supabase.from("danus_day_quotas").select("id, division_id, day_of_week, quota"),
    supabase.from("danus_day_menus").select("day_of_week, menu_name, notes, updated_at"),
  ]);

  const rawSessions = sessionsRes.data ?? [];
  const sessionIds = rawSessions.map((s) => s.id);

  const participantsBySession = new Map<string, DanusParticipantRow[]>();
  const participantToSession = new Map<string, string>();
  const allParticipantIds: string[] = [];

  if (sessionIds.length > 0) {
    const { data: rawParticipants } = await supabase
      .from("danus_participants")
      .select(
        "id, session_id, member_id, pickup_status, payment_status, payment_method, payment_account_id, amount_paid, fine_generated, member:members(id, full_name, nim, division_id, division:divisions(id, name))"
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
        payment_method: (row.payment_method as DanusPaymentMethod | null) ?? null,
        payment_account_id: row.payment_account_id ?? null,
        amount_paid: Number(row.amount_paid ?? 0),
        member: rawMember ? { ...rawMember, division: memberDiv } : null,
      };

      const existing = participantsBySession.get(row.session_id) ?? [];
      existing.push(participant);
      participantsBySession.set(row.session_id, existing);
      participantToSession.set(row.id, row.session_id);
      allParticipantIds.push(row.id);
    }
  }

  // Query DANUS_DEBT & DANUS_LATE fines linked to these sessions (via danus_session_id or reference_id)
  interface LinkedFine {
    id: string;
    type: string;
    reference_id: string | null;
    danus_session_id: string | null;
    payment_method: string | null;
    adjusted_amount: number;
    paid_amount: number;
    status: string;
  }
  const finesBySession = new Map<string, LinkedFine[]>();
  const seenFineIds = new Set<string>();

  if (sessionIds.length > 0) {
    const [bySessionRes, byRefRes] = await Promise.all([
      supabase
        .from("fines_and_settlements")
        .select(
          "id, type, reference_id, danus_session_id, payment_method, adjusted_amount, paid_amount, status"
        )
        .in("type", ["DANUS_DEBT", "DANUS_LATE"])
        .neq("status", "VOIDED")
        .in("danus_session_id", sessionIds),
      allParticipantIds.length > 0
        ? supabase
            .from("fines_and_settlements")
            .select(
              "id, type, reference_id, danus_session_id, payment_method, adjusted_amount, paid_amount, status"
            )
            .in("type", ["DANUS_DEBT", "DANUS_LATE"])
            .neq("status", "VOIDED")
            .is("danus_session_id", null)
            .in("reference_id", allParticipantIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const combinedFines = [...(bySessionRes.data ?? []), ...(byRefRes.data ?? [])];
    for (const f of combinedFines) {
      if (seenFineIds.has(f.id)) continue;
      seenFineIds.add(f.id);

      const resolvedSessionId =
        f.danus_session_id ??
        (f.reference_id ? participantToSession.get(f.reference_id) ?? null : null);
      if (!resolvedSessionId) continue;

      const list = finesBySession.get(resolvedSessionId) ?? [];
      list.push({
        id: f.id,
        type: f.type,
        reference_id: f.reference_id ?? null,
        danus_session_id: f.danus_session_id ?? null,
        payment_method: f.payment_method ?? null,
        adjusted_amount: Number(f.adjusted_amount ?? 0),
        paid_amount: Number(f.paid_amount ?? 0),
        status: f.status,
      });
      finesBySession.set(resolvedSessionId, list);
    }
  }

  const sessions: DanusSessionRow[] = rawSessions.map((s) => {
    const list = (participantsBySession.get(s.id) ?? []).sort((a, b) =>
      (a.member?.full_name ?? "").localeCompare(b.member?.full_name ?? "")
    );
    const linkedFines = finesBySession.get(s.id) ?? [];

    let cashRevenueAmount = 0;
    let cashPackageCount = 0;
    let qrisRevenueAmount = 0;
    let qrisPackageCount = 0;
    let unspecifiedRevenueAmount = 0;
    let unspecifiedPackageCount = 0;

    // 1) Pokok peserta yang bayar langsung di sesi (PAID_ON_TIME / PAID_LATE, termasuk jika pickup FORFEITED)
    for (const p of list) {
      if (p.payment_status === "PAID_ON_TIME" || p.payment_status === "PAID_LATE") {
        const amt = p.amount_paid;
        if (p.payment_method === "CASH") {
          cashRevenueAmount += amt;
          cashPackageCount += 1;
        } else if (p.payment_method === "QRIS") {
          qrisRevenueAmount += amt;
          qrisPackageCount += 1;
        } else {
          unspecifiedRevenueAmount += amt;
          unspecifiedPackageCount += 1;
        }
      }
    }

    // 2) Pokok Piutang Danus (DANUS_DEBT) & info Denda Telat (DANUS_LATE)
    let debtTotalCount = 0;
    let debtUnpaidCount = 0;
    let debtUnpaidAmount = 0;
    let debtPaidCount = 0;
    let debtPaidAmount = 0;

    let lateFineTotalCount = 0;
    let lateFineUnpaidCount = 0;
    let lateFineUnpaidAmount = 0;
    let lateFinePaidCount = 0;
    let lateFinePaidAmount = 0;

    for (const f of linkedFines) {
      const remaining = Math.max(0, f.adjusted_amount - f.paid_amount);
      if (f.type === "DANUS_DEBT") {
        debtTotalCount += 1;
        if (f.paid_amount > 0) {
          debtPaidAmount += f.paid_amount;
          if (f.status === "PAID") {
            debtPaidCount += 1;
          }
          // Tambahkan pokok piutang yang sudah terbayar ke Omzet Terkumpul (Realisasi)
          if (f.payment_method === "CASH") {
            cashRevenueAmount += f.paid_amount;
            if (f.status === "PAID") cashPackageCount += 1;
          } else if (f.payment_method === "QRIS") {
            qrisRevenueAmount += f.paid_amount;
            if (f.status === "PAID") qrisPackageCount += 1;
          } else {
            unspecifiedRevenueAmount += f.paid_amount;
            if (f.status === "PAID") unspecifiedPackageCount += 1;
          }
        }
        if (f.status === "UNPAID" || f.status === "PARTIAL") {
          debtUnpaidCount += 1;
          debtUnpaidAmount += remaining;
        }
      } else if (f.type === "DANUS_LATE") {
        lateFineTotalCount += 1;
        if (f.paid_amount > 0) {
          lateFinePaidAmount += f.paid_amount;
          if (f.status === "PAID") lateFinePaidCount += 1;
        }
        if (f.status === "UNPAID" || f.status === "PARTIAL") {
          lateFineUnpaidCount += 1;
          lateFineUnpaidAmount += remaining;
        }
      }
    }

    const realizedRevenueTotal =
      cashRevenueAmount + qrisRevenueAmount + unspecifiedRevenueAmount;
    const capitalAmount = Number(s.capital_amount ?? 0);

    const financeSummary: DanusSessionFinanceSummary = {
      realizedRevenueTotal,
      cashRevenueAmount,
      cashPackageCount,
      qrisRevenueAmount,
      qrisPackageCount,
      unspecifiedRevenueAmount,
      unspecifiedPackageCount,
      netRealizedProfit: realizedRevenueTotal - capitalAmount,
      debtTotalCount,
      debtUnpaidCount,
      debtUnpaidAmount,
      debtPaidCount,
      debtPaidAmount,
      lateFineTotalCount,
      lateFineUnpaidCount,
      lateFineUnpaidAmount,
      lateFinePaidCount,
      lateFinePaidAmount,
    };

    return {
      ...s,
      session_day: (s.session_day as DanusDay | null) ?? null,
      unit_price: Number(s.unit_price ?? 0),
      late_fine_amount: Number(s.late_fine_amount ?? 0),
      capital_amount: capitalAmount,
      product_capital_amount: Number(s.product_capital_amount ?? 0),
      packaging_capital_amount: Number(s.packaging_capital_amount ?? 0),
      total_gross_revenue: Number(s.total_gross_revenue ?? 0),
      capital_reimbursed: Number(s.capital_reimbursed ?? 0),
      capital_shortfall: Number(s.capital_shortfall ?? 0),
      capital_account: Array.isArray(s.capital_account)
        ? s.capital_account[0] ?? null
        : s.capital_account ?? null,
      creator: Array.isArray(s.creator) ? s.creator[0] ?? null : s.creator ?? null,
      participants: list,
      financeSummary,
    };
  });

  const activeMembers: MemberRow[] = (membersRes.data ?? []).map((m) => ({
    ...m,
    danus_day: (m.danus_day as DanusDay | null) ?? null,
    division: Array.isArray(m.division) ? m.division[0] ?? null : m.division ?? null,
  }));

  const divisions: DivisionRow[] = sortDivisionsForDanus(
    (divisionsRes.data ?? []).map((d) => ({
      ...d,
      rab_budget: Number(d.rab_budget ?? 0),
    }))
  );

  const intiAccounts: CashAccountRow[] = (intiAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const danusAccounts: CashAccountRow[] = (danusAccRes.data ?? []).map((a) => ({
    ...a,
    current_balance: Number(a.current_balance ?? 0),
  }));

  const quotas: DanusDayQuotaRow[] = (quotasRes.data ?? []).map((q) => ({
    id: q.id,
    division_id: q.division_id,
    day_of_week: q.day_of_week as DanusDay,
    quota: Number(q.quota ?? 0),
  }));

  const menus: DanusDayMenuRow[] = (menusRes.data ?? []).map((m) => ({
    day_of_week: m.day_of_week as DanusDay,
    menu_name: m.menu_name,
    notes: m.notes ?? null,
    updated_at: m.updated_at,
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
            Kelola sesi Danus harian (Senin–Jumat), pembayaran Tunai/QRIS (cutoff default{" "}
            <strong>{danusSettings.danusCutoffTime} WIB</strong>), rekap per divisi, serta jadwal,
            menu &amp; kuota semester.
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
        quotas={quotas}
        menus={menus}
      />
    </div>
  );
}
