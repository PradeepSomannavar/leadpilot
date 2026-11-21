/** lib/contacts/agenda-do-celular.ts — o "Sincronizar agenda do celular" (#2736). */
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

/** O que o transporte traz por chamada — o mesmo `limit` que a doc do aparelho usa de fábrica. */
export const TAMANHO_DA_PAGINA = 100;

/** Teto de contatos LIDOS do aparelho por sincronização (10 páginas). */
export const TETO_DE_LEITURA = 1000;

/**
 * Teto de contatos CRIADOS por sincronização — a mesma régua de 500 linhas do
 * import de planilha (`CSV_MAX_DATA_ROWS`).
 */
export const TETO_DE_IMPORTACOES = 500;

/** Telefones por consulta de pré-leitura. */
const TELEFONES_POR_CONSULTA = 100;

export interface ResumoDaAgenda {
  /** Contatos lidos na agenda do aparelho (todas as páginas). */
  lidos: number;
  /** Criados no CRM nesta sincronização. */
  importados: number;
  /** Já estavam no CRM pelo mesmo telefone — nada foi reescrito nem duplicado. */
  ja_existentes: number;
  /** Fora da régua (não salvo na agenda, número do operador, grupo, sem WhatsApp ou sem número utilizável), repetido na própria agenda, ou titular apagado a pedido (LGPD — ver `titularesApagados`). */
  ignorados: number;
  /** Falhas de gravação — cada uma logada, e as demais seguem. */
  erros: number;
  /** Bateu num teto (leitura ou importação) — clicar de novo continua. */
  truncado: boolean;
  /**
   * A LINHA da agenda do aparelho por onde o próximo clique começa, ou `null`
   * quando não há mais nada a ler.
   */
  proximo_offset: number | null;
}

/** O que a agenda devolveu e passou na régua — pronto para a RPC do webhook. */
interface Candidato {
  /** `<número>@c.us` — o mesmo chatId que o webhook passa como auditoria. */
  chatId: string;
  /** E.164 com `+`. A RPC canônica (nono dígito) faz o resto. */
  telefone: string;
  /** O apelido do PERFIL (`pushname`) — o mesmo dado que o webhook passa à RPC. */
  notify: string | null;
  /**
   * O nome que a equipe SALVOU no celular. Vai para `address_book_name`, o
   * campo que só a equipe vê — nunca para `name`/`display_name`, que o …
   */
  agenda: string | null;
  /**
   * A linha da agenda do aparelho de onde este candidato veio. É o cursor: se a
   * importação parar ANTES dele, o próximo clique recomeça exatamente aqui.
   */
  linha: number;
}

export interface AgendaDeps {
  /** Uma página crua do transporte. Pode lançar (rede/teto/HTTP) — ver `listarAgendaDoAparelho`. */
  listarPagina(session: string, pagina: { limit: number; offset: number }): Promise<ContatoDoAparelho[]>;
  /** Telefones da organização que já batem com estas variantes. */
  telefonesExistentes(organizationId: string, variantes: string[]): Promise<Set<string>>;
  /** O upsert ATÔMICO do webhook (`fn_upsert_wa_contact`). Devolve o id do contato. */
  upsertContato(e: { organizationId: string; telefone: string; chatId: string; notify: string | null }): Promise<string | null>;
  /**
   * "Este número foi apagado a pedido?" — a MESMA pergunta que a porta da
   * coexistência faz antes de escrever, em LOTE (o helper …
   */
  titularesApagados(organizationId: string, telefones: string[]): Promise<RespostaDoLote>;
  /** `contact.created` para o contato que NASCEU agora — o mesmo evento do import de planilha. */
  emitirContatoCriado(e: { organizationId: string; contactId: string; requestId: string }): Promise<void>;
  /**
   * Carimba `source = 'whatsapp_agenda'` nos contatos que NASCERAM nesta
   * sincronização.
   */
  marcarOrigem(organizationId: string, contactIds: string[]): Promise<void>;
  /** Grava o nome da agenda em `address_book_name` do contato que NASCEU agora. */
  gravarNomeDaAgenda(organizationId: string, contactId: string, nome: string): Promise<void>;
  /** A trilha do gesto — o MESMO `audit()` que o resto do sistema escreve. */
  audit: (entry: Parameters<typeof auditReal>[0]) => Promise<void>;
}

