import { NextResponse } from "next/server";

import { readAuthProviders } from "@/lib/auth/providers";

/** GET /api/auth/providers → { google, apple, phone }: which sign-in buttons work. */
export async function GET() {
  return NextResponse.json({ success: true, data: await readAuthProviders() });
}
