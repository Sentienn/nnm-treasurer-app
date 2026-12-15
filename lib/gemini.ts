import "server-only";
import { z } from "zod";
import type { AiVerificationStatus, ReceiptAiAnalysis, ReceiptOcrDraft } from "@/lib/types";

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent";
const GEMINI_TIMEOUT_MS = 15_000;

const receiptAiSchema = z.object({
  is_valid_receipt: z.boolean(),
  detected_amount: z
    .number()
    .finite()
    .nonnegative()
    .transform((n) => Math.round(n))
    .nullable(),
  detected_bank_or_merchant: z.string().trim().min(1).nullable().catch(null),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]),
  notes: z.string().trim().default(""),
});

const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    is_valid_receipt: {
      type: "BOOLEAN",
      description:
        "True if the image is a recognizable bank transfer receipt, e-wallet transfer proof, store receipt, or invoice.",
    },
    detected_amount: {
      type: "NUMBER",
      nullable: true,
      description:
        "Total transfer or transaction amount in integer Indonesian Rupiah (IDR) without currency symbol or thousand separators, e.g. 150000. Null if unreadable or not a receipt.",
    },
    detected_bank_or_merchant: {
      type: "STRING",
      nullable: true,
      description:
        "Name of the bank, e-wallet (e.g. Bank Jago, BCA, QRIS, GoPay) or merchant/store printed on the receipt. Null if unclear.",
    },
    confidence: {
      type: "STRING",
      enum: ["HIGH", "MEDIUM", "LOW"],
      description: "Confidence level in reading the receipt and total amount.",
    },
    notes: {
      type: "STRING",
      description:
        "Brief advisory note in Indonesian (1-2 sentences) summarizing what was detected or why it is unclear.",
    },
  },
  required: [
    "is_valid_receipt",
    "detected_amount",
    "detected_bank_or_merchant",
    "confidence",
    "notes",
  ],
};

export interface VerifyReceiptAiParams {
  imageBuffer: Buffer;
  mimeType: string;
  expectedAmount: number;
  context: "SETTLEMENT_TRANSFER" | "EXPENSE_RECEIPT";
}

export interface VerifyReceiptAiResult {
  status: AiVerificationStatus;
  analysis: ReceiptAiAnalysis | null;
  error?: string;
}

export function deriveAiVerificationStatus(
  analysis: ReceiptAiAnalysis | null,
  expectedAmount: number
): AiVerificationStatus {
  if (!analysis) {
    return "FAILED";
  }
  if (!analysis.is_valid_receipt || analysis.detected_amount === null) {
    return "UNREADABLE";
  }
  return Math.trunc(analysis.detected_amount) === Math.trunc(expectedAmount)
    ? "MATCH"
    : "MISMATCH";
}

/**
 * Strictly advisory receipt analyzer powered by Gemini 2.5 Flash Structured Outputs.
 * Never throws: any network, timeout, quota, or schema error degrades gracefully to status "FAILED".
 */
