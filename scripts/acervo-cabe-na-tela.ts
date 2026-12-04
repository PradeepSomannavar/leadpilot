
import fs from "node:fs";
import path from "node:path";

import { candidataDoAcervo, medir, vereditoDoAcervo } from "../lib/release/cabe-na-tela";
import { type Fragmento, parseFragmento } from "../lib/release/fragmento";

const ROOT = path.resolve(__dirname, "..");
const DIR_FRAGMENTS = path.join(ROOT, ".changes");





function readFragments(): { lidos: Fragmento[]; pulados: string[] } {
  if (!fs.existsSync(DIR_FRAGMENTS)) return { lidos: [], pulados: [] };
  const read: Fragmento[] = [];
  const skipped: string[] = [];
  for (const file of fs.readdirSync(DIR_FRAGMENTS).filter((f) => f.endsWith(".md")).sort()) {
    try {
      read.push(parseFragmento(file, fs.readFileSync(path.join(DIR_FRAGMENTS, file), "utf8")));
    } catch {
      skipped.push(file);
    }
  }
  return { lidos: read, pulados: skipped };
}

function main(): number {
  const raw = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
  const agentSh = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit", "agent.sh"), "utf8");

  const { lidos: readLocal, pulados: skippedLocal } = readFragments();
  if (skippedLocal.length > 0) {
    process.stdout.write(
      `::warning title=Fragmento ilegível ficou FORA da conta::${skippedLocal.join(", ")} — o acervo medido está subestimado.\n`,
    );
  }

  const candidate = candidataDoAcervo(raw, readLocal);
  if (candidate === null) {


    process.stdout.write("`.changes/` está vazio — nenhuma seção nova a medir (release recém-cortada).\n");
    return 0;
  }

  const m = medir(candidate, agentSh);
  const verdict = vereditoDoAcervo(m);
  const summary =
    `${readLocal.length} fragmento(s); a seção termina no byte ${m.fim} de ${m.teto} ` +
    `(folga ${m.folga} B, seção ${m.tamanhoDaSecao} B)`;

  if (verdict.reprova) {
    if (!m.cabe) {
      process.stdout.write(
        `::error title=O acervo de .changes/ não cabe mais na tela da VPS::${summary}. ` +
          `O dono da VPS receberia o CHANGELOG cortado no meio.\n`,
      );
    }
    if (m.completa === false) {
      process.stdout.write(
        `::error title=O histórico não alcança a versão instalada::${summary}. ` +
          `A tela do operador troca o histórico por "este histórico pode não alcançar a sua versão".\n`,
      );
    }
    if (m.avisoSobrevive === false) {
      process.stdout.write(
        `::error title=O aviso de ação manual fica fora do corte::${summary}. ` +
          `O bloco "⚠️ Requer atenção" não apareceria para quem vai atualizar.\n`,
      );
    }
    process.stdout.write(
      "\nConserto: CORTAR RELEASE — `pnpm release:cortar`, que consome os fragmentos e esvazia `.changes/`.\n" +
        "Isto é dívida da casa, não de um PR: nenhum autor pode pagá-la enxugando fragmento de terceiro.\n" +
        "NÃO suba o `head -c` do agent.sh: quem corta é o script JÁ instalado na VPS do cliente — subir o\n" +
        "número aqui troca um vermelho honesto por um cliente sem aviso.\n",
    );
    return 1;
  }

  if (verdict.avisa) {
    process.stdout.write(
      `::warning title=O acervo de .changes/ passou da metade do que cabe::${summary}. ` +
        `Outro ciclo do tamanho deste NÃO cabe — corte release (\`pnpm release:cortar\`) antes que a main fique vermelha.\n`,
    );
    return 0;
  }

  process.stdout.write(`OK — ${summary}.\n`);
  return 0;
}

if (require.main === module) {
  try {
    process.exit(main());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
