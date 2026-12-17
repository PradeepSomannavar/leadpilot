import { execFileSync, spawnSync } from "node:child_process";
import { z } from "zod";

import { MODULE_OF_LESSON_FILE, MODULE_OF_SEED_FILE } from "./lesson";

const Language = z.enum(["pt-BR", "es"]);
export type PlanLanguage = z.infer<typeof Language>;
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const id = z.string().regex(/^[a-z0-9-]+$/);
const Publication = z.object({
  versao: z.literal(1),
  commit_fonte: sha,
  site_commit: sha,
  idiomas: z.array(Language).min(1),
  publicado_em: z.iso.datetime({ offset: true }),
});
const MapModule = z.object({
  id,
  tela: z.string().regex(/^\/(app|admin)\//),
  licoes: z.array(z.object({ id, passos: z.array(z.object({ rota: z.string().optional() })) })).min(1),
});
const MapNiche = z.object({
  id,
  jornadas: z.array(z.object({ id, montagem: z.array(z.object({ modulo: id, licao: id })) })).min(1),
});
type MapModule = z.infer<typeof MapModule>;
type MapNiche = z.infer<typeof MapNiche>;
type Reason = { arquivo: string | null; motivo: string };

export type UpdatePlan = {
  versao: 1;
  base: string | null;
  head: string;
  origem_base: "publicacao_versionada" | "informada" | "ausente";
  modo: "completa" | "candidatos" | "sem-recaptura";
  idiomas: PlanLanguage[];
  idiomas_sem_publicacao: PlanLanguage[];
  arquivos_alterados: string[];
  arquivos_sem_impacto_visual_direto: string[];
  modulos_candidatos: Array<{ id: string; tela: string; licoes: string[]; razoes: Reason[] }>;
  jornadas_candidatas: Array<{ nicho: string; id: string; razoes: Reason[] }>;
  pendencias_nao_mapeadas: string[];
  revisao_ia_necessaria: boolean;
  razoes_rodada_completa: string[];
  limites: string[];
};

function git(repository: string, args: string[]): string {
  try {
    return execFileSync("git", args, { cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000, maxBuffer: 32 * 1024 * 1024 });
  } catch {
    throw new Error("não foi possível ler o repositório Git; confira o clone e os objetos locais");
  }
}

function commit(repository: string, ref: string, field: "base" | "head"): string {
  try {
    return sha.parse(git(repository, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).trim());
  } catch {
    throw new Error(`${field} inválido: informe um commit existente no clone`);
  }
}

function ancestor(repository: string, base: string, head: string): boolean {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", base, head], {
    cwd: repository, stdio: "pipe", timeout: 15_000,
  });
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error("não foi possível verificar a ancestralidade; confira o histórico local");
}

function readCommitJson(repository: string, head: string, file: string): unknown {
  try { return JSON.parse(git(repository, ["show", `${head}:${file}`])); } catch {
    throw new Error(`JSON versionado ausente ou inválido: ${file}`);
  }
}

function catalog(repository: string, head: string): { modulos: MapModule[]; nichos: MapNiche[] } {
  const files = git(repository, ["ls-tree", "-rz", "--name-only", head, "--", "course/lessons/", "course/demos/"])
    .split("\0").filter(Boolean).sort();
  const load = <T>(defaultValue: RegExp, schema: z.ZodType<T>): T[] => files.filter((a) => defaultValue.test(a)).map((a) => {
    const value = schema.safeParse(readCommitJson(repository, head, a));
    if (!value.success) throw new Error(`catálogo do curso inválido: ${a}`);
    return value.data;
  });
  const modules = load(/^course\/lessons\/[^/]+\.json$/, MapModule);
  const niches = load(/^course\/demos\/[^/]+\.json$/, MapNiche);
  if (!modules.length) throw new Error("head sem módulos versionados em course/lessons; planejamento recusado");
  if (new Set(modules.map((m) => m.id)).size !== modules.length || new Set(niches.map((n) => n.id)).size !== niches.length) {
    throw new Error("catálogo do curso com identificadores repetidos");
  }
  return { modulos: modules, nichos: niches };
}

