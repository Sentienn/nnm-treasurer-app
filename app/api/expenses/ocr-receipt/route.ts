import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { extractReceiptDraftWithAi } from "@/lib/gemini";

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_OCR_BYTES = 2 * 1024 * 1024; // 2 MB

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { success: false, fallback: false, message: "Sesi tidak valid. Silakan login kembali." },
      { status: 401 }
    );
  }

  // Opsi 1: Role DANUS dikunci pada mode baca di /expenses
  if (session.role !== "INTI" && session.role !== "DIVISI") {
    return NextResponse.json(
      {
        success: false,
        fallback: false,
        message: "Hanya pengurus INTI atau DIVISI yang dapat menggunakan AI Autofill Nota.",
      },
      { status: 403 }
    );
  }

  try {
    const formData = await request.formData();
    const fileEntry = formData.get("file");

    if (!(fileEntry instanceof File) || fileEntry.size <= 0) {
      return NextResponse.json(
        {
          success: false,
          fallback: true,
          message: "Pilih file gambar nota terlebih dahulu sebelum menjalankan AI Autofill.",
        },
        { status: 400 }
      );
    }

    const mimeType = fileEntry.type.toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        {
          success: false,
          fallback: true,
          message: "Format gambar harus JPEG, PNG, atau WebP. Silakan isi form secara manual.",
        },
        { status: 400 }
      );
    }

    if (fileEntry.size > MAX_OCR_BYTES) {
      return NextResponse.json(
        {
          success: false,
          fallback: true,
          message: "Ukuran gambar terlalu besar untuk OCR. Silakan kompres atau isi form manual.",
        },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const result = await extractReceiptDraftWithAi({
      imageBuffer: buffer,
      mimeType,
    });

    if (!result.success || !result.draft) {
      return NextResponse.json({
        success: false,
        fallback: true,
        provider: result.provider ?? null,
        message:
          result.message ??
          "Pembacaan nota AI tidak berhasil. Silakan isi rincian item secara manual.",
      });
    }

    return NextResponse.json({
      success: true,
      fallback: false,
      provider: result.provider ?? null,
      draft: result.draft,
      message: result.message ?? "Draf nota berhasil diisi oleh AI. Silakan periksa kembali sebelum menyimpan.",
    });
  } catch {
    return NextResponse.json({
      success: false,
      fallback: true,
      message: "Terjadi gangguan saat membaca nota dengan AI. Silakan isi form secara manual.",
    });
  }
}
