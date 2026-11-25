/** THE APPOINTMENT REMINDER — the missing consumer. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ensureConversation } from "@/lib/automation/start-conversation";
import { adiarAteAJanelaAbrir } from "@/lib/automation/janela-do-canal";
import { espacarEnvio } from "@/lib/automation/throttle";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolverRemetenteDoLembrete, type CanalDoLembrete } from "@/lib/agenda/remetente-do-lembrete";
import {
  lerModeloDoLembrete,
  valoresDoModeloDoLembrete,
  type ModeloDoLembrete,
} from "@/lib/agenda/lembrete-por-modelo";
import { atualizarAvisoDeRemetente } from "@/lib/agenda/aviso-de-remetente";
import { moldeDoDegrau } from "@/lib/agenda/lembretes";
import {
  esperaPeloLink,
  estaNaHora,
  linkDaReuniao,
  vencidoNaMarcacao,
  type LinkDaReuniao,
} from "@/lib/agenda/degraus-do-lembrete";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import {
  OrgNaoOperanteError,
  STATUS_OPERANTE,
  ehOperante,
  statusDaOrgEmbutida,
} from "@/lib/organizacao/operante";

// The rules lived here until the owner's reminder was added; callers importing them
// from this route still import them (see `lib/agenda/degraus-do-lembrete.ts`).
export { estaNaHora, vencidoNaMarcacao };

export const dynamic = "force-dynamic";

/** Cap on appointments examined per run — the scan runs every 5 minutes. */
const LIMITE_DA_VARREDURA = 200;

/** Maximum lead time accepted by the column (43200 min = 30 days). */
const MAIOR_ANTECEDENCIA_MS = 43_200 * 60_000;

interface TipoDoCompromisso {
  reminder_channel_session_id?: string | null;
    /** Approved template for when the customer's 24-hour window has closed (`lib/agenda/lembrete-por-modelo.ts`). */
  reminder_meta_template_id?: string | null;
  name: string;
  reminder_enabled: boolean;
  reminder_minutes_before: number;
  reminder_extra_offsets_minutes: number[] | null;
  reminder_template_name: string | null;
  reminder_body: string | null;
  reminder_bodies: Record<string, string> | null;
  location_details: string | null;
}

interface CompromissoAVencer {
  conversation_id?: string | null;
  id: string;
  organization_id: string;
  contact_id: string;
  title: string;
  starts_at: string;
    /** When the meeting was SCHEDULED — rule for the reminder step overdue at scheduling (#2223). */
  created_at: string | null;
  /**
      * When the CURRENT `starts_at` was written — `null` means this row has never been
      * rescheduled (#2230).
   */
  starts_at_marked_at: string | null;
  location_details: string | null;
    /** Where it happens — `google_meet` is the kind that has a link to wait for (`lib/agenda/degraus-do-lembrete.ts`). */
  location_kind?: string | null;
  meeting_state?: string | null;
  meeting_url?: string | null;
  reminder_sent_offsets_minutes: number[] | null;
    /** `reminder_sent_at` — time of the LAST send stamp (#2243): */
  reminder_sent_at: string | null;
  calendar_event_types: TipoDoCompromisso | TipoDoCompromisso[] | null;
    /** Embedded organization status — `ehOperante` decides, not an id list. */
  organizations?: { status?: string | null } | Array<{ status?: string | null }> | null;
}

/** PostgREST joins return an object or array depending on inferred cardinality. */
function tipoDe(linha: CompromissoAVencer): TipoDoCompromisso | null {
  const t = linha.calendar_event_types;
  if (!t) return null;
  return Array.isArray(t) ? (t[0] ?? null) : t;
}

/** The reminder text. */
export function aplicarMoldeDoLembrete(molde: string, pecas: Record<string, string>): string {
  return molde.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (literal, raw: string) => {
    const v = pecas[raw.toLowerCase()];
    return v === undefined ? literal : v;
  });
}

/**
  * Reminder placeholders — shared by free text and the approved template
  * (`lib/agenda/lembrete-por-modelo.ts`), so both outputs give the same day …
 */
