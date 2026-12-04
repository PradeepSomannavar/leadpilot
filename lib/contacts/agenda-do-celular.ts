import { audit as auditReal } from "@/lib/audit";
import type { ContatoDoAparelho } from "@/lib/channels";
import { contatosDonosDosExtras } from "@/lib/channels/contato-por-telefone";
import { perguntarTitularesApagadosNoLote, type RespostaDoLote } from "@/lib/channels/meta/titular-apagado";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { nomeGravavel } from "@/lib/contacts/nome-da-agenda";
import { ORIGEM_AGENDA_DO_CELULAR } from "@/lib/leads/origem-do-contato";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export const TAMANHO_DA_PAGINA = 100;

export const TETO_DE_LEITURA = 1000;

export const TETO_DE_IMPORTACOES = 500;

const PHONES_BY_QUERY = 100;

export interface ResumoDaAgenda {
  lidos: number;
  importados: number;
  ja_existentes: number;
  ignorados: number;
  erros: number;
  truncado: boolean;
  proximo_offset: number | null;
}

interface Candidate {
  chatId: string;
  telefone: string;
  notify: string | null;
  agenda: string | null;
  linha: number;
}

export interface AgendaDeps {
  listarPagina(session: string, page: { limit: number; offset: number }): Promise<ContatoDoAparelho[]>;
  telefonesExistentes(organizationId: string, variants: string[]): Promise<Set<string>>;
  upsertContato(e: { organizationId: string; telefone: string; chatId: string; notify: string | null }): Promise<string | null>;
  titularesApagados(organizationId: string, phones: string[]): Promise<RespostaDoLote>;
  emitirContatoCriado(e: { organizationId: string; contactId: string; requestId: string }): Promise<void>;
  marcarOrigem(organizationId: string, contactIds: string[]): Promise<void>;
  gravarNomeDaAgenda(organizationId: string, contactId: string, nameLocal: string): Promise<void>;
  audit: (entry: Parameters<typeof auditReal>[0]) => Promise<void>;
}

const SUFFIXES_OF_PERSON = ["@c.us", "@s.whatsapp.net"];

function savedInCalendar(c: ContatoDoAparelho): boolean {
  if (c.isMyContact === true) return true;
  if (c.isMyContact === false) return false;
  return (c.name ?? "").trim() !== "";
}

export function candidatoDaAgenda(c: ContatoDoAparelho): { telefone: string } | { ignorado: string } {
  if (!savedInCalendar(c)) return { ignorado: "nao_salvo_na_agenda" };
  if (c.isMe === true) return { ignorado: "numero_do_operador" };
  if (c.isWAContact === false) return { ignorado: "sem_whatsapp" };
  if (SUFFIXES_OF_PERSON.every((s) => !c.id.endsWith(s))) return { ignorado: "nao_e_pessoa" };
  const withoutSuffix = c.id.length > 128 ? "" : c.id.slice(0, c.id.indexOf("@"));
  let digits = "";
  for (const ch of withoutSuffix) if (ch >= "0" && ch <= "9") digits += ch;
  if (digits.length < 8 || digits.length > 15) return { ignorado: "sem_numero_utilizavel" };
  return { telefone: `+${digits}` };
}

async function readCalendar(
  deps: AgendaDeps,
  session: string,
  start: number,
): Promise<{ candidatos: Candidate[]; lidos: number; truncado: boolean; proximoOffset: number | null }> {
  const candidates: Candidate[] = [];
  const seenItems = new Set<string>();
  let readItems = 0;
  let offset = start;
  for (;;) {
    const pageLocal = await deps.listarPagina(session, { limit: TAMANHO_DA_PAGINA, offset });
    readItems += pageLocal.length;
    for (const [i, c] of pageLocal.entries()) {
      const r = candidatoDaAgenda(c);
      if ("ignorado" in r) continue;
      const phone = r.telefone;
      const variantsLocal = phoneLookupVariants(phone);
      if (variantsLocal.some((v) => seenItems.has(v))) continue;
      for (const v of variantsLocal) seenItems.add(v);
      candidates.push({
        chatId: c.id,
        telefone: phone,
        notify: c.pushname ?? null,
        agenda: nomeGravavel(c.name),
        linha: offset + i,
      });
    }
    if (pageLocal.length < TAMANHO_DA_PAGINA) {
      return { candidatos: candidates, lidos: readItems, truncado: false, proximoOffset: null };
    }
    offset += TAMANHO_DA_PAGINA;
    if (readItems >= TETO_DE_LEITURA) {
      return { candidatos: candidates, lidos: readItems, truncado: true, proximoOffset: offset };
    }
  }
}

