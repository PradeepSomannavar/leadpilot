
export const REQUIRED_SCOPES: readonly string[] = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
];

export const OPTIONAL_SCOPES: readonly string[] = [
  "https://www.googleapis.com/auth/meetings.space.created",
];

export const MEET_OPEN_SPACE_SCOPE: string = OPTIONAL_SCOPES[0]!;

export function hasOpenSpaceScope(granted: string[] | string | null | undefined): boolean {
  const list =
    typeof granted === "string"
      ? granted.split(/\s+/).filter(Boolean)
      : Array.isArray(granted)
        ? granted.filter((s): s is string => typeof s === "string")
        : [];
  return list.map((s) => s.trim()).includes(MEET_OPEN_SPACE_SCOPE);
}

export function shouldCreateOpenSpace(option: { ligada: boolean }, grantedScopes: string[] | string | null | undefined): boolean {
  return option.ligada && hasOpenSpaceScope(grantedScopes);
}

export const CONSENT_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const CLIENT_SECRET_FORMAT = /^[A-Za-z0-9_-]+$/;

export function hasValidClientSecretFormat(secret: string): boolean {
  return CLIENT_SECRET_FORMAT.test(secret.trim());
}

export const TOKEN_REFRESH_BUFFER_MS = 60_000;

export interface GoogleApp {
  clientId: string;
  redirectUri: string;
}

export function buildConsentUrl(
  app: GoogleApp,
  options: { state: string; contaSugerida?: string | null; escoposOpcionais?: readonly string[] },
): string {
  const clientId = app.clientId?.trim();
  const redirectUri = app.redirectUri?.trim();
  if (!clientId) throw new Error("GOOGLE_CALENDAR_CLIENT_ID missing: there's no OAuth app to ask for consent");
  if (!redirectUri) throw new Error("redirect_uri missing: Google requires the registered return address");
  if (!options.state?.trim()) throw new Error("state missing: without it the return from Google can't be verified");

  const parameters = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [...REQUIRED_SCOPES, ...(options.escoposOpcionais ?? [])].join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    state: options.state,
  });

  const account = options.contaSugerida?.trim();
  if (account) parameters.set("login_hint", account);

  return `${CONSENT_URL}?${parameters.toString()}`;
}

export interface GoogleToken {
  access_token: string;
  refresh_token: string | null;
  scope: string[];
  token_type: string;
  expira_em: string;
}

export type UnreadableTokenReason = "resposta_invalida" | "erro_do_google" | "sem_access_token";

export type TokenRead =
  | { ok: true; token: GoogleToken }
  | { ok: false; motivo: UnreadableTokenReason; detalhe: string; status: number | null };

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

export function readTokenResponse(
  raw: unknown,
  options: { agora: Date; status?: number | null },
): TokenRead {
  const status = options.status ?? null;
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, motivo: "resposta_invalida", detalhe: `response isn't an object: ${typeof raw}`, status };
  }
  const r = raw as Record<string, unknown>;

  const error = text(r.error);
  if (error) {
    const description = text(r.error_description);
    return { ok: false, motivo: "erro_do_google", detalhe: description ? `${error}: ${description}` : error, status };
  }

  const accessToken = text(r.access_token);
  if (!accessToken) {
    return { ok: false, motivo: "sem_access_token", detalhe: "response without `access_token`", status };
  }

  const expiresInRaw = typeof r.expires_in === "string" ? Number(r.expires_in.trim()) : r.expires_in;
  const expiresIn =
    typeof expiresInRaw === "number" && Number.isFinite(expiresInRaw) ? expiresInRaw : null;
  const expiresAt =
    expiresIn === null
      ? new Date(options.agora.getTime())
      : new Date(options.agora.getTime() + expiresIn * 1000);

  const rawScope = text(r.scope);
  return {
    ok: true,
    token: {
      access_token: accessToken,
      refresh_token: text(r.refresh_token),
      scope: rawScope ? rawScope.split(/\s+/).filter(Boolean) : [],
      token_type: text(r.token_type) ?? "Bearer",
      expira_em: expiresAt.toISOString(),
    },
  };
}

export function mergeTokens(current: GoogleToken | null | undefined, newValue: GoogleToken): GoogleToken {
  return {
    access_token: newValue.access_token,
    refresh_token: newValue.refresh_token ?? current?.refresh_token ?? null,
    scope: newValue.scope.length > 0 ? newValue.scope : (current?.scope ?? []),
    token_type: newValue.token_type || current?.token_type || "Bearer",
    expira_em: newValue.expira_em,
  };
}

export function missingScopes(granted: string[] | string | null | undefined): string[] {
  const list =
    typeof granted === "string"
      ? granted.split(/\s+/).filter(Boolean)
      : Array.isArray(granted)
        ? granted.filter((s): s is string => typeof s === "string")
        : [];
  const has = new Set(list.map((s) => s.trim()));
  return REQUIRED_SCOPES.filter((required) => !has.has(required));
}

export function needsRefresh(
  expiresAt: string | Date | null | undefined,
  now: Date,
  slackMs: number = TOKEN_REFRESH_BUFFER_MS,
): boolean {
  if (expiresAt === null || expiresAt === undefined || expiresAt === "") return true;
  const dueDate = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  const t = dueDate.getTime();
  if (Number.isNaN(t)) return true;
  return t - now.getTime() <= slackMs;
}
