import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listConversationsHandler } from "@/app/api/v1/conversations/_handler";
import { getQueuePosition, getQueuePositions } from "@/lib/routing/queue";

interface Chamada {
  tabela: string;
  metodo: string;
  args: unknown[];
}

/** Dublê que registra a cadeia POR TABELA — o mesmo padrão de `nao-lidos-filtra-no-banco`. */
function fakeSupabase() {
  const chamadas: Chamada[] = [];
  const client = {
    from: (tabela: string) => {
      const proxy: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
            }
            return (...args: unknown[]) => {
              chamadas.push({ tabela, metodo: String(prop), args });
              return proxy;
            };
          },
        },
      );
      return proxy;
    },
  };
  return { client: client as never, chamadas };
}

const ctx = {
  organization_id: "org-1",
  requestId: "req-1",
  actor: { type: "user" as const, id: "user-1" },
} as never;

async function listar(query: Record<string, unknown>) {
  const { client, chamadas } = fakeSupabase();
  await listConversationsHandler(client, ctx, { limit: 50, ...query } as never);
  return chamadas;
}

function ordensPedidas(c: Chamada[]): string[] {
  return c
    .filter((x) => x.tabela === "conversations" && x.metodo === "order")
    .map((x) => {
      const [coluna, opcoes] = x.args as [
        string,
        { ascending?: boolean; nullsFirst?: boolean } | undefined,
      ];
      const direcao = opcoes?.ascending ? "crescente" : "decrescente";
      const nulos = opcoes?.nullsFirst ? "nulos-primeiro" : "nulos-por-último";
      return `${coluna} ${direcao} (${nulos})`;
    });
}

const ESPERA = [
  "awaiting_since crescente (nulos-por-último)",
  "id crescente (nulos-por-último)",
];

const ATIVIDADE = [
  "last_message_at decrescente (nulos-por-último)",
  "id decrescente (nulos-por-último)",
];

describe("a Fila pede ao banco a ordem por tempo de espera", () => {
  it("⭐ a aba Fila: `awaiting_since` crescente, quem espera mais primeiro", async () => {
    const c = await listar({ comando: ["aguardando"] });
    expect(ordensPedidas(c)).toEqual(ESPERA);
  });

  it("⭐ o caminho legado (`assigned_to=unassigned`) pede a MESMA ordem", async () => {
    const c = await listar({ assigned_to: "unassigned" });
    expect(ordensPedidas(c)).toEqual(ESPERA);
  });

  it("CONTROLE: fora da Fila a ordem é por ATIVIDADE RECENTE", async () => {
    expect(ordensPedidas(await listar({}))).toEqual(ATIVIDADE);
    expect(ordensPedidas(await listar({ comando: ["humano"] }))).toEqual(ATIVIDADE);
  });

  it("⛔ a ordem sai na MESMA consulta que já filtra a organização", async () => {
    const c = await listar({ comando: ["aguardando"] });
    expect(c.filter((x) => x.tabela === "conversations" && x.metodo === "eq").map((x) => x.args.join(":"))).toContain(
      "organization_id:org-1",
    );
    expect(c.filter((x) => x.metodo === "order").length).toBeGreaterThan(0);
  });
});

describe("a posição da linha sai da MESMA ordenação da lista", () => {
  it("⭐ o mapa de posições pede a MESMA ordem da lista", async () => {
    const { client, chamadas } = fakeSupabase();
    await getQueuePositions(client, "org-1");
    expect(ordensPedidas(chamadas)).toEqual(ESPERA);
  });

  it("⭐ o número que o cliente ouve conta pelo mesmo relógio do cliente", async () => {
    const { client, chamadas } = fakeSupabase();
    const entrada = "2026-09-16T12:00:00.000Z";
    await getQueuePosition(client, "org-1", entrada, new Date());
    const ltes = chamadas.filter((x) => x.metodo === "lte").map((x) => x.args.join(":"));
    expect(ltes).toContain(`awaiting_since:${entrada}`);
  });
});

describe("a régua da ordem tem um lugar só", () => {
  const RAIZ = join(__dirname, "..", "..");
  const fonte = (caminho: string) => readFileSync(join(RAIZ, caminho), "utf8");

  it("⭐ rota e posições leem `ORDEM_DA_ESPERA` em vez de escrever a sua", () => {
    for (const caminho of [
      "app/api/v1/conversations/_handler.ts",
      "lib/routing/queue.ts",
    ]) {
      expect(fonte(caminho), `${caminho}: ordem da fila fora de ORDEM_DA_ESPERA`).toContain(
        "ORDEM_DA_ESPERA",
      );
    }
  });

  it("⭐ o PREDICADO da Fila também vem de um lugar só", () => {
    const PROIBIDO = /includes\(\s*["']aguardando["']\s*\)/;
    // Controle: a régua morde quando o literal existe.
    expect(PROIBIDO.test('filters.comando?.includes("aguardando")')).toBe(true);

    for (const caminho of [
      "app/api/v1/conversations/_handler.ts",
      "components/inbox/ConversationList.tsx",
    ]) {
      const semComentarios = fonte(caminho)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(semComentarios, `${caminho}: o predicado da Fila voltou a ser escrito à mão`).not.toMatch(
        PROIBIDO,
      );
      expect(fonte(caminho), `${caminho}: não usa ehAFila`).toContain("ehAFila");
    }
  });

  it("⛔ o literal não voltou como régua própria — e a cerca morde", () => {
    const PROIBIDO = /\.order\(\s*["']last_inbound_at["']/;
    // O controle: uma varredura que nasce com zero achados pode estar certa ou
    // cega, e as duas se leem igual.
    expect(PROIBIDO.test('.order("last_inbound_at", { ascending: true })')).toBe(true);

    for (const caminho of ["app/api/v1/conversations/_handler.ts", "lib/routing/queue.ts"]) {
      const semComentarios = fonte(caminho)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(semComentarios, `${caminho}: ordem da espera escrita à mão`).not.toMatch(PROIBIDO);
    }
  });
});
