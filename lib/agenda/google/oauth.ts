/** O consentimento e o token do Google — a parte pura. */

/** Os dois escopos, e por que não são três. */
export const ESCOPOS_OBRIGATORIOS: readonly string[] = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
];

/**
 * Escopos OPCIONAIS que entram no consentimento só quando a organização liga a
 * opção que os exige (#2063).
 */
export const ESCOPOS_OPCIONAIS: readonly string[] = [
  "https://www.googleapis.com/auth/meetings.space.created",
];

/** O escopo do Meet pedido por #2063, isolado para o gate do executor. */
export const ESCOPO_MEET_ESPACO_ABERTO: string = ESCOPOS_OPCIONAIS[0]!;

/** Um `scope` concedido contém o escopo do espaço aberto do Meet? */
export function temEscopoDeEspacoAberto(concedidos: string[] | string | null | undefined): boolean {
  const lista =
    typeof concedidos === "string"
      ? concedidos.split(/\s+/).filter(Boolean)
      : Array.isArray(concedidos)
        ? concedidos.filter((s): s is string => typeof s === "string")
        : [];
  return lista.map((s) => s.trim()).includes(ESCOPO_MEET_ESPACO_ABERTO);
}

/**
 * O gate do executor (#2063): o espaço aberto SÓ é criado quando a opção da
 * organização está LIGADA **e** a conexão tem o escopo opcional.
 */
export function deveCriarEspacoAberto(opcao: { ligada: boolean }, escoposConcedidos: string[] | string | null | undefined): boolean {
  return opcao.ligada && temEscopoDeEspacoAberto(escoposConcedidos);
}

export const ENDERECO_DE_CONSENTIMENTO = "https://accounts.google.com/o/oauth2/v2/auth";
export const ENDERECO_DE_TOKEN = "https://oauth2.googleapis.com/token";

/**
 * O conjunto de caracteres de um client secret do Google — e o guarda contra a
 * colagem errada.
 */
export const FORMATO_DO_CLIENT_SECRET = /^[A-Za-z0-9_-]+$/;

/** `true` quando o texto (já aparado) tem o formato de um client secret do Google. */
export function clientSecretTemFormato(secret: string): boolean {
  return FORMATO_DO_CLIENT_SECRET.test(secret.trim());
}

/** Renovar com folga, não no vencimento. */
export const FOLGA_DE_RENOVACAO_MS = 60_000;

/** O app OAuth da INSTALAÇÃO (não da pessoa) — `03-DECISOES.md` §3.1. */
export interface AppDoGoogle {
  clientId: string;
  /** Tem de ser byte a byte igual ao registrado no console do Google. */
  redirectUri: string;
}

/** A URL para onde mandamos a pessoa autorizar a agenda dela. */
export function montarUrlDeConsentimento(
  app: AppDoGoogle,
  opcoes: { state: string; contaSugerida?: string | null; escoposOpcionais?: readonly string[] },
): string {
  const clientId = app.clientId?.trim();
  const redirectUri = app.redirectUri?.trim();
  if (!clientId) throw new Error("GOOGLE_CALENDAR_CLIENT_ID missing: there's no OAuth app to ask for consent");
  if (!redirectUri) throw new Error("redirect_uri missing: Google requires the registered return address");
  if (!opcoes.state?.trim()) throw new Error("state missing: without it the return from Google can't be verified");

  const parametros = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [...ESCOPOS_OBRIGATORIOS, ...(opcoes.escoposOpcionais ?? [])].join(" "),
    // Sem `offline` não vem refresh_token nenhum; sem `consent` ele some na
    // segunda vez;
    access_type: "offline",
    prompt: "consent select_account",
    state: opcoes.state,
  });

  // Cada atendente conecta a agenda DELE. Sugerir a conta evita o erro mais
  // comum do fluxo:
  const conta = opcoes.contaSugerida?.trim();
  if (conta) parametros.set("login_hint", conta);

  return `${ENDERECO_DE_CONSENTIMENTO}?${parametros.toString()}`;
}

export interface TokenDoGoogle {
  access_token: string;
  /** `null` quando a resposta não trouxe — ver `fundirTokens`. */
  refresh_token: string | null;
  scope: string[];
  token_type: string;
  /** Instante absoluto, ISO-8601. Nunca o `expires_in` relativo. */
  expira_em: string;
}

