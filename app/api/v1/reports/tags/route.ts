/**
 * GET /api/v1/reports/tags — the TAG REPORT (part F1 of #1833):
 * which topics occupied the operation during this period and how long they waited.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { CLOSED_STATUSES } from "@/lib/inbox/command-of-the-conversation";
import { validTimeZone } from "@/lib/reports/activities";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Maximum number of days in the window. Same order of magnitude as
 * `/reports/activities` (90):
 */
const MAX_DAYS = 90;

/**
 * `max_rows = 1000` is the SERVER limit — `.limit(5000)` still returns 1000 and
 * tells us nothing. Only `range` with an exact count reveals the actual size.
 */
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const MAX_REQUESTED_TAGS = 100;

const querySchema = z.object({
  // `iso.date` validates the CALENDAR, not just the format: `2026-99-99` passed
  // the regex, produced NaN days, bypassed the 90-day limit, and extended the window to 2034.
  de: z.iso.date({ message: "Invalid start date." }).optional(),
  ate: z.iso.date({ message: "Invalid end date." }).optional(),
  /**
   * Reader's time zone. The window uses calendar days in the reader's time zone;
   * without a time zone, it uses UTC:
   */
  tz: z.string().min(1).max(64).default("UTC").refine(validTimeZone, {
    message: "Unknown time zone.",
  }),
  tags: z.string().max(4000).optional(),
});

interface RawConversation {
  id: string;
  organization_id: string;
  tags: string[] | null;
  status: string;
  created_at: string;
  service_started_at: string | null;
  service_closed_at: string | null;
  awaiting_since: string | null;
  last_outbound_at: string | null;
}

/** What the route returns per tag — invariant 5: volume, wait, and outcome. */
interface TagRow {
  etiqueta: string;
  conversas: number;
  abertas: number;
  resolvidas: number;
  /** `null` = no conversation for this tag had a measurable wait. */
  espera_media_segundos: number | null;
  /** 0–100, already rounded — the bar does not recalculate or invent a denominator. */
  fatia: number;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Minimum role `viewer`: this is read-only, and RLS—not the role—limits
  // results by agent, matching `/reports/activities`.
  const authz = await requireRole("viewer", { requestId, resource: "reports" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
    tz: url.searchParams.get("tz") ?? undefined,
    // `getAll` + merge: the list may be repeated (`?tags=a&tags=b`) or
    // comma-separated (`?tags=a,b`); both formats represent one request.
    tags: url.searchParams.getAll("tags").join(","),
  });
  if (!parsed.success) {
    return fail("validation_failed", "Invalid query.", 422, {
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      requestId,
    });
  }

  const { tz } = parsed.data;
  const today = dateInTimeZone(new Date(), tz);
  const fromText = parsed.data.de ?? `${today.slice(0, 7)}-01`;
  const untilText = parsed.data.ate ?? today;

  if (fromText > untilText) {
    // An inverted range would return an empty list, which reads as "no service
    // occurred" — the most convincing wrong answer this report could give.
    return fail("validation_failed", "The start date is after the end date.", 422, { requestId });
  }
  const days = windowDays(fromText, untilText);
  if (days > MAX_DAYS) {
    return fail(
      "validation_failed",
      `${days}-day window: the per-tag report covers at most ${MAX_DAYS}.`,
      422,
      { requestId },
    );
  }

  const requestedTags = parseRequestedTags(parsed.data.tags);
  if (requestedTags.length > MAX_REQUESTED_TAGS) {
    return fail(
      "validation_failed",
      `Too many tags requested (${requestedTags.length}): the cap is ${MAX_REQUESTED_TAGS}.`,
      422,
      { requestId },
    );
  }

  // Half-open [from, until): the end is the start of the NEXT day, so
  // "ate=today" includes all of today's conversations.
  const window = {
    de: startOfDay(fromText, tz).toISOString(),
    ate: startOfDay(nextDay(untilText), tz).toISOString(),
  };

  const supabase = await createClient();

