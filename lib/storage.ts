import "server-only";
import crypto from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase";

export const RECEIPTS_BUCKET = "receipts";
export const MAX_RECEIPT_BYTES = 500 * 1024; // 500 KB server-side hard limit
export const SIGNED_URL_EXPIRES_SECONDS = 600; // 10 minutes

const ALLOWED_MIME_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export interface UploadReceiptResult {
  path: string;
  size: number;
  mimeType: string;
}

/**
 * Validates and uploads a compressed receipt image to the private `receipts` bucket.
 */
export async function uploadReceiptFile(
  file: File,
  folder = "settlements"
): Promise<UploadReceiptResult> {
  if (!file || typeof file.arrayBuffer !== "function") {
    throw new Error("File bukti transfer tidak valid.");
  }

  const mimeType = file.type.toLowerCase();
  const ext = ALLOWED_MIME_TYPES[mimeType];
  if (!ext) {
    throw new Error(
      "Format file bukti tidak didukung. Gunakan gambar JPEG, PNG, atau WebP."
    );
  }

  if (file.size <= 0) {
    throw new Error("File bukti transfer kosong.");
  }

  if (file.size > MAX_RECEIPT_BYTES) {
    throw new Error(
      `Ukuran file melebihi batas server 500 KB (${Math.ceil(file.size / 1024)} KB). Kompres gambar terlebih dahulu.`
    );
  }

  const safeFolder = folder.replace(/[^a-zA-Z0-9/_-]/g, "").replace(/^\/+|\/+$/g, "") || "settlements";
  const filePath = `${safeFolder}/${Date.now()}-${crypto.randomUUID()}.${ext}`;

  const buffer = Buffer.from(await file.arrayBuffer());
  const supabase = getSupabaseAdmin();

  const { error } = await supabase.storage
    .from(RECEIPTS_BUCKET)
    .upload(filePath, buffer, {
      contentType: mimeType,
      upsert: false,
      cacheControl: "3600",
    });

  if (error) {
    throw new Error(`Gagal mengunggah bukti transfer ke Storage: ${error.message}`);
  }

  return {
    path: filePath,
    size: file.size,
    mimeType,
  };
}

/**
 * Generates a short-lived (10 minute) Signed URL for a private receipt file.
 */
export async function getSignedReceiptUrl(
  path: string,
  expiresInSeconds = SIGNED_URL_EXPIRES_SECONDS
): Promise<string> {
  const cleanPath = path.trim();
  if (!cleanPath) {
    throw new Error("Path file bukti tidak valid.");
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage
    .from(RECEIPTS_BUCKET)
    .createSignedUrl(cleanPath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(
      `Gagal membuat Signed URL bukti transfer: ${error?.message ?? "URL tidak tersedia."}`
    );
  }

  return data.signedUrl;
}

/**
 * Deletes a receipt file from the private `receipts` bucket (e.g. when a batch is REJECTED).
 */
export async function deleteReceiptFile(path: string | null | undefined): Promise<boolean> {
  const cleanPath = path?.trim();
  if (!cleanPath) {
    return false;
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.storage.from(RECEIPTS_BUCKET).remove([cleanPath]);

  if (error) {
    console.error(`[storage] Failed to delete receipt "${cleanPath}":`, error.message);
    return false;
  }

  return true;
}

/**
 * Downloads a receipt file from the private `receipts` bucket on the server
 * (e.g. for server-only Gemini AI advisory verification).
 */
export async function downloadReceiptFile(
  path: string
): Promise<{ buffer: Buffer; mimeType: string }> {
  const cleanPath = path.trim();
  if (!cleanPath) {
    throw new Error("Path file bukti tidak valid.");
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.storage.from(RECEIPTS_BUCKET).download(cleanPath);

  if (error || !data) {
    throw new Error(
      `Gagal mengunduh file bukti dari Storage: ${error?.message ?? "File tidak ditemukan."}`
    );
  }

  const arrayBuffer = await data.arrayBuffer();
  const ext = cleanPath.split(".").pop()?.toLowerCase();
  const fallbackMime =
    ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  const mimeType =
    data.type && data.type.startsWith("image/") ? data.type.toLowerCase() : fallbackMime;

  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType,
  };
}
