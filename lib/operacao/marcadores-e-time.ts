/**
 * Os MARCADORES em uso e QUEM TRABALHA na empresa — as duas leituras que fazem
 * o agente organizar a operação sem inventar vocabulário nem pessoa.
 */
import { ApiError } from "@/lib/api/types";
import { canonicalConversationTagsSchema } from "@/lib/schemas/settings";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";

export interface MarcadorEmUso {
  marcador: string;
  /** Quantas conversas o carregam agora. */
  conversas: number;
  /** `true` = está no vocabulário oficial da empresa; `false` = nasceu no uso. */
  oficial: boolean;
}

/** O vocabulário oficial mais o que de fato está em uso, num só lugar. */
export async function listarMarcadores(
  deps: DepsDaOperacao,
  opts: { limite?: number } = {},
): Promise<MarcadorEmUso[]> {
  const limite = opts.limite ?? 60;

  const { data: org, error: orgErr } = await deps.supabase
    .from("organizations")
    .select("settings")
    .eq("id", deps.organizationId)
    .maybeSingle();
  if (orgErr) throw new ApiError(500, "internal_error", undefined, deps.requestId, orgErr.message);

  const oficiais = new Set<string>(
    canonicalConversationTagsSchema.parse(
      (org?.settings as Record<string, unknown> | null)?.["canonical_conversation_tags"] ?? [],
    ),
  );

  // ⚠️ CONTAGEM EM JS, e não com um `unnest` no banco: `tags` é `text[]` e o
  // PostgREST não agrega.
  const { data: conversas, error: convErr } = await deps.supabase
    .from("conversations")
    .select("tags")
    .eq("organization_id", deps.organizationId)
    .limit(2000);
  if (convErr) {
    throw new ApiError(500, "internal_error", undefined, deps.requestId, convErr.message);
  }

  const contagem = new Map<string, number>();
  for (const c of (conversas ?? []) as unknown as Array<{ tags: string[] | null }>) {
    for (const t of c.tags ?? []) contagem.set(t, (contagem.get(t) ?? 0) + 1);
  }
  for (const oficial of oficiais) {
    if (!contagem.has(oficial)) contagem.set(oficial, 0);
  }

  return [...contagem.entries()]
    .map(([marcador, conversas_]) => ({
      marcador,
      conversas: conversas_,
      oficial: oficiais.has(marcador),
    }))
    // Os mais usados primeiro: é a ordem em que alguém decidiria reaproveitar.
    .sort((a, b) => b.conversas - a.conversas || a.marcador.localeCompare(b.marcador))
    .slice(0, limite);
}

export interface PessoaDoTime {
  user_id: string;
  papel: string;
  /** `true` enquanto o convite não foi aceito — quem ainda não pode receber trabalho. */
  convite_pendente: boolean;
  desde: string;
}

/** Quem trabalha aqui e com que papel. */
export async function listarTime(deps: DepsDaOperacao): Promise<PessoaDoTime[]> {
  const { data, error } = await deps.supabase
    .from("user_organizations")
    .select("user_id, role, accepted_at, created_at")
    .eq("organization_id", deps.organizationId)
    .is("revoked_at", null)
    .order("created_at", { ascending: true });
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);

  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((m) => ({
    user_id: m.user_id as string,
    papel: m.role as string,
    convite_pendente: m.accepted_at === null,
    desde: m.created_at as string,
  }));
}
