"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/reference-cache";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { DANUS_DAY_LABELS } from "@/lib/danus-constants";
import type { ActionResult, DanusDay } from "@/lib/types";

const publicSelectSchema = z.object({
  memberId: z.string().uuid("Pilih nama anggota terlebih dahulu."),
  nim: z
    .string()
    .trim()
    .min(3, "Masukkan NIM Anda dengan benar untuk verifikasi.")
    .max(40, "Format NIM terlalu panjang."),
  dayOfWeek: z.enum(["SENIN", "SELASA", "RABU", "KAMIS", "JUMAT"], {
    message: "Pilih hari Danus yang valid (Senin–Jumat).",
  }),
});

export async function publicSelectDanusDayAction(
  _prevState: ActionResult | null,
  formData: FormData
): Promise<ActionResult> {
  const parsed = publicSelectSchema.safeParse({
    memberId: formData.get("memberId"),
    nim: formData.get("nim"),
    dayOfWeek: formData.get("dayOfWeek"),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "Input pemilihan jadwal tidak valid.",
    };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("rpc_public_select_danus_day", {
    p_member_id: parsed.data.memberId,
    p_nim: parsed.data.nim,
    p_day_of_week: parsed.data.dayOfWeek,
  });

  if (error) {
    const cleanMsg = error.message
      .replace(/^[A-Z0-9_]+:\s*/, "")
      .trim();
    return {
      success: false,
      error: cleanMsg || "Gagal menyimpan pilihan jadwal Danus.",
    };
  }

  const result = data as { full_name?: string; danus_day?: DanusDay } | null;
  const dayLabel = result?.danus_day
    ? DANUS_DAY_LABELS[result.danus_day]
    : DANUS_DAY_LABELS[parsed.data.dayOfWeek];

  revalidateTag(CACHE_TAGS.MEMBERS, { expire: 0 });
  revalidatePath("/danus/plotting");
  revalidatePath("/danus");

  return {
    success: true,
    message: `Jadwal Danus untuk ${result?.full_name ?? "Anda"} berhasil dikunci pada hari ${dayLabel}.`,
  };
}