async function phonesExistingInBlocks(
  deps: AgendaDeps,
  organizationId: string,
  candidatesLocal: Candidate[],
): Promise<Set<string>> {
  const matches = new Set<string>();
  for (let i = 0; i < candidatesLocal.length; i += PHONES_BY_QUERY) {
    const block = candidatesLocal.slice(i, i + PHONES_BY_QUERY);
    const variantsLocal2 = [...new Set(block.flatMap((c) => phoneLookupVariants(c.telefone)))];
    const ofDatabase = await deps.telefonesExistentes(organizationId, variantsLocal2);
    for (const v of ofDatabase) matches.add(v);
  }
  return matches;
}

export async function sincronizarAgendaDoCelular(
  deps: AgendaDeps,
  e: {
    organizationId: string;
    session: string;
    actorUserId: string;
    requestId: string;
    offset?: number;
  },
): Promise<ResumoDaAgenda> {
  const summary: ResumoDaAgenda = {
    lidos: 0,
    importados: 0,
    ja_existentes: 0,
    ignorados: 0,
    erros: 0,
    truncado: false,
    proximo_offset: null,
  };

  const startLocal = Math.max(0, Math.trunc(e.offset ?? 0));
  const read = await readCalendar(deps, e.session, startLocal);
  summary.lidos = read.lidos;
  summary.truncado = read.truncado;
  summary.proximo_offset = read.proximoOffset;
  summary.ignorados = read.lidos - read.candidatos.length;

  const existing = await phonesExistingInBlocks(deps, e.organizationId, read.candidatos);

  const deletedItems = await deps.titularesApagados(
    e.organizationId,
    read.candidatos.map((c) => c.telefone),
  );
  if (deletedItems.erro) {
    logger.error("contacts.sync-agenda: a pergunta do titular apagado não foi respondida — nada foi criado", {
      organization_id: e.organizationId,
      request_id: e.requestId,
      detail: deletedItems.erro.slice(0, 160),
    });
    throw new Error(`titular_apagado: ${deletedItems.erro}`);
  }

  const createdItems: string[] = [];

  for (const candidate of read.candidatos) {
    if (summary.importados >= TETO_DE_IMPORTACOES) {
      summary.truncado = true;
      summary.proximo_offset = candidate.linha;
      break;
    }
    if (deletedItems.apagados.has(canonicalPhoneBR(candidate.telefone))) {
      summary.ignorados += 1;
      continue;
    }
    const variantsLocal3 = phoneLookupVariants(candidate.telefone);
    if (variantsLocal3.some((v) => existing.has(v))) {
      summary.ja_existentes += 1;
      continue;
    }
    try {
      const id = await deps.upsertContato({
        organizationId: e.organizationId,
        telefone: candidate.telefone,
        chatId: candidate.chatId,
        notify: candidate.notify,
      });
      if (!id) {
        summary.erros += 1;
        continue;
      }
      summary.importados += 1;
      createdItems.push(id);
      for (const v of variantsLocal3) existing.add(v);
      if (candidate.agenda) {
        try {
          await deps.gravarNomeDaAgenda(e.organizationId, id, candidate.agenda);
        } catch (err) {
          logger.warn("contacts.sync-agenda: contato criado sem o nome da agenda", {
            organization_id: e.organizationId,
            request_id: e.requestId,
            detail: err instanceof Error ? err.message.slice(0, 160) : String(err),
          });
        }
      }
      try {
        await deps.emitirContatoCriado({ organizationId: e.organizationId, contactId: id, requestId: e.requestId });
      } catch (err) {
        logger.warn("contacts.sync-agenda: contato criado sem evento contact.created", {
          organization_id: e.organizationId,
          request_id: e.requestId,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    } catch (err) {
      summary.erros += 1;
      logger.warn("contacts.sync-agenda: contato não gravado (o lote seguiu)", {
        organization_id: e.organizationId,
        request_id: e.requestId,
        detail: err instanceof Error ? err.message.slice(0, 160) : String(err),
      });
    }
  }

  for (let i = 0; i < createdItems.length; i += PHONES_BY_QUERY) {
    try {
      await deps.marcarOrigem(e.organizationId, createdItems.slice(i, i + PHONES_BY_QUERY));
    } catch (err) {
      logger.warn("contacts.sync-agenda: contatos criados sem a origem da agenda", {
        organization_id: e.organizationId,
        request_id: e.requestId,
        detail: err instanceof Error ? err.message.slice(0, 160) : String(err),
      });
    }
  }

  await deps.audit({
    action: "contacts.synced_from_phone",
    actorUserId: e.actorUserId,
    organizationId: e.organizationId,
    resourceType: "contact",
    resourceId: null,
    requestId: e.requestId,
    metadata: { ...summary },
  });

  return summary;
}

export function criarDepsDeAgenda(
  admin: Admin,
  listPage: AgendaDeps["listarPagina"],
): AgendaDeps {
  return {
    listarPagina: listPage,
    telefonesExistentes: async (organizationId, variantsLocal4) => {
      const { data, error } = await admin
        .from("contacts")
        .select("phone_number")
        .eq("organization_id", organizationId)
        .not("phone_number", "is", null)
        .is("is_merged_into", null)
        .in("phone_number", variantsLocal4);
      if (error) throw new Error(error.message);
      const matchesLocal = new Set<string>();
      for (const r of data ?? []) {
        for (const v of phoneLookupVariants((r as { phone_number: string }).phone_number)) matchesLocal.add(v);
      }
      const extras = await contatosDonosDosExtras(admin, organizationId, variantsLocal4);
      for (const number of extras.keys()) {
        for (const v of phoneLookupVariants(number)) matchesLocal.add(v);
      }
      return matchesLocal;
    },
    upsertContato: async ({ organizationId, telefone: phoneLocal, chatId, notify }) => {
      const { data, error } = await admin.rpc("fn_upsert_wa_contact" as never, {
        p_org: organizationId,
        p_kind: "phone",
        p_phone: phoneLocal,
        p_lid: null,
        p_chat_id: chatId,
        p_notify: notify,
      } as never);
      if (error) throw new Error(error.message);
      return (data as string) ?? null;
    },
    titularesApagados: (organizationId, phonesLocal) =>
      perguntarTitularesApagadosNoLote(admin, organizationId, phonesLocal),
    emitirContatoCriado: async ({ organizationId, contactId, requestId }) => {
      await admin
        .rpc("emit_event", {
          p_event_type: "contact.created",
          p_entity_kind: "contact",
          p_entity_id: contactId,
          p_payload: { source: ORIGEM_AGENDA_DO_CELULAR, has_phone: true, synced_from_phone: true },
          p_metadata: { request_id: requestId, actor_type: "user" },
          p_organization_id: organizationId,
        })
        .then(({ error }) => {
          if (error) throw new Error(error.message);
        });
    },
    marcarOrigem: async (organizationId, contactIds) => {
      const { error } = await admin
        .from("contacts")
        .update({ source: ORIGEM_AGENDA_DO_CELULAR })
        .eq("organization_id", organizationId)
        .eq("source", "whatsapp")
        .in("id", contactIds);
      if (error) throw new Error(error.message);
    },
    gravarNomeDaAgenda: async (organizationId, contactId, nameLocal2) => {
      const { error } = await admin
        .from("contacts")
        .update({ address_book_name: nameLocal2 })
        .eq("organization_id", organizationId)
        .eq("id", contactId)
        .is("address_book_name", null);
      if (error) throw new Error(error.message);
    },
    audit: (entry) => auditReal(entry),
  };
}
