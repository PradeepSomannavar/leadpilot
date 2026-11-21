/** A linha de `meta_templates` que define um modelo PARA UMA CONEXÃO. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { CHANNEL_PROVIDER_META } from "./capabilities";

export interface ChaveDaDefinicao {
  organizationId: string;
  name: string;
  language: string;
  /** Conexão da conversa. Ausente/`null` = base anterior à 0144: busca sem ela. */
  channelSessionId?: string | null;
}

export async function linhaDoEspelho<T>(
  db: SupabaseClient,
  colunas: string,
  chave: ChaveDaDefinicao,
): Promise<{ data: T | null; error: { message: string } | null }> {
  const base = () =>
    db
      .from("meta_templates")
      .select(colunas)
      .eq("organization_id", chave.organizationId)
      .eq("name", chave.name)
      .eq("language", chave.language);

  if (!chave.channelSessionId) {
    const { data, error } = await base().maybeSingle();
    return { data: (data as T | null) ?? null, error };
  }

  const daConexao = await base().eq("channel_session_id", chave.channelSessionId).maybeSingle();
  if (daConexao.error || daConexao.data) {
    return { data: (daConexao.data as T | null) ?? null, error: daConexao.error };
  }

  // Só o canal oficial tem linha sem conexão, e só a da conta dele serve.
  const { data: sessao, error: erroDaSessao } = await db
    .from("channel_sessions")
    .select("provider, meta_waba_id")
    .eq("organization_id", chave.organizationId)
    .eq("id", chave.channelSessionId)
    .maybeSingle();
  if (erroDaSessao) return { data: null, error: erroDaSessao };
  const oficial = sessao as { provider?: string; meta_waba_id?: string | null } | null;
  if (oficial?.provider !== CHANNEL_PROVIDER_META || !oficial.meta_waba_id) {
    return { data: null, error: null };
  }

  const semConexao = await base()
    .is("channel_session_id", null)
    .eq("waba_id", oficial.meta_waba_id)
    .maybeSingle();
  return { data: (semConexao.data as T | null) ?? null, error: semConexao.error };
}

/** O mínimo de um cliente `pg` que esta consulta usa (o `Pool` do agent-engine encaixa). */
export interface ConsultaSql {
  query<R>(sql: string, params: unknown[]): Promise<{ rows: R[] }>;
}

/**
 * A MESMA regra de `linhaDoEspelho`, para quem fala SQL direto (a ferramenta
 * `send_template` do agente, que roda com o `pg` do agent-engine):
 */
export async function definicaoNaConexao<R>(
  db: ConsultaSql,
  colunas: readonly string[],
  chave: ChaveDaDefinicao & { channelSessionId: string },
): Promise<R | null> {
  const lista = colunas.map((c) => `t.${c}`).join(", ");
  const { rows } = await db.query<R>(
    `select ${lista} from meta_templates t
      where t.organization_id = $1 and t.name = $2 and t.language = $3
        and (
          t.channel_session_id = $4
          or (
            t.channel_session_id is null
            and exists (
              select 1 from channel_sessions s
               where s.organization_id = $1 and s.id = $4
                 and s.provider = $5 and s.meta_waba_id = t.waba_id
            )
          )
        )
      order by (t.channel_session_id is not null) desc
      limit 1`,
    [chave.organizationId, chave.name, chave.language, chave.channelSessionId, CHANNEL_PROVIDER_META],
  );
  return rows[0] ?? null;
}

/**
 * TODAS as definições espelhadas que valem para uma conexão — a lista que a
 * campanha oferece para escolher.
 */
export async function modelosDaConexao<T extends { name: string; language: string }>(
  db: SupabaseClient,
  colunas: string,
  chave: { organizationId: string; channelSessionId: string },
): Promise<{ data: T[]; error: { message: string } | null }> {
  const base = () =>
    db
      .from("meta_templates")
      .select(colunas)
      .eq("organization_id", chave.organizationId)
      .order("name", { ascending: true });

  const daConexao = await base().eq("channel_session_id", chave.channelSessionId);
  if (daConexao.error) return { data: [], error: daConexao.error };
  const lista = (daConexao.data ?? []) as unknown as T[];

  const { data: sessao, error: erroDaSessao } = await db
    .from("channel_sessions")
    .select("provider, meta_waba_id")
    .eq("organization_id", chave.organizationId)
    .eq("id", chave.channelSessionId)
    .maybeSingle();
  if (erroDaSessao) return { data: [], error: erroDaSessao };
  const oficial = sessao as { provider?: string; meta_waba_id?: string | null } | null;
  if (oficial?.provider !== CHANNEL_PROVIDER_META || !oficial.meta_waba_id) {
    return { data: lista, error: null };
  }

  const semConexao = await base().is("channel_session_id", null).eq("waba_id", oficial.meta_waba_id);
  if (semConexao.error) return { data: [], error: semConexao.error };
  const ja = new Set(lista.map((l) => `${l.name} ${l.language}`));
  for (const linha of (semConexao.data ?? []) as unknown as T[]) {
    if (!ja.has(`${linha.name} ${linha.language}`)) lista.push(linha);
  }
  lista.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language));
  return { data: lista, error: null };
}
