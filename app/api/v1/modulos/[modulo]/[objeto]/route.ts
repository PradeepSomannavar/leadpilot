import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { tabelaDoObjeto } from "@/lib/modulos/dados/tabela";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  contato: z.string().uuid().optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
});

/** GET /api/v1/modulos/{modulo}/{objeto} — as fichas que um módulo de dados guarda. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ modulo: string; objeto: string }> },
): Promise<Response> {
  const { modulo, objeto } = await params;

  const autorizado = await requireRole("viewer", { resource: `modulos:${modulo}` });
  if (!autorizado.ok) return autorizado.response;

  const bruto = Object.fromEntries(new URL(request.url).searchParams);
  const query = querySchema.safeParse(bruto);
  if (!query.success) {
    return fail("invalid_request", "Invalid request.", 400);
  }

  const alvo = await tabelaDoObjeto(modulo, objeto);
  const admin = createAdminClient();

  /**
   * AS DUAS RECUSAS RESPONDEM O MESMO 404: "este módulo não está instalado" e "a sua empresa não
   * tem nenhuma ficha deste módulo".
   */
  const semFicha = async (): Promise<boolean> => {
    const { count, error } = await admin
      .from(alvo!.tabela)
      .select("id", { count: "exact", head: true })
      .eq("organization_id", autorizado.org.orgId)
      .limit(1);
    // Falha de leitura NÃO abre a porta: na dúvida, o módulo não existe para esta empresa.
    if (error) return true;
    return (count ?? 0) === 0;
  };

  if (!alvo || (await semFicha())) {
    return fail("not_found", "This module doesn't store this information on this installation.", 404);
  }

  let consulta = admin
    .from(alvo.tabela)
    .select("*")
    .eq("organization_id", autorizado.org.orgId);

  // O recorte por contato só existe se o objeto DECLAROU a referência: pedir por contato num objeto
  // que não a tem devolveria a lista inteira da organização, o que seria uma surpresa silenciosa.
  if (query.data.contato) {
    if (!alvo.refDoContato) {
      return fail("invalid_request", "This information isn't linked to a contact.", 400);
    }
    consulta = consulta.eq(alvo.refDoContato, query.data.contato);
  }

  const { data, error } = await consulta.order("created_at", { ascending: false }).limit(query.data.limite);
  if (error) {
    return fail("upstream_unavailable", "Couldn't read it right now.", 503);
  }

  return ok({
    rotulo: alvo.rotulo,
    campos: alvo.campos,
    fichas: data ?? [],
  });
}
