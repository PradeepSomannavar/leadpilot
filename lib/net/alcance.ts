/** Por que um serviço externo não foi alcançado — e por que a diferença importa. */

/** O que impediu o alcance, no nível que muda a AÇÃO de quem lê. */
export type FalhaDeAlcance =
  /** DNS não resolve o host: o endereço configurado não existe. */
  | "endereco_nao_resolve"
  /** Resolveu e o host recusou ativamente: nada escuta naquela porta. */
  | "conexao_recusada"
  /** Rota inexistente até o host (rede/firewall o descarta). */
  | "host_inalcancavel"
  /** Conectou ou tentou, mas o tempo acabou antes da resposta. */
  | "tempo_esgotado"
  /** Chegou ao TLS e o certificado foi recusado. */
  | "tls_recusado"
  /** Falhou por algo que não sabemos classificar — e dizemos isso. */
  | "indeterminada";

const POR_CODIGO: Record<string, FalhaDeAlcance> = {
  ENOTFOUND: "endereco_nao_resolve",
  EAI_AGAIN: "endereco_nao_resolve",
  ECONNREFUSED: "conexao_recusada",
  EHOSTUNREACH: "host_inalcancavel",
  ENETUNREACH: "host_inalcancavel",
  ENETDOWN: "host_inalcancavel",
  ETIMEDOUT: "tempo_esgotado",
  ECONNRESET: "host_inalcancavel",
  UND_ERR_CONNECT_TIMEOUT: "tempo_esgotado",
  UND_ERR_HEADERS_TIMEOUT: "tempo_esgotado",
  UND_ERR_BODY_TIMEOUT: "tempo_esgotado",
  ABORT_ERR: "tempo_esgotado",
  ERR_TLS_CERT_ALTNAME_INVALID: "tls_recusado",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "tls_recusado",
  DEPTH_ZERO_SELF_SIGNED_CERT: "tls_recusado",
  SELF_SIGNED_CERT_IN_CHAIN: "tls_recusado",
  CERT_HAS_EXPIRED: "tls_recusado",
};

/** O texto do erro também carrega o código, e às vezes é só o que sobra: */
const POR_TEXTO: Array<[RegExp, FalhaDeAlcance]> = [
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, "endereco_nao_resolve"],
  [/ECONNREFUSED/i, "conexao_recusada"],
  [/EHOSTUNREACH|ENETUNREACH|ENETDOWN|ECONNRESET/i, "host_inalcancavel"],
  [/ETIMEDOUT|timeout|timed out|aborted/i, "tempo_esgotado"],
  [/certificate|self[- ]signed|ERR_TLS|CERT_/i, "tls_recusado"],
];

/** Profundidade máxima ao descer por `cause` — `cause` cíclico não trava aqui. */
const PROFUNDIDADE_MAX = 8;

function coletarCodigos(erro: unknown, restante: number, achados: string[]): void {
  if (restante <= 0 || erro === null || typeof erro !== "object") return;
  const e = erro as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof e.code === "string") achados.push(e.code);
  if (Array.isArray(e.errors)) {
    for (const filho of e.errors) coletarCodigos(filho, restante - 1, achados);
  }
  if (e.cause !== undefined) coletarCodigos(e.cause, restante - 1, achados);
}

function textoDe(erro: unknown): string {
  if (erro instanceof Error) {
    // A causa costuma ser onde mora o código; `String(Error)` não a inclui.
    const causa = (erro as { cause?: unknown }).cause;
    return causa === undefined ? erro.message : `${erro.message} ${String(causa)}`;
  }
  return typeof erro === "string" ? erro : String(erro ?? "");
}

/**
 * Classifica a falha. Aceita o erro cru (preferido — tem a cadeia de causas) ou
 * a mensagem já achatada, para os pontos que só recebem string.
 */
export function classificarFalhaDeAlcance(erro: unknown): FalhaDeAlcance {
  const codigos: string[] = [];
  coletarCodigos(erro, PROFUNDIDADE_MAX, codigos);
  for (const codigo of codigos) {
    const achado = POR_CODIGO[codigo];
    if (achado) return achado;
  }
  const texto = textoDe(erro);
  for (const [padrao, achado] of POR_TEXTO) {
    if (padrao.test(texto)) return achado;
  }
  return "indeterminada";
}

/**
 * A frase para quem não programa — e ela aponta ONDE mexer, porque essa é a
 * única diferença que o leitor precisa da classificação.
 */
export function explicarFalhaDeAlcance(falha: FalhaDeAlcance, servico: string): string {
  switch (falha) {
    case "endereco_nao_resolve":
      return `The address set for ${servico} doesn't exist — we didn't even get to try connecting. This is configuration, not the service: review the address in the environment variables.`;
    case "conexao_recusada":
      return `The ${servico} server was found, but refused the connection: nothing is listening on that port. Confirm the service is up and the configured port is its own.`;
    case "host_inalcancavel":
      return `There's no network path to the ${servico} server. It may be off or blocked by a firewall.`;
    case "tempo_esgotado":
      return `The ${servico} server didn't respond in time. It may be overloaded, or the traffic is being blocked along the way.`;
    case "tls_recusado":
      return `The security certificate of the ${servico} address was refused. Check the configured domain's certificate.`;
    case "indeterminada":
      return `Couldn't reach ${servico}, and the cause wasn't identified.`;
  }
}

/** O endereço que tentamos, sem nada que seja segredo: protocolo, host e porta. */
export function alvoDe(url: string): string {
  try {
    const u = new URL(url);
    return u.port ? `${u.protocol}//${u.hostname}:${u.port}` : `${u.protocol}//${u.hostname}`;
  } catch {
    return "(invalid address)";
  }
}
