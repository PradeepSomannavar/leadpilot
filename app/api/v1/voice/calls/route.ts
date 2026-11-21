/** POST /api/v1/voice/calls — inicia chamada de voz outbound (§5.1 da spec). */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { exigirVozLigada } from "@/lib/voice/guarda";
import { resolverNumeroDiscavel } from "@/lib/voice/numero-discavel";
import { getWacallsClient, wacallsFriendlyError, wacallsSemConexao } from "@/lib/wacalls/client";
import { resolveWacallsSession } from "@/lib/wacalls/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ contactId: z.string().uuid() });

/**
 * As colunas que o painel (`VoiceCallRow`, `hooks/voice/useVoiceCallSession.ts`)
 * lê.
 */
const COLUNAS_DO_PAINEL =
  "id, contact_id, direction, peer_phone, status, end_reason, started_at, answered_at, owner_user_id, created_by";

export async function POST(req: Request): Promise<Response> {
  // Acompanhamento administrativo somente-leitura não liga, não atende, não
  // desliga e não pareia: o efeito é do tenant, não de quem observa.
  const suporteNegado = await requireSupportWrite();
  if (suporteNegado) return suporteNegado;

  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "voice_calls" });
  if (!authz.ok) return authz.response;
  const { user, org: activeOrg } = authz;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", "contactId is required (uuid).", 400, { requestId });
  }

  const wacalls = getWacallsClient();
  if (!wacalls) {
    return fail("wacalls_not_configured", "Voice calls aren't set up.", 503, { requestId });
  }

  const supabase = await createClient();

  // Segundo portão do mesmo consentimento. Não é redundante com o do
  // pareamento:
  const vozDesligada = await exigirVozLigada(supabase, activeOrg.orgId, {
    requestId,
    instalacaoOferece: true,
  });
  if (vozDesligada) return vozDesligada;

  const session = await resolveWacallsSession(supabase, activeOrg.orgId);
  if (!session) {
    return fail(
      "wacalls_not_paired",
      "Voice calls haven't been paired for this organization yet. Set them up in Settings › Channels.",
      409,
      { requestId },
    );
  }

  const { data: contactRaw } = await supabase
    .from("contacts")
    .select("id, phone_number, name, is_blocked, is_personal, is_anonymized")
    .eq("organization_id", activeOrg.orgId)
    .eq("id", parsed.data.contactId)
    .maybeSingle();
  const contact = contactRaw as {
    id: string;
    phone_number: string | null;
    name: string | null;
    is_blocked: boolean | null;
    is_personal: boolean | null;
    is_anonymized: boolean | null;
  } | null;
  if (!contact) return fail("not_found", "Contact not found.", 404, { requestId });

  // QUEM PEDIU PARA NÃO SER INCOMODADO NÃO RECEBE LIGAÇÃO.
  if (contact.is_blocked) {
    return fail("forbidden", "Contact blocked support.", 403, { requestId });
  }
  // Contato pessoal (spec 21): nada sai para ele, nem ligação — a mesma recusa
  // que o envio de mensagem dá.
  if (contact.is_personal) {
    return fail("forbidden", "Contact marked as personal.", 403, { requestId });
  }
  // Contato anonimizado não tem mais telefone real guardado, e o que sobrou não
  // é dele.
  if (contact.is_anonymized) {
    return fail("contact_anonymized", "An anonymized contact can't be called.", 422, {
      requestId,
    });
  }
  if (!contact.phone_number) {
    return fail("contact_without_phone", "This contact has no phone number saved.", 422, { requestId });
  }

  try {
    // O cadastro guarda o celular COM o nono dígito; o WhatsApp pode tê-lo
    // registrado SEM.
    const destino = await resolverNumeroDiscavel(supabase, activeOrg.orgId, contact.phone_number);
    if (destino.fonte === "cadastro") {
      logger.warn("wacalls: número discado sem confirmação do WhatsApp", {
        request_id: requestId,
        organization_id: activeOrg.orgId,
        contact_id: contact.id,
      });
    }
    const call = await wacalls.startCall(session.wacallsSessionId, user.id, destino.digitos);

    const { data: inserted, error: insertErr } = await supabase
      .from("voice_calls")
      .insert({
        organization_id: activeOrg.orgId,
        channel_session_id: session.channelSessionId,
        contact_id: contact.id,
        wacalls_call_id: call.callId,
        direction: "outbound",
        peer_phone: contact.phone_number,
        status: "starting",
        created_by: user.id,
        // Quem discou já está na linha: o dono nasce aqui, e não espera o SSE
        // devolver o `owner`.
        owner_user_id: user.id,
      })
      .select(COLUNAS_DO_PAINEL)
      .single();

    let linha = inserted as ({ id: string; status: string } & Record<string, unknown>) | null;
    if (insertErr?.code === "23505") {
      // A PONTE DE EVENTOS CHEGOU PRIMEIRO — e ela chega primeiro SEMPRE.
      const { data: reconciliada, error: reconcErr } = await supabase
        .from("voice_calls")
        .update({
          direction: "outbound",
          contact_id: contact.id,
          created_by: user.id,
          owner_user_id: user.id,
          updated_at: new Date().toISOString(),
        })
        .eq("organization_id", activeOrg.orgId)
        .eq("wacalls_call_id", call.callId)
        .select(COLUNAS_DO_PAINEL)
        .single();
      if (reconcErr || !reconciliada) {
        throw new Error(`voice_calls reconcile: ${reconcErr?.message}`);
      }
      linha = reconciliada as { id: string; status: string } & Record<string, unknown>;
    } else if (insertErr || !linha) {
      throw new Error(`voice_calls insert: ${insertErr?.message}`);
    }

    void audit({
      action: "voice.call_started",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "voice_call",
      resourceId: linha.id,
      requestId,
      metadata: { contact_id: contact.id, direction: "outbound" },
    });

    return ok({ ...linha, callId: call.callId }, { requestId, status: 201 });
  } catch (err) {
    logger.error("wacalls: chamada outbound falhou", {
      request_id: requestId,
      organization_id: activeOrg.orgId,
      contact_id: contact.id,
      error: err instanceof Error ? err.message : String(err),
    });
    // Socket do WhatsApp caído — ver o cabeçalho de `wacallsSemConexao` para o
    // que isso É (queda de rede passageira) e para o que já NÃO É (o cliente …
    if (wacallsSemConexao(err)) {
      return fail("wacalls_not_connected", wacallsFriendlyError(err), 503, {
        requestId,
        headers: { "Retry-After": "3" },
      });
    }
    return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
  }
}