export function pecasDoLembrete(input: {
  nomeDoContato: string | null;
  titulo: string;
  quando: Date;
  timezone: string;
  local: string | null;
  idioma?: Idioma;
  tipoNome?: string | null;
    /** Meeting link, only when READY (`linkDaReuniao`). */
  link?: string | null;
}): Record<string, string> {
  const idioma = input.idioma ?? IDIOMA_PADRAO;
  const t = (texto: string) => traduzir(texto, idioma);
  const etiqueta = tagDeIdioma(idioma);

  const dia = new Intl.DateTimeFormat(etiqueta, {
    timeZone: input.timezone,
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  }).format(input.quando);
  const hora = new Intl.DateTimeFormat(etiqueta, {
    timeZone: input.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(input.quando);

  const nome = input.nomeDoContato?.trim() ?? "";
  return {
    nome,
    primeiro_nome: nome.split(/\s+/)[0] ?? "",
    titulo: input.titulo,
    tipo: (input.tipoNome ?? input.titulo).trim() || input.titulo,
    dia,
    hora,
    endereco: input.local?.trim() ?? "",
    quando: `${dia} ${t("at")} ${hora}`,
    link: input.link?.trim() ?? "",
  };
}

/** Placeholders for the approved template: `{{1}}` is never empty (the platform rejects empty parameters). */
function pecasParaOModelo(input: Parameters<typeof pecasDoLembrete>[0]): Record<string, string> {
  const pecas = pecasDoLembrete(input);
  if (!pecas.primeiro_nome) pecas.primeiro_nome = traduzir("cliente", input.idioma ?? IDIOMA_PADRAO);
  return pecas;
}

export function montarLembrete(input: {
  nomeDoContato: string | null;
  titulo: string;
  quando: Date;
  timezone: string;
  local: string | null;
    /** Organization's locale (`organizations.locale`), not a literal. */
  idioma?: Idioma;
    /** Custom text for this appointment type. Empty/null = default sentence. */
  molde?: string | null;
    /** Customer-service type name for `{{tipo}}`. Falls back to title if missing. */
  tipoNome?: string | null;
  /**
      * Meeting-link state (`linkDaReuniao`). When the link is ready, it ALWAYS
      * goes in the message — even with custom text that doesn't use `{{link}}` …
   */
  linkDaReuniao?: LinkDaReuniao | null;
}): string {
  const idioma = input.idioma ?? IDIOMA_PADRAO;
  const t = (texto: string) => traduzir(texto, idioma);
  const link = input.linkDaReuniao ?? null;
  const pecas = pecasDoLembrete({ ...input, link: link?.url ?? null });
  const { nome = "", dia = "", hora = "" } = pecas;
  const linhaDoLink = link?.url
    ? `${t("Meeting link:")} ${link.url}`
    : link?.estado === "pendente"
      ? t("The meeting link arrives here as soon as it's ready.")
      : "";

  const molde = input.molde?.trim();
  if (molde) {
    const texto = aplicarMoldeDoLembrete(molde, pecas);
    const usouOLink = /\{\{\s*link\s*\}\}/i.test(molde);
    return linhaDoLink && !(usouOLink && link?.url) ? `${texto}\n${linhaDoLink}` : texto;
  }

    // Each `t()` covers only the FIXED part of the sentence: name, title, date, and address
    // are tenant data and are never translated. …
  const saudacao = nome ? `${t("Hi,")} ${nome}!` : t("Hi!");
  const onde = pecas.endereco ? ` ${t("Address")}: ${pecas.endereco}.` : "";
  const frase =
    `${saudacao} ${t("Just a reminder about your appointment:")} ` +
    `${input.titulo}, ${dia} ${t("at")} ${hora}.${onde}`;
  return linhaDoLink ? `${frase}\n${linhaDoLink}` : frase;
}



/** An eve-of appointment that falls on the SAME LOCAL DAY it was scheduled, in the organization's timezone. */
export function vesperaNoDiaDaMarcacao(
  comeca: Date,
  degrauMin: number,
  marcadoEm: Date | null | undefined,
  timezone: string | null | undefined,
): boolean {
  if (!marcadoEm || !timezone || degrauMin < 1440) return false;
  // `organizations.timezone` is free text (Zod only limits its length):
  let dia: Intl.DateTimeFormat;
  try {
    dia = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  } catch {
    return false;
  }
  return dia.format(new Date(comeca.getTime() - degrauMin * 60_000)) === dia.format(marcadoEm);
}

/** Which reminder steps are overdue and haven't been sent yet. */
export function degrausPendentes(input: {
  agora: Date;
  comeca: Date;
  principal: number;
  extras: number[] | null;
  jaEnviados: number[] | null;
  /**
      * The row's `created_at` — WHEN THE MEETING WAS ORIGINALLY SCHEDULED
   * (issue #2223).
   */
  criadoEm?: Date | null;
  /**
      * The row's `starts_at_marked_at` — WHEN THIS DATE WAS SCHEDULED at the latest
      * reschedule (issue #2230).
   */
  remarcadoEm?: Date | null;
  /**
      * The row's `reminder_sent_at` — timestamp of the LAST SEND STAMP
   * (issue #2243).
   */
  enviadoEm?: Date | null;
    /** Organization timezone — the "same day" rule used by `vesperaNoDiaDaMarcacao`. */
  timezone?: string | null;
}): number[] {
  const enviados = new Set(input.jaEnviados ?? []);
    // A stamped step becomes eligible again only when its NEW target time is
    // AFTER the last stamp:
  if (input.enviadoEm && input.remarcadoEm) {
    for (const degrau of [...enviados]) {
      const alvo = input.comeca.getTime() - degrau * 60_000;
      if (alvo - input.enviadoEm.getTime() >= (degrau * 60_000) / 2) {
        enviados.delete(degrau);
      }
    }
  }
  const todos = new Set([input.principal, ...(input.extras ?? [])]);
    // `vencidoNaMarcacao` uses ONE instant: when THIS date was last scheduled.
    // `remarcadoEm` takes precedence intentionally — it knows about the change.
  const marcadoEm = input.remarcadoEm ?? input.criadoEm ?? null;
  return [...todos]
    .filter(
      (degrau) =>
        !enviados.has(degrau) &&
        estaNaHora(input.agora, input.comeca, degrau) &&
        !vencidoNaMarcacao(input.comeca, degrau, marcadoEm) &&
        !vesperaNoDiaDaMarcacao(input.comeca, degrau, marcadoEm, input.timezone),
    )
    .sort((a, b) => b - a);
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const admin",
  "const agora",
  "const {error}",
  "if (erroLimpeza)",
  "const {data, error}",
  "if (error)",
  "const linhas",
  "let enviados",
  "let enviadosPorModelo",
  "let pulados",
  "const motivos",
  "const pular",
  "const organizacoes",
  "const organizacaoDe",
  "for (linha of linhas)",
  "if (enviados > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // IDLE FLOOR (#3731): without a future appointment, there is no calendar reminder to decide.
  if (await recursoOcioso("lembrete_de_agenda")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const admin = createAdminClient();
  const agora = new Date();
  const { error: erroLimpeza } = await admin.rpc("fn_resolver_avisos_de_lembrete_expirados");
  if (erroLimpeza)
    logger.error("[agenda-reminder] falha ao resolver avisos vencidos", {
      error: erroLimpeza.message,
      requestId,
    });

    // `!inner` on the type: only appointments whose TYPE requests a reminder matter.
  const { data, error } = await admin
    .from("calendar_appointments")
    .select(
      "id, organization_id, contact_id, conversation_id, title, starts_at, created_at, starts_at_marked_at, location_details, location_kind, meeting_state, meeting_url, reminder_sent_offsets_minutes, reminder_sent_at, " +
        "calendar_event_types!inner(name, reminder_channel_session_id, reminder_meta_template_id, reminder_enabled, reminder_minutes_before, reminder_extra_offsets_minutes, reminder_template_name, reminder_body, reminder_bodies, location_details), organizations:organization_id!inner(status)",
    )
    .eq("status", "confirmed")
    // Org parada sai no banco, ANTES do `limit`: filtrar só em memória a deixaria
    // ocupar a janela da varredura enquanto a org segue parada.
    .eq("organizations.status", STATUS_OPERANTE)
    .eq("calendar_event_types.reminder_enabled", true)
    .not("contact_id", "is", null)
    // ⚠️ NÃO se filtra por `reminder_sent_at is null` aqui, e a ausência é a
    // feature: com ela, o compromisso que recebeu o aviso de um dia nunca
    // voltaria para receber o de três horas. Quem decide o que falta é
    // `degrausPendentes`, sobre `reminder_sent_offsets_minutes`.
    //
    // O teto da varredura continua sendo o de sempre, e a ordem por `starts_at`
    // crescente é o que o torna seguro: quando ele corta, corta os compromissos
    // mais distantes, que só precisam do degrau mais antecipado e voltam nas
    // próximas rodadas. Os próximos — os únicos com degrau curto vencendo —
    // estão sempre no começo da lista.
    .gt("starts_at", agora.toISOString())
    .lte("starts_at", new Date(agora.getTime() + MAIOR_ANTECEDENCIA_MS).toISOString())
    .order("starts_at", { ascending: true })
    .limit(LIMITE_DA_VARREDURA);

  if (error) {
    logger.error("[agenda-reminder] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch appointments.", 500, { requestId });
  }

    // A stopped organization (suspended, redacted, archived) does not receive a reminder:

  const linhas = (data ?? []) as unknown as CompromissoAVencer[];
  let enviados = 0;
  let enviadosPorModelo = 0;
  let pulados = 0;
  const motivos: Record<string, number> = {};
  const pular = (motivo: string) => {
    pulados += 1;
    motivos[motivo] = (motivos[motivo] ?? 0) + 1;
  };

    // One query per organization per run, not per appointment: timezone is passed
    // to `degrausPendentes` before any other row lookup.
  const organizacoes = new Map<string, { timezone: string | null; locale: string | null } | null>();
  const organizacaoDe = async (id: string) => {
    if (!organizacoes.has(id)) {
      const { data: o } = await admin
        .from("organizations")
        .select("timezone, locale")
        .eq("id", id)
        .maybeSingle();
      organizacoes.set(id, o ?? null);
    }
    return organizacoes.get(id) ?? null;
  };

  for (const linha of linhas) {
    const tipo = tipoDe(linha);
    if (!tipo) {
      pular("sem_tipo");
      continue;
    }
    const pendentes = degrausPendentes({
      agora,
      comeca: new Date(linha.starts_at),
      principal: tipo.reminder_minutes_before,
      extras: tipo.reminder_extra_offsets_minutes,
      jaEnviados: linha.reminder_sent_offsets_minutes,
      criadoEm: linha.created_at ? new Date(linha.created_at) : null,
            // Rescheduling rule (#2230): null means never rescheduled, so use
            // `created_at` — this route makes no decision, it just passes both timestamps.
      remarcadoEm: linha.starts_at_marked_at ? new Date(linha.starts_at_marked_at) : null,
            // Last send-stamp time (#2243): without it, clearing steps from the
            // old date is skipped and rescheduling further out doesn't rearm reminders.
      enviadoEm: linha.reminder_sent_at ? new Date(linha.reminder_sent_at) : null,
      timezone: (await organizacaoDe(linha.organization_id))?.timezone ?? "America/Sao_Paulo",
    });
    if (pendentes.length === 0) {
      pular("ainda_nao");
      continue;
    }

        // MEET LINK STILL IN PROGRESS: hold the reminder step WITHOUT stamping it — the next run
        // finds it pending again.
    const link = linkDaReuniao(linha);
    if (esperaPeloLink(link, new Date(linha.starts_at), agora)) {
      pular("link_da_reuniao_pendente");
      continue;
    }

        // `organization_id` ALWAYS comes from the appointment row — see header.
    const org = linha.organization_id;

        // Before looking up the contact or conversation: a stopped org must not open a conversation or stamp
        // the appointment (the later check handles the race after stamping, at the gate …
    if (!ehOperante(statusDaOrgEmbutida(linha.organizations))) {
      pular("org_nao_operante");
      continue;
    }

    const { data: contato } = await admin
      .from("contacts")
      .select("id, name, display_name, phone_number, is_blocked")
      .eq("id", linha.contact_id)
      .eq("organization_id", org)
      .maybeSingle();

    if (!contato) {
      pular("contato_fora_da_org");
      continue;
    }
    if (contato.is_blocked) {
      pular("contato_bloqueado");
      continue;
    }
    if (!contato.phone_number) {
      pular("sem_telefone");
      continue;
    }

        // Explicit type configuration → appointment conversation → only eligible channel.
        // An unavailable link does not authorize switching to another number.
    const escolha = await resolverRemetenteDoLembrete(
      admin,
      linha,
      tipo.reminder_channel_session_id ?? null,
      agora,
      contato.phone_number,
    );
        // Outside the 24-hour window, with ONE correct number and its approved template on the
        // type, send the reminder using that template (`lib/agenda/lembrete-por-modelo.ts`). …
    const numeroForaDaJanela = escolha.canal ? undefined : escolha.foraDaJanela;
    const modelo: ModeloDoLembrete | null =
      numeroForaDaJanela && tipo.reminder_meta_template_id
        ? await lerModeloDoLembrete(admin, org, tipo.reminder_meta_template_id, numeroForaDaJanela.id)
        : null;

    const organizacao = await organizacaoDe(org);
    const dadosDoLembrete = {
      nomeDoContato: nomeDoContato(contato),
      titulo: linha.title,
      quando: new Date(linha.starts_at),
      timezone: organizacao?.timezone ?? "America/Sao_Paulo",
      local: linha.location_details ?? tipo.location_details ?? null,
      idioma: normalizarIdioma(organizacao?.locale),
      tipoNome: tipo.name,
    };

        // Resolve template values BEFORE the alert and stamp: a template that can't be completed
        // (requires an address that the appointment doesn't have) doesn't consume the step, and the team …
    const porModelo = modelo ? valoresDoModeloDoLembrete(modelo, pecasParaOModelo(dadosDoLembrete)) : null;

    await atualizarAvisoDeRemetente(admin, org, linha.id, escolha.canal || porModelo ? null : escolha.motivo);
    if (!escolha.canal && !porModelo) {
      logger.warn("[agenda-reminder] lembrete sem remetente seguro", {
        appointmentId: linha.id,
        organizationId: org,
        motivo: escolha.motivo,
        ...(modelo ? { modelo: modelo.name } : {}),
        requestId,
      });
            // Configured template that isn't usable (belongs to another number, not approved,
            // deleted) or can't be completed:
      if (modelo) {
        pular("modelo_do_lembrete_sem_valores");
        continue;
      }
      if (tipo.reminder_meta_template_id && escolha.motivo === "canal_fora_da_janela_24h") {
        pular("modelo_do_lembrete_indisponivel");
        continue;
      }
      pular(escolha.motivo);
      continue;
    }
    const canal: CanalDoLembrete | undefined = escolha.canal ?? numeroForaDaJanela;
    if (!canal) continue; // unreachable: when a template is used, `numeroForaDaJanela` exists

    const foraDaJanela = await adiarAteAJanelaAbrir(admin, org, canal.id);
    if (foraDaJanela) {
      pular("fora_da_janela");
      continue;
    }

    let molde = moldeDoDegrau(tipo, Math.min(...pendentes));
    if (!molde && tipo.reminder_template_name) {
      const { data: modeloDeTexto } = await admin
        .from("message_templates")
        .select("body")
        .eq("organization_id", org)
        .or(`shortcut.eq.${tipo.reminder_template_name},title.eq.${tipo.reminder_template_name}`)
        .limit(1)
        .maybeSingle();
      if (modeloDeTexto?.body) molde = modeloDeTexto.body;
    }

    const corpo = montarLembrete({ ...dadosDoLembrete, molde, linkDaReuniao: link });

        // Stamp ALL overdue steps, not only the one that produced this message:
    const { error: erroCarimbo } = await admin
      .from("calendar_appointments")
      .update({
        reminder_sent_at: new Date().toISOString(),
        reminder_sent_offsets_minutes: [
          ...new Set([...(linha.reminder_sent_offsets_minutes ?? []), ...pendentes]),
        ],
      })
      .eq("id", linha.id)
      .eq("organization_id", org);
    if (erroCarimbo) {
      logger.error("[agenda-reminder] carimbo falhou", {
        appointmentId: linha.id,
        error: erroCarimbo.message,
        requestId,
      });
      pular("carimbo_falhou");
      continue;
    }

    try {
      await espacarEnvio(canal.id);
      const conversaId = await ensureConversation(admin, org, contato.id, canal.id);
            // `webhook_source` is the actor this codebase assigns to worker-originated sends —
            // same as `lib/followup/enviar-texto-fixo.ts`.
      await sendMessageHandler(
        admin,
        {
          organization_id: org,
          actor: { type: "webhook_source", id: linha.id },
          requestId: `agenda-reminder:${linha.id}`,
        },
        (modelo && porModelo
          ? {
              conversation_id: conversaId,
              type: "template",
              template_name: modelo.name,
              template_language: modelo.language,
              template_values: porModelo.valores,
              body: porModelo.texto,
            }
          : { conversation_id: conversaId, type: "text", body: corpo }) as Parameters<
          typeof sendMessageHandler
        >[2],
      );
      enviados += 1;
      if (modelo) enviadosPorModelo += 1;
    } catch (err) {
            // The org stopped between the run's read and send: this isn't an error, it's
            // suspension (the outbound gate throws `OrgNaoOperanteError`).
      if (err instanceof OrgNaoOperanteError) {
        pular("org_nao_operante");
        continue;
      }
      const mensagem = err instanceof Error ? err.message : String(err);
      logger.error("[agenda-reminder] envio falhou", {
        appointmentId: linha.id,
        error: mensagem,
        requestId,
      });
      pular("erro_no_envio");
    }
  }

    // A run that notified nobody is NOT a mutation, so it isn't audited — the rule is in
    // CLAUDE.md §Audit log, and `tests/unit/cron-audita-so-quando-ha-efeito.test.ts` …
  if (enviados > 0) {
    await audit({
      action: "agenda.lembrete_enviado",
      resourceType: "calendar_appointment",
      requestId,
      metadata: { enviados, por_modelo: enviadosPorModelo, pulados, motivos },
    });
  }

  return ok({ examinados: linhas.length, enviados, pulados, motivos }, { requestId });
}

export const GET = handle;
export const POST = handle;
