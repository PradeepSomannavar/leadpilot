import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { withIdempotency } from "@/lib/api/idempotency";
import { isPersonalContact, type PersonalMarker } from "@/lib/contacts/personal-contact";
import { idBatches } from "@/lib/kanban/selection";

import { readKeepHistory } from "./history-archive";
import { capabilitiesOf } from "./capabilities";
import { channelDisabled } from "./desativado";
import { getAdapter } from "./index";
import { phoneLookupVariants } from "./phone-variants";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  resolveSessionRef,
  type ChannelSessionRef,
} from "./session-ref";
import type { ChannelProvider, StatusAudience } from "./types";

export const STATUS_PUBLISH_ENDPOINT = "mcp:crm_publish_whatsapp_status";

export const MAX_CAPTION = 1000;

const STATUS_UNCERTAIN = 504;

const Phone = z.string().regex(/^\d{8,15}$/);

export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export function readAudience(contactsLocal: readonly string[] | undefined): StatusAudience {
  if (!contactsLocal || contactsLocal.length === 0) {
    throw new Error(
      "publico_ausente: provide the contact list or `todos: true`. A Status never goes out to everyone by default.",
    );
  }
  const numbers: string[] = [];
  for (const [position, raw] of contactsLocal.entries()) {
    const read = Phone.safeParse(phoneDigits(raw));
    if (!read.success) {
      throw new Error(
        `contato_invalido: entry ${position + 1} in the list isn't a phone number in digits (8 to 15, with country code).`,
      );
    }
    if (!numbers.includes(read.data)) numbers.push(read.data);
  }
  return { tipo: "contatos", numeros: numbers };
}

type RecordOfPublicValue = PersonalMarker & {
  is_blocked?: boolean | null;
  is_anonymized?: boolean | null;
};

function recordOutsideOfPublicValue(record: RecordOfPublicValue | null): boolean {
  return Boolean(record?.is_blocked || record?.is_anonymized || isPersonalContact(record));
}

async function wasDeletedARequest(
  db: SupabaseClient,
  organizationId: string,
  number: string,
): Promise<boolean> {
  const { data, error } = await db.rpc("fn_data_subject_erased_on_request", {
    p_org: organizationId,
    p_telefone: number,
    p_lid: null,
  });
  if (error) throw new Error(`opt_out_ilegivel: ${error.message}`);
  if (typeof data !== "boolean") throw new Error("opt_out_ilegivel: response without a boolean");
  return data;
}

async function withoutWhoLeft(
  db: SupabaseClient,
  organizationId: string,
  numbersLocal: readonly string[],
): Promise<string[]> {
  const outside = new Set<string>();
  for (const batch of idBatches(numbersLocal)) {
    const spellings = batch.flatMap((numberLocal) => phoneLookupVariants(numberLocal));
    const [primaryItems, extras, deletedItems] = await Promise.all([
      db
        .from("contacts")
        .select("phone_number, is_blocked, is_anonymized, is_personal")
        .eq("organization_id", organizationId)
        .in("phone_number", spellings),
      db
        .from("contact_phones")
        .select("phone_number, contacts:contact_id(is_blocked, is_anonymized, is_personal)")
        .eq("organization_id", organizationId)
        .in("phone_number", spellings),
      Promise.all(batch.map((numberLocal2) => wasDeletedARequest(db, organizationId, numberLocal2))),
    ]);
    const errorLocal = primaryItems.error ?? extras.error;
    if (errorLocal) throw new Error(`opt_out_ilegivel: ${errorLocal.message}`);
    const rows = (primaryItems.data ?? []) as Array<RecordOfPublicValue & { phone_number: string }>;
    for (const row of rows) {
      if (recordOutsideOfPublicValue(row)) outside.add(row.phone_number);
    }
    const rowsExtras = (extras.data ?? []) as unknown as Array<{
      phone_number: string;
      contacts: RecordOfPublicValue | null;
    }>;
    for (const { phone_number, contacts } of rowsExtras) {
      if (recordOutsideOfPublicValue(contacts)) outside.add(phone_number);
    }
    batch.forEach((numberLocal3, positionLocal) => {
      if (deletedItems[positionLocal]) phoneLookupVariants(numberLocal3).forEach((spelling) => outside.add(spelling));
    });
  }
  return numbersLocal.filter((numberLocal4) => !phoneLookupVariants(numberLocal4).some((spellingLocal) => outside.has(spellingLocal)));
}

export interface StatusPublicationInput {
  db: SupabaseClient;
  organizationId: string;
  canalId: string;
  imagem: { mime: "image/jpeg" | "image/png"; base64: string };
  legenda?: string;
  contatos?: readonly string[];
  todos?: boolean;
  idempotencyKey?: string;
  freio?: { segurar(): Promise<void>; registrar(): Promise<void> };
}

export interface PublishedStatus {
  publicado: boolean;
  statusId: string | null;
  publico: string;
  excluidos: number;
  deduplicado: boolean;
}

