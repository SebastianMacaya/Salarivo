import { photoPdf } from "@salarivo/finance";
import { receiptJpegSize, runReceiptTool, telegramPhotoLimits } from "./telegram-receipt.ts";

// Background only. Never embed bytes from the incoming file, including EXIF,
// comments, profiles or trailing data. Only decoded RGB pixels reach cjpeg.
export async function telegramProofPdf(bytes: Buffer): Promise<Buffer> {
  const invalid = () => new Error("INVALID_TELEGRAM_PROOF");
  const size = receiptJpegSize(bytes);
  if (!size) throw invalid();
  const { width, height } = size;
  const header = Buffer.from("P6\n" + width + " " + height + "\n255\n");
  const length = header.length + 3 * width * height;
  const pixels = await runReceiptTool(bytes, "djpeg", ["-strict", "-maxscans", "24", "-rgb", "-pnm"], length);
  if (!pixels) throw invalid();
  try {
    if (pixels.length !== length || !pixels.subarray(0, header.length).equals(header)) throw invalid();
    const jpeg = await runReceiptTool(pixels, "cjpeg", ["-strict", "-quality", "90", "-optimize"], telegramPhotoLimits.bytes);
    if (!jpeg) throw invalid();
    try {
      const frame = receiptJpegSize(jpeg);
      if (frame?.width !== width || frame.height !== height) throw invalid();
      const pdf = photoPdf(new Blob([jpeg], { type: "image/jpeg" }), width, height);
      return Buffer.from(await pdf.arrayBuffer());
    } finally {
      jpeg.fill(0);
    }
  } finally {
    pixels.fill(0);
  }
}
