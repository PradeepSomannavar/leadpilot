
import { ApiError } from "@/lib/api/types";
import { canonicalConversationTagsSchema } from "@/lib/schemas/settings";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";

export interface MarcadorEmUso {
  marcador: string;

  conversas: number;

  oficial: boolean;
}


export async function listarMarcadores(
  deps: DepsDaOperacao,
  opts: { limite?: number } = {},
): Promise<MarcadorEmUso[]> {
  const limit = opts.limite ?? 60;

  const { data: org, error: orgErr } = await deps.supabase
    .from("organizations")
    .select("settings")
    .eq("id", deps.organizationId)
    .maybeSingle();
  if (orgErr) throw new ApiError(500, "internal_error", undefined, deps.requestId, orgErr.message);

  const official = new Set<string>(
    canonicalConversationTagsSchema.parse(
      (org?.settings as Record<string, unknown> | null)?.["canonical_conversation_tags"] ?? [],
    ),
  );



  const { data: conversations, error: convErr } = await deps.supabase
    .from("conversations")
    .select("tags")
    .eq("organization_id", deps.organizationId)
    .limit(2000);
  if (convErr) {
    throw new ApiError(500, "internal_error", undefined, deps.requestId, convErr.message);
  }

  const count = new Map<string, number>();
  for (const c of (conversations ?? []) as unknown as Array<{ tags: string[] | null }>) {
    for (const t of c.tags ?? []) count.set(t, (count.get(t) ?? 0) + 1);
  }
  for (const officialLocal of official) {
    if (!count.has(officialLocal)) count.set(officialLocal, 0);
  }

  return [...count.entries()]
    .map(([marker, conversations_]) => ({
      marcador: marker,
      conversas: conversations_,
      oficial: official.has(marker),
    }))

    .sort((a, b) => b.conversas - a.conversas || a.marcador.localeCompare(b.marcador))
    .slice(0, limit);
}

export interface PessoaDoTime {
  user_id: string;
  papel: string;

  convite_pendente: boolean;
  desde: string;
}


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