/** Grupos, newsletters e difusão não são pessoa — o mesmo corte do inbound. */
const SUFIXOS_DE_PESSOA = ["@c.us", "@s.whatsapp.net"];

/** O contato do aparelho ESTÁ salvo na agenda dele? */
function salvoNaAgenda(c: ContatoDoAparelho): boolean {
  if (c.isMyContact === true) return true;
  if (c.isMyContact === false) return false;
  return (c.name ?? "").trim() !== "";
}

/** O contato do aparelho É uma pessoa SALVA na agenda, com número utilizável? */
export function candidatoDaAgenda(c: ContatoDoAparelho): { telefone: string } | { ignorado: string } {
  if (!salvoNaAgenda(c)) return { ignorado: "nao_salvo_na_agenda" };
  if (c.isMe === true) return { ignorado: "numero_do_operador" };
  if (c.isWAContact === false) return { ignorado: "sem_whatsapp" };
  if (SUFIXOS_DE_PESSOA.every((s) => !c.id.endsWith(s))) return { ignorado: "nao_e_pessoa" };
  // Teto antes de qualquer varredura: o id vem de FORA (resposta do canal),
  // mesma disciplina de `telefoneDoJid` no ingest.
  const semSufixo = c.id.length > 128 ? "" : c.id.slice(0, c.id.indexOf("@"));
  let digitos = "";
  for (const ch of semSufixo) if (ch >= "0" && ch <= "9") digitos += ch;
  // Faixa E.164: 8 a 15 dígitos — fora disso não é número discável.
  if (digitos.length < 8 || digitos.length > 15) return { ignorado: "sem_numero_utilizavel" };
  return { telefone: `+${digitos}` };
}

/**
 * Lê a agenda página a página, A PARTIR de `inicio`, e devolve os candidatos +
 * o resumo da leitura + o cursor do próximo clique.
 */
async function lerAgenda(
  deps: AgendaDeps,
  session: string,
  inicio: number,
): Promise<{ candidatos: Candidato[]; lidos: number; truncado: boolean; proximoOffset: number | null }> {
  const candidatos: Candidato[] = [];
  const vistos = new Set<string>();
  let lidos = 0;
  let offset = inicio;
  for (;;) {
    const pagina = await deps.listarPagina(session, { limit: TAMANHO_DA_PAGINA, offset });
    lidos += pagina.length;
    for (const [i, c] of pagina.entries()) {
      const r = candidatoDaAgenda(c);
      if ("ignorado" in r) continue;
      const telefone = r.telefone;
      const variantes = phoneLookupVariants(telefone);
      // O MESMO número duas vezes na agenda (com e sem nono dígito) é UM
      // contato — a segunda entrada não cria nada nem conta como importada.
      if (variantes.some((v) => vistos.has(v))) continue;
      for (const v of variantes) vistos.add(v);
      candidatos.push({
        chatId: c.id,
        telefone,
        notify: c.pushname ?? null,
        agenda: nomeGravavel(c.name),
        // A linha ABSOLUTA da agenda — é ela que o próximo clique passa como
        // offset, e não a posição do candidato na lista desta passada (as …
        linha: offset + i,
      });
    }
    // Página curta = o aparelho não tem mais. Não há próximo clique.
    if (pagina.length < TAMANHO_DA_PAGINA) {
      return { candidatos, lidos, truncado: false, proximoOffset: null };
    }
    offset += TAMANHO_DA_PAGINA;
    // Teto de leitura: tem mais, e a próxima passada começa AQUI (não no zero).
    if (lidos >= TETO_DE_LEITURA) {
      return { candidatos, lidos, truncado: true, proximoOffset: offset };
    }
  }
}