export type MotivoDeTokenIlegivel = "resposta_invalida" | "erro_do_google" | "sem_access_token";

export type LeituraDeToken =
  | { ok: true; token: TokenDoGoogle }
  /**
   * `status` é o HTTP da resposta quando HOUVE uma; `null` quando o Google não
   * respondeu (rede). Quem classifica precisa dos dois lados: sem ele, uma
   * recusa 400 do Google chegava ao cron como "sem resposta" (#2393).
   */
  | { ok: false; motivo: MotivoDeTokenIlegivel; detalhe: string; status: number | null };

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Lê a resposta do endpoint de token (troca do `code` ou renovação). */
export function lerRespostaDeToken(
  bruto: unknown,
  opcoes: { agora: Date; status?: number | null },
): LeituraDeToken {
  const status = opcoes.status ?? null;
  if (typeof bruto !== "object" || bruto === null) {
    return { ok: false, motivo: "resposta_invalida", detalhe: `response isn't an object: ${typeof bruto}`, status };
  }
  const r = bruto as Record<string, unknown>;

  const erro = texto(r.error);
  if (erro) {
    const descricao = texto(r.error_description);
    return { ok: false, motivo: "erro_do_google", detalhe: descricao ? `${erro}: ${descricao}` : erro, status };
  }

  const accessToken = texto(r.access_token);
  if (!accessToken) {
    return { ok: false, motivo: "sem_access_token", detalhe: "response without `access_token`", status };
  }

  // Sem validade declarada, tratamos como JÁ vencido. É o desfecho conservador:
  // no pior caso gastamos uma renovação a mais;
  const expiresInBruto = typeof r.expires_in === "string" ? Number(r.expires_in.trim()) : r.expires_in;
  const expiresIn =
    typeof expiresInBruto === "number" && Number.isFinite(expiresInBruto) ? expiresInBruto : null;
  const expiraEm =
    expiresIn === null
      ? new Date(opcoes.agora.getTime())
      : new Date(opcoes.agora.getTime() + expiresIn * 1000);

  const escopoBruto = texto(r.scope);
  return {
    ok: true,
    token: {
      access_token: accessToken,
      refresh_token: texto(r.refresh_token),
      scope: escopoBruto ? escopoBruto.split(/\s+/).filter(Boolean) : [],
      token_type: texto(r.token_type) ?? "Bearer",
      expira_em: expiraEm.toISOString(),
    },
  };
}

/** Escreve o token novo por cima do velho SEM perder o `refresh_token`. */
export function fundirTokens(atual: TokenDoGoogle | null | undefined, novo: TokenDoGoogle): TokenDoGoogle {
  return {
    access_token: novo.access_token,
    refresh_token: novo.refresh_token ?? atual?.refresh_token ?? null,
    scope: novo.scope.length > 0 ? novo.scope : (atual?.scope ?? []),
    token_type: novo.token_type || atual?.token_type || "Bearer",
    expira_em: novo.expira_em,
  };
}

/** Quais escopos obrigatórios a pessoa NÃO concedeu. */
export function escoposFaltando(concedidos: string[] | string | null | undefined): string[] {
  const lista =
    typeof concedidos === "string"
      ? concedidos.split(/\s+/).filter(Boolean)
      : Array.isArray(concedidos)
        ? concedidos.filter((s): s is string => typeof s === "string")
        : [];
  const tem = new Set(lista.map((s) => s.trim()));
  return ESCOPOS_OBRIGATORIOS.filter((necessario) => !tem.has(necessario));
}

/** Está na hora de renovar? */
export function precisaRenovar(
  expiraEm: string | Date | null | undefined,
  agora: Date,
  folgaMs: number = FOLGA_DE_RENOVACAO_MS,
): boolean {
  if (expiraEm === null || expiraEm === undefined || expiraEm === "") return true;
  const vencimento = expiraEm instanceof Date ? expiraEm : new Date(expiraEm);
  const t = vencimento.getTime();
  if (Number.isNaN(t)) return true;
  return t - agora.getTime() <= folgaMs;
}
