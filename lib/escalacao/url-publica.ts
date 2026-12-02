


const SCHEMES = new Set(["http:", "https:"]);


const PLACEHOLDER = "placeholder.invalid";


function hostPrivate(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "127.0.0.1" || h.startsWith("127.") || h === "::1" || h === "[::1]") return true;
  if (h === "0.0.0.0") return true;
  // Faixas privadas de IPv4 (RFC 1918) e link-local.
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return true;


  if (!h.includes(".")) return true;
  return false;
}


export function urlPublicaUsavel(raw: string | null | undefined): boolean {
  if (typeof raw !== "string" || raw.trim() === "") return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (!SCHEMES.has(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  if (host === PLACEHOLDER || host.endsWith(`.${PLACEHOLDER}`)) return false;
  return !hostPrivate(host);
}


export function linkDoCaso(base: string, caseId: string): string {
  return `${base.replace(/\/+$/, "")}/app/ai/cases?caso=${caseId}`;
}


export function linkDoNegocio(base: string, leadId: string): string {
  return `${base.replace(/\/+$/, "")}/app/leads/${leadId}`;
}
