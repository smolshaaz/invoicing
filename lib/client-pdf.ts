"use client";

import type { CustomerDocumentModel } from "./document-layout";
import {
  renderDocumentPdfWithFonts,
  type PdfFontBytes,
} from "./document-pdf-core";
import { publicBasePath } from "./demo-mode";

let cachedBrowserFonts: PdfFontBytes | null = null;

async function fetchFont(filename: string): Promise<Uint8Array> {
  const prefix = publicBasePath();
  const response = await fetch(`${prefix}/fonts/${filename}`);
  if (!response.ok) {
    throw new Error(`Could not load PDF font ${filename}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

async function loadBrowserFonts(): Promise<PdfFontBytes> {
  if (cachedBrowserFonts) return cachedBrowserFonts;
  const [regular, medium, semiBold, bold, ar, arSemi] = await Promise.all([
    fetchFont("Geist-Regular.ttf"),
    fetchFont("Geist-Medium.ttf"),
    fetchFont("Geist-SemiBold.ttf"),
    fetchFont("Geist-Bold.ttf"),
    fetchFont("IBMPlexSansArabic-Regular.ttf"),
    fetchFont("IBMPlexSansArabic-SemiBold.ttf"),
  ]);
  cachedBrowserFonts = { regular, medium, semiBold, bold, ar, arSemi };
  return cachedBrowserFonts;
}

export async function renderClientDocumentPdf(
  model: CustomerDocumentModel,
): Promise<Uint8Array> {
  const fonts = await loadBrowserFonts();
  return renderDocumentPdfWithFonts(model, fonts);
}
