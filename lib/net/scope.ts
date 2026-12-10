


export type ReachabilityFailure =

  | "endereco_nao_resolve"

  | "conexao_recusada"

  | "host_inalcancavel"

  | "tempo_esgotado"

  | "tls_recusado"

  | "indeterminada";

const BY_CODE: Record<string, ReachabilityFailure> = {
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


const BY_TEXT: Array<[RegExp, ReachabilityFailure]> = [
  [/ENOTFOUND|EAI_AGAIN|getaddrinfo/i, "endereco_nao_resolve"],
  [/ECONNREFUSED/i, "conexao_recusada"],
  [/EHOSTUNREACH|ENETUNREACH|ENETDOWN|ECONNRESET/i, "host_inalcancavel"],
  [/ETIMEDOUT|timeout|timed out|aborted/i, "tempo_esgotado"],
  [/certificate|self[- ]signed|ERR_TLS|CERT_/i, "tls_recusado"],
];


const DEPTH_MAX = 8;

function collectCodes(error: unknown, remaining: number, found: string[]): void {
  if (remaining <= 0 || error === null || typeof error !== "object") return;
  const e = error as { code?: unknown; cause?: unknown; errors?: unknown };
  if (typeof e.code === "string") found.push(e.code);
  if (Array.isArray(e.errors)) {
    for (const child of e.errors) collectCodes(child, remaining - 1, found);
  }
  if (e.cause !== undefined) collectCodes(e.cause, remaining - 1, found);
}

function textOf(error: unknown): string {
  if (error instanceof Error) {

    const cause = (error as { cause?: unknown }).cause;
    return cause === undefined ? error.message : `${error.message} ${String(cause)}`;
  }
  return typeof error === "string" ? error : String(error ?? "");
}


export function classifyReachabilityFailure(error: unknown): ReachabilityFailure {
  const codes: string[] = [];
  collectCodes(error, DEPTH_MAX, codes);
  for (const code of codes) {
    const foundLocal = BY_CODE[code];
    if (foundLocal) return foundLocal;
  }
  const text = textOf(error);
  for (const [defaultValue, foundLocal] of BY_TEXT) {
    if (defaultValue.test(text)) return foundLocal;
  }
  return "indeterminada";
}


export function explainReachabilityFailure(failure: ReachabilityFailure, service: string): string {
  switch (failure) {
    case "endereco_nao_resolve":
      return `The address set for ${service} doesn't exist — we didn't even get to try connecting. This is configuration, not the service: review the address in the environment variables.`;
    case "conexao_recusada":
      return `The ${service} server was found, but refused the connection: nothing is listening on that port. Confirm the service is up and the configured port is its own.`;
    case "host_inalcancavel":
      return `There's no network path to the ${service} server. It may be off or blocked by a firewall.`;
    case "tempo_esgotado":
      return `The ${service} server didn't respond in time. It may be overloaded, or the traffic is being blocked along the way.`;
    case "tls_recusado":
      return `The security certificate of the ${service} address was refused. Check the configured domain's certificate.`;
    case "indeterminada":
      return `Couldn't reach ${service}, and the cause wasn't identified.`;
  }
}

/** O endereço que tentamos, sem nada que seja segredo: protocolo, host e porta. */
export function targetOf(url: string): string {
  try {
    const u = new URL(url);
    return u.port ? `${u.protocol}//${u.hostname}:${u.port}` : `${u.protocol}//${u.hostname}`;
  } catch {
    return "(invalid address)";
  }
}
