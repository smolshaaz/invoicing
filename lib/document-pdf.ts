import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CustomerDocumentModel } from "./document-layout";
import {
  renderDocumentPdfWithFonts,
  type PdfFontBytes,
} from "./document-pdf-core";

let cachedFonts: PdfFontBytes | null = null;

function loadFontBytes(): PdfFontBytes {
  if (cachedFonts) return cachedFonts;
  const dir = join(process.cwd(), "lib", "fonts");
  const read = (name: string) => readFileSync(join(dir, name));
  cachedFonts = {
    regular: read("Geist-Regular.ttf"),
    medium: read("Geist-Medium.ttf"),
    semiBold: read("Geist-SemiBold.ttf"),
    bold: read("Geist-Bold.ttf"),
    ar: read("IBMPlexSansArabic-Regular.ttf"),
    arSemi: read("IBMPlexSansArabic-SemiBold.ttf"),
  };
  return cachedFonts;
}

export async function renderCustomerDocumentPdf(
  model: CustomerDocumentModel,
): Promise<Uint8Array> {
  return renderDocumentPdfWithFonts(model, loadFontBytes());
}
