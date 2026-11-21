import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET/PUT /api/v1/ai/guardrail-layers — as verificações que são escolha da organização. */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { CAMADAS_CONFIGURAVEIS, padraoDasCamadasNoAmbiente } from "@/lib/agent-engine/guardrails/camadas-da-org";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const authz = await requireRole("manager", { resource: "ai_guardrail_layers" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const db = await createClient();
  const { data, error } = await db
    .from("org_guardrail_layers")
    .select("layer, enabled")
    .eq("organization_id", org.orgId);

  if (error) return fail("read_failed", error.message, 500);

  const escolhido = new Map((data ?? []).map((r) => [r.layer as string, r.enabled as boolean]));
  // O padrão como o WORKER o monta — ver `padraoDasCamadasNoAmbiente`. A tela usa
  // isto só para dizer de onde a decisão vem quando a organização não escolheu.
  const padrao = padraoDasCamadasNoAmbiente();

  return ok({
    camadas: CAMADAS_CONFIGURAVEIS.map((layer) => ({
      layer,
      /** `null` = a organização não escolheu; vale o ambiente. */
      escolha: escolhido.get(layer) ?? null,
      padraoDoAmbiente: padrao[layer] ?? false,
      efetivo: escolhido.get(layer) ?? padrao[layer] ?? false,
    })),
    podeEditar: roleAtLeast(org.role, "admin"),
  });
}

const corpoDoPut = z.object({
  // Só as camadas que TÊM escolha. Um valor fora da lista não é "desconhecido":
  // é alguém tentando desligar pela API o que a tela não oferece.
  layer: z.enum(CAMADAS_CONFIGURAVEIS),
  enabled: z.boolean(),
});

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", { resource: "ai_guardrail_layers" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;

  const parsed = corpoDoPut.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { details: parsed.error.issues });
  }
  const corpo = parsed.data;

  const db = await createClient();
  const { data: gravado, error } = await db
    .from("org_guardrail_layers")
    .upsert(
      {
        organization_id: org.orgId,
        layer: corpo.layer,
        enabled: corpo.enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,layer" },
    )
    .select("layer, enabled")
    .maybeSingle();

  if (error) return fail("save_failed", error.message, 500);
  if (!gravado) {
    // Upsert que casa zero linhas devolve sucesso no PostgREST — a tela diria
    // "salvo" sem nada ter sido gravado. Mesmo cuidado da rota de provedores.
    return fail("save_failed", t("nothing was saved — check the organization's permissions"), 500);
  }

  void audit({
    action: "ai.guardrail_layer_changed",
    organizationId: org.orgId,
    actorUserId: user.id,
    resourceType: "org_guardrail_layers",
    // A chave é (organização, camada) — não há uuid a referenciar, e mandar o
    // nome da camada numa coluna uuid é o defeito que já custou duas trilhas de …
    resourceId: null,
    metadata: { layer: corpo.layer, enabled: corpo.enabled },
  });

  return ok(gravado);
}
