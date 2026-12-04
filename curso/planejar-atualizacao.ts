import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { planejarAtualizacao, type IdiomaDoPlano } from "./atualizacao";

const HELP = `Planeja a manutenção do curso entre commits, sem abrir o app ou segredos.

Uso: pnpm exec tsx curso/planejar-atualizacao.ts [opções]
  --head <ref>           Commit a ensinar (padrão: HEAD).
  --base <ref>           Base informada; exige revisão IA e não comprova publicação.
  --idioma <pt-BR|es>    Pode repetir; o padrão inclui os dois idiomas.
  --saida <arquivo>     Grava o mesmo JSON público exibido na saída padrão.
  --help                Mostra esta ajuda.

Sem --base, lê curso/publicacao.json versionado no head. Sem registro válido
e ancestral, seleciona rodada completa. Alterações locais não entram no diff.
`;

try {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    process.stdout.write(HELP);
  } else {
    let head: string | undefined;
    let base: string | undefined;
    let output: string | undefined;
    const languages: IdiomaDoPlano[] = [];
    for (let i = 0; i < args.length; i++) {
      const key = args[i];
      if (!["--head", "--base", "--idioma", "--saida"].includes(key!)) throw new Error("opção desconhecida; use --help");
      const value = args[++i];
      if (!value || value.startsWith("--")) throw new Error("opção sem valor; use --help");
      if (key === "--head") head = value;
      if (key === "--base") base = value;
      if (key === "--saida") output = value;
      if (key === "--idioma") {
        if (value !== "pt-BR" && value !== "es") throw new Error("idioma inválido; use pt-BR ou es");
        languages.push(value);
      }
    }
    const plan = planejarAtualizacao({ repositorio: process.cwd(), head, base, idiomas: languages.length ? languages : undefined });
    const json = `${JSON.stringify(plan, null, 2)}\n`;
    if (output) {
      mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
      writeFileSync(output, json);
    }
    process.stdout.write(json);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "falha ao planejar a atualização"}\n`);
  process.exitCode = 1;
}
