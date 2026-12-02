



import { execFileSync } from "node:child_process";

export const MARCADOR = "<!-- vigia:colisao-de-migration -->";
export const ROTULO = "colisao-de-migration";


export function identidade(path: string): { nnnn: string; ts: string; nome: string } | null {
  const name = path.split("/").pop() ?? "";
  const m = name.match(/^(\d{14})_(\d{4})_.+\.sql$/);
  return m ? { ts: m[1]!, nnnn: m[2]!, nome: name } : null;
}

export type Colisao = { nnnn?: string; ts?: string; meu: string; tomadoPor: string };





export function colisoes(ofPr: string[], inBase: string[]): Colisao[] {
  const mine = ofPr.map(identidade).filter((x): x is NonNullable<typeof x> => x !== null);
  const theirs = inBase.map(identidade).filter((x): x is NonNullable<typeof x> => x !== null);
  const findings: Colisao[] = [];
  for (const mineLocal of mine) {
    for (const other of theirs) {
      if (other.nome === mineLocal.nome) continue;
      if (other.nnnn === mineLocal.nnnn) findings.push({ nnnn: mineLocal.nnnn, meu: mineLocal.nome, tomadoPor: other.nome });
      else if (other.ts === mineLocal.ts) findings.push({ ts: mineLocal.ts, meu: mineLocal.nome, tomadoPor: other.nome });
    }
  }
  return findings;
}


export function proximoLivre(inBaseLocal: string[]): string {
  const largest = inBaseLocal
    .map(identidade)
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .reduce((acc, x) => Math.max(acc, Number(x.nnnn)), 0);
  return String(largest + 1).padStart(4, "0");
}

export function corpoDoAviso(findingsLocal: Colisao[], inBaseLocal2: string[]): string {
  const rows = findingsLocal.map((c) =>
    c.nnnn
      ? `- **${c.nnnn}** — o seu \`${c.meu}\` disputa o número com \`${c.tomadoPor}\`, que já está na \`main\`.`
      : `- **${c.ts}** — o seu \`${c.meu}\` tem o mesmo timestamp de \`${c.tomadoPor}\`. O Supabase usa o timestamp como identidade da migration.`,
  );
  return [
    MARCADOR,
    "## O número da sua migration foi tomado",
    "",
    "Isto **não é um erro seu**: o número estava livre quando você escolheu. Outro PR entrou depois e ficou com ele — não há reserva, quem mescla primeiro leva.",
    "",
    ...rows,
    "",
    `Para consertar: renumere o arquivo — **o \`NNNN\` e o \`TIMESTAMP\` juntos, no mesmo commit**. O próximo número livre agora é **${proximoLivre(inBaseLocal2)}**, mas confirme com quem estiver alocando números na rodada antes de escolher: há outros PRs de schema em voo.`,
    "",
    "<sub>Eu **não** meço ordem semântica: duas migrations podem não disputar número e mesmo assim depender da ordem entre si. Isso continua sendo leitura humana.</sub>",
  ].join("\n");
}





export function corpoResolvido(): string {
  return [
    MARCADOR,
    "## Resolved — your migration number is available",
    "",
    "A previous check warned that this PR's migration number was taken. The current check against `main` found no number or timestamp conflicts in this PR. Thanks for renumbering.",
    "",
    "<sub>This check does **not** measure semantic order: two migrations may have no number conflict and still depend on their order. That still requires human review.</sub>",
  ].join("\n");
}

/**
 * A decisão idempotente: um comentário por PR, editado, nunca repetido.
 * `corpo === null` = sem colisão agora.
 */
export function acao(
  previous: { id: number; body: string } | null,
  bodyLocal: string | null,
): { tipo: "criar" | "editar" | "nada"; id?: number; corpo?: string } {
  if (bodyLocal === null) {
    if (!previous) return { tipo: "nada" };
    const resolved = corpoResolvido();
    if (previous.body.trim() === resolved.trim()) return { tipo: "nada" };
    return { tipo: "editar", id: previous.id, corpo: resolved };
  }
  if (!previous) return { tipo: "criar", corpo: bodyLocal };
  if (previous.body.trim() === bodyLocal.trim()) return { tipo: "nada" };
  return { tipo: "editar", id: previous.id, corpo: bodyLocal };
}





