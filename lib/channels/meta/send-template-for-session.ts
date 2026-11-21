/**
 * Cola entre o handler de mensagens e `sendTemplate`: resolve a linha do espelho e
 * traduz o desfecho em algo que o handler saiba gravar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { graphVersion } from "@/lib/graph-version";
import { createAdminClient } from "@/lib/supabase/admin";

import { linhaDoEspelho } from "../linha-do-espelho";

import { resolveMetaCreds } from "./credentials";
import { sendTemplate } from "./send-template";

export interface SendTemplateForSessionInput {
  beforeSend?: () => Promise<void>;
  organizationId: string;
  /**
   * `channel_sessions.meta_phone_number_id` DESTA conexão — o `sessionRef` do canal
   * oficial.
   */
  sessionRef: string;
  /** Destinatário em dígitos E.164, já resolvido pelo adapter. */
  to: string;
  name: string;
  language: string;
  values: Record<string, string>;
  /**
   * Transporte explícito. Ausente = credencial da Meta (sessão, com o ambiente
   * de reserva).
   */
  transport?: {
    phoneNumberId: string;
    token: string;
    graphBase?: string;
    graphVersion?: string;
    /** Prefixo dos códigos de erro (`meta_`/`datafy_`). Default `meta`. */
    errorPrefix?: string;
  };
  /** Conexão dona da definição — restringe o `meta_templates` a ela. */
  channelSessionId?: string | null;
}

/**
 * Devolve o `external_id` do envio. **Lança** em qualquer desfecho que não seja
 * sucesso — o handler já tem `catch` que grava `failed` com o motivo, e inventar um …
 */
export async function sendTemplateForSession(
  db: SupabaseClient,
  input: SendTemplateForSessionInput,
): Promise<string | null> {
  if (!input.name || !input.language) {
    throw new Error("template_incompleto: name and language are required in type=template");
  }

  // A credencial vem da SESSÃO (o que o operador salvou na tela de conexão) e o
  // ambiente fica só como RESERVA — a mesma porta que `send`, `checkHealth` e …
  const creds = input.transport
    ? {
        phoneNumberId: input.transport.phoneNumberId,
        token: input.transport.token,
        graphVersion: input.transport.graphVersion ?? graphVersion(),
      }
    : await resolveMetaCreds(createAdminClient(), {
        organizationId: input.organizationId,
        phoneNumberId: input.sessionRef,
      });
  if (!creds) {
    throw new Error(
      "meta_not_configured: no credential for this session (neither in the session nor in the environment).",
    );
  }

  // Com sessão, a linha DESTA conexão — ou, se não houver, a do canal oficial,
  // que o sync grava sem conexão. Nunca a de outro número (ver linha-do-espelho.ts).
  const { data: linha, error } = await linhaDoEspelho<{
    name: string;
    language: string;
    status: string;
    contract_hash: string;
    components: unknown;
    // #2659: sem este campo o contrato era derivado como POSITIONAL e um
    // template NAMED saía sem `parameter_name` — a Meta respondia …
    parameter_format: string;
  }>(db, "name, language, status, contract_hash, components, parameter_format", {
    organizationId: input.organizationId,
    name: input.name,
    language: input.language,
    channelSessionId: input.channelSessionId,
  });

  if (error) throw new Error(`template_lookup_failed: ${error.message}`);

  await input.beforeSend?.();
  const resultado = await sendTemplate({
    phoneNumberId: creds.phoneNumberId,
    token: creds.token,
    graphVersion: creds.graphVersion,
    ...(input.transport?.graphBase ? { graphBase: input.transport.graphBase } : {}),
    to: input.to,
    binding: {
      name: input.name,
      language: input.language,
      // Ver o cabeçalho: o hash sai do espelho dos dois lados, então `bindingState`
      // aqui checa existência e aprovação, não obsolescência.
      contractHash: linha?.contract_hash ?? "",
      values: input.values,
    },
    current: linha
      ? {
          name: linha.name,
          language: linha.language,
          contractHash: linha.contract_hash,
          status: linha.status,
          components: linha.components,
          // Repassa o formato à derivação: é ele que decide se cada parâmetro
          // textual sai com `parameter_name` (NAMED) ou só com `text` (#2659).
          parameter_format: linha.parameter_format,
        }
      : null,
  });

  if (resultado.sent) return resultado.externalId;

  const prefixo = input.transport?.errorPrefix ?? "meta";
  switch (resultado.reason) {
    case "missing":
      throw new Error(`template_missing: ${input.name} (${input.language}) isn't in the mirror`);
    case "not_approved":
      throw new Error(`template_not_approved: ${input.name} (${input.language})`);
    case "stale":
      throw new Error(`template_stale: ${input.name} changed at Meta since it was configured`);
    case "missing_values":
      throw new Error(`template_missing_values: ${resultado.missing.join(", ")}`);
    case "api_error":
      throw new Error(`${prefixo}_${resultado.code ?? "erro"}: ${resultado.message}`);
  }
}
