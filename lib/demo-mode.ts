/**
 * Controls strict public testing sandbox safeguards (DEMO watermark on web &
 * PDF, sandbox banner, and one-time self-hosted license CTA).
 */
export function isDemoMode(): boolean {
  if (
    typeof process !== "undefined" &&
    (process.env.INVOICING_LICENSE_MODE === "licensed" ||
      process.env.NEXT_PUBLIC_LICENSE_MODE === "licensed")
  ) {
    return false;
  }
  return true;
}

export function isStaticExport(): boolean {
  return (
    typeof process !== "undefined" &&
    process.env.NEXT_PUBLIC_STATIC_EXPORT === "true"
  );
}

export function publicBasePath(): string {
  return (
    (typeof process !== "undefined" &&
      process.env.NEXT_PUBLIC_BASE_PATH?.trim()) ||
    ""
  );
}

export function demoWatermarkText(): string {
  return "DEMO · TEST ONLY · NOT A LEGAL INVOICE";
}

export function licenseOfferConfig() {
  return {
    priceLabel:
      (typeof process !== "undefined" &&
        process.env.NEXT_PUBLIC_LICENSE_PRICE?.trim()) ||
      "One-time payment",
    contactUrl:
      (typeof process !== "undefined" &&
        process.env.NEXT_PUBLIC_CONTACT_URL?.trim()) ||
      "https://smolshaaz.github.io",
    contactEmail:
      (typeof process !== "undefined" &&
        process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim()) ||
      "",
  };
}
