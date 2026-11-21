import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const RAIZ = join(__dirname, "..", "..");

const AINDA_A_MAO = [
  "app/api/v1/admin/platform-admins/route.ts",
  "app/api/v1/anuncios/google/[org]/route.ts",
  "app/api/v1/anuncios/meta/[org]/route.ts",
  "app/api/v1/channel-sessions/[id]/qr/route.ts",
  "app/api/v1/contacts/[id]/avatar/route.ts",
  "app/api/v1/cron/agenda-google-push/route.ts",
  "app/api/v1/cron/agenda-google-refresh/route.ts",
  "app/api/v1/cron/agenda-google-sync/route.ts",
  "app/api/v1/mcp-oauth/callback/[servidor]/route.ts",
  "app/api/v1/mcp-oauth/iniciar/[state]/route.ts",
  "app/api/v1/onboarding/whatsapp/qr/route.ts",
  "app/api/v1/rastreio/[id]/route.ts",
  "app/api/v1/voice/events/route.ts",
  "app/api/v1/voice/sessions/status/route.ts",
  "app/api/v1/webhooks/meta/[token]/route.ts",
  "app/email-templates/[modelo]/route.ts",
];

/** Todos os `route.ts` sob `app/`. */
function rotas(dir = join(RAIZ, "app")): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) saida.push(...rotas(caminho));
    else if (entrada.name === "route.ts") saida.push(caminho);
  }
  return saida;
}

function respostasDeErroAMao(fonte: string): number {
  const construtor = /(NextResponse\.json|new NextResponse|new Response)\(/g;
  let total = 0;
  for (let m = construtor.exec(fonte); m; m = construtor.exec(fonte)) {
    const trecho = fonte.slice(m.index, m.index + 400);
    if (/status:\s*[45]\d\d/.test(trecho)) total++;
  }
  return total;
}

describe("resposta de erro passa pelo fail()", () => {
  it("nenhuma rota NOVA responde erro por fora do fail()", () => {
    const fora = rotas()
      .map((p) => ({
        arquivo: relative(RAIZ, p).split(sep).join("/"),
        n: respostasDeErroAMao(readFileSync(p, "utf8")),
      }))
      .filter((r) => r.n > 0)
      .map((r) => r.arquivo)
      .filter((a) => !AINDA_A_MAO.includes(a))
      .sort();

    expect(fora).toEqual([]);
  });

  it("a lista de dívida não envelhece: entrada migrada sai da lista", () => {
    const migradas = AINDA_A_MAO.filter((a) => respostasDeErroAMao(readFileSync(join(RAIZ, a), "utf8")) === 0);

    expect(migradas).toEqual([]);
  });
});
