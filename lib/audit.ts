import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase";

export interface AuditLogInput {
  actorUserId: string | null;
  action: string;
  tableName: string;
  recordId?: string | null;
  oldData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
  reason?: string | null;
}

export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("audit_logs").insert({
    actor_user_id: input.actorUserId,
    action: input.action,
    table_name: input.tableName,
    record_id: input.recordId ?? null,
    old_data: input.oldData ?? null,
    new_data: input.newData ?? null,
    reason: input.reason ?? null,
  });

  if (error) {
    console.error("[audit_logs] Failed to write audit log:", error.message);
  }
}