export async function publishWhatsAppStatus(
  input: StatusPublicationInput,
): Promise<PublishedStatus> {
  if (input.todos && input.contatos && input.contatos.length > 0) {
    throw new Error("publico_ambiguo: use the contact list OR `todos: true`, not both.");
  }
  const publicValue: StatusAudience = input.todos ? { tipo: "todos" } : readAudience(input.contatos);

  const { data, error } = await input.db
    .from("channel_sessions")
    .select(`id, status, archived_at, metadata, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", input.organizationId)
    .eq("id", input.canalId)
    .maybeSingle();
  if (error) throw new Error(`canal_ilegivel: ${error.message}`);
  const session = data as
    | (ChannelSessionRef & { status: string | null; archived_at: string | null; metadata: unknown })
    | null;
  if (!session) throw new Error("canal_nao_encontrado");
  if (session.archived_at) throw new Error("canal_arquivado");
  if (channelDisabled(session.metadata)) {
    throw new Error(
      "canal_desativado: this channel is turned off. Turn it back on in the Connections Hub to post.",
    );
  }

  const provider = session.provider as ChannelProvider;
  if (!capabilitiesOf(provider).statusUpdates) {
    throw new Error(
      "canal_sem_status: this channel doesn't post WhatsApp Status. Status belongs to the app, and only a number connected by QR code posts it.",
    );
  }
  const adapter = getAdapter(provider);
  const publishStatusLocal = adapter.publishStatus;
  if (!publishStatusLocal) {
    throw new Error(`canal_sem_publicacao: ${provider} declares statusUpdates but doesn't implement publishStatus`);
  }

  if (session.status !== "WORKING") {
    throw new Error(
      `canal_desconectado: this number's WhatsApp isn't connected (state: ${session.status ?? "desconhecido"}). Reconnect it by QR code.`,
    );
  }

  if (publicValue.tipo === "todos" && !readKeepHistory(session.metadata)) {
    throw new Error(
      "acervo_desligado: posting to all contacts depends on this number keeping WhatsApp history, and that option is turned off on this connection. Turn on \"Keep history\" in the Connections Hub, or provide the contact list.",
    );
  }

  const sessionRef = resolveSessionRef(session);
  const caption = input.legenda?.trim() ? input.legenda.trim() : undefined;
  if (caption && caption.length > MAX_CAPTION) {
    throw new Error(`legenda_longa: the caption is over ${MAX_CAPTION} characters.`);
  }

  const publish = async (): Promise<{ resposta: PublishedStatus; status: number }> => {
    const destination: StatusAudience =
      publicValue.tipo === "todos"
        ? publicValue
        : {
            tipo: "contatos",
            numeros: await withoutWhoLeft(input.db, input.organizationId, publicValue.numeros),
          };
    if (destination.tipo === "contatos" && destination.numeros.length === 0) {
      throw new Error(
        "publico_vazio: all contacts in the list asked not to be disturbed, were anonymized or are personal contacts. Nothing was posted.",
      );
    }
    await input.freio?.segurar();
    const { externalId, incerto: uncertain } = await publishStatusLocal({
      organizationId: input.organizationId,
      sessionRef,
      imagem: input.imagem,
      legenda: caption,
      publico: destination,
    });
    await input.freio?.registrar();
    return {
      resposta: {
        publicado: !uncertain,
        statusId: externalId,
        publico: destination.tipo === "todos" ? "todos" : `${destination.numeros.length} contato(s)`,
        excluidos:
          publicValue.tipo === "contatos" && destination.tipo === "contatos"
            ? publicValue.numeros.length - destination.numeros.length
            : 0,
        deduplicado: false,
      },
      status: uncertain ? STATUS_UNCERTAIN : 200,
    };
  };

  const complete = (
    effect: { resposta: PublishedStatus; status: number },
    deduplicated: boolean,
  ): PublishedStatus => {
    if (effect.status === STATUS_UNCERTAIN) {
      throw new Error(
        "publicacao_incerta: WhatsApp didn't respond, and the image may have gone out. Check the Status on the number's phone before repeating. If it didn't go out, post with a new key.",
      );
    }
    return { ...effect.resposta, deduplicado: deduplicated };
  };

  if (!input.idempotencyKey) {
    return complete(await publish(), false);
  }

  const body = {
    canal: input.canalId,
    publico: publicValue,
    legenda: caption ?? null,
    imagem: createHash("sha256").update(input.imagem.base64).digest("hex"),
  };
  const outcome = await withIdempotency<PublishedStatus>({
    db: input.db,
    organizationId: input.organizationId,
    endpoint: STATUS_PUBLISH_ENDPOINT,
    chave: input.idempotencyKey,
    corpo: body,
    executar: publish,
  });

  switch (outcome.tipo) {
    case "executou":
      return complete(outcome, false);
    case "replay":
      return complete(outcome, true);
    case "conflito":
      throw new Error(
        "idempotency_conflict: this key was already used for another post (different number, audience, caption or image). Use a new key.",
      );
    case "em_curso":
      throw new Error(
        "idempotency_in_progress: a post with this key is in progress. Try again in a moment.",
      );
  }
}
