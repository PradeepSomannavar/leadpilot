// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planUpdate } from "./update";
import { LESSON_FILE_OF_MODULE } from "./lesson";

const temporary: string[] = [];
const root = process.cwd();
const environment: NodeJS.ProcessEnv = { PATH: process.env.PATH, NODE_ENV: "test" };

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "curso-plano-"));
  temporary.push(directory);
  const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
    cwd: directory, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: environment,
  }).trim();
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    writeFileSync(path.join(directory, file), content);
  };
  const save = () => {
    git("add", "--", ".");
    git("-c", "user.name=Fixture do curso", "-c", "user.email=curso@example.invalid", "commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  for (const mod of ["agenda", "inbox"]) write(`course/lessons/${LESSON_FILE_OF_MODULE[mod] ?? mod}.json`, JSON.stringify({
    id: mod, tela: `/app/${mod}`, licoes: ["conhecendo", "operando"].map((id) => ({ id, passos: [{ rota: `/app/${mod}` }] })),
  }));
  write("course/demos/clinics.json", JSON.stringify({
    id: "clinicas", jornadas: [
      { id: "consulta", montagem: [{ modulo: "agenda", licao: "operando" }] },
      { id: "duvida", montagem: [{ modulo: "inbox", licao: "conhecendo" }] },
    ],
  }));
  write("app/app/agenda/page.tsx", "export default function Agenda() { return null; }\n");
  const source = save();
  const publish = (sourceCommit = source, languages = ["pt-BR", "es"]) => {
    write("course/publicacao.json", JSON.stringify({ versao: 1, commit_fonte: sourceCommit, site_commit: "c".repeat(40), idiomas: languages, publicado_em: "2026-10-27T12:00:00Z" }));
    return save();
  };
  const plan = (options: Partial<Parameters<typeof planUpdate>[0]> = {}) => planUpdate({ repositorio: directory, ...options });
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "course/planejar-atualizacao.ts"), ...args], {
    cwd: directory, encoding: "utf8", timeout: 20_000, env: environment,
  });
  return { pasta: directory, git, escrever: write, salvar: save, fonte: source, publicar: publish, planejar: plan, cli };
}

