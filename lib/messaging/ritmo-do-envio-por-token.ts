/** O freio anti-ban de quem envia pela API com TOKEN — REST (`Bearer dsk_...`) e MCP. */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  criarPacingDoCanal,
  type DecisaoDeEspacamento,
} from "@/lib/agent-engine/pacing/ledger-supabase";
import { ApiError } from "@/lib/api/types";
import { capabilitiesOf, DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels/capabilities";
import type { ChannelProvider } from "@/lib/channels/types";

/**
 * Espaçamento curto é ESPERADO dentro da requisição (o throttle é ~1,2s + jitter);
 * acima disto a requisição devolve 429 em vez de segurar a conexão aberta.
 */
export const ESPERA_MAXIMA_MS = 5_000;

export interface CanalDaConversa {
  channelSessionId: string;
  provider: string | null;
}

export interface DepsDoRitmo {
  lerCanalDaConversa(organizationId: string, conversationId: string): Promise<CanalDaConversa | null>;
  lerCanalDaSessao?(organizationId: string, channelSessionId: string): Promise<CanalDaConversa | null>;
  pacing: {
    decide(organizationId: string, channelSessionId: string, now: Date): Promise<DecisaoDeEspacamento>;
    registraEnvio(organizationId: string, channelSessionId: string, when: Date): Promise<void>;
  };
  sleep(ms: number): Promise<void>;
  agora(): Date;
}

/** Entrada aceita por `segurarEnvioPorToken`: por conversa existente ou direto pela sessão do canal. */
export type EntradaDoFreio =
  | { organizationId: string; conversationId: string; requestId: string }
  | { organizationId: string; channelSessionId: string; requestId: string };

/** O que `segurarEnvioPorToken` devolve e `registrarEnvioPorToken` consome. */
export type EnvioSegurado = { channelSessionId: string } | null;

function hasRiskOfBan(provider: string | null): boolean {
  try {
    return capabilitiesOf((provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider).banRisk;
  } catch {
    // Provider fora da matriz: falha FECHADA. Errar para "sem risco" desarmaria
    // o freio num número que pode ser banido.
    return true;
  }
}

/** Segura o envio até o número poder mandar, ou recusa com 429. */
export async function segurarEnvioPorToken(
  deps: DepsDoRitmo,
  entry: EntradaDoFreio,
): Promise<EnvioSegurado> {
  const channel =
    "channelSessionId" in entry
      ? await (deps.lerCanalDaSessao
          ? deps.lerCanalDaSessao(entry.organizationId, entry.channelSessionId)
          : null)
      : await deps.lerCanalDaConversa(entry.organizationId, entry.conversationId);
  if (!channel || !hasRiskOfBan(channel.provider)) return null;

  const now = deps.agora();
  const decision = await deps.pacing.decide(entry.organizationId, channel.channelSessionId, now);
  if (decision.liberado) return { channelSessionId: channel.channelSessionId };

  const waitMs = Math.max(0, decision.liberaEm.getTime() - now.getTime());
  if (decision.motivo === "espacamento" && waitMs <= ESPERA_MAXIMA_MS) {
    await deps.sleep(waitMs);
    return { channelSessionId: channel.channelSessionId };
  }

  const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
  const releasesAt = decision.liberaEm.toISOString();
  // O valor vai no texto, não só em `details`: o servidor MCP devolve ao cliente apenas a
  // mensagem do erro (lib/mcp/server.ts), e um modelo sem o horário não sabe quando voltar.
  throw new ApiError(
    429,
    "rate_limited",
    { motivo: decision.motivo, libera_em: releasesAt, retry_after_seconds: retryAfterSeconds },
    entry.requestId,
    decision.motivo === "teto_diario"
      ? `This number has reached today's sending limit. Try again after ${releasesAt} (in ${retryAfterSeconds}s).`
      : `Sending too fast for this number. Try again in ${retryAfterSeconds}s.`,
  );
}

/** Conta no `pacing_ledger` o envio que passou pelo freio e não falhou. Nunca lança. */
export async function registrarEnvioPorToken(
  deps: Pick<DepsDoRitmo, "pacing" | "agora">,
  organizationId: string,
  reserved: EnvioSegurado,
  status: string,
): Promise<void> {
  if (!reserved || status === "failed") return;
  await deps.pacing.registraEnvio(organizationId, reserved.channelSessionId, deps.agora());
}

/** As dependências reais. `admin` é service role: toda leitura filtra `organization_id`. */
export async function depsDoRitmo(admin: SupabaseClient): Promise<DepsDoRitmo> {
  return {
    async lerCanalDaConversa(organizationId, conversationId) {
      const { data } = await admin
        .from("conversations")
        .select("channel_session_id, channel_sessions:channel_session_id(provider)")
        .eq("organization_id", organizationId)
        .eq("id", conversationId)
        .maybeSingle();
      const row = data as {
        channel_session_id: string | null;
        channel_sessions: { provider: string | null } | null;
      } | null;
      if (!row?.channel_session_id) return null;
      return {
        channelSessionId: row.channel_session_id,
        provider: row.channel_sessions?.provider ?? null,
      };
    },
    async lerCanalDaSessao(organizationId, channelSessionId) {
      const { data } = await admin
        .from("channel_sessions")
        .select("id, provider")
        .eq("organization_id", organizationId)
        .eq("id", channelSessionId)
        .maybeSingle();
      const row = data as { id: string; provider: string | null } | null;
      if (!row?.id) return null;
      return {
        channelSessionId: row.id,
        provider: row.provider ?? null,
      };
    },
    pacing: await criarPacingDoCanal(admin),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    agora: () => new Date(),
  };
}
