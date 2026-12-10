import { ShieldAlert } from "lucide-react";
import { requireAuth } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { AuditLogsViewer } from "@/components/AuditLogsViewer";
import type { AuditLogRow, UserRole } from "@/lib/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 25;

const KNOWN_TABLES = [
  "app_settings",
  "divisions",
  "users",
  "members",
  "member_waivers",
  "cash_accounts",
  "settlement_batches",
  "member_payments",
  "danus_sessions",
  "danus_participants",
  "fines_and_settlements",
  "expenses_and_transfers",
];

function cleanDateParam(val: string | undefined): string {
  if (!val) return "";
  const trimmed = val.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : "";
}

export default async function AuditLogsPage({
  searchParams,
}: {
  searchParams: Promise<{
    table?: string;
    action?: string;
    actor?: string;
    from?: string;
    to?: string;
    page?: string;
  }>;
}) {
  await requireAuth(["INTI"]);
  const params = await searchParams;
  const supabase = getSupabaseAdmin();

  const tableFilter = (params.table ?? "").trim();
  const actionFilter = (params.action ?? "").trim();
  const actorFilter = (params.actor ?? "").trim();
  const fromFilter = cleanDateParam(params.from);
  const toFilter = cleanDateParam(params.to);
  const rawPage = Number(params.page ?? "1");
  const currentPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const fromIdx = (currentPage - 1) * PAGE_SIZE;
  const toIdx = fromIdx + PAGE_SIZE - 1;

  let logsQuery = supabase
    .from("audit_logs")
    .select(
      "id, actor_user_id, action, table_name, record_id, old_data, new_data, reason, created_at, actor:users!audit_logs_actor_user_id_fkey(id, full_name, username, role)",
      { count: "exact" }
    )
    .order("created_at", { ascending: false })
    .range(fromIdx, toIdx);

  if (tableFilter) {
    logsQuery = logsQuery.eq("table_name", tableFilter);
  }
  if (actionFilter) {
    logsQuery = logsQuery.ilike("action", `%${actionFilter}%`);
  }
  if (actorFilter) {
    logsQuery = logsQuery.eq("actor_user_id", actorFilter);
  }
  if (fromFilter) {
    logsQuery = logsQuery.gte("created_at", `${fromFilter}T00:00:00+07:00`);
  }
  if (toFilter) {
    logsQuery = logsQuery.lte("created_at", `${toFilter}T23:59:59.999+07:00`);
  }

  const [logsRes, actorsRes] = await Promise.all([
    logsQuery,
    supabase
      .from("users")
      .select("id, full_name, username, role")
      .order("full_name", { ascending: true }),
  ]);

  const logs: AuditLogRow[] = (logsRes.data ?? []).map((row) => {
    const rawActor = Array.isArray(row.actor) ? row.actor[0] ?? null : row.actor ?? null;
    return {
      id: row.id,
      actor_user_id: row.actor_user_id ?? null,
      action: row.action,
      table_name: row.table_name,
      record_id: row.record_id ?? null,
      old_data: (row.old_data as Record<string, unknown> | null) ?? null,
      new_data: (row.new_data as Record<string, unknown> | null) ?? null,
      reason: row.reason ?? null,
      created_at: row.created_at,
      actor: rawActor
        ? {
            id: rawActor.id,
            full_name: rawActor.full_name,
            username: rawActor.username,
            role: rawActor.role as UserRole,
          }
        : null,
    };
  });

  const actors = (actorsRes.data ?? []).map((u) => ({
    id: u.id,
    full_name: u.full_name,
    username: u.username,
    role: u.role as UserRole,
  }));

  const totalCount = logsRes.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Jejak Audit (Audit Logs)</h1>
          <p className="text-sm text-slate-600">
            Catatan permanen (read-only, khusus INTI) seluruh mutasi data &amp; transaksi keuangan
            beserta perbandingan <code className="text-xs">old_data</code> vs{" "}
            <code className="text-xs">new_data</code>.
          </p>
        </div>
      </div>

      {logsRes.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          Gagal memuat jejak audit: {logsRes.error.message}
        </div>
      )}

      <AuditLogsViewer
        logs={logs}
        actors={actors}
        tableOptions={KNOWN_TABLES}
        filters={{
          table: tableFilter,
          action: actionFilter,
          actor: actorFilter,
          from: fromFilter,
          to: toFilter,
        }}
        currentPage={currentPage}
        totalPages={totalPages}
        totalCount={totalCount}
        pageSize={PAGE_SIZE}
      />
    </div>
  );
}