afterEach(() => { for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe("course planning against real Git objects", () => {
  it("selects everything without proven publication, without inventing a range", () => {
    const f = fixture();
    const planLocal = f.planejar();
    expect(planLocal).toMatchObject({ base: null, head: f.fonte, origem_base: "ausente", modo: "completa", revisao_ia_necessaria: true, arquivos_alterados: [] });
    expect(planLocal.modulos_candidatos.map((m) => m.id)).toEqual(["agenda", "inbox"]);
    expect(planLocal.jornadas_candidatas).toHaveLength(2);
    expect(planLocal.razoes_rodada_completa).not.toHaveLength(0);
  });

  it("does not request recapture when nothing changed since the published source", () => {
    const f = fixture();
    const head = f.publicar();
    const planLocal = f.planejar();
    expect(planLocal).toMatchObject({ base: f.fonte, head, origem_base: "publicacao_versionada", modo: "sem-recaptura", revisao_ia_necessaria: false });
    expect(planLocal.arquivos_alterados).toEqual(["course/publicacao.json"]);
    expect(planLocal.modulos_candidatos).toEqual([]);
    expect(planLocal.jornadas_candidatas).toEqual([]);
  });

  it("does not use an uncommitted publication record from the working tree", () => {
    const f = fixture();
    f.escrever("course/publicacao.json", JSON.stringify({ versao: 1, commit_fonte: f.fonte, site_commit: "c".repeat(40), idiomas: ["pt-BR", "es"], publicado_em: "2026-10-27T12:00:00Z" }));
    expect(f.planejar()).toMatchObject({ origem_base: "ausente", modo: "completa" });
  });

  it("a screen selects its lessons and only the journeys referencing them", () => {
    const f = fixture();
    f.publicar();
    f.escrever("app/app/agenda/page.tsx", "export default function Agenda() { return 'Agenda atual'; }\n");
    const head = f.salvar();
    const planLocal = f.planejar();
    expect(planLocal.head).toBe(head);
    expect(planLocal.modo).toBe("candidatos");
    expect(planLocal.modulos_candidatos).toMatchObject([{ id: "agenda", licoes: ["conhecendo", "operando"] }]);
    expect(planLocal.modulos_candidatos[0]!.razoes[0]!.motivo).toContain("inferida");
    expect(planLocal.jornadas_candidatas.map((j) => j.id)).toEqual(["consulta"]);
    expect(planLocal.pendencias_nao_mapeadas).toEqual([]);
  });

  it.each(["components/ui/button.tsx", "lib/navigation/catalogo.ts", "app/api/v1/agenda/route.ts", "app/layout.tsx", "supabase/baseline.sql"])("%s does not silence any module", (file) => {
    const f = fixture();
    f.publicar(); f.escrever(file, "mudança compartilhada\n"); f.salvar();
    const planLocal = f.planejar();
    expect(planLocal.modulos_candidatos.map((m) => m.id)).toEqual(["agenda", "inbox"]);
    expect(planLocal.jornadas_candidatas).toHaveLength(2);
    expect(planLocal.pendencias_nao_mapeadas).toContain(file);
    expect(planLocal.revisao_ia_necessaria).toBe(true);
  });

  it("an area layout reaches all its modules without claiming exact dependencies", () => {
    const f = fixture();
    f.publicar(); f.escrever("app/app/layout.tsx", "export default () => null;\n"); f.salvar();
    expect(f.planejar().modulos_candidatos.map((m) => m.id)).toEqual(["agenda", "inbox"]);
  });

  it("a component under one route remains global when another screen imports it", () => {
    const f = fixture();
    f.escrever("app/app/agenda/_components/ListaDeTarefas.tsx", "export const ListaDeTarefas = () => null;\n");
    f.escrever("app/app/inbox/page.tsx", "import { ListaDeTarefas } from '../agenda/_components/ListaDeTarefas'; export default ListaDeTarefas;\n");
    const published = f.salvar(); f.publicar(published);
    f.escrever("app/app/agenda/_components/ListaDeTarefas.tsx", "export const ListaDeTarefas = () => 'Componente alterado';\n"); f.salvar();
    const planLocal = f.planejar();
    expect(planLocal.modulos_candidatos.map((m) => m.id)).toEqual(["agenda", "inbox"]);
    expect(planLocal.pendencias_nao_mapeadas).toContain("app/app/agenda/_components/ListaDeTarefas.tsx");
    expect(planLocal.revisao_ia_necessaria).toBe(true);
  });

  it("renaming a screen retains both removed and new paths in triage", () => {
    const f = fixture();
    f.publicar(); f.git("mv", "app/app/agenda/page.tsx", "app/app/agenda/novo.tsx"); f.salvar();
    expect(f.planejar().arquivos_alterados).toEqual(["app/app/agenda/novo.tsx", "app/app/agenda/page.tsx", "course/publicacao.json"]);
    expect(f.planejar().modulos_candidatos.map((m) => m.id)).toEqual(["agenda", "inbox"]);
  });

  it("an unpublished language requires a full run", () => {
    const f = fixture();
    f.publicar(f.fonte, ["pt-BR"]);
    expect(f.planejar()).toMatchObject({ modo: "completa", idiomas_sem_publicacao: ["es"] });
    expect(f.planejar({ idiomas: ["pt-BR"] })).toMatchObject({ modo: "sem-recaptura", idiomas_sem_publicacao: [] });
  });

  it.each(["inexistente", "--help", "HEAD; touch NAO_EXECUTAR"])("rejects invalid base/head: %s", (ref) => {
    const f = fixture();
    expect(() => f.planejar({ base: ref })).toThrow("base inválido");
    expect(() => f.planejar({ head: ref })).toThrow("head inválido");
    expect(existsSync(path.join(f.pasta, "NAO_EXECUTAR"))).toBe(false);
  });

  it("rejects an explicit base from another history branch", () => {
    const f = fixture();
    f.publicar(); const primary = f.git("rev-parse", "HEAD");
    f.git("checkout", "-q", "--detach", f.fonte);
    f.escrever("lateral.md", "outra linha\n"); const side = f.salvar();
    f.git("checkout", "-q", "--detach", primary);
    expect(() => f.planejar({ base: side })).toThrow("base não é ancestral");
  });

  it("an invalid record or unavailable published commit requires a full run", () => {
    const f = fixture();
    f.publicar("a".repeat(40));
    expect(f.planejar()).toMatchObject({ modo: "completa", base: null });
    f.escrever("course/publicacao.json", "{registro legado"); f.salvar();
    expect(f.planejar()).toMatchObject({ modo: "completa", base: null });
  });

  it.each([undefined, "curto"])("a receipt without a site SHA link requires a full run: %s", (siteCommit) => {
    const f = fixture();
    f.escrever("course/publicacao.json", JSON.stringify({ versao: 1, commit_fonte: f.fonte, idiomas: ["pt-BR", "es"], publicado_em: "2026-10-27T12:00:00Z", site_commit: siteCommit })); f.salvar();
    const planLocal = f.planejar();
    expect(planLocal).toMatchObject({ base: null, origem_base: "ausente", modo: "completa", revisao_ia_necessaria: true });
    expect(planLocal.razoes_rodada_completa.join(" ")).toContain("site_commit");
    expect(planLocal.modulos_candidatos).toHaveLength(2);
  });

  it("an explicit base is not proven publication, even without changes", () => {
    const f = fixture();
    const planLocal = f.planejar({ base: f.fonte });
    expect(planLocal).toMatchObject({ base: f.fonte, head: f.fonte, origem_base: "informada", modo: "sem-recaptura", revisao_ia_necessaria: true });
    expect(planLocal.modulos_candidatos).toEqual([]);
  });

  it("the JSON is deterministic and contains no file content or secrets", () => {
    const f = fixture();
    f.publicar(); f.escrever("lib/compartilhado.ts", 'const segredo = "SEGREDO_INERTE_DA_FIXTURE";\n'); f.salvar();
    const json = JSON.stringify(f.planejar());
    expect(json).toBe(JSON.stringify(f.planejar()));
    expect(json).not.toContain("SEGREDO_INERTE_DA_FIXTURE");
    expect(json).not.toContain("const segredo");
  });

  it("the real CLI provides help and writes a plan identical to public output", () => {
    const f = fixture();
    f.publicar();
    const help = f.cli("--help");
    expect(help.status).toBe(0); expect(help.stdout).toContain("--base <ref>");
    const result = f.cli("--idioma", "pt-BR", "--saida", "curso/saida/plano.json");
    expect(result.status).toBe(0); expect(result.stderr).toBe("");
    expect(readFileSync(path.join(f.pasta, "curso/saida/plano.json"), "utf8")).toBe(result.stdout);
    expect(JSON.parse(result.stdout)).toMatchObject({ modo: "sem-recaptura", idiomas: ["pt-BR"], base: f.fonte });
  });

  it("the real CLI fails loudly without publishing JSON or files for an invalid base", () => {
    const f = fixture();
    const result = f.cli("--base", "inexistente", "--saida", "curso/saida/plano.json");
    expect(result.status).toBe(1); expect(result.stdout).toBe("");
    expect(result.stderr).toContain("base inválido");
    expect(existsSync(path.join(f.pasta, "curso/saida/plano.json"))).toBe(false);
  });
});