  // `security invoker` + `p_org` from the SESSION: a caller passing another
  // organization's UUID gets zero rows from the database, independent of route behavior.
  const { data: inUse, error: dimensionError } = await supabase.rpc(
    "fn_conversation_tags_in_use",
    { p_org: activeOrg.orgId },
  );
  if (dimensionError) return fail("internal_error", dimensionError.message, 500, { requestId });
  const databaseDimension = ((inUse ?? []) as Array<{ tag: string }>)
    .map((row) => row.tag)
    .filter((tag) => typeof tag === "string" && tag.length > 0);

  // The measure is "service started during the period" (`service_started_at`),
  // not `created_at`.
  const COLUMNS =
    "id, organization_id, tags, status, created_at, service_started_at, service_closed_at, awaiting_since, last_outbound_at";
  const inWindow =
    `and(service_started_at.gte.${window.de},service_started_at.lt.${window.ate}),` +
    `and(service_started_at.is.null,created_at.gte.${window.de},created_at.lt.${window.ate})`;
  const conversations: RawConversation[] = [];
  let databaseTotal: number | null = null;
  let fullPage = false;

  for (let page = 0; page < MAX_PAGES; page++) {
    const start = page * PAGE_SIZE;
    const { data, error, count } = await supabase
      .from("conversations")
      .select(COLUMNS, { count: "exact" })
      .eq("organization_id", activeOrg.orgId)
      .or(inWindow)
      .order("service_started_at", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + PAGE_SIZE - 1);
    if (error) return fail("internal_error", error.message, 500, { requestId });

    if (databaseTotal === null) databaseTotal = count;
    const batch = (data ?? []) as unknown as RawConversation[];
    conversations.push(...batch);
    fullPage = batch.length >= PAGE_SIZE;
    if (!fullPage) break;
    if (databaseTotal !== null && conversations.length >= databaseTotal) break;
  }
  const truncado =
    databaseTotal === null ? fullPage : conversations.length < databaseTotal;

  // ─── CALCULATION ──────────────────────────────────────────────────────────
  const now = Date.now();
  const byTag = aggregate(conversations, now);

  const keys = [...new Set([...databaseDimension, ...byTag.keys(), ...requestedTags])]
    // Apply requested filters: someone asking for two tags does not want the
    // full list, but include a requested tag with NO conversations in the period (zeroed).
    .filter((tag) => requestedTags.length === 0 || requestedTags.includes(tag))
    .sort((a, b) => a.localeCompare(b, "pt-BR"));

  // When there are no rows, explicitly report that there is no data. Two paths
  // represent the same absence, and both are questions, not tables.
  if (keys.length === 0) {
    return ok(buildResponse(window, tz, [], "nenhuma_etiqueta_em_uso", truncado), { requestId });
  }

  const rows: TagRow[] = keys.map((tag) => {
    const count = byTag.get(tag) ?? zerada();
    return {
      etiqueta: tag,
      conversas: count.conversas,
      abertas: count.abertas,
      resolvidas: count.resolvidas,
      espera_media_segundos:
        count.medidas > 0 ? Math.round(count.somaEsperaMs / count.medidas / 1000) : null,
      fatia: 0,
    };
  });

  const totalAssignments = rows.reduce((sum, l) => sum + l.conversas, 0);
  if (totalAssignments === 0) {
    return ok(
      buildResponse(window, tz, [], "nenhuma_conversa_com_etiqueta_no_periodo", truncado),
      { requestId },
    );
  }

  for (const row of rows) row.fatia = shareOf(row.conversas, totalAssignments);
  // The denominator is the SUM of tag assignments (a conversation with two
  // tags counts twice), so shares total exactly 100 before rounding.
  const excedente = rows.reduce((sum, l) => sum + l.fatia, 0) - 100;
  if (excedente > 0) {
    const maior = rows.reduce((a, b) => (a.fatia >= b.fatia ? a : b));
    maior.fatia -= excedente;
  }

  // Volume first: the question is "which topic occupied the most time?", and
  // the reader should not have to scan the list to find the largest.
  rows.sort((a, b) => b.conversas - a.conversas || a.etiqueta.localeCompare(b.etiqueta, "pt-BR"));

