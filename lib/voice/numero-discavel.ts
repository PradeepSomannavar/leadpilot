/** O NÚMERO QUE A LIGAÇÃO DISCA É O QUE O WHATSAPP REGISTROU, NÃO O DO CADASTRO. */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  CHANNEL_SESSION_REF_COLUMNS,
  PROVIDERS_DE_MENSAGEM,
  getAdapter,
  resolveSessionRef,
  type ChannelAdapter,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";

/** Quanto a ligação espera o canal responder antes de discar o cadastro. */
export const PRAZO_DA_CONSULTA_MS = 4_000;

export interface NumeroDiscavel {
  /** Só dígitos, sem `+` — a forma que `POST /api/sessions/{sid}/calls` recebe. */
  digitos: string;
  /** `whatsapp` = confirmado pelo canal; `cadastro` = fallback sem confirmação. */
  fonte: "whatsapp" | "cadastro";
}

export async function resolverNumeroDiscavel(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any>,
  organizationId: string,
  telefone: string,
  deps: { adapterDe?: (provider: ChannelProvider) => ChannelAdapter; prazoMs?: number } = {},
): Promise<NumeroDiscavel> {
  const doCadastro: NumeroDiscavel = { digitos: telefone.replace(/\D/g, ""), fonte: "cadastro" };
  const adapterDe = deps.adapterDe ?? getAdapter;

  const { data } = await supabase
    .from("channel_sessions")
    .select(CHANNEL_SESSION_REF_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("status", "WORKING")
    .is("archived_at", null)
    .in("provider", [...PROVIDERS_DE_MENSAGEM])
    .limit(10);
  const sessoes = (data ?? []) as ChannelSessionRef[];
  if (sessoes.length === 0) return doCadastro;

  // Qualquer sessão que saiba responder serve: a pergunta é ao diretório da
  // plataforma, e a resposta não depende de qual conta perguntou.
  const procurar = async (): Promise<string | null> => {
    for (const sessao of sessoes) {
      let adapter: ChannelAdapter;
      try {
        adapter = adapterDe(sessao.provider);
      } catch {
        continue;
      }
      if (!adapter.resolveRegisteredPhone || !adapter.isConfigured()) continue;
      const sessionRef = resolveSessionRef(sessao);
      if (!sessionRef) continue;
      const digitos = await adapter
        .resolveRegisteredPhone({ organizationId, sessionRef, phone: telefone })
        .catch(() => null);
      if (digitos) return digitos;
    }
    return null;
  };

  // A consulta que estoura o prazo segue em segundo plano e é descartada: é
  // leitura, não tem efeito a desfazer.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), deps.prazoMs ?? PRAZO_DA_CONSULTA_MS);
  });
  try {
    const digitos = await Promise.race([procurar(), prazo]);
    return digitos ? { digitos, fonte: "whatsapp" } : doCadastro;
  } finally {
    clearTimeout(timer);
  }
}
