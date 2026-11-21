/**
 * PATCH /api/v1/contacts/[id]/carteira — põe/tira o cliente na carteira de um
 * vendedor (issue #2591, regra 1/5).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import type { Actor } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { donoQualificado } from "@/lib/carteira/dono";
import { conferirPosse, MENSAGEM_FORA_DA_POSSE, respostaDaPosse } from "@/lib/carteira/posse";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  /** `null` tira o cliente da carteira (volta ao fluxo normal, sem dono). */
  dono_user_id: z.string().uuid().nullable(),
  origem: z.enum(["manual", "importacao", "atribuicao_automatica"]).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

interface Recusa {
  status: number;
  code: string;
  /** Mensagem canônica em pt-BR; `traduzir` cuida do idioma da sessão. */
  mensagem: string;
}

/** Mensagens em pt-BR fixas, traduzidas na resposta — nunca em inglês. */
function recusaDaFuncao(erro: { code?: string; message?: string } | null): Recusa {
  const bruto = erro?.message ?? "";
  if (bruto.includes("carteira_permissao_negada")) {
    // O papel não opera carteira (o `viewer`; a rota já cobra `agent`+, então
    // isto é a segunda rede). O Atendente NÃO cai aqui:
    return {
      status: 403,
      code: "carteira_permissao_negada",
      mensagem: "Your role doesn't allow changing the customer's portfolio.",
    };
  }
  if (bruto.includes("carteira_fora_da_posse")) {
    // A função do banco conferiu a posse e recusou — mesma frase da recusa da
    // rota, para o Atendente não receber duas explicações diferentes para a …
    return {
      status: 403,
      code: "fora_da_posse",
      mensagem: MENSAGEM_FORA_DA_POSSE,
    };
  }
  if (bruto.includes("carteira_dono_invalido")) {
    return {
      status: 422,
      code: "carteira_dono_invalido",
      mensagem:
        "The owner must be an active member of this company with an agent, manager, or administrator role. Read-only members, and members who left the team, cannot own a portfolio.",
    };
  }
  if (bruto.includes("carteira_contato_nao_encontrado") || bruto.includes("carteira_contato_de_outra")) {
    return {
      status: 404,
      code: "contact_not_found",
      mensagem: "Contact not found in this company.",
    };
  }
  if (bruto.includes("carteira_origem_invalida") || bruto.includes("carteira_parametro_invalido")) {
    return {
      status: 422,
      code: "validation_failed",
      mensagem: "The portfolio source is not valid.",
    };
  }
  return {
    status: 500,
    code: "carteira_nao_salva",
    mensagem: "Could not save the client's portfolio.",
  };
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();

  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  // Piso de papel: `agent`+. Quem de fato pode mudar ESTE cliente é a régua de
  // posse abaixo — o papel sozinho não distingue "meu cliente" de "cliente do …
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const { id: contactId } = await ctx.params;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const lido = corpoSchema.safeParse(await req.json().catch(() => ({})));
  if (!lido.success) {
    return fail("validation_failed", lido.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }
  const dono = lido.data.dono_user_id;
  const origem = lido.data.origem ?? "manual";

  const supabase = await createClient();

  // Antes/para o audit (e para dizer se mudou): lido com a sessão, org junto.
  const { data: contato, error: erroDeLeitura } = await supabase
    .from("contacts")
    .select("id, carteira_user_id")
    .eq("id", contactId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (erroDeLeitura) {
    return fail("contact_not_found", t("Contact not found in this company."), 404, { requestId });
  }
  const antes = (contato as { carteira_user_id?: string | null } | null)?.carteira_user_id ?? null;

  // #3746 — A POSSE, aqui e não na tela. `agent` muda a carteira do cliente que
  // já está na carteira dele, ou a do cliente SEM dono cuja conversa está com …
  const admin = createAdminClient();
  const posse = await conferirPosse({
    acao: "carteira",
    db: admin,
    organizationId: orgId,
    atorId: authz.user.id,
    papel: authz.org.role,
    contactId,
  });
  if (!posse.pode) return respostaDaPosse(posse, { traduzir: t, requestId });

  // #3732: quais conversas deste contato estavam em qual número ANTES da troca.
  const numerosAntes = await conversasDoContato(admin, orgId, contactId);

  const { error } = await admin.rpc("fn_definir_carteira_do_cliente", {
    p_org: orgId,
    p_actor: authz.user.id,
    p_contact: contactId,
    p_dono: dono,
    p_origem: origem,
  });
  if (error) {
    const recusa = recusaDaFuncao(error);
    return fail(recusa.code, t(recusa.mensagem), recusa.status, { requestId });
  }

  if (dono !== null) {
    await registrarNumerosQueMudaram({
      supabase,
      admin,
      organizationId: orgId,
      contactId,
      antes: numerosAntes,
      ator: { type: "user", id: authz.user.id, role: authz.org.role },
    });
  }

  await audit({
    action: "contact.carteira_changed",
    resourceType: "contact",
    resourceId: contactId,
    requestId,
    metadata: {
      antes: antes ?? null,
      depois: dono ?? null,
      origem: dono === null ? null : origem,
      adotados: dono !== null, // a RPC adota, na mesma transação, os negócios abertos sem dono
    },
  });

  return ok({ contact_id: contactId, carteira_user_id: dono ?? null }, { requestId });
}

/** GET /api/v1/contacts/[id]/carteira — quem é o dono HOJE, para a TELA (#2591). */
export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const { id: contactId } = await ctx.params;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const supabase = await createClient();
  // Os dois `.eq` (id + organization_id da sessão) são obrigatórios:
  const { data: contato, error } = await supabase
    .from("contacts")
    .select("carteira_user_id")
    .eq("id", contactId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error || !contato) {
    return fail("contact_not_found", t("Contact not found in this company."), 404, { requestId });
  }

  const dono = (contato as { carteira_user_id?: string | null }).carteira_user_id ?? null;
  // Falha de leitura do vínculo degrada para "não conta" (a faixa/cartão trata
  // como dono inativo): nunca é a leitura de tela que estoura a ficha inteira.
  const admin = createAdminClient();
  let qualificado = false;
  if (dono) {
    try {
      qualificado = await donoQualificado(admin, orgId, dono);
    } catch {
      qualificado = false;
    }
  }

  // #3746 — a capacidade, respondida pelo SERVIDOR com a régua do PATCH.
  const posse = await conferirPosse({
    acao: "carteira",
    db: admin,
    organizationId: orgId,
    atorId: authz.user.id,
    papel: authz.org.role,
    contactId,
  });

  return ok(
    { contact_id: contactId, dono_user_id: dono, qualificado, pode_alterar: posse.pode },
    { requestId },
  );
}

/** O número em que cada conversa do contato está — a foto que a troca compara. */
interface NumeroDaConversa {
  id: string;
  channel_session_id: string | null;
  assigned_to_user_name: string | null;
}

/** Leitura pelo cliente ADMIN, filtrada pela organização do cookie: */
async function conversasDoContato(
  admin: SupabaseClient,
  orgId: string,
  contactId: string,
): Promise<NumeroDaConversa[]> {
  const { data, error } = await admin
    .from("conversations")
    .select("id, channel_session_id, assigned_to_user_name")
    .eq("organization_id", orgId)
    .eq("contact_id", contactId);
  if (error || !data) return [];
  return data as NumeroDaConversa[];
}

/** #3732 — o número que mudou na troca de carteira vira linha na linha do tempo. */
async function registrarNumerosQueMudaram(p: {
  supabase: SupabaseClient;
  admin: SupabaseClient;
  organizationId: string;
  contactId: string;
  antes: NumeroDaConversa[];
  ator: Actor;
}): Promise<void> {
  const depois = await conversasDoContato(p.admin, p.organizationId, p.contactId);
  if (depois.length === 0) return;
  const antesPorId = new Map(p.antes.map((c) => [c.id, c.channel_session_id]));

  for (const conversa of depois) {
    if (!antesPorId.has(conversa.id)) continue;
    const anterior = antesPorId.get(conversa.id) ?? null;
    if (anterior === conversa.channel_session_id) continue;
    await registrarTrocaDeComando({
      supabase: p.supabase,
      organizationId: p.organizationId,
      conversationId: conversa.id,
      contactId: p.contactId,
      tipo: "conversation_transferred",
      actor: p.ator,
      motivo: `Continues through ${conversa.assigned_to_user_name?.trim() || "another agent"}'s number`,
      payload: { numero_anterior: anterior, numero_novo: conversa.channel_session_id },
    });
  }
}
