import { NextResponse } from "next/server";
import { requestT } from "@/lib/i18n/server";
import { isRekordboxRunning } from "@/lib/open-rekordbox";

function localRequest(request: Request): boolean {
  const host = request.headers.get("host") ?? "";
  return host.startsWith("127.0.0.1:") || host.startsWith("localhost:");
}

export async function GET(request: Request) {
  if (!localRequest(request)) {
    return NextResponse.json({ error: requestT(request)("api.setup.localOnly") }, { status: 403 });
  }
  return NextResponse.json({ running: isRekordboxRunning() });
}