export async function analyzeReceiptWithGemini(
  params: VerifyReceiptAiParams
): Promise<VerifyReceiptAiResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: "FAILED",
      analysis: null,
      error: "GEMINI_API_KEY belum dikonfigurasi di server.",
    };
  }

  if (!params.imageBuffer || params.imageBuffer.byteLength === 0) {
    return {
      status: "FAILED",
      analysis: null,
      error: "File gambar bukti kosong.",
    };
  }

  const contextInstruction =
    params.context === "SETTLEMENT_TRANSFER"
      ? "Gambar ini adalah bukti transfer setoran kas organisasi (umumnya ke Bank Jago). Fokus pada nominal transfer utama (bukan biaya admin jika terpisah, atau total nominal yang ditransfer)."
      : "Gambar ini adalah struk belanja / nota pengeluaran RAB atau reimburse organisasi. Fokus pada Grand Total / Total Bayar akhir pada struk.";

  const prompt = [
    "Anda adalah asisten verifikasi visual bukti keuangan organisasi (strictly advisory).",
    contextInstruction,
    `Nominal yang diinput pengurus untuk referensi pengecekan: Rp ${Math.trunc(params.expectedAmount)}.`,
    "Ekstrak informasi secara objektif dari gambar. Jika nominal pada gambar berbeda dengan referensi, tetap laporkan nominal asli yang tertera di gambar.",
    "Berikan output JSON sesuai skema yang ditentukan. Tulis field `notes` dalam Bahasa Indonesia yang ringkas.",
  ].join(" ");

  const base64Image = params.imageBuffer.toString("base64");
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: params.mimeType,
                  data: base64Image,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: GEMINI_RESPONSE_SCHEMA,
        },
      }),
    });

    if (!response.ok) {
      const statusCode = response.status;
      const errDetail =
        statusCode === 429
          ? "Batas kuota / rate-limit Gemini API tercapai (HTTP 429)."
          : `Gemini API merespons HTTP ${statusCode}.`;
      return {
        status: "FAILED",
        analysis: null,
        error: errDetail,
      };
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return {
        status: "FAILED",
        analysis: null,
        error: "Gemini API tidak mengembalikan konten teks JSON.",
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return {
        status: "FAILED",
        analysis: null,
        error: "Output JSON dari Gemini API tidak dapat di-parse.",
      };
    }

    const validated = receiptAiSchema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        status: "FAILED",
        analysis: null,
        error: "Output Gemini API tidak sesuai skema validasi Zod.",
      };
    }

    const analysis: ReceiptAiAnalysis = validated.data;
    const status = deriveAiVerificationStatus(analysis, params.expectedAmount);

    return {
      status,
      analysis,
    };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === "AbortError" || err.message.includes("aborted"));
    return {
      status: "FAILED",
      analysis: null,
      error: isAbort
        ? "Permintaan ke Gemini API timeout (> 15 detik)."
        : "Gagal menghubungi Gemini API.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

// ============================================================================
// FASE 6: AI AUTOFILL NOTA (OCR EKSTRAKSI DRAFT ITEM, TANGGAL & NOMINAL)
// ============================================================================

const ocrDraftSchema = z.object({
  item_name: z.string().trim().min(1).max(160).nullable().catch(null),
  expense_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .catch(null),
  amount: z
    .number()
    .finite()
    .positive()
    .transform((n) => Math.round(n))
    .nullable()
    .catch(null),
  notes: z.string().trim().max(250).nullable().catch(null),
});

const GEMINI_OCR_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    item_name: {
      type: "STRING",
      nullable: true,
      description:
        "Ringkasan singkat nama barang/jasa atau toko utama pada nota dalam Bahasa Indonesia (maks 100 karakter), misal 'Konsumsi Rapat - RM Sederhana' atau 'Cetak Banner - Percetakan Jaya'. Null jika tidak terbaca.",
    },
    expense_date: {
      type: "STRING",
      nullable: true,
      description:
        "Tanggal transaksi pada nota dalam format YYYY-MM-DD. Null jika tanggal tidak tertera atau tidak terbaca.",
    },
    amount: {
      type: "NUMBER",
      nullable: true,
      description:
        "Grand Total / Total Bayar akhir dalam Rupiah bilangan bulat (tanpa Rp/titik/koma), misal 125000. Null jika tidak terbaca.",
    },
    notes: {
      type: "STRING",
      nullable: true,
      description:
        "Catatan singkat rincian belanja pada nota (opsional, maks 180 karakter) dalam Bahasa Indonesia.",
    },
  },
  required: ["item_name", "expense_date", "amount", "notes"],
};

export interface ExtractReceiptDraftResult {
  success: boolean;
  draft: ReceiptOcrDraft | null;
  provider?: "GEMINI" | "OPENAI";
  message?: string;
}

const OCR_PROMPT = [
  "Anda adalah asisten OCR nota belanja organisasi di Indonesia.",
  "Ekstrak informasi berikut dari foto struk/nota ini secara objektif:",
  "1) item_name: ringkasan singkat nama keperluan/barang dan/atau nama toko.",
  "2) expense_date: tanggal transaksi pada nota dalam format YYYY-MM-DD (jika tidak ada/tidak jelas, isi null).",
  "3) amount: Grand Total / Total Bayar akhir dalam Rupiah bilangan bulat positif tanpa simbol/pemisah ribuan (jika tidak terbaca, isi null).",
  "4) notes: ringkasan daftar item singkat bila terbaca (opsional, boleh null).",
  "Kembalikan HANYA JSON valid dengan key: item_name, expense_date, amount, notes.",
].join(" ");

