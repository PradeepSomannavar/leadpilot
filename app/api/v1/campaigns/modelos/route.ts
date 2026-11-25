/**
 * GET /api/v1/campaigns/modelos?channel_session_id=… — what a campaign can
 * send through THIS number (migration 0710, issue #1330 slice 4).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { slotKey } from "@/lib/channels/meta/build-components";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { lerModoDoCanal } from "@/lib/campanhas/conteudo-do-canal";
import { origensPermitidas, rotuloDaVariavel, tipoDaVariavel } from "@/lib/campanhas/modelo";
import { contratoDe, listarModelosDaConexao } from "@/lib/campanhas/modelo-da-conexao";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const querySchema = z.object({ channel_session_id: z.string().uuid() });

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_failed", t("Choose a number."), 422, { requestId });
  }
  const channelSessionId = parsed.data.channel_session_id;

  const supabase = await createClient();
  const channel = await lerModoDoCanal(supabase, authz.org.orgId, channelSessionId);
  if (!channel.existe) {
    return fail(
      "campanha_canal_indisponivel",
      t("Choose a WhatsApp connection from this organization."),
      409,
      { requestId },
    );
  }
  if (channel.modo !== "template") {
    return ok({ modo: channel.modo, transmissao: false, modelos: [] }, { requestId });
  }

  try {
    const definitions = await listarModelosDaConexao(supabase, {
      organizationId: authz.org.orgId,
      channelSessionId,
    });
    const templates = definitions.map((d) => {
      const contrato = contratoDe(d);
      return {
        name: d.name,
        language: d.language,
        status: d.status,
        category: d.category,
        aprovado: isStatusSendable(d.status),
        parameter_format: d.parameterFormat,
        components: d.components,
        saved_values: d.savedValues,
        variaveis: contrato.slots.map((slot) => ({
          chave: slotKey(slot.address, slot.key),
          rotulo: rotuloDaVariavel(slot),
          tipo: tipoDaVariavel(slot),
          origens: origensPermitidas(slot),
          contexto_antes: slot.contextBefore,
          contexto_depois: slot.contextAfter,
        })),
      };
    });
    // `transmissao`: this number's provider supports broadcast (the third
    // speed, migration 0712) — the screen offers the option only when that's true.
    return ok({ modo: channel.modo, transmissao: channel.transmissao, modelos: templates }, { requestId });
  } catch (err) {
    return fail("internal_error", err instanceof Error ? err.message : String(err), 500, { requestId });
  }
}
