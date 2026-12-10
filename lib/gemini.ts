import "server-only";
import { z } from "zod";
import type { AiVerificationStatus, ReceiptAiAnalysis } from "@/lib/types";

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
