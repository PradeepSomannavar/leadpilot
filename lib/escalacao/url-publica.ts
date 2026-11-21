/** ESTA INSTALAÇÃO TEM UM ENDEREÇO QUE ABRE NO CELULAR DE OUTRA PESSOA? */

/** Esquemas por onde um link de WhatsApp abre. */
const ESQUEMAS = new Set(["http:", "https:"]);

/** O host do placeholder do build. TLD reservado — nunca resolve. */
const PLACEHOLDER = "placeholder.invalid";

/** `true` quando o host só existe dentro desta máquina ou desta rede. */
function hostPrivado(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "127.0.0.1" || h.startsWith("127.") || h === "::1" || h === "[::1]") return true;
  if (h === "0.0.0.0") return true;
  // Faixas privadas de IPv4 (RFC 1918) e link-local.
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return true;
  // Nome de serviço do compose (`app`, `worker`): host SEM ponto nenhum. Um
  // domínio público sempre tem pelo menos um.
  if (!h.includes(".")) return true;
  return false;
}

/** `true` quando dá para pôr este endereço dentro de uma mensagem. */
export function urlPublicaUsavel(bruto: string | null | undefined): boolean {
  if (typeof bruto !== "string" || bruto.trim() === "") return false;
  let url: URL;
  try {
    url = new URL(bruto.trim());
  } catch {
    return false;
  }
  if (!ESQUEMAS.has(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  if (host === PLACEHOLDER || host.endsWith(`.${PLACEHOLDER}`)) return false;
  return !hostPrivado(host);
}

/** O endereço do caso. Uma função, e não um template no chamador: */
export function linkDoCaso(base: string, caseId: string): string {
  return `${base.replace(/\/+$/, "")}/app/ai/cases?caso=${caseId}`;
}

/**
 * O endereço do negócio para quem está FORA do navegador (#2642). Aponta para
 * `/app/leads/<id>`, a URL estável do lead:
 */
export function linkDoNegocio(base: string, leadId: string): string {
  return `${base.replace(/\/+$/, "")}/app/leads/${leadId}`;
}
