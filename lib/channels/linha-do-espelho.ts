import type { SupabaseClient } from "@supabase/supabase-js";

import { CHANNEL_PROVIDER_META } from "./capabilities";

export interface ChaveDaDefinicao {
  organizationId: string;
  name: string;
  language: string;
  channelSessionId?: string | null;
}

export async function linhaDoEspelho<T>(
  db: SupabaseClient,
  columns: string,
  key: ChaveDaDefinicao,
): Promise<{ data: T | null; error: { message: string } | null }> {
  const base = () =>
    db
      .from("meta_templates")
      .select(columns)
      .eq("organization_id", key.organizationId)
      .eq("name", key.name)
      .eq("language", key.language);

  if (!key.channelSessionId) {
    const { data, error } = await base().maybeSingle();
    return { data: (data as T | null) ?? null, error };
  }

  const ofConnection = await base().eq("channel_session_id", key.channelSessionId).maybeSingle();
  if (ofConnection.error || ofConnection.data) {
    return { data: (ofConnection.data as T | null) ?? null, error: ofConnection.error };
  }

  const { data: session, error: errorOfSession } = await db
    .from("channel_sessions")
    .select("provider, meta_waba_id")
    .eq("organization_id", key.organizationId)
    .eq("id", key.channelSessionId)
    .maybeSingle();
  if (errorOfSession) return { data: null, error: errorOfSession };
  const official = session as { provider?: string; meta_waba_id?: string | null } | null;
  if (official?.provider !== CHANNEL_PROVIDER_META || !official.meta_waba_id) {
    return { data: null, error: null };
  }

  const withoutConnection = await base()
    .is("channel_session_id", null)
    .eq("waba_id", official.meta_waba_id)
    .maybeSingle();
  return { data: (withoutConnection.data as T | null) ?? null, error: withoutConnection.error };
}

export interface ConsultaSql {
  query<R>(sql: string, params: unknown[]): Promise<{ rows: R[] }>;
}

export async function definicaoNaConexao<R>(
  db: ConsultaSql,
  columnsLocal: readonly string[],
  keyLocal: ChaveDaDefinicao & { channelSessionId: string },
): Promise<R | null> {
  const list = columnsLocal.map((c) => `t.${c}`).join(", ");
  const { rows } = await db.query<R>(
    `select ${list} from meta_templates t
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
    [keyLocal.organizationId, keyLocal.name, keyLocal.language, keyLocal.channelSessionId, CHANNEL_PROVIDER_META],
  );
  return rows[0] ?? null;
}

export async function modelosDaConexao<T extends { name: string; language: string }>(
  db: SupabaseClient,
  columnsLocal2: string,
  keyLocal2: { organizationId: string; channelSessionId: string },
): Promise<{ data: T[]; error: { message: string } | null }> {
  const base = () =>
    db
      .from("meta_templates")
      .select(columnsLocal2)
      .eq("organization_id", keyLocal2.organizationId)
      .order("name", { ascending: true });

  const ofConnectionLocal = await base().eq("channel_session_id", keyLocal2.channelSessionId);
  if (ofConnectionLocal.error) return { data: [], error: ofConnectionLocal.error };
  const listLocal = (ofConnectionLocal.data ?? []) as unknown as T[];

  const { data: sessionLocal, error: errorOfSessionLocal } = await db
    .from("channel_sessions")
    .select("provider, meta_waba_id")
    .eq("organization_id", keyLocal2.organizationId)
    .eq("id", keyLocal2.channelSessionId)
    .maybeSingle();
  if (errorOfSessionLocal) return { data: [], error: errorOfSessionLocal };
  const officialLocal = sessionLocal as { provider?: string; meta_waba_id?: string | null } | null;
  if (officialLocal?.provider !== CHANNEL_PROVIDER_META || !officialLocal.meta_waba_id) {
    return { data: listLocal, error: null };
  }

  const withoutConnectionLocal = await base().is("channel_session_id", null).eq("waba_id", officialLocal.meta_waba_id);
  if (withoutConnectionLocal.error) return { data: [], error: withoutConnectionLocal.error };
  const already = new Set(listLocal.map((l) => `${l.name} ${l.language}`));
  for (const row of (withoutConnectionLocal.data ?? []) as unknown as T[]) {
    if (!already.has(`${row.name} ${row.language}`)) listLocal.push(row);
  }
  listLocal.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language));
  return { data: listLocal, error: null };
}
