/**
 * GET /api/v1/message-templates/:id/midias/:indice — devolve OS BYTES de uma
 * imagem do template (#2526).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  BUCKET_DAS_MIDIAS,
  mimeDaMidia,
  midiaPertenceAoTemplate,
  type MidiaDeTemplate,
} from "@/lib/templates/midias";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string; indice: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;
  const { id, indice } = await params;

  const posicao = Number(indice);
  if (!Number.isInteger(posicao) || posicao < 0) {
    return fail("not_found", t("Image not found."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: linha, error: erroLeitura } = await supabase
    .from("message_templates")
    .select("midias")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (erroLeitura) {
    return fail("internal_error", "Error reading the image.", 500, { requestId });
  }
  if (!linha) return fail("not_found", t("Image not found."), 404, { requestId });

  const midias = ((linha as { midias: MidiaDeTemplate[] | null }).midias ?? []) as MidiaDeTemplate[];
  const midia = midias[posicao] as MidiaDeTemplate | undefined;
  if (!midia || !midiaPertenceAoTemplate(midia.storage_path, org.orgId, id)) {
    return fail("not_found", t("Image not found."), 404, { requestId });
  }

  const { data: objeto, error: erroBaixa } = await createAdminClient()
    .storage.from(BUCKET_DAS_MIDIAS)
    .download(midia.storage_path);
  if (erroBaixa || !objeto) {
    return fail("not_found", t("Image not found."), 404, { requestId });
  }

  const corpo = await objeto.arrayBuffer();
  return comIdDaRequisicao(new Response(corpo, {
    status: 200,
    headers: {
      "Content-Type": mimeDaMidia(midia.storage_path),
      "Content-Length": String(corpo.byteLength),
      // `no-store`: a URL é a POSIÇÃO na lista, e a posição muda de imagem
      // quando o operador troca ou remove uma.
      "Cache-Control": "private, no-store",
    },
  }), requestId);
}
