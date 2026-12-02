import type { DominioOficialDaContaResend } from "./resend-da-organizacao";

export type TipoDeRegistro = "spf" | "dkim" | "mx" | "dmarc";
export type TipoDns = "TXT" | "MX" | "CNAME";
export type EstadoDoRegistro = "ok" | "atencao" | "ausente" | "conflitante" | "indisponivel";
export interface RegistroEsperado {
  readonly tipo: TipoDeRegistro;
  readonly nome: string;
  readonly tipoDns: TipoDns;
  readonly valor: string;
  readonly estadoNaResend: string | null;
  readonly consultavel: boolean;
}
export interface ConsultaDns {
  readonly registro: RegistroEsperado;
  readonly valores: readonly string[];
  readonly indisponivel: boolean;
}
export interface RegistroDoDominio {
  readonly tipo: TipoDeRegistro;
  readonly nome: string;
  readonly tipoDns: TipoDns;
  readonly encontrado: string | null;
  readonly esperado: string;
  readonly estado: EstadoDoRegistro;
  readonly estadoNaResend: string | null;
  readonly problema: string | null;
}
export interface RespostasDns {
  readonly consultas: readonly ConsultaDns[];
  readonly dmarcTxt: readonly (readonly string[])[];
  readonly dmarcIndisponivel: boolean;
}
export interface DiagnosticoDoDominioDeEnvio {
  readonly dominio: string;
  readonly registros: readonly RegistroDoDominio[];
  readonly bloqueios: readonly { readonly nome: string; readonly mensagem: string }[];
  readonly avisos: readonly string[];
  readonly estadoNaResend: DominioOficialDaContaResend["status"];
  readonly envioHabilitado: boolean;
  readonly conferidoEm: string;
}
export interface PoliticaDmarc {
  readonly politica: "none" | "quarantine" | "reject" | null;
  readonly pct: number | null;
  readonly temRelatorio: boolean;
  readonly alinhamentoEstrito: boolean;
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export function dominioDeEndereco(entry: string | null | undefined): string | null {
  const raw = (entry ?? "").trim().toLowerCase();
  if (!raw) return null;
  const parts = raw.split("@");
  if (parts.length > 2 || (parts.length === 2 && !parts[0])) return null;
  const domain = (parts.at(-1) ?? "").replace(/\.$/, "");
  const labels = domain.split(".");
  const tld = labels.at(-1) ?? "";
  if (domain.length > 253 || labels.length < 2 || !labels.every((r) => LABEL.test(r)))
    return null;
  if (tld.length < 2 || /^\d+$/.test(tld)) return null;
  return domain;
}

export function textosDosRegistros(
  queries: readonly (readonly string[])[] | undefined,
): string[] {
  if (!Array.isArray(queries)) return [];
  return queries
    .map((partsLocal) =>
      Array.isArray(partsLocal)
        ? partsLocal
            .filter((p) => typeof p === "string")
            .join("")
            .trim()
        : "",
    )
    .filter(Boolean);
}

export const nomeDoDmarc = (domainLocal: string): string => `_dmarc.${domainLocal}`;

function nameComplete(nameLocal: string, domainLocal2: string): string | null {
  const n = nameLocal.trim().toLowerCase().replace(/\.$/, "");
  const complete =
    n === "@" || n === ""
      ? domainLocal2
      : n === domainLocal2 || n.endsWith(`.${domainLocal2}`)
        ? n
        : `${n}.${domainLocal2}`;
  const labelDns = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
  return complete.length <= 253 && complete.split(".").every((r) => labelDns.test(r))
    ? complete
    : null;
}

export function registrosOficiaisDeEnvio(account: DominioOficialDaContaResend): RegistroEsperado[] {
  const domainLocal3 = dominioDeEndereco(account.name);
  if (!domainLocal3) return [];
  return account.records.flatMap((r) => {
    if ((r.record !== "SPF" && r.record !== "DKIM") || !["TXT", "MX", "CNAME"].includes(r.type))
      return [];
    const nameLocal2 = nameComplete(r.name, domainLocal3);
    return [
      {
        tipo:
          r.record === "DKIM"
            ? ("dkim" as const)
            : r.type === "MX"
              ? ("mx" as const)
              : ("spf" as const),
        nome: nameLocal2 ?? r.name,
        tipoDns: r.type as TipoDns,
        valor: r.type === "MX" ? `${r.priority ?? ""} ${r.value}`.trim() : r.value,
        estadoNaResend: r.status,
        consultavel: nameLocal2 !== null && (r.type !== "MX" || Number.isInteger(r.priority)),
      },
    ];
  });
}

export function lerPoliticaDmarc(recordLocal: string): PoliticaDmarc {
  const tags = new Map<string, string>();
  for (const part of recordLocal.split(";")) {
    const cutoff = part.indexOf("=");
    if (cutoff <= 0) continue;
    const key = part.slice(0, cutoff).trim().toLowerCase();
    const valueLocal = part
      .slice(cutoff + 1)
      .trim()
      .toLowerCase();
    if (key && !tags.has(key)) tags.set(key, valueLocal);
  }
  const p = tags.get("p");
  const pct = tags.get("pct");
  const number = pct && /^\d{1,3}$/.test(pct) ? Number(pct) : null;
  return {
    politica: p === "none" || p === "quarantine" || p === "reject" ? p : null,
    pct: number !== null && number >= 0 && number <= 100 ? number : null,
    temRelatorio: (tags.get("rua") ?? "").length > 0,
    alinhamentoEstrito: tags.get("adkim") === "s" || tags.get("aspf") === "s",
  };
}

function normalize(valueLocal2: string, typeLocal: TipoDns): string {
  const v = valueLocal2
    .trim()
    .replace(/^"(.*)"$/s, "$1")
    .replace(/\s+/g, " ");
  return typeLocal === "TXT" ? v : v.toLowerCase().replace(/\.$/, "");
}

function checkRecord(query: ConsultaDns): RegistroDoDominio {
  const r = query.registro;
  const base = {
    tipo: r.tipo,
    nome: r.nome,
    tipoDns: r.tipoDns,
    esperado: r.valor,
    estadoNaResend: r.estadoNaResend,
    encontrado: query.valores.join(" | ") || null,
  };
  if (query.indisponivel || !r.consultavel)
    return {
      ...base,
      estado: "indisponivel",
      problema: "We couldn't look up this record. Try again before changing DNS.",
    };
  if (query.valores.length === 0)
    return { ...base, estado: "ausente", problema: "No record found at this name." };
  const values = query.valores.map((v) => normalize(v, r.tipoDns));
  const nullMx = r.tipoDns === "MX" && query.valores.some((v) => /^\s*0\s+\.\s*$/.test(v));
  const spfs =
    r.tipo === "spf" && r.tipoDns === "TXT"
      ? values.filter((v) => /^v=spf1(?:\s|$)/i.test(v))
      : [];
  const equal = values.includes(normalize(r.valor, r.tipoDns)) && !nullMx && spfs.length <= 1;
  return equal
    ? { ...base, estado: "ok", problema: null }
    : {
        ...base,
        estado: "conflitante",
        problema:
          "The published value differs from what Resend reports. Check the dashboard before changing it.",
      };
}

function recordDmarc(domainLocal4: string, responses: RespostasDns): RegistroDoDominio {
  const nameLocal3 = nomeDoDmarc(domainLocal4);
  const recordsLocal = textosDosRegistros(responses.dmarcTxt).filter((v) =>
    /^v=dmarc1(?:\s|;|$)/i.test(v),
  );
  const base = {
    tipo: "dmarc" as const,
    nome: nameLocal3,
    tipoDns: "TXT" as const,
    esperado: "DMARC policy set by whoever manages the domain",
    estadoNaResend: null,
    encontrado: recordsLocal.join(" | ") || null,
  };
  if (responses.dmarcIndisponivel)
    return {
      ...base,
      estado: "indisponivel",
      problema: "We couldn't look up this record. Try again before changing DNS.",
    };
  if (recordsLocal.length === 0)
    return {
      ...base,
      estado: "ausente",
      problema:
        "No DMARC found at this name. Also check the main domain's policy.",
    };
  if (recordsLocal.length > 1)
    return { ...base, estado: "conflitante", problema: "There's more than one DMARC record at this name." };
  const policy = lerPoliticaDmarc(recordsLocal[0] ?? "");
  if (!policy.politica)
    return {
      ...base,
      estado: "conflitante",
      problema: "The DMARC record doesn't have a valid p=none, p=quarantine or p=reject.",
    };
  if (policy.pct !== null && policy.pct < 100)
    return {
      ...base,
      estado: "atencao",
      problema: "The queried DMARC declares pct below 100. Check the published value.",
    };
  return policy.politica === "none"
    ? {
        ...base,
        estado: "atencao",
        problema: "The published DMARC uses p=none: it monitors, without asking for messages to be rejected.",
      }
    : { ...base, estado: "ok", problema: null };
}

export function diagnosticarDominioDeEnvio(
  accountLocal: DominioOficialDaContaResend,
  responsesLocal: RespostasDns,
  checkedIn: string,
): DiagnosticoDoDominioDeEnvio | null {
  const domainLocal5 = dominioDeEndereco(accountLocal.name);
  if (!domainLocal5) return null;
  const recordsLocal2 = [
    ...responsesLocal.consultas.map(checkRecord),
    recordDmarc(domainLocal5, responsesLocal),
  ];
  const notices = recordsLocal2.filter((r) => r.estado === "atencao").map((r) => r.problema ?? "");
  const dmarc = recordsLocal2.at(-1);
  if (dmarc?.encontrado && !dmarc.encontrado.includes(" | ")) {
    const policyLocal = lerPoliticaDmarc(dmarc.encontrado);
    if (!policyLocal.temRelatorio) notices.push("The queried DMARC doesn't provide rua= for reports.");
    if (policyLocal.alinhamentoEstrito)
      notices.push("The queried DMARC declares strict alignment (adkim=s or aspf=s).");
  }
  if (responsesLocal.consultas.length === 0)
    notices.push(
      "Resend didn't report sending records for this domain. Check the account dashboard.",
    );
  return {
    dominio: domainLocal5,
    registros: recordsLocal2,
    bloqueios: recordsLocal2
      .filter((r) => ["ausente", "conflitante", "indisponivel"].includes(r.estado))
      .map((r) => ({ nome: r.nome, mensagem: r.problema ?? "" })),
    avisos: notices,
    estadoNaResend: accountLocal.status,
    envioHabilitado: accountLocal.capabilities.sending === "enabled",
    conferidoEm: checkedIn,
  };
}
