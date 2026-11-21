import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PUT /api/v1/message-templates/[id]/ordem — a REORDENAÇÃO da resposta rápida
 * (#3244): põe a resposta `id` logo DEPOIS do vizinho que a tela manda.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { moverTemplateSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { ordemDaRenumeracao, posicaoEntre } from "@/lib/templates/ordem";

export const dynamic = "force-dynamic";
const COLS =
  "id, organization_id, owner_user_id, title, body, shortcut, midias, created_by_user_id, created_at, updated_at, ordem";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Uma linha da lista, no mínimo que a conta da posição e a régua da RLS precisam. */
interface Linha {
  id: string;
  ordem: number;
  owner_user_id: string | null;
}

export async function PUT(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const parsed = moverTemplateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { depois_de } = parsed.data;

  const supabase = await createClient();
  // A lista VISÍVEL da organização ativa, na ordem em que a tela a mostra:
  const { data: lista, error: erroLista } = await supabase
    .from("message_templates")
    .select("id, ordem, owner_user_id")
    .eq("organization_id", org.orgId)
    .order("ordem", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true });
  if (erroLista) {
    logger.error("[message-templates/ordem] falha ao listar", {
      detalhe: erroLista.message,
      requestId,
    });
    return fail("internal_error", "Error reordering the quick reply.", 500, { requestId });
  }
  const atual = (lista ?? []) as Linha[];

  if (!atual.some((linha) => linha.id === id)) {
    return fail("not_found", t("Template not found."), 404, { requestId });
  }
  // A régua de posse das mídias, aplicada ao vizinho que chega do cliente:
  if (depois_de !== null && !atual.some((linha) => linha.id === depois_de)) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: { depois_de: [t("Neighbor that doesn't belong to this organization.")] },
    });
  }

  // As vizinhas são contadas SEM a linha arrastada (como no quadro):
  const semAlvo = atual.filter((linha) => linha.id !== id);
  let anterior: number | null;
  let proxima: number | null;
  let indice: number;
  if (depois_de === null) {
    anterior = null;
    proxima = semAlvo[0]?.ordem ?? null;
    indice = 0;
  } else {
    const i = semAlvo.findIndex((linha) => linha.id === depois_de);
    anterior = semAlvo[i]!.ordem;
    proxima = semAlvo[i + 1]?.ordem ?? null;
    indice = i + 1;
  }

  const nova = posicaoEntre(anterior, proxima);

  /**
   * Caminho normal: a média existe e é estritamente entre as vizinhas. Grava UMA
   * linha — o vizinho e o seguinte ficam byte a byte como estavam.
   */
  if (nova !== null) {
    const { data, error } = await supabase
      .from("message_templates")
      // Sem `updated_at`: reordenar não é editar (ver o cabeçalho).
      .update({ ordem: nova })
      .eq("id", id)
      .eq("organization_id", org.orgId)
      .select("id")
      .maybeSingle();
    if (error) {
      logger.error("[message-templates/ordem] falha ao gravar a ordem", {
        detalhe: error.message,
        requestId,
      });
      return fail("internal_error", "Error reordering the quick reply.", 500, { requestId });
    }
    // Sem linha de volta, a RLS recusou a escrita (um `agent` movendo resposta
    // COMPARTILHADA):
    if (!data) {
      return fail("forbidden", t("You can't reorder this quick reply."), 403, {
        requestId,
      });
    }
    return finalizar(false, nova);
  }

  /**
   * Não há posição representável (empate entre as vizinhas — duas respostas
   * criadas ao mesmo tempo, ou linhas de antes da 0729 —, ou precisão da média …
   */
  const gravavel = (linha: Linha) =>
    linha.owner_user_id === user.id ||
    (linha.owner_user_id === null && roleAtLeast(org.role, "manager"));
  if (!atual.every(gravavel)) {
    return fail(
      "conflict",
      t("We couldn't reorder the whole list. Reload the page."),
      409,
      { requestId },
    );
  }
  const ids = semAlvo.map((linha) => linha.id);
  ids.splice(indice, 0, id);
  for (let i = 0; i < ids.length; i++) {
    const { data, error } = await supabase
      .from("message_templates")
      .update({ ordem: ordemDaRenumeracao(i) })
      .eq("id", ids[i]!)
      .eq("organization_id", org.orgId)
      .select("id")
      .maybeSingle();
    if (error) {
      logger.error("[message-templates/ordem] falha ao renumerar", {
        detalhe: error.message,
        requestId,
      });
      return fail("internal_error", "Error reordering the quick reply.", 500, { requestId });
    }
    // Defesa em profundidade: a régua acima já recusou o que a RLS recusaria;
    // chegar aqui é corrida (a linha mudou de dono ou sumiu entre as consultas).
    if (!data) {
      return fail(
        "conflict",
        t("We couldn't reorder the whole list. Reload the page."),
        409,
        { requestId },
      );
    }
  }
  return finalizar(true, ordemDaRenumeracao(indice));

  /** Registra o efeito e devolve a linha final. */
  async function finalizar(renumerada: boolean, ordem: number): Promise<Response> {
    void audit({
      action: "template.reordered",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "message_template",
      resourceId: id,
      requestId,
      metadata: { depois_de, ordem, renumerada },
    });
    const { data, error } = await supabase
      .from("message_templates")
      .select(COLS)
      .eq("id", id)
      .eq("organization_id", org.orgId)
      .maybeSingle();
    if (error || !data) {
      return fail("not_found", t("Template not found."), 404, { requestId });
    }
    return ok(data, { requestId });
  }
}
