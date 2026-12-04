
import type { EventoDoGoogle } from "./evento";

const EVENTS_ADDRESS = "https://www.googleapis.com/calendar/v3/calendars";
const DEADLINE_MS = 15_000;

const PAGE_LIMIT = 20;

export const JANELA_INICIAL_DIAS = 90;

export interface PaginaDeEventos {
  eventos: EventoDoGoogle[];
  syncToken: string | null;
  truncada: boolean;
}

export type LeituraDeEventos =
  | { ok: true; pagina: PaginaDeEventos }
  | { ok: false; erro: unknown; detalhe: string };

export async function listarEventos(
  accessToken: string,
  calendarId: string,
  options: { syncToken?: string | null; agora: Date },
): Promise<LeituraDeEventos> {
  const events: EventoDoGoogle[] = [];
  let syncToken: string | null = options.syncToken?.trim() || null;
  let pageToken: string | null = null;
  let pages = 0;

  do {
    const parameters = new URLSearchParams({ singleEvents: "true", maxResults: "250" });
    if (options.syncToken) {
      parameters.set("syncToken", options.syncToken);
    } else if (!options.syncToken) {
      const end = new Date(options.agora.getTime() + JANELA_INICIAL_DIAS * 24 * 60 * 60 * 1000);
      parameters.set("timeMin", options.agora.toISOString());
      parameters.set("timeMax", end.toISOString());
    }
    if (pageToken) parameters.set("pageToken", pageToken);

    let response: Response;
    try {
      response = await fetch(
        `${EVENTS_ADDRESS}/${encodeURIComponent(calendarId)}/events?${parameters.toString()}`,
        {
          headers: { authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(DEADLINE_MS),
          cache: "no-store",
        },
      );
    } catch (error) {
      return { ok: false, erro: error, detalhe: error instanceof Error ? error.message : String(error) };
    }

    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      return { ok: false, erro: { status: response.status }, detalhe: `HTTP ${response.status} with unreadable body` };
    }

    if (!response.ok) {
      return { ok: false, erro: raw, detalhe: `HTTP ${response.status}` };
    }

    const body = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const items = Array.isArray(body.items) ? (body.items as EventoDoGoogle[]) : [];
    events.push(...items);

    pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : null;
    if (typeof body.nextSyncToken === "string") syncToken = body.nextSyncToken;

    pages += 1;
  } while (pageToken && pages < PAGE_LIMIT);

  return {
    ok: true,
    pagina: {
      eventos: events,
      syncToken: pageToken ? null : syncToken,
      truncada: Boolean(pageToken),
    },
  };
}