export function juntaPaginas<T>(output: string): T[] {
  const items: T[] = [];
  for (const chunk of output.split("\n")) {
    const row = chunk.trim();
    if (!row) continue;
    const partial = JSON.parse(row) as T[] | T;
    if (Array.isArray(partial)) items.push(...partial);
    else items.push(partial);
  }
  return items;
}


function gh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf-8", maxBuffer: 32 * 1024 * 1024 });
}

function main(): void {
  const write = process.argv.includes("--escrever");
  const repo = process.env.GITHUB_REPOSITORY ?? "melgarafael/DeskcommCRM";
  const inBaseLocal3 = execFileSync("git", ["ls-tree", "-r", "--name-only", "origin/main", "--", "supabase/migrations"], {
    encoding: "utf-8",
  })
    .split("\n")
    .filter((l) => l.endsWith(".sql"));
  if (inBaseLocal3.length < 100) throw new Error(`li ${inBaseLocal3.length} migrations na base — a sonda perdeu o caminho`);

  // O rótulo não nasce sozinho: `gh pr edit --add-label` com rótulo inexistente
  // ABORTA — e abortaria DEPOIS de já ter comentado. Criar é idempotente.
  if (write) {
    try {
      gh(["label", "create", ROTULO, "--color", "B60205", "--description", "o número da migration deste PR foi tomado depois", "--force"]);
    } catch {
      // já existe, ou sem permissão para criar: o `--add-label` abaixo dirá.
    }
  }

  const open = juntaPaginas<{ number: number }>(
    gh(["pr", "list", "--state", "open", "--limit", "200", "--json", "number"]),
  );
  let notified = 0;
  const failures: string[] = [];
  for (const { number } of open) {


    try {
      const files = gh(["api", "--paginate", `repos/${repo}/pulls/${number}/files`, "--jq", '.[]|select(.status=="added")|.filename'])
        .split("\n")
        .filter((f) => /^supabase\/migrations\/[^/]+\.sql$/.test(f));
      if (files.length === 0) continue;

      const findingsLocal2 = colisoes(files, inBaseLocal3);
      const comments = juntaPaginas<{ id: number; body: string }>(
        gh(["api", "--paginate", `repos/${repo}/issues/${number}/comments`, "--jq", "[.[]|{id,body}]"]),
      );
      const previousLocal = comments.find((c) => c.body.includes(MARCADOR)) ?? null;
      const bodyLocal2 = findingsLocal2.length > 0 ? corpoDoAviso(findingsLocal2, inBaseLocal3) : null;
      const decision = acao(previousLocal, bodyLocal2);

      console.log(`#${number}: ${files.length} migration(ões), ${findingsLocal2.length} colisão(ões) → ${decision.tipo}`);
      if (!write) continue;

      if (decision.tipo === "criar") {
        gh(["pr", "comment", String(number), "--body", decision.corpo!]);
        notified++;
      } else if (decision.tipo === "editar") {
        gh(["api", "-X", "PATCH", `repos/${repo}/issues/comments/${decision.id}`, "-f", `body=${decision.corpo}`]);
        notified++;
      }


      if (findingsLocal2.length > 0) gh(["pr", "edit", String(number), "--add-label", ROTULO]);
      else if (previousLocal) gh(["pr", "edit", String(number), "--remove-label", ROTULO]);
    } catch (errorLocal) {
      failures.push(`#${number}: ${(errorLocal as Error).message.split("\n")[0]}`);
    }
  }
  console.log(`${open.length} PR(s) abertos lidos; ${notified} aviso(s) escrito(s).`);
  if (failures.length > 0) {
    // Rodada com buraco não é rodada boa: quem lê o log precisa ver o que ficou
    // sem medida, e o job precisa reprovar.
    console.error(`NÃO MEDIDO em ${failures.length} PR(s):`);
    for (const f of failures) console.error(`  ${f}`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith("vigia-colisao-de-migration.ts")) main();
