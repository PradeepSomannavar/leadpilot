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
const SCAN_LIMIT = 200;

/** Maximum lead time accepted by the column (43200 min = 30 days). */
const MAXIMUM_LEAD_TIME_MS = 43_200 * 60_000;

interface AppointmentType {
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

interface AppointmentDue {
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
  calendar_event_types: AppointmentType | AppointmentType[] | null;
    /** Embedded organization status — `ehOperante` decides, not an id list. */
  organizations?: { status?: string | null } | Array<{ status?: string | null }> | null;
}

/** PostgREST joins return an object or array depending on inferred cardinality. */
function getType(row: AppointmentDue): AppointmentType | null {
  const t = row.calendar_event_types;
  if (!t) return null;
  return Array.isArray(t) ? (t[0] ?? null) : t;
}

/** The reminder text. */
export function aplicarMoldeDoLembrete(messageTemplate: string, parts: Record<string, string>): string {
  return messageTemplate.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (literal, raw: string) => {
    const v = parts[raw.toLowerCase()];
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
  const t = (text: string) => traduzir(text, idioma);
  const label = tagDeIdioma(idioma);

  const day = new Intl.DateTimeFormat(label, {
    timeZone: input.timezone,
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
  }).format(input.quando);
  const time = new Intl.DateTimeFormat(label, {
    timeZone: input.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(input.quando);

  const name = input.nomeDoContato?.trim() ?? "";
  return {
    nome: name,
    primeiro_nome: name.split(/\s+/)[0] ?? "",
    titulo: input.titulo,
    tipo: (input.tipoNome ?? input.titulo).trim() || input.titulo,
    dia: day,
    hora: time,
    endereco: input.local?.trim() ?? "",
    quando: `${day} ${t("at")} ${time}`,
    link: input.link?.trim() ?? "",
  };
}

/** Placeholders for the approved template: `{{1}}` is never empty (the platform rejects empty parameters). */
function partsForTemplate(input: Parameters<typeof pecasDoLembrete>[0]): Record<string, string> {
  const parts = pecasDoLembrete(input);
  if (!parts.primeiro_nome) parts.primeiro_nome = traduzir("cliente", input.idioma ?? IDIOMA_PADRAO);
  return parts;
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
  const t = (text: string) => traduzir(text, idioma);
  const link = input.linkDaReuniao ?? null;
  const parts = pecasDoLembrete({ ...input, link: link?.url ?? null });
  const { nome: name = "", dia: day = "", hora: time = "" } = parts;
  const linkLine = link?.url
    ? `${t("Meeting link:")} ${link.url}`
    : link?.estado === "pendente"
      ? t("The meeting link arrives here as soon as it's ready.")
      : "";

  const messageTemplate = input.molde?.trim();
  if (messageTemplate) {
    const text = aplicarMoldeDoLembrete(messageTemplate, parts);
    const usedTheLink = /\{\{\s*link\s*\}\}/i.test(messageTemplate);
    return linkLine && !(usedTheLink && link?.url) ? `${text}\n${linkLine}` : text;
  }

    // Each `t()` covers only the FIXED part of the sentence: name, title, date, and address
    // are tenant data and are never translated. …
  const greeting = name ? `${t("Hi,")} ${name}!` : t("Hi!");
  const location = parts.endereco ? ` ${t("Address")}: ${parts.endereco}.` : "";
  const frase =
    `${greeting} ${t("Just a reminder about your appointment:")} ` +
    `${input.titulo}, ${day} ${t("at")} ${time}.${location}`;
  return linkLine ? `${frase}\n${linkLine}` : frase;
}



/** An eve-of appointment that falls on the SAME LOCAL DAY it was scheduled, in the organization's timezone. */
export function vesperaNoDiaDaMarcacao(
  starts: Date,
  offsetMinutes: number,
  scheduledAt: Date | null | undefined,
  timezone: string | null | undefined,
): boolean {
  if (!scheduledAt || !timezone || offsetMinutes < 1440) return false;
  // `organizations.timezone` is free text (Zod only limits its length):
  let day: Intl.DateTimeFormat;
  try {
    day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
  } catch {
    return false;
  }
  return day.format(new Date(starts.getTime() - offsetMinutes * 60_000)) === day.format(scheduledAt);
}

/** Which reminder steps are overdue and have not been sent yet. */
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
  const sentOffsets = new Set(input.jaEnviados ?? []);
    // A stamped step becomes eligible again only when its NEW target time is
    // AFTER the last stamp:
  if (input.enviadoEm && input.remarcadoEm) {
    for (const step of [...sentOffsets]) {
      const target = input.comeca.getTime() - step * 60_000;
      if (target - input.enviadoEm.getTime() >= (step * 60_000) / 2) {
        sentOffsets.delete(step);
      }
    }
  }
  const all = new Set([input.principal, ...(input.extras ?? [])]);
    // `vencidoNaMarcacao` uses ONE instant: when THIS date was last scheduled.
    // `remarcadoEm` takes precedence intentionally — it knows about the change.
  const scheduledAt = input.remarcadoEm ?? input.criadoEm ?? null;
  return [...all]
    .filter(
      (step) =>
        !sentOffsets.has(step) &&
        estaNaHora(input.agora, input.comeca, step) &&
        !vencidoNaMarcacao(input.comeca, step, scheduledAt) &&
        !vesperaNoDiaDaMarcacao(input.comeca, step, scheduledAt, input.timezone),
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
    // Stopped organizations are excluded in the database, BEFORE `limit`: filtering only in memory
    // would let them occupy the scan window while still stopped.
    .eq("organizations.status", STATUS_OPERANTE)
    .eq("calendar_event_types.reminder_enabled", true)
    .not("contact_id", "is", null)
    // ⚠️ DO NOT filter by `reminder_sent_at is null` here; its absence is the
    // feature: with that filter, an appointment receiving the one-day notice would never
    // return for the three-hour notice. What remains is determined by
    // `degrausPendentes`, using `reminder_sent_offsets_minutes`.
    //
    // The scan cap remains unchanged; ascending `starts_at`
    // makes it safe: truncation drops the most distant appointments,
    // which need only the earliest offset and return in
    // later runs. The nearest appointments — the only ones with a short offset coming due —
    // are always at the beginning of the list.
    .gt("starts_at", agora.toISOString())
    .lte("starts_at", new Date(agora.getTime() + MAXIMUM_LEAD_TIME_MS).toISOString())
    .order("starts_at", { ascending: true })
    .limit(SCAN_LIMIT);

  if (error) {
    logger.error("[agenda-reminder] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch appointments.", 500, { requestId });
  }

    // A stopped organization (suspended, redacted, archived) does not receive a reminder:

  const linhas = (data ?? []) as unknown as AppointmentDue[];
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
    const appointmentType = getType(linha);
    if (!appointmentType) {
      pular("sem_tipo");
      continue;
    }
    const pending = degrausPendentes({
      agora: agora,
      comeca: new Date(linha.starts_at),
      principal: appointmentType.reminder_minutes_before,
      extras: appointmentType.reminder_extra_offsets_minutes,
      jaEnviados: linha.reminder_sent_offsets_minutes,
      criadoEm: linha.created_at ? new Date(linha.created_at) : null,
            // Rescheduling rule (#2230): null means never rescheduled, so use
            // `created_at` — this route makes no decision, it just passes both timestamps.
      remarcadoEm: linha.starts_at_marked_at ? new Date(linha.starts_at_marked_at) : null,
            // Last send-stamp time (#2243): without it, clearing steps from the
            // old date is pulados and rescheduling further out doesn't rearm reminders.
      enviadoEm: linha.reminder_sent_at ? new Date(linha.reminder_sent_at) : null,
      timezone: (await organizacaoDe(linha.organization_id))?.timezone ?? "America/Sao_Paulo",
    });
    if (pending.length === 0) {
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

    const { data: contact } = await admin
      .from("contacts")
      .select("id, name, display_name, phone_number, is_blocked")
      .eq("id", linha.contact_id)
      .eq("organization_id", org)
      .maybeSingle();

    if (!contact) {
      pular("contato_fora_da_org");
      continue;
    }
    if (contact.is_blocked) {
      pular("contato_bloqueado");
      continue;
    }
    if (!contact.phone_number) {
      pular("sem_telefone");
      continue;
    }

        // Explicit type configuration → appointment conversation → only eligible channel.
        // An unavailable link does not authorize switching to another number.
    const escolha = await resolverRemetenteDoLembrete(
      admin,
      linha,
      appointmentType.reminder_channel_session_id ?? null,
      agora,
      contact.phone_number,
    );
        // Outside the 24-hour window, with ONE correct number and its approved template on the
        // type, send the reminder using that template (`lib/agenda/lembrete-por-modelo.ts`). …
    const numberOutsideWindow = escolha.canal ? undefined : escolha.foraDaJanela;
    const templateDefinition: ModeloDoLembrete | null =
      numberOutsideWindow && appointmentType.reminder_meta_template_id
        ? await lerModeloDoLembrete(admin, org, appointmentType.reminder_meta_template_id, numberOutsideWindow.id)
        : null;

    const organization = await organizacaoDe(org);
    const reminderData = {
      nomeDoContato: nomeDoContato(contact),
      titulo: linha.title,
      quando: new Date(linha.starts_at),
      timezone: organization?.timezone ?? "America/Sao_Paulo",
      local: linha.location_details ?? appointmentType.location_details ?? null,
      idioma: normalizarIdioma(organization?.locale),
      tipoNome: appointmentType.name,
    };

        // Resolve template values BEFORE the alert and stamp: a template that can't be completed
        // (requires an address that the appointment doesn't have) doesn't consume the step, and the team …
    const byTemplate = templateDefinition ? valoresDoModeloDoLembrete(templateDefinition, partsForTemplate(reminderData)) : null;

    await atualizarAvisoDeRemetente(admin, org, linha.id, escolha.canal || byTemplate ? null : escolha.motivo);
    if (!escolha.canal && !byTemplate) {
      logger.warn("[agenda-reminder] lembrete sem remetente seguro", {
        appointmentId: linha.id,
        organizationId: org,
        motivo: escolha.motivo,
        ...(templateDefinition ? { modelo: templateDefinition.name } : {}),
        requestId,
      });
            // Configured template that isn't usable (belongs to another number, not approved,
            // deleted) or can't be completed:
      if (templateDefinition) {
        pular("modelo_do_lembrete_sem_valores");
        continue;
      }
      if (appointmentType.reminder_meta_template_id && escolha.motivo === "canal_fora_da_janela_24h") {
        pular("modelo_do_lembrete_indisponivel");
        continue;
      }
      pular(escolha.motivo);
      continue;
    }
    const channel: CanalDoLembrete | undefined = escolha.canal ?? numberOutsideWindow;
    if (!channel) continue; // unreachable: when a template is used, `numeroForaDaJanela` exists

    const outsideWindow = await adiarAteAJanelaAbrir(admin, org, channel.id);
    if (outsideWindow) {
      pular("fora_da_janela");
      continue;
    }

    let messageTemplate = moldeDoDegrau(appointmentType, Math.min(...pending));
    if (!messageTemplate && appointmentType.reminder_template_name) {
      const { data: textTemplate } = await admin
        .from("message_templates")
        .select("body")
        .eq("organization_id", org)
        .or(`shortcut.eq.${appointmentType.reminder_template_name},title.eq.${appointmentType.reminder_template_name}`)
        .limit(1)
        .maybeSingle();
      if (textTemplate?.body) messageTemplate = textTemplate.body;
    }

    const body = montarLembrete({ ...reminderData, molde: messageTemplate, linkDaReuniao: link });

        // Stamp ALL overdue steps, not only the one that produced this message:
    const { error: stampError } = await admin
      .from("calendar_appointments")
      .update({
        reminder_sent_at: new Date().toISOString(),
        reminder_sent_offsets_minutes: [
          ...new Set([...(linha.reminder_sent_offsets_minutes ?? []), ...pending]),
        ],
      })
      .eq("id", linha.id)
      .eq("organization_id", org);
    if (stampError) {
      logger.error("[agenda-reminder] carimbo falhou", {
        appointmentId: linha.id,
        error: stampError.message,
        requestId,
      });
      pular("carimbo_falhou");
      continue;
    }

    try {
      await espacarEnvio(channel.id);
      const conversationId = await ensureConversation(admin, org, contact.id, channel.id);
            // `webhook_source` is the actor this codebase assigns to worker-originated sends —
            // same as `lib/followup/enviar-texto-fixo.ts`.
      await sendMessageHandler(
        admin,
        {
          organization_id: org,
          actor: { type: "webhook_source", id: linha.id },
          requestId: `agenda-reminder:${linha.id}`,
        },
        (templateDefinition && byTemplate
          ? {
              conversation_id: conversationId,
              type: "template",
              template_name: templateDefinition.name,
              template_language: templateDefinition.language,
              template_values: byTemplate.valores,
              body: byTemplate.texto,
            }
          : { conversation_id: conversationId, type: "text", body: body }) as Parameters<
          typeof sendMessageHandler
        >[2],
      );
      enviados += 1;
      if (templateDefinition) enviadosPorModelo += 1;
    } catch (err) {
            // The org stopped between the run's read and send: this isn't an error, it's
            // suspension (the outbound gate throws `OrgNaoOperanteError`).
      if (err instanceof OrgNaoOperanteError) {
        pular("org_nao_operante");
        continue;
      }
      const message = err instanceof Error ? err.message : String(err);
      logger.error("[agenda-reminder] envio falhou", {
        appointmentId: linha.id,
        error: message,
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
      metadata: { enviados: enviados, por_modelo: enviadosPorModelo, pulados: pulados, motivos: motivos },
    });
  }

  return ok({ examinados: linhas.length, enviados: enviados, pulados: pulados, motivos: motivos }, { requestId });
}

export const GET = handle;
export const POST = handle;
