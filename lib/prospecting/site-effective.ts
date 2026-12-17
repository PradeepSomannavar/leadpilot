import {
  isMissingSite,
  measuredProblems,
  pureVerdict,
  type AuditItem,
  type SiteAudit,
  type SiteEnrichment,
} from "@/lib/prospecting/site-classify";

export interface DataWithSite {
  website: string | null;
  site?: SiteEnrichment | null;
}

export const ATTEMPT_LIMIT = 3;

export const MIN_INTERVAL_BETWEEN_ATTEMPTS_MIN = 30;

export function shouldRecheck(site: { provisorio: boolean; tentativas: number }): boolean {
  return site.provisorio && site.tentativas < ATTEMPT_LIMIT;
}

function checklistRead(checklist: SiteAudit | undefined, summary: string | null): SiteAudit {
  const read: SiteAudit = {
    tem: [...(checklist?.tem ?? [])],
    falta: [...(checklist?.falta ?? [])],
  };
  if (checklist?.inconclusivo) read.inconclusivo = true;
  if (read.tem.includes("whatsapp") && !read.tem.includes("tel")) read.tem.push("tel");
  if (summary && /^(?:Título|Title):\s*\S/m.test(summary) && !read.tem.includes("titulo")) {
    read.tem.push("titulo");
  }
  const hasLocal = new Set<string>(read.tem);
  read.falta = read.falta.filter((item: AuditItem) => !hasLocal.has(item));
  return read;
}

export function normalizeVerdict(stored: SiteEnrichment): SiteEnrichment {
  const checklist = checklistRead(stored.checklist, stored.conteudo_resumo);
  const measuredItems = measuredProblems(stored.problemas);
  const codeOfLock = measuredItems.find((p) => /^http-(401|403|406|429|451|503)$/.test(p));
  const withoutProofOfDrop =
    stored.classe === "fora-do-ar" && stored.http_status === null && !measuredItems.includes("dns-morto");
  const withoutDefect =
    stored.classe === "site-ruim" && measuredItems.length === 0 && stored.problemas.length > 0;

  let classLocal = stored.classe;
  let problems = measuredItems;
  if (codeOfLock || withoutProofOfDrop) {
    classLocal = "nao-medido";
    problems = [codeOfLock ? "medicao-bloqueada" : "medicao-instavel"];
  } else if (withoutDefect) {
    classLocal = "site-ok";
  }

  const changedChecklist =
    checklist.tem.length !== (stored.checklist?.tem.length ?? 0) ||
    checklist.falta.length !== (stored.checklist?.falta.length ?? 0) ||
    checklist.inconclusivo !== stored.checklist?.inconclusivo;
  const sameProblems =
    problems.length === stored.problemas.length &&
    problems.every((p, i) => p === stored.problemas[i]);
  if (classLocal === stored.classe && sameProblems && !changedChecklist) return stored;

  return { ...stored, classe: classLocal, problemas: problems, checklist };
}

export function effectiveSite(data: DataWithSite, nowIso: string): SiteEnrichment | null {
  if (data.site) return normalizeVerdict(data.site);
  if (isMissingSite(data.website)) return pureVerdict(null, nowIso);
  return null;
}

export function needsNetwork(data: DataWithSite, nowIsoLocal: string): boolean {
  const storedLocal = data.site;
  if (!storedLocal) return !isMissingSite(data.website);
  if (!shouldRecheck(storedLocal)) return false;
  const elapsed = Date.parse(nowIsoLocal) - Date.parse(storedLocal.verificado_em);
  return elapsed >= MIN_INTERVAL_BETWEEN_ATTEMPTS_MIN * 60_000;
}
