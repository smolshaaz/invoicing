import QRCode from "qrcode";

export interface QrMatrix {
  size: number;
  isDark: (row: number, col: number) => boolean;
}

/**
 * Generates a synchronous QR matrix for a ZATCA Base64 TLV payload (Phase 1 or
 * Phase 2 9-tag payload up to 700+ characters). Uses error correction level L
 * for dense Phase 2 payloads (> 250 chars) so modules stay large and scannable,
 * and M for shorter Phase 1 payloads.
 */
export function buildQrMatrix(payload: string): QrMatrix {
  const trimmed = payload.trim();
  if (!trimmed) {
    throw new Error("QR payload cannot be empty.");
  }
  const errorCorrectionLevel = trimmed.length > 250 ? "L" : "M";
  const qr = QRCode.create(trimmed, { errorCorrectionLevel });
  const size = qr.modules.size;
  return {
    size,
    isDark: (row: number, col: number) => Boolean(qr.modules.get(row, col)),
  };
}

/**
 * Renders a ZATCA TLV Base64 payload to a crisp, scannable vector SVG data URL
 * synchronously (works identically in browser and Node.js).
 */
export function qrPayloadToSvgDataUrl(payload: string, margin = 2): string {
  const matrix = buildQrMatrix(payload);
  const total = matrix.size + margin * 2;
  const paths: string[] = [];
  for (let row = 0; row < matrix.size; row++) {
    let runStart = -1;
    for (let col = 0; col <= matrix.size; col++) {
      const dark = col < matrix.size && matrix.isDark(row, col);
      if (dark && runStart === -1) {
        runStart = col;
      } else if (!dark && runStart !== -1) {
        const len = col - runStart;
        paths.push(`M${runStart + margin},${row + margin}h${len}v1h-${len}z`);
        runStart = -1;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path fill="#000" d="${paths.join("")}"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
