import { NextResponse } from "next/server";

import { feedToken, lockSecret, NUDGE_PREFIX } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Where the Shortcuts reminder lives. Behind the passcode, so only the owner sees the link. */
export async function GET() {
  return NextResponse.json({ path: `${NUDGE_PREFIX}${await feedToken(lockSecret())}` });
}
