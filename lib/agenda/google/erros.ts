
import type { SituacaoDaConexao } from "@/lib/agenda/tipos";

export type OperacaoNoGoogle =
  | "criar"
  | "atualizar"
  | "apagar"
  | "listar"
  | "sincronizar"
  | "disponibilidade"
  | "token";

export type DesfechoDoGoogle =
  | "reautenticar"
  | "recuar"
  | "sem_permissao"
  | "evento_sumiu"
  | "calendario_sumiu"
  | "ressincronizar"
  | "ja_esta_feito"
  | "transitorio"
  | "permanente";

export interface ClassificacaoDoErro {
  desfecho: DesfechoDoGoogle;
  status: number | null;
  motivo: string | null;
  esperarSegundos: number | null;
  mensagem: string;
}

const QUOTA_REASONS = new Set([
  "ratelimitexceeded",
  "userratelimitexceeded",
  "quotaexceeded",
  "dailylimitexceeded",
]);

const WRONG_APP_REASONS = new Set(["invalid_client", "unauthorized_client", "redirect_uri_mismatch"]);

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function asObject(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}

function extractStatus(error: unknown): number | null {
  const e = asObject(error);
  if (!e) return null;
  if (isNumber(e.code)) return e.code;
  if (isNumber(e.status)) return e.status;
  if (isNumber(e.statusCode)) return e.statusCode;

  const topError = asObject(e.error);
  if (topError && isNumber(topError.code)) return topError.code;

  const response = asObject(e.response);
  if (response && isNumber(response.status)) return response.status;

  const data = response ? asObject(response.data) : null;
  const bodyError = data ? asObject(data.error) : null;
  if (bodyError && isNumber(bodyError.code)) return bodyError.code;

  return null;
}

function extractReasons(error: unknown): string[] {
  const found: string[] = [];
  const e = asObject(error);
  if (!e) return found;

  const stack = (v: unknown) => {
    if (typeof v === "string" && v.trim()) found.push(v.trim().toLowerCase());
  };

  const reasonsList = (v: unknown) => {
    if (!Array.isArray(v)) return;
    for (const item of v) {
      const i = asObject(item);
      if (i) stack(i.reason);
    }
  };

  stack(e.error);
  const topError = asObject(e.error);
  if (topError) {
    stack(topError.status);
    reasonsList(topError.errors);
  }
  if (typeof e.code === "string") stack(e.code);
  reasonsList(e.errors);

  const response = asObject(e.response);
  const data = response ? asObject(response.data) : null;
  if (data) {
    stack(data.error);
    const bodyError = asObject(data.error);
    if (bodyError) {
      stack(bodyError.status);
      reasonsList(bodyError.errors);
    }
  }

  const refusalBody = asObject(e.corpo);
  if (refusalBody) {
    const before = found.length;
    stack(refusalBody.error);
    const refusalError = asObject(refusalBody.error);
    if (refusalError) reasonsList(refusalError.errors);
    reasonsList(refusalBody.errors);
    if (refusalError) stack(refusalError.status);
    const fromBody = found.splice(before).filter((m) => /^[a-z_]{1,64}$/.test(m));
    found.push(...fromBody);
  }

  if (typeof e.message === "string") {
    const m = e.message.toLowerCase();
    for (const known of ["invalid_grant", ...WRONG_APP_REASONS]) {
      if (m.includes(known)) found.push(known);
    }
  }

  return [...new Set(found)];
}

function extractRetryAfter(error: unknown): number | null {
  const e = asObject(error);
  const response = e ? asObject(e.response) : null;
  const headers: unknown = response?.headers;
  if (!headers) return null;

  let raw: unknown = null;
  if (typeof (headers as Headers).get === "function") {
    raw = (headers as Headers).get("retry-after");
  } else {
    const obj = asObject(headers);
    if (obj) {
      const key = Object.keys(obj).find((k) => k.toLowerCase() === "retry-after");
      raw = key ? obj[key] : null;
    }
  }

  if (raw === null || raw === undefined) return null;
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.ceil(seconds) : null;
}

const SENTENCE: Record<DesfechoDoGoogle, string> = {
  reautenticar: "the Google calendar lost authorization — it needs reconnecting",
  recuar: "Google asked to slow down (usage limit)",
  sem_permissao: "no write permission on this calendar",
  evento_sumiu: "the event no longer exists on Google",
  calendario_sumiu: "the Google calendar no longer exists, or the account lost access to it",
  ressincronizar: "incremental sync expired — start over from scratch",
  ja_esta_feito: "Google was already in the desired state",
  transitorio: "temporary Google failure — try again",
  permanente: "Google refused and repeating won't change the result",
};

function matchedByPrefix(reason: string, code: string): boolean {
  if (reason === code) return true;
  if (!reason.startsWith(code)) return false;
  const rest = reason.slice(code.length);
  return rest.startsWith(":") || rest.startsWith(" ");
}

export function classificarErroDoGoogle(error: unknown, operation: OperacaoNoGoogle): ClassificacaoDoErro {
  const status = extractStatus(error);
  const reasons = extractReasons(error);
  const waitSeconds = extractRetryAfter(error);
  const firstReason = reasons[0] ?? null;

  const hasAny = (codes: readonly string[]) =>
    reasons.some((reason) => codes.some((code) => matchedByPrefix(reason, code)));
  const has = (name: string) => hasAny([name]);
  const hasQuota = hasAny([...QUOTA_REASONS]);
  const hasWrongApp = hasAny([...WRONG_APP_REASONS]);

  const outcome: DesfechoDoGoogle = (() => {
    if (hasWrongApp) return "permanente";
    if (has("invalid_grant")) return "reautenticar";
    if (has("fullsyncrequired")) return "ressincronizar";

    if (status === 401) return "reautenticar";
    if (status === 429) return "recuar";
    if (status === 403) return hasQuota ? "recuar" : "sem_permissao";

    if ((status === 404 || status === 410) && asObject(error)?.alvo === "calendario")
      return "calendario_sumiu";
    if (status === 404) {
      if (operation === "apagar") return "ja_esta_feito";
      if (operation === "criar") return "calendario_sumiu";
      return "evento_sumiu";
    }
    if (status === 410) {
      if (operation === "apagar") return "ja_esta_feito";
      if (operation === "listar" || operation === "sincronizar") return "ressincronizar";
      return "evento_sumiu";
    }

    if (status !== null && status >= 500) return "transitorio";
    if (status === null) return "transitorio";
    return "permanente";
  })();

  const detail = firstReason ? ` (${firstReason})` : "";
  const number = status !== null ? `HTTP ${status}` : "without a reply";
  return {
    desfecho: outcome,
    status,
    motivo: firstReason,
    esperarSegundos: waitSeconds,
    mensagem: `${SENTENCE[outcome]} — ${number}${detail}`,
  };
}

export type { SituacaoDaConexao } from "@/lib/agenda/tipos";

export function estadoDaConexaoApos(outcome: DesfechoDoGoogle): SituacaoDaConexao | null {
  switch (outcome) {
    case "reautenticar":
      return "token_expired";
    case "sem_permissao":
      return "scope_missing";
    case "permanente":
      return "error";
    case "ja_esta_feito":
      return "healthy";
    case "recuar":
      return "rate_limited";
    case "calendario_sumiu":
      return "error";
    case "transitorio":
    case "ressincronizar":
    case "evento_sumiu":
      return null;
  }
}


export function deveTentarDeNovo(outcome: DesfechoDoGoogle): boolean {
  return outcome === "recuar" || outcome === "transitorio" || outcome === "ressincronizar";
}
