import {
  ehSemSite,
  problemasMedidos,
  vereditoPuro,
  type ItemDoRaioX,
  type RaioXDoSite,
  type SiteEnrichment,
} from "@/lib/prospecting/site-classify";

export interface DadosComSite {
  website: string | null;
  site?: SiteEnrichment | null;
}

export const LIMITE_TENTATIVAS = 3;

export const INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN = 30;

export function deveReverificar(site: { provisorio: boolean; tentativas: number }): boolean {
  return site.provisorio && site.tentativas < LIMITE_TENTATIVAS;
}

function checklistRead(checklist: RaioXDoSite | undefined, summary: string | null): RaioXDoSite {
  const read: RaioXDoSite = {
    tem: [...(checklist?.tem ?? [])],
    falta: [...(checklist?.falta ?? [])],
  };
  if (checklist?.inconclusivo) read.inconclusivo = true;
  if (read.tem.includes("whatsapp") && !read.tem.includes("tel")) read.tem.push("tel");
  if (summary && /^Título:\s*\S/m.test(summary) && !read.tem.includes("titulo")) read.tem.push("titulo");
  const hasLocal = new Set<string>(read.tem);
  read.falta = read.falta.filter((item: ItemDoRaioX) => !hasLocal.has(item));
  return read;
}

export function normalizarVeredito(stored: SiteEnrichment): SiteEnrichment {
  const checklist = checklistRead(stored.checklist, stored.conteudo_resumo);
  const measuredItems = problemasMedidos(stored.problemas);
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

export function siteEfetivo(data: DadosComSite, nowIso: string): SiteEnrichment | null {
  if (data.site) return normalizarVeredito(data.site);
  if (ehSemSite(data.website)) return vereditoPuro(null, nowIso);
  return null;
}

export function precisaDeRede(data: DadosComSite, nowIsoLocal: string): boolean {
  const storedLocal = data.site;
  if (!storedLocal) return !ehSemSite(data.website);
  if (!deveReverificar(storedLocal)) return false;
  const elapsed = Date.parse(nowIsoLocal) - Date.parse(storedLocal.verificado_em);
  return elapsed >= INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN * 60_000;
}
