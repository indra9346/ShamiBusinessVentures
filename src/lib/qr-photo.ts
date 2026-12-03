/*
 * Reading a QR code from a photo (3 Dec 2026, owner: "Enable the gallery option to scan QR"). Godown staff and channel
 * partners get the customer's invoice as a WhatsApp photo or a screenshot, and the camera can't see a QR on their own
 * phone's screen. The photo is read with the browser's barcode reader where it has one (Chrome on Android), else with
 * jsQR, at a few sizes and both ways round (dark on light, light on dark).
 */
import jsQR from "jsqr";

/** A QR's text from raw RGBA pixels, or null. Tries dark-on-light and light-on-dark. */
export function qrFromPixels(rgba: Uint8ClampedArray, width: number, height: number): string | null {
  return jsQR(rgba, width, height, { inversionAttempts: "attemptBoth" })?.data || null;
}

type Detector = { detect: (source: ImageBitmap) => Promise<Array<{ rawValue: string }>> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

/** The text of the QR in a photo the user picked (gallery, files, a screenshot), or null when no QR could be read. */
export async function qrFromPhoto(file: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  try {
    const Reader = (globalThis as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    if (Reader) {
      try {
        const found = (await new Reader({ formats: ["qr_code"] }).detect(bitmap)).find((item) => item.rawValue)?.rawValue;
        if (found) return found;
      } catch { /* the reader could not take this picture: jsQR below */ }
    }
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    // A phone photo is 3,000-4,000 px across: smaller copies are quicker and often read better (less noise).
    for (const longest of [1600, 1000, 600]) {
      const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const text = qrFromPixels(frame.data, frame.width, frame.height);
      if (text) return text;
      if (scale === 1) break; // already full size: a smaller copy is tried only from a bigger picture
    }
    return null;
  } finally {
    bitmap.close();
  }
}