  return ok(buildResponse(window, tz, rows, null, truncado), { requestId });
}

interface Count {
  conversas: number;
  abertas: number;
  resolvidas: number;
  somaEsperaMs: number;
  medidas: number;
}

function zerada(): Count {
  return { conversas: 0, abertas: 0, resolvidas: 0, somaEsperaMs: 0, medidas: 0 };
}

/**
 * A conversation with two tags counts in TWO rows: the question is "how many
 * for this topic?", and suppressing the second would understate its volume.
 */
function aggregate(conversations: RawConversation[], now: number): Map<string, Count> {
  const map = new Map<string, Count>();
  for (const conversation of conversations) {
    const wait = waitMs(conversation, now);
    const closed = CLOSED_STATUSES.has(conversation.status);
    for (const tag of conversation.tags ?? []) {
      if (!tag) continue;
      const count = map.get(tag) ?? zerada();
      count.conversas += 1;
      if (closed) count.resolvidas += 1;
      else count.abertas += 1;
      if (wait !== null) {
        count.somaEsperaMs += wait;
        count.medidas += 1;
      }
      map.set(tag, count);
    }
  }
  return map;
}

/**
 * From `awaiting_since` to `last_outbound_at` when we reply after it.
 * If there is no later reply, an open wait counts up to `now`.
 */
function waitMs(conversation: RawConversation, now: number): number | null {
  const start = instante(conversation.awaiting_since);
  if (start === null) return null;
  const end = instante(conversation.last_outbound_at);
  if (end !== null && end >= start) return end - start;
  if (!CLOSED_STATUSES.has(conversation.status)) return Math.max(0, now - start);
  const closed = instante(conversation.service_closed_at);
  return closed !== null && closed >= start ? closed - start : null;
}

function instante(text: string | null): number | null {
  if (!text) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

function shareOf(quantity: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((quantity / total) * 100);
}

function buildResponse(
  window: { de: string; ate: string },
  tz: string,
  rows: TagRow[],
  motivo: string | null,
  truncado: boolean,
) {
  return {
    // Include the measure with the number: period and time zone accompany the
    // calculation because a number without a declared denominator cannot guide a decision (03-medida-do-proposito).
    janela: { ...window, tz },
    linhas: rows,
    total_etiquetagens: rows.reduce((sum, l) => sum + l.conversas, 0),
    sem_dados: rows.length === 0,
    motivo,
    truncado,
  };
}

function parseRequestedTags(rawTags: string | undefined): string[] {
  const vistas = new Set<string>();
  for (const requested of (rawTags ?? "").split(",")) {
    const tag = requested.trim();
    if (tag) vistas.add(tag);
  }
  return [...vistas];
}

/** Calendar days covered by the window, including both endpoints. */
function windowDays(de: string, until: string): number {
  const ms = Date.parse(`${until}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

function nextDay(data: string): string {
  const [year, month, day] = data.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function localParts(
  instante: Date,
  tz: string,
): { ano: number; mes: number; dia: number; hora: number; minuto: number; segundo: number } {
  const formato = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const part of formato.formatToParts(instante)) parts[part.type] = part.value;
  return {
    ano: Number(parts.year),
    mes: Number(parts.month),
    dia: Number(parts.day),
    hora: Number(parts.hour),
    minuto: Number(parts.minute),
    segundo: Number(parts.second),
  };
}

function dateInTimeZone(instante: Date, tz: string): string {
  const p = localParts(instante, tz);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${two(p.mes)}-${two(p.dia)}`;
}

/** `2026-09-01` in `tz` → the UTC instant at the start of that LOCAL day. */
function startOfDay(data: string, tz: string): Date {
  const pretendido = Date.parse(`${data}T00:00:00Z`);
  const first = offsetFrom(pretendido, tz);
  const attempt = pretendido - first;
  const second = offsetFrom(attempt, tz);
  return new Date(second === first ? attempt : pretendido - second);
}

function offsetFrom(instanteUtcMs: number, tz: string): number {
  const p = localParts(new Date(instanteUtcMs), tz);
  const localAsUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return localAsUtc - instanteUtcMs;
}
