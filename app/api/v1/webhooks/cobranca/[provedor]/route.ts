/**
 * POST /api/v1/webhooks/cobranca/[provedor] — o aviso do provedor de pagamento
 * (spec da cobrança do revendedor §7c, §2.4).
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { segredoDoWebhook } from "@/lib/cobranca/configuracao";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { adaptador } from "@/lib/cobranca/provedores";
import type { SinalDoWebhook } from "@/lib/cobranca/provedores/contrato";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const LIMITE_DO_CORPO = 1_048_576;
const RECUSAS_POR_MINUTO = 120;
/** Avisos VÁLIDOS do Asaas de cliente que não existe aqui, por IP: o teto do token vazado. */
const DESCONHECIDOS_POR_MINUTO = 120;

type Rota = { params: Promise<{ provedor: string }> };

export async function POST(req: NextRequest, { params }: Rota) {
  const requestId = randomUUID();
  const naoExiste = () => fail("not_found", "Not found", 404, { requestId });
  const { provedor: bruto } = await params;
  const provedor = PROVEDORES_DE_COBRANCA.find((p) => p === bruto);
  if (!provedor) return naoExiste();
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return naoExiste();
  const segredo = await segredoDoWebhook(provedor);
  if (!segredo) return naoExiste();
  // Só a Stripe ASSINA (o cabeçalho é assinatura, não credencial). O Asaas manda o
  // token estático no `asaas-access-token` — a credencial inteira, que nunca é …
  const assinatura = provedor === "stripe" ? req.headers.get("stripe-signature") : null;

  if (Number(req.headers.get("content-length") ?? "0") > LIMITE_DO_CORPO) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }
  const corpo = await req.text();
  if (Buffer.byteLength(corpo, "utf8") > LIMITE_DO_CORPO) {
    return fail("payload_too_large", "Notification too large.", 413, { requestId });
  }

  const sinal = adaptador(provedor).verificarWebhook(corpo, req.headers, segredo, new Date());
  if (!sinal) {
    // Só RECUSAS contam no limite: aviso válido nunca leva 429, porque é ele que
    // reativa quem pagou. O balde é o IP (forjar só troca de balde);
    const balde = ipDoCliente(req.headers) ?? "sem-proxy";
    const taxa = await checkRateLimit(`cobranca-webhook-recusado:${balde}`, RECUSAS_POR_MINUTO, 60);
    if (!taxa.allowed) {
      return fail("rate_limited", "Too many refused notifications in a row.", 429, { requestId, headers: { "Retry-After": "60" } });
    }
    const motivo = motivoDaRecusa(corpo);
    logger.warn("cobranca.webhook_recusado", { provedor, motivo });
    // Recusa de segurança deixa rastro que o dono VÊ: a Visão geral conta estas
    // linhas (Task 38).
    await admin.from("webhook_events_log").insert({
      organization_id: null,
      provider: provedor,
      raw_body: "{}",
      headers: null,
      signature_header: null,
      valid_signature: false,
      external_id: null,
      status: "error",
      error_message: motivo,
    });
    return fail("unauthorized", "Invalid signature.", 401, { requestId });
  }

  const agora = new Date().toISOString();
  // A rota já gravava o ponteiro quando a leitura devolvia ERRO e quando não
  // achava a empresa.
  let dona: { organization_id: string } | null = null;
  let erroDaDona: { code?: string } | null = null;
  if (sinal.clienteRef) {
    try {
      const leitura = await admin
        .from("cobranca_assinaturas")
        .select("organization_id")
        .eq("provedor", provedor)
        .eq("provedor_cliente_id", sinal.clienteRef)
        .maybeSingle();
      dona = leitura.data as { organization_id: string } | null;
      erroDaDona = leitura.error;
    } catch (erro) {
      // Só o TIPO da falha vai para o log — nunca URL, corpo ou credencial.
      erroDaDona = { code: "leitura_excecao" };
      logger.error("cobranca.leitura_da_empresa_falhou", {
        provedor,
        motivo: erro instanceof Error ? erro.name : "desconhecido",
      });
    }
  }
  const org = dona?.organization_id ?? null;
  if (!org && provedor === "asaas") {
    // O token do Asaas é estático: vazado, ele assina avisos de clientes que não
    // existem, e cada um viraria uma linha nova.
    const taxa = await checkRateLimit(`cobranca-webhook-desconhecido:${provedor}`, DESCONHECIDOS_POR_MINUTO, 60);
    if (!taxa.allowed) return ok({ ignorado: "limite_de_desconhecidos" }, { requestId });
  }
  if (erroDaDona) {
    // Sem a linha, este 500 não deixaria rastro. Fica `received`, e não `error`:
    logger.error("cobranca.empresa_nao_identificada", { provedor, codigo: erroDaDona.code ?? null });
    await gravarPonteiro(admin, provedor, sinal, assinatura, "falha_ao_identificar_empresa");
    return fail("internal_error", "Couldn't identify the company.", 500, { requestId });
  }

  const linha = await gravarPonteiro(admin, provedor, sinal, assinatura);
  if (linha === "erro") return fail("internal_error", "Couldn't record the notification.", 500, { requestId });
  if (linha.status === "processed") return ok({ duplicado: true }, { requestId });
  if (!org) {
    await admin
      .from("webhook_events_log")
      .update({ status: "error", error_message: "cliente_desconhecido", processed_at: agora })
      .eq("id", linha.id)
      .is("organization_id", null);
    return ok({ ignorado: "cliente_desconhecido" }, { requestId });
  }

  const { error: erroDoSinal } = await admin.rpc("emit_event", {
    p_event_type: "cobranca.sinal",
    p_entity_kind: "organization",
    p_entity_id: org,
    p_payload: { provedor, evento_id: sinal.eventoId, tipo: sinal.tipo },
    p_metadata: { origem: "webhook_cobranca" },
    p_organization_id: org,
  });
  if (erroDoSinal) {
    logger.error("cobranca.sinal_nao_emitido", { organization_id: org, provedor, codigo: erroDoSinal.code ?? null });
    return fail("unavailable", "Try again in a moment.", 503, { requestId });
  }
  await admin
    .from("webhook_events_log")
    .update({ status: "processed", processed_at: agora, error_message: null })
    .eq("id", linha.id)
    .is("organization_id", null);
  return ok({ recebido: true }, { requestId });
}

