/** contact-phones — descobre o telefone por trás da identidade opaca. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { logger } from "@/lib/logger";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { createAdminClient } from "@/lib/supabase/admin";
import { emitirTelefoneGanho } from "@/lib/contacts/telefone-ganho";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Contatos por invocação. Cada um é uma chamada de rede ao canal. */
const SCAN_LIMIT = 40;
/** Revisita quem já foi perguntado a cada 3 dias. */
const RETRY_AFTER_DAYS = 3;

interface ContactRow {
  id: string;
  organization_id: string;
  wa_identity: string | null;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - RETRY_AFTER_DAYS * 86_400_000).toISOString();

  const { data: contatos, error: queryError } = await admin
    .from("contacts")
    .select("id, organization_id, wa_identity")
    .is("phone_number", null)
    .not("wa_identity", "is", null)
    .eq("is_anonymized", false)
    .or(`phone_lookup_at.is.null,phone_lookup_at.lt.${cutoff}`)
    // Quem nunca foi perguntado entra antes de quem só está desatualizado — o
    // contato que nunca teve número incomoda mais que o que já foi tentado.
    .order("phone_lookup_at", { ascending: true, nullsFirst: true })
    .limit(SCAN_LIMIT);

  if (queryError) {
    logger.error("[contact-phones] query failed", { detail: queryError.message, requestId });
    return fail("internal_error", queryError.message, 500, { requestId });
  }

  const rows = (contatos ?? []) as ContactRow[];
  let resolvidos = 0;
  let semResposta = 0;
  let semCanal = 0;

  for (const c of rows) {
    const carimbar = async (phone: string | null): Promise<boolean> => {
      const { data: afetadas } = await admin
        .from("contacts")
        .update({
          ...(phone ? { phone_number: canonicalPhoneBR(phone) } : {}),
          phone_lookup_at: new Date().toISOString(),
        })
        .eq("id", c.id)
        .eq("organization_id", c.organization_id)
        .eq("is_anonymized", false)
        // Só preenche o que está VAZIO: entre a seleção e esta gravação o
        // contato pode ter ganhado número por outra via (webhook do canal
        // oficial, edição na tela), e sobrescrever apagaria o dado mais fresco
        // por um que já era velho quando o lote foi montado.
        .is("phone_number", null)
        .select("id");
      return (afetadas ?? []).length > 0;
    };

    // A sessão DESTE contato — pela conversa dele, não uma qualquer da org.
    const { data: conversa } = await admin
      .from("conversations")
      .select(`channel_sessions:channel_session_id (${CHANNEL_SESSION_REF_COLUMNS}, status, archived_at)`)
      .eq("organization_id", c.organization_id)
      .eq("contact_id", c.id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();

    const sessaoDaConversa = (conversa as { channel_sessions?: unknown } | null)?.channel_sessions as
      | (ChannelSessionRef & { status: string | null; archived_at: string | null })
      | null
      | undefined;

    // Canal arquivado ou fora do ar não responde — carimba e tenta depois.
    const s =
      sessaoDaConversa && !sessaoDaConversa.archived_at && sessaoDaConversa.status === "WORKING"
        ? (sessaoDaConversa as ChannelSessionRef)
        : null;
    const sessionRef = s ? resolveSessionRef(s) : null;
    if (!s || !sessionRef) {
      await carimbar(null);
      semCanal++;
      continue;
    }

    // Pergunta ao CANAL, não ao provider: quem sabe traduzir implementa o
    // método; quem não sabe simplesmente não o tem, e o cron segue adiante.
    const adapter = getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
    if (!adapter.resolvePhoneForIdentity || !c.wa_identity) {
      await carimbar(null);
      semCanal++;
      continue;
    }

    let phone: string | null = null;
    try {
      phone = await adapter.resolvePhoneForIdentity({
        organizationId: c.organization_id,
        sessionRef,
        identity: c.wa_identity,
      });
    } catch (err) {
      // Falha de rede não é "não existe": carimba e tenta de novo no ciclo
      // seguinte, sem derrubar o lote inteiro por um contato.
      logger.warn("[contact-phones] lookup falhou", {
        contactId: c.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }

    const gravou = await carimbar(phone);
    if (phone && gravou) {
      resolvidos++;
      // (#3315) O cron acabou de tirar a ficha do vazio: `gravou` é o UPDATE ter
      // casado UMA linha com `.is("phone_number", null)` no filtro — o MESMO …
      await emitirTelefoneGanho(admin, {
        organizationId: c.organization_id,
        contactId: c.id,
        telefone: canonicalPhoneBR(phone),
        origem: "cron.contact-phones",
      });
    } else {
      semResposta++;
    }
  }

  return ok(
    { varridos: rows.length, resolvidos, sem_resposta: semResposta, sem_canal: semCanal },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