async function extractWithGemini(
  apiKey: string,
  base64Image: string,
  mimeType: string
): Promise<ExtractReceiptDraftResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: OCR_PROMPT },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64Image,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: GEMINI_OCR_RESPONSE_SCHEMA,
        },
      }),
    });

    if (!response.ok) {
      return {
        success: false,
        draft: null,
        provider: "GEMINI",
        message:
          response.status === 429
            ? "Kuota Gemini AI sedang penuh. Silakan isi rincian nota secara manual."
            : `Gemini AI merespons HTTP ${response.status}. Silakan isi manual.`,
      };
    }

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return {
        success: false,
        draft: null,
        provider: "GEMINI",
        message: "Nota tidak dapat dibaca oleh AI. Silakan isi form secara manual.",
      };
    }

    const parsedJson = JSON.parse(rawText);
    const validated = ocrDraftSchema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        success: false,
        draft: null,
        provider: "GEMINI",
        message: "Hasil ekstraksi AI tidak lengkap. Silakan isi form secara manual.",
      };
    }

    const draft = validated.data;
    if (!draft.item_name && !draft.expense_date && !draft.amount) {
      return {
        success: false,
        draft: null,
        provider: "GEMINI",
        message: "AI tidak menemukan nama item, tanggal, atau total pada foto. Silakan isi manual.",
      };
    }

    return {
      success: true,
      draft,
      provider: "GEMINI",
      message: "Draf nota berhasil diisi oleh Gemini AI. Silakan periksa & edit jika perlu.",
    };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === "AbortError" || err.message.includes("aborted"));
    return {
      success: false,
      draft: null,
      provider: "GEMINI",
      message: isAbort
        ? "Pembacaan nota AI timeout (> 15 detik). Silakan isi manual."
        : "Gagal menghubungi layanan AI. Silakan isi form secara manual.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function extractWithOpenAi(
  apiKey: string,
  base64Image: string,
  mimeType: string
): Promise<ExtractReceiptDraftResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: OCR_PROMPT },
              {
                type: "image_url",
                image_url: {
                  url: `data:${mimeType};base64,${base64Image}`,
                },
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      return {
        success: false,
        draft: null,
        provider: "OPENAI",
        message: `Layanan AI merespons HTTP ${response.status}. Silakan isi form secara manual.`,
      };
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawText = payload.choices?.[0]?.message?.content;
    if (!rawText) {
      return {
        success: false,
        draft: null,
        provider: "OPENAI",
        message: "Nota tidak dapat dibaca oleh AI. Silakan isi form secara manual.",
      };
    }

    const parsedJson = JSON.parse(rawText);
    const validated = ocrDraftSchema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        success: false,
        draft: null,
        provider: "OPENAI",
        message: "Format hasil OCR AI tidak valid. Silakan isi form secara manual.",
      };
    }

    const draft = validated.data;
    if (!draft.item_name && !draft.expense_date && !draft.amount) {
      return {
        success: false,
        draft: null,
        provider: "OPENAI",
        message: "AI tidak menemukan data nota yang terbaca. Silakan isi secara manual.",
      };
    }

    return {
      success: true,
      draft,
      provider: "OPENAI",
      message: "Draf nota berhasil diisi oleh AI. Silakan periksa & edit jika perlu.",
    };
  } catch (err) {
    const isAbort =
      err instanceof Error && (err.name === "AbortError" || err.message.includes("aborted"));
    return {
      success: false,
      draft: null,
      provider: "OPENAI",
      message: isAbort
        ? "Pembacaan nota AI timeout (> 15 detik). Silakan isi manual."
        : "Gagal menghubungi layanan AI. Silakan isi form secara manual.",
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Extracts draft item_name, expense_date, and amount from a receipt image.
 * Supports GEMINI_API_KEY (primary) and OPENAI_API_KEY (fallback) strictly on server.
 * Never throws: always degrades gracefully to manual input.
 */
export async function extractReceiptDraftWithAi(params: {
  imageBuffer: Buffer;
  mimeType: string;
}): Promise<ExtractReceiptDraftResult> {
  if (!params.imageBuffer || params.imageBuffer.byteLength === 0) {
    return {
      success: false,
      draft: null,
      message: "File gambar nota kosong. Silakan pilih ulang atau isi manual.",
    };
  }

  const base64Image = params.imageBuffer.toString("base64");
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    return extractWithGemini(geminiKey, base64Image, params.mimeType);
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey) {
    return extractWithOpenAi(openAiKey, base64Image, params.mimeType);
  }

  return {
    success: false,
    draft: null,
    message:
      "AI Autofill belum aktif (API key belum dikonfigurasi di server). Silakan isi form secara manual.",
  };
}
