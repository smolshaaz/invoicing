import { createInterface } from "node:readline";
import { repository } from "../lib/db";
import {
  runZatcaOnboarding,
  ZATCA_DEVELOPER_PORTAL_OTP,
} from "../lib/compliance/onboarding";
import type { ZatcaCsrEnvironment } from "../lib/compliance/csr";

function askQuestion(query: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(query, (ans) => {
      rl.close();
      resolve(ans);
    }),
  );
}

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function run() {
  const rawEnv = parseArg("--env") || "developer-portal";
  if (
    rawEnv !== "developer-portal" &&
    rawEnv !== "simulation" &&
    rawEnv !== "production"
  ) {
    console.error(
      "Usage: tsx --conditions=react-server scripts/onboard-zatca.ts [--env developer-portal|simulation|production] [--otp 123456] [--sandbox-vat]",
    );
    process.exit(1);
  }
  const environment: ZatcaCsrEnvironment = rawEnv;
  const useSandboxTestVat = process.argv.includes("--sandbox-vat");

  console.log(`=== ZATCA Phase 2 Onboarding (${environment}) ===\n`);

  const org = repository.organisation.get();
  let otp = parseArg("--otp");
  if (!otp) {
    if (environment === "developer-portal") {
      otp = ZATCA_DEVELOPER_PORTAL_OTP;
      console.log(
        `Using ZATCA Developer Portal sandbox OTP (${otp}) — no ZATCA account required.`,
      );
    } else {
      otp = (await askQuestion("Paste your 1-hour FATOORA portal OTP: ")).trim();
    }
  }

  const result = await runZatcaOnboarding({
    environment,
    otp,
    organisation: org,
    useSandboxTestVat,
  });

  repository.egs.updateOnboarding({
    environment: environment.toUpperCase(),
    ...result.egsRecord,
  });

  console.log(`Template:            ${result.templateName}`);
  console.log(`VAT Number:          ${result.vatNumber}`);
  console.log(`EGS Serial:          ${result.serialNumber}`);
  console.log(`Compliance Req ID:   ${result.complianceRequestId}`);
  console.log(`Production Req ID:   ${result.productionRequestId ?? "NONE"}`);
  console.log(`Certificate Serial:  ${result.certificateSerial}`);
  console.log(`Certificate Expires: ${result.certificateExpiresAt}\n`);

  console.log("Compliance checks:");
  for (const check of result.complianceChecks) {
    console.log(
      `  [${check.passed ? "PASS" : "FAIL"}] ${check.profile} (HTTP ${check.httpStatus}, QR ${check.qrTagCount} tags, ${check.clearanceStatus ?? check.reportingStatus ?? check.validationStatus})`,
    );
    for (const err of check.errors) {
      console.log(`         ERROR ${err.code ?? ""}: ${err.message}`);
    }
  }

  if (!result.ok) {
    console.error("\nOnboarding did not complete cleanly.");
    process.exit(1);
  }

  console.log(
    `\nOnboarding complete. Credentials saved securely in ${result.egsRecord.privateKeyPath}.`,
  );
}

run().catch((error: unknown) => {
  console.error(
    "Onboarding failed:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
