import type { NextRequest } from "next/server";

import { subirImagemDoCabecalho } from "@/lib/channels/templates-midia";
import { requireSupportWrite } from "@/lib/impersonate/support";

/** The header image of an OFFICIAL DIRECT channel definition (#3635). */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  return subirImagemDoCabecalho(req);
}
