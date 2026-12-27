
const PRIMARY_ADDRESS = "https://www.googleapis.com/calendar/v3/calendars/primary";
const DEADLINE_MS = 10_000;

export interface CalendarAccount {
  email: string;
  fuso: string | null;
}

export type CalendarAccountRead =
  | { ok: true; conta: CalendarAccount }
  | { ok: false; erro: unknown; detalhe: string };

export async function primaryCalendarAccount(accessToken: string): Promise<CalendarAccountRead> {
  let response: Response;
  try {
    response = await fetch(PRIMARY_ADDRESS, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(DEADLINE_MS),
      cache: "no-store",
    });
  } catch (error) {
    return { ok: false, erro: error, detalhe: error instanceof Error ? error.message : String(error) };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    return {
      ok: false,
      erro: { status: response.status },
      detalhe: `HTTP ${response.status} with unreadable body`,
    };
  }

  if (!response.ok) {
    return { ok: false, erro: raw, detalhe: `HTTP ${response.status}` };
  }

  const body = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const email = typeof body.id === "string" ? body.id.trim() : "";
  if (!email) {
    return { ok: false, erro: raw, detalhe: "primary calendar without `id`" };
  }

  const timezone = typeof body.timeZone === "string" && body.timeZone.trim() ? body.timeZone.trim() : null;
  return { ok: true, conta: { email, fuso: timezone } };
}
