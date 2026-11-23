import { createHash } from "node:crypto";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail } from "@/lib/api/wrappers";
import { gerarIconeDoApp, lerArquivoDoIcone } from "@/lib/branding/icone-do-app";
import { marcaDaInstalacao } from "@/lib/branding/instalacao";
import { marcaDaSaida } from "@/lib/branding/saida";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

export const dynamic = "force-dynamic";
const iconSize = z.enum(["180", "192", "512", "maskable"]);
/**
 * [lado, fração do lado que o desenho ocupa]. O 180 é o do iPhone, que
 * arredonda os cantos.
 */
const DIAGRAM = {
  "180": [180, 0.8],
  "192": [192, 1],
  "512": [512, 1],
  maskable: [512, 0.56],
} as const;

/** Leitura pública da mesma marca que o login mostra; nenhum dado de tenant. */
export async function GET(request: Request, { params }: { params: Promise<{ size: string }> }) {
  const readValue = iconSize.safeParse((await params).size);
  if (!readValue.success) return fail("invalid_request", "Invalid icon size.", 400);
  const ip = ipDoCliente(request.headers) ?? "local";
  const key = createHash("sha256").update(ip).digest("hex");
  const limit = await checkRateLimit(`app-icon:${key}`, 60, 60);
  if (!limit.allowed) return fail("rate_limited", "Too many icon reads.", 429);
  const branding = await marcaDaSaida(null);
  const row = await marcaDaInstalacao();
  const uploadedFile = await lerArquivoDoIcone(row?.favicon_path);
  const [side, content] = DIAGRAM[readValue.data];
  const body = await gerarIconeDoApp(side, branding, uploadedFile, content);
  return new Response(body, {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=60, stale-while-revalidate=600",
      "x-content-type-options": "nosniff",
    },
  });
}
