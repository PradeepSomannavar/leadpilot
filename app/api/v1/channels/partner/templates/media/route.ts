import type { NextRequest } from "next/server";

import { subirImagemDoCabecalho } from "@/lib/channels/templates-midia";
import { requireSupportWrite } from "@/lib/impersonate/support";

/**
 * A imagem do cabeçalho de uma definição do canal INTERMEDIADO — subir do
 * computador, sem colar URL.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  return subirImagemDoCabecalho(req);
}