/**
 * O motivo que a linha de recusa pode afirmar, de um vocabulário fechado: o corpo
 * recusado não é guardado (§2.4), então é só isto que sobra dele para o diagnóstico.
 */
function motivoDaRecusa(corpo: string): "corpo_vazio" | "corpo_malformado" | "assinatura_invalida" {
  if (corpo.trim() === "") return "corpo_vazio";
  try {
    JSON.parse(corpo);
  } catch {
    return "corpo_malformado";
  }
  return "assinatura_invalida";
}

/** Grava o ponteiro, ou devolve a linha que já existia (o 23505 do índice de cobrança). */
async function gravarPonteiro(
  admin: SupabaseClient,
  provedor: ProvedorDeCobranca,
  sinal: SinalDoWebhook,
  assinatura: string | null,
  falha?: string,
): Promise<{ id: string; status: string } | "erro"> {
  const { data, error } = await admin
    .from("webhook_events_log")
    .insert({
      organization_id: null,
      provider: provedor,
      raw_body: JSON.stringify({ id: sinal.eventoId, type: sinal.tipo }),
      headers: null,
      signature_header: assinatura,
      valid_signature: true,
      external_id: sinal.eventoId,
      event_type: sinal.tipo,
      status: "received",
      ...(falha ? { error_message: falha } : {}),
    })
    .select("id, status")
    .single();
  if (!error && data) return data as { id: string; status: string };
  if (error?.code !== "23505") {
    logger.error("cobranca.ponteiro_nao_gravado", { provedor, codigo: error?.code ?? null });
    return "erro";
  }
  const { data: existente, error: erroDaLeitura } = await admin
    .from("webhook_events_log")
    .select("id, status")
    .eq("provider", provedor)
    .eq("external_id", sinal.eventoId)
    .is("organization_id", null)
    .maybeSingle();
  if (erroDaLeitura || !existente) return "erro";
  return existente as { id: string; status: string };
}
