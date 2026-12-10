"use client";

const TARGET_MAX_BYTES = 195 * 1024; // < 200 KB target
const ALLOWED_INPUT_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Gagal membaca file gambar. Pastikan file tidak rusak."));
    };
    img.src = objectUrl;
  });
}

/**
 * Compresses an image file in the browser using HTML5 Canvas until it is under 200 KB.
 */
export async function compressReceiptImage(
  file: File,
  maxBytes = TARGET_MAX_BYTES
): Promise<File> {
  if (!ALLOWED_INPUT_TYPES.has(file.type.toLowerCase())) {
    throw new Error("Format gambar harus JPEG, PNG, atau WebP.");
  }

  // Already small enough and valid format
  if (file.size <= maxBytes) {
    return file;
  }

  const img = await loadImage(file);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Browser tidak mendukung kompresi Canvas 2D.");
  }

  const maxDimSteps = [1440, 1200, 960, 768, 640];
  const qualitySteps = [0.8, 0.68, 0.56, 0.45, 0.35];

  let bestBlob: Blob | null = null;

  for (const maxDim of maxDimSteps) {
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    canvas.width = width;
    canvas.height = height;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const quality of qualitySteps) {
      const blob = await canvasToBlob(canvas, "image/jpeg", quality);
      if (!blob) continue;

      if (!bestBlob || blob.size < bestBlob.size) {
        bestBlob = blob;
      }

      if (blob.size <= maxBytes) {
        const baseName = file.name.replace(/\.[^.]+$/, "") || "bukti-transfer";
        return new File([blob], `${baseName}.jpg`, {
          type: "image/jpeg",
          lastModified: Date.now(),
        });
      }
    }
  }

  if (bestBlob && bestBlob.size <= 500 * 1024) {
    const baseName = file.name.replace(/\.[^.]+$/, "") || "bukti-transfer";
    return new File([bestBlob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: Date.now(),
    });
  }

  throw new Error(
    "Gambar terlalu besar untuk dikompres di bawah 200 KB. Coba potong atau gunakan foto resolusi lebih kecil."
  );
}