const cleanRoute = (route: string) => route.split(/[?#]/)[0]!.replace(/\/$/, "");
const relatedRoutes = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

function withoutDirectVisualImpact(file: string): boolean {
  return /(^|\/)(tests|__tests__)\//.test(file)
    || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)
    || /^(docs|evidence|\.changes|\.github|\.agents|\.claude)\//.test(file)
    || /^(README|CHANGELOG|CLAUDE|AGENTS)\.md$/.test(file)
    || /^course\/(saida\/|publication\.json$|update\.ts$|plan-update\.ts$)/.test(file);
}

export function planUpdate(options: {
  repositorio: string;
  head?: string;
  base?: string;
  idiomas?: PlanLanguage[];
}): UpdatePlan {
  const { repositorio: repository } = options;
  const head = commit(repository, options.head ?? "HEAD", "head");
  const languages = [...new Set(z.array(Language).min(1).parse(options.idiomas ?? ["pt-BR", "es"]))].sort();
  const { modulos: modules, nichos: niches } = catalog(repository, head);
  let base: string | null = null;
  let origin: UpdatePlan["origem_base"] = "ausente";
  let published: PlanLanguage[] = [];
  const fullRun: string[] = [];
  let incompleteReceipt = false;
  const courseFiles = git(repository, ["ls-tree", "-z", "--name-only", head, "--", "course/publication.json"]);
  if (courseFiles) {
    let publication: z.infer<typeof Publication> | undefined;
    try {
      const result = Publication.safeParse(readCommitJson(repository, head, "course/publication.json"));
      if (result.success) publication = result.data;
      else incompleteReceipt = true;
    } catch { incompleteReceipt = true; }
    if (publication) {
      try {
        const publishedLocal = commit(repository, publication.commit_fonte, "base");
        if (ancestor(repository, publishedLocal, head)) {
          base = publishedLocal;
          published = publication.idiomas;
          origin = "publicacao_versionada";
        }
      } catch { /* Histórico raso não permite afirmar que a base está disponível. */ }
    }
  }
  if (options.base !== undefined) {
    base = commit(repository, options.base, "base");
    if (!ancestor(repository, base, head)) throw new Error("base não é ancestral de head; não use um intervalo de outra linha de histórico");
    origin = "informada";
  }
  if (!base) fullRun.push(incompleteReceipt
    ? "Recibo de publicação incompleto ou inválido: exige commit_fonte e site_commit com SHA completo, idiomas e data; rodada completa."
    : "Sem publicação anterior válida e ancestral comprovada no clone; primeira rodada completa.");
  const languagesWithoutPublication = languages.filter((i) => !published.includes(i));
  if (origin !== "informada" && base && languagesWithoutPublication.length) {
    fullRun.push(`Idiomas sem publicação comprovada: ${languagesWithoutPublication.join(", ")}; capturar rodada completa.`);
  }
  const changed = base
    ? [...new Set(git(repository, ["diff", "--name-only", "-z", "--no-renames", base, head, "--"]).split("\0").filter(Boolean))].sort()
    : [];
  const selected = new Map<string, { licoes: Set<string>; razoes: Reason[] }>();
  const journeys = new Map<string, { nicho: string; id: string; razoes: Reason[] }>();
  const pending = new Set<string>();
  const withoutImpact: string[] = [];
  const select = (m: MapModule, reason: Reason, lessons = m.licoes.map((l) => l.id)) => {
    const entry = selected.get(m.id) ?? { licoes: new Set<string>(), razoes: [] };
    for (const l of lessons) entry.licoes.add(l);
    if (!entry.razoes.some((r) => r.arquivo === reason.arquivo && r.motivo === reason.motivo)) entry.razoes.push(reason);
    selected.set(m.id, entry);
  };
  const selectJourney = (niche: string, journey: string, reason: Reason) => {
    const key = `${niche}/${journey}`;
    const entry = journeys.get(key) ?? { nicho: niche, id: journey, razoes: [] };
    if (!entry.razoes.some((r) => r.arquivo === reason.arquivo && r.motivo === reason.motivo)) entry.razoes.push(reason);
    journeys.set(key, entry);
  };
  const all = (reason: Reason) => {
    for (const m of modules) select(m, reason);
    for (const n of niches) for (const j of n.jornadas) selectJourney(n.id, j.id, reason);
  };
  for (const reasonLocal of fullRun) all({ arquivo: null, motivo: reasonLocal });

  for (const file of changed) {
    if (withoutDirectVisualImpact(file)) { withoutImpact.push(file); continue; }
    const courseModule = /^course\/(?:lessons\/([^/]+)\.json|seed\/([^/]+)\.ts)$/.exec(file);
    const moduleFile = courseModule?.[1] ?? courseModule?.[2];
    const mod = moduleFile && modules.find((m) => m.id === (MODULE_OF_SEED_FILE[moduleFile] ?? MODULE_OF_LESSON_FILE[moduleFile] ?? moduleFile));
    if (mod) {
      select(mod, { arquivo: file, motivo: "Lição ou semente do próprio módulo mudou; revisar todas as suas aulas." });
      continue;
    }
    const demo = /^course\/demos\/([^/]+)\.json$/.exec(file);
    const niche = demo && niches.find((n) => n.id === demo[1]);
    if (niche) {
      for (const j of niche.jornadas) selectJourney(niche.id, j.id, { arquivo: file, motivo: "O roteiro do nicho mudou; revisar as cenas." });
      continue;
    }
    if (/^app\/(app|admin)\//.test(file) && /\/(?:page|layout|loading|error|not-found|template)\.[jt]sx?$/.test(file)
      && !file.split("/").some((p) => p.startsWith("_"))) {
      const parts = file.slice(4).split("/").slice(0, -1).filter((p) => !/^\(.*\)$/.test(p));
      const route = `/${parts.join("/")}`;
      const related = modules.filter((m) => relatedRoutes(cleanRoute(m.tela), route)
        || m.licoes.some((l) => l.passos.some((p) => p.rota && relatedRoutes(cleanRoute(p.rota), route))));
      if (related.length) {
        for (const m of related) select(m, { arquivo: file, motivo: `Arquivo sob ${route}; relação por rota inferida, sujeita à revisão da IA.` });
        continue;
      }
    }
    pending.add(file);
    all({ arquivo: file, motivo: "Mudança compartilhada ou sem mapa específico; revisão global e recaptura candidata de todos os módulos e jornadas." });
  }
  for (const n of niches) for (const j of n.jornadas) {
    const references = j.montagem.filter((r) => selected.get(r.modulo)?.licoes.has(r.licao));
    for (const ref of references) selectJourney(n.id, j.id, {
      arquivo: null, motivo: `A jornada usa a aula candidata ${ref.modulo}/${ref.licao}; relação declarada no roteiro.`,
    });
  }
  const candidates = modules.filter((m) => selected.has(m.id)).map((m) => ({
    id: m.id, tela: m.tela, licoes: [...selected.get(m.id)!.licoes].sort(), razoes: selected.get(m.id)!.razoes,
  })).sort((a, b) => a.id.localeCompare(b.id));
  const candidateJourneys = [...journeys.values()].sort((a, b) => `${a.nicho}/${a.id}`.localeCompare(`${b.nicho}/${b.id}`));
  return {
    versao: 1, base, head, origem_base: origin,
    modo: fullRun.length ? "completa" : candidates.length || candidateJourneys.length ? "candidatos" : "sem-recaptura",
    idiomas: languages, idiomas_sem_publicacao: languagesWithoutPublication,
    arquivos_alterados: changed, arquivos_sem_impacto_visual_direto: withoutImpact,
    modulos_candidatos: candidates, jornadas_candidatas: candidateJourneys,
    pendencias_nao_mapeadas: [...pending].sort(),
    revisao_ia_necessaria: origin === "informada" || Boolean(fullRun.length || candidates.length || candidateJourneys.length),
    razoes_rodada_completa: fullRun,
    limites: [
      "Compara apenas commits; alterações locais não entram no intervalo.",
      "Candidatos são uma triagem conservadora, não cobertura exata nem autorização de publicação.",
      "A IA deve ler o diff, conferir a interface real em cada idioma e justificar qualquer redução do recorte.",
      "Sem base, arquivos_alterados fica vazio porque não existe intervalo comprovado; todos os módulos e jornadas são candidatos.",
    ],
  };
}
