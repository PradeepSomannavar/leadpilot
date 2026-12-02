



import { divergencias, espelhar, listarSkills, orfasNoEspelho } from "./skills-embutidas/espelho";

const root = process.cwd();
const onlyCheck = process.argv.includes("--check");
const skills = listarSkills(root);

if (skills.length === 0) {
  console.error("nenhuma skill encontrada em .agents/skills — rodou na raiz do repositório?");
  process.exit(2);
}

let issues = 0;
for (const name of skills) {
  const before = divergencias(root, name);
  if (before.length === 0) {
    console.info(`= ${name}: espelho fiel`);
    continue;
  }
  if (onlyCheck) {
    issues += before.length;
    console.info(`≠ ${name}:\n   ${before.join("\n   ")}`);
    continue;
  }
  espelhar(root, name);
  console.info(`✎ ${name}: espelho regravado (${before.length} diferença(s))`);
}

const orphaned = orfasNoEspelho(root);
if (orphaned.length > 0) {
  issues += orphaned.length;
  console.info(
    `! rastreadas em .claude/skills sem fonte em .agents/skills: ${orphaned.join(", ")}\n` +
      `  (apague com git rm -r, ou crie a fonte — a fonte é .agents/skills)`,
  );
}

process.exit(issues > 0 ? 1 : 0);