/** Os telefones que JÁ são contato da org, em consultas de tamanho honesto. */
async function telefonesExistentesEmBlocos(
  deps: AgendaDeps,
  organizationId: string,
  candidatos: Candidato[],
): Promise<Set<string>> {
  const achados = new Set<string>();
  for (let i = 0; i < candidatos.length; i += TELEFONES_POR_CONSULTA) {
    const bloco = candidatos.slice(i, i + TELEFONES_POR_CONSULTA);
    const variantes = [...new Set(bloco.flatMap((c) => phoneLookupVariants(c.telefone)))];
    const doBanco = await deps.telefonesExistentes(organizationId, variantes);
    for (const v of doBanco) achados.add(v);
  }
  return achados;
}

export async function sincronizarAgendaDoCelular(
  deps: AgendaDeps,
  e: {
    organizationId: string;
    session: string;
    actorUserId: string;
    requestId: string;
    /** De onde ESTE clique começa na agenda — o `proximo_offset` do anterior. */
    offset?: number;
  },
): Promise<ResumoDaAgenda> {
  const resumo: ResumoDaAgenda = {
    lidos: 0,
    importados: 0,
    ja_existentes: 0,
    ignorados: 0,
    erros: 0,
    truncado: false,
    proximo_offset: null,
  };

  // Offset vem de fora (body da rota): nem negativo, nem fracionário, nem NaN.
  const inicio = Math.max(0, Math.trunc(e.offset ?? 0));
  const leitura = await lerAgenda(deps, e.session, inicio);
  resumo.lidos = leitura.lidos;
  resumo.truncado = leitura.truncado;
  resumo.proximo_offset = leitura.proximoOffset;
  // O que a leitura DESCARTOU (não salvo na agenda, grupo, sem WhatsApp…) —
  // contado aqui, porque o resumo sem este número parece "o aparelho só tinha …
  resumo.ignorados = leitura.lidos - leitura.candidatos.length;

  const existentes = await telefonesExistentesEmBlocos(deps, e.organizationId, leitura.candidatos);

  // A MESMA pergunta da porta da coexistência (`ingestMetaAppContactSync`), pelo
  // MESMO helper — aqui em LOTE, porque a agenda entrega até 1.000 números de …
  const apagados = await deps.titularesApagados(
    e.organizationId,
    leitura.candidatos.map((c) => c.telefone),
  );
  if (apagados.erro) {
    // Falha FECHADA: sem a resposta, nenhum contato do lote é criado — a mesma
    // régua do histórico e da coexistência.
    logger.error("contacts.sync-agenda: a pergunta do titular apagado não foi respondida — nada foi criado", {
      organization_id: e.organizationId,
      request_id: e.requestId,
      detail: apagados.erro.slice(0, 160),
    });
    throw new Error(`titular_apagado: ${apagados.erro}`);
  }

  const criados: string[] = [];

  for (const candidato of leitura.candidatos) {
    if (resumo.importados >= TETO_DE_IMPORTACOES) {
      resumo.truncado = true;
      // Retoma NA LINHA deste candidato: ele NÃO foi gravado, e o fim da
      // leitura (que pode estar bem à frente) o pularia para sempre.
      resumo.proximo_offset = candidato.linha;
      break;
    }
    // Titular que pediu anonimização não volta: a resposta veio canônica, e a
    // comparação é na mesma forma canônica do número do aparelho.
    if (apagados.apagados.has(canonicalPhoneBR(candidato.telefone))) {
      resumo.ignorados += 1;
      continue;
    }
    const variantes = phoneLookupVariants(candidato.telefone);
    // No CRM (pela pré-leitura) ou recém-criado neste mesmo lote: não toca.
    if (variantes.some((v) => existentes.has(v))) {
      resumo.ja_existentes += 1;
      continue;
    }
    try {
      const id = await deps.upsertContato({
        organizationId: e.organizationId,
        telefone: candidato.telefone,
        chatId: candidato.chatId,
        notify: candidato.notify,
      });
      if (!id) {
        resumo.erros += 1;
        continue;
      }
      resumo.importados += 1;
      criados.push(id);
      // Reserva as variantes ANTES do evento: a próxima entrada de mesmo número
      // neste lote cai em "já existente" em vez de pagar a RPC de novo.
      for (const v of variantes) existentes.add(v);
      if (candidato.agenda) {
        try {
          await deps.gravarNomeDaAgenda(e.organizationId, id, candidato.agenda);
        } catch (err) {
          // O contato já existe e não se desfaz; o cron de nomes da agenda
          // (`contact-names`) pergunta de novo a quem ficou sem.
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
        // Mesma régua do import de planilha: o evento é para quem consome
        // `contact.created`; a criação JÁ aconteceu e não pode desfazer-se.
        logger.warn("contacts.sync-agenda: contato criado sem evento contact.created", {
          organization_id: e.organizationId,
          request_id: e.requestId,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    } catch (err) {
      // Falha de um contato não pode matar o lote — a planilha de 400 nomes não
      // morre pelo telefone malformado da linha 7, e esta lista não morre …
      resumo.erros += 1;
      logger.warn("contacts.sync-agenda: contato não gravado (o lote seguiu)", {
        organization_id: e.organizationId,
        request_id: e.requestId,
        detail: err instanceof Error ? err.message.slice(0, 160) : String(err),
      });
    }
  }

  for (let i = 0; i < criados.length; i += TELEFONES_POR_CONSULTA) {
    try {
      await deps.marcarOrigem(e.organizationId, criados.slice(i, i + TELEFONES_POR_CONSULTA));
    } catch (err) {
      // O contato já existe e não se desfaz; o que falta é só o carimbo.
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
    metadata: { ...resumo },
  });

  return resumo;
}

/** Quem LÊ a agenda chega de fora, já resolvido na fronteira de canal: */
export function criarDepsDeAgenda(
  admin: Admin,
  listarPagina: AgendaDeps["listarPagina"],
): AgendaDeps {
  return {
    listarPagina,
    telefonesExistentes: async (organizationId, variantes) => {
      const { data, error } = await admin
        .from("contacts")
        .select("phone_number")
        .eq("organization_id", organizationId)
        .not("phone_number", "is", null)
        // Mesma régua do `on conflict`/select da RPC e do índice parcial
        // `uniq_contacts_org_phone`: contato mesclado não é reencontro — ele já
        // aponta para o vencedor da fusão.
        .is("is_merged_into", null)
        .in("phone_number", variantes);
      if (error) throw new Error(error.message);
      const achados = new Set<string>();
      for (const r of data ?? []) {
        for (const v of phoneLookupVariants((r as { phone_number: string }).phone_number)) achados.add(v);
      }
      // Número que é EXTRA de uma ficha viva também já é contato da org: sem isto a
      // agenda criava uma ficha nova por cima dele (o banco recusaria com 23505).
      const extras = await contatosDonosDosExtras(admin, organizationId, variantes);
      for (const numero of extras.keys()) {
        for (const v of phoneLookupVariants(numero)) achados.add(v);
      }
      return achados;
    },
    upsertContato: async ({ organizationId, telefone, chatId, notify }) => {
      const { data, error } = await admin.rpc("fn_upsert_wa_contact" as never, {
        p_org: organizationId,
        p_kind: "phone",
        p_phone: telefone,
        p_lid: null,
        p_chat_id: chatId,
        p_notify: notify,
      } as never);
      if (error) throw new Error(error.message);
      return (data as string) ?? null;
    },
    titularesApagados: (organizationId, telefones) =>
      perguntarTitularesApagadosNoLote(admin, organizationId, telefones),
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
          // Lança para o `catch` de quem chama, que já registra pelo logger.
          if (error) throw new Error(error.message);
        });
    },
    marcarOrigem: async (organizationId, contactIds) => {
      const { error } = await admin
        .from("contacts")
        .update({ source: ORIGEM_AGENDA_DO_CELULAR })
        .eq("organization_id", organizationId)
        // Só o que a RPC acabou de gravar como `whatsapp`: um contato que outro
        // caminho criou com outra origem no meio do lote não é reescrito.
        .eq("source", "whatsapp")
        .in("id", contactIds);
      if (error) throw new Error(error.message);
    },
    gravarNomeDaAgenda: async (organizationId, contactId, nome) => {
      const { error } = await admin
        .from("contacts")
        .update({ address_book_name: nome })
        .eq("organization_id", organizationId)
        .eq("id", contactId)
        // Não reescreve um nome da agenda que outro caminho já gravou.
        .is("address_book_name", null);
      if (error) throw new Error(error.message);
    },
    audit: (entry) => auditReal(entry),
  };
}
