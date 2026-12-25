import { NextResponse } from "next/server";
import { workspaceSnapshot } from "@/lib/db";
import { workspaceStorageStatus } from "@/lib/database-connection";
import { apiError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(
      {
        ...workspaceSnapshot(),
        storage: workspaceStorageStatus(),
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    return apiError(error);
  }
}
