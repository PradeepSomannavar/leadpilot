import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { beforeEach, describe, expect, it } from "vitest";

import { apenasDeMembrosAtivos } from "@/lib/agenda/google/membros";

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const ORG_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const ANA = "11111111-0000-4000-8000-000000000011";
const BRUNO = "22222222-0000-4000-8000-000000000022";

type Bond = { organization_id: string; user_id: string; revoked_at: string | null };
type Answer = { data: Bond[] | null; error: { message: string } | null };


type QueryObservada = { tabela: string; colunas: string; filtros: Array<[string, string[]]> };


let answer: Answer;
let queries: QueryObservada[];

type CustomerAdmin = Parameters<typeof apenasDeMembrosAtivos>[0];

function admin(): CustomerAdmin {
  const customer = {
    from(table: string) {
      return {
        select(columns: string) {
          const observada: QueryObservada = { tabela: table, colunas: columns, filtros: [] };
          queries.push(observada);
          const chain = {
            in(column: string, values: readonly string[]) {
              observada.filtros.push([column, [...values]]);
              return chain;
            },
            then(resolves: (v: Answer) => void) {
              resolves(answer);
            },
          };
          return chain;
        },
      };
    },
  };
  return customer as unknown as CustomerAdmin;
}


function calendar(organization_id: string, user_id: string, id: string) {
  return { id, organization_id, user_id, access_token_encrypted: "\\xCIFRADO" };
}

beforeEach(() => {
  queries = [];
  answer = { data: [], error: null };
});

describe("apenasDeMembrosAtivos", () => {
  it("VACUITY CONTROL: the check is actually triggered, against `user_organizations` and by PAR", async () => {
    answer = { data: [{ organization_id: ORG, user_id: ANA, revoked_at: null }], error: null };

    const passed = await apenasDeMembrosAtivos(admin(), [calendar(ORG, ANA, "cal-1")]);

    expect(queries.length, "a função não consultou o banco — o filtro estaria decidindo no escuro").toBe(1);
    expect(queries[0]?.tabela).toBe("user_organizations");
    expect(queries[0]?.colunas).toContain("revoked_at");
    expect(
      queries[0]?.filtros.map(([column]) => column).sort(),
      "a checagem precisa perguntar pelas DUAS colunas; perguntar só por `user_id` deixa passar quem foi revogado numa org e segue ativo em outra",
    ).toEqual(["organization_id", "user_id"]);
    expect(passed.length, "o dublê respondeu 'ativa' e mesmo assim ninguém passou — a sonda está morta").toBe(1);
  });

  it("ACTIVE member passes, and passes the ORIGINAL line (cron still needs her token)", async () => {
    answer = { data: [{ organization_id: ORG, user_id: ANA, revoked_at: null }], error: null };
    const row = calendar(ORG, ANA, "cal-1");

    const passed = await apenasDeMembrosAtivos(admin(), [row]);

    expect(passed, "a agenda de quem TRABALHA aqui parou de sincronizar: os compromissos somem da grade e a pessoa é marcada em cima de horário ocupado").toEqual([row]);
    expect(passed[0], "a linha voltou reconstruída em vez de repassada — o cron perde o token cifrado e a chamada ao Google morre sem credencial").toBe(row);
  });

  it("REVOKED member does not pass", async () => {
    answer = {
      data: [{ organization_id: ORG, user_id: ANA, revoked_at: "2026-08-01T12:00:00.000Z" }],
      error: null,
    };

    const passed = await apenasDeMembrosAtivos(admin(), [calendar(ORG, ANA, "cal-1")]);

    expect(passed, "a empresa continua lendo a agenda pessoal de quem saiu dela, indefinidamente — o token do Google não expira só porque o RH desligou a pessoa").toEqual([]);
  });

  it("⚠️ FAILED check does not release anyone — failure CLOSED", async () => {
    answer = { data: null, error: { message: "connection terminated unexpectedly" } };

    const passed = await apenasDeMembrosAtivos(admin(), [
      calendar(ORG, ANA, "cal-1"),
      calendar(ORG_B, BRUNO, "cal-2"),
    ]);

    expect(passed, "um soluço de rede na checagem de vínculo virou vazamento: sem saber quem ainda é membro, o cron sincronizou a agenda pessoal de TODO mundo, ex-funcionário incluído").toEqual([]);
  });

  it("⚠️ response without error and without lines also does not free anyone", async () => {

    answer = { data: null, error: null };

    const passed = await apenasDeMembrosAtivos(admin(), [calendar(ORG, ANA, "cal-1")]);

    expect(passed, "resposta vazia lida como 'sucesso, pode seguir' libera exatamente quem a checagem não conseguiu confirmar").toEqual([]);
  });

  it("empty list comes out empty WITHOUT consulting the bank", async () => {
    const passed = await apenasDeMembrosAtivos(admin(), []);

    expect(passed).toEqual([]);
    expect(
      queries.length,
      "o cron faz uma ida ao banco por rodada mesmo sem ter nada para sincronizar — e com `in()` de lista vazia, que no PostgREST não é uma consulta inocente",
    ).toBe(0);
  });

  it("⚠️ the key is the PAR (organization, user): revoked in org B does not enter the B line", async () => {


    answer = {
      data: [
        { organization_id: ORG, user_id: ANA, revoked_at: null },
        { organization_id: ORG_B, user_id: ANA, revoked_at: "2026-08-01T12:00:00.000Z" },
      ],
      error: null,
    };
    const inOrg = calendar(ORG, ANA, "cal-a");
    const inOrgB = calendar(ORG_B, ANA, "cal-b");

    const passed = await apenasDeMembrosAtivos(admin(), [inOrg, inOrgB]);

    expect(passed, "a clínica da qual a pessoa SAIU segue lendo a agenda dela — porque ela continua ativa na outra clínica, e o filtro conferiu só o `user_id`").toEqual([inOrg]);
  });

  it("⚠️ and the opposite: ACTIVE in org B does not enter the line of org A, where it was revoked", async () => {


    answer = {
      data: [
        { organization_id: ORG, user_id: ANA, revoked_at: "2026-08-01T12:00:00.000Z" },
        { organization_id: ORG_B, user_id: ANA, revoked_at: null },
      ],
      error: null,
    };
    const inOrg = calendar(ORG, ANA, "cal-a");
    const inOrgB = calendar(ORG_B, ANA, "cal-b");

    const passed = await apenasDeMembrosAtivos(admin(), [inOrg, inOrgB]);

    expect(passed, "a org da qual a pessoa saiu voltou a ler a agenda dela por carona no vínculo ativo da outra org").toEqual([inOrgB]);
  });

  it("link ABSENT in the answer does not pass — never been a member is the same as not being a member", async () => {
    answer = { data: [{ organization_id: ORG, user_id: ANA, revoked_at: null }], error: null };

    const passed = await apenasDeMembrosAtivos(admin(), [
      calendar(ORG, ANA, "cal-1"),
      calendar(ORG, BRUNO, "cal-2"),
    ]);

    expect(passed.map((l) => l.id), "linha sem vínculo correspondente passou por omissão: uma conexão órfã (usuário apagado, org trocada) volta a ser sincronizada").toEqual(["cal-1"]);
  });
});


const DIR_CRON = join(__dirname, "..", "..", "app", "api", "v1", "cron");

function cronsOfCalendarOfGoogle(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith("agenda-google-"))
    .map((e) => e.name)
    .sort();
}

function sourceOfCron(name: string): string {
  return readFileSync(join(DIR_CRON, name, "route.ts"), "utf8");
}

export function filtroNoCaminho(source: string, nameOfFile: string): { chamado: boolean; consumido: boolean } {
  const file = ts.createSourceFile(nameOfFile, source, ts.ScriptTarget.Latest, true);
  let called = false;
  const recebedores: string[] = [];

  const visitar = (inValue: ts.Node): void => {
    if (ts.isCallExpression(inValue) && ts.isIdentifier(inValue.expression) && inValue.expression.text === "apenasDeMembrosAtivos") {
      called = true;
      const wait = ts.isAwaitExpression(inValue.parent) ? inValue.parent : null;
      const declaration = wait && ts.isVariableDeclaration(wait.parent) ? wait.parent : null;
      if (declaration && ts.isIdentifier(declaration.name)) recebedores.push(declaration.name.text);
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(file);

  const usosAfterOfDeclared = (target: string): number => {
    let n = 0;
    const count = (inValue: ts.Node): void => {

      const pai = inValue.parent as ts.Node | undefined;
      const isOwnNameDeclared = pai !== undefined && ts.isVariableDeclaration(pai) && pai.name === inValue;
      if (ts.isIdentifier(inValue) && inValue.text === target && !isOwnNameDeclared) n += 1;
      ts.forEachChild(inValue, count);
    };
    count(file);
    return n;
  };

  return { chamado: called, consumido: recebedores.some((r) => usosAfterOfDeclared(r) > 0) };
}

describe("the filter is in the way of crons that read Google calendar", () => {
  it("VACUITY CONTROL: scan finds today's routes, and with source of truth", () => {
    const crons = cronsOfCalendarOfGoogle();

    expect(
      crons,
      "a varredura não achou rota nenhuma — daqui para a frente ela aprova o repositório inteiro sem ler uma linha",
    ).toEqual(["agenda-google-push", "agenda-google-refresh", "agenda-google-sync"]);
    for (const cron of crons) {
      expect(sourceOfCron(cron).length, `o fonte de ${cron} veio vazio — a varredura estaria medindo o nada`).toBeGreaterThan(500);
    }
  });

  it("VACUITY CONTROL: the detector detects both ways the filter gets out of the way", () => {


    const withoutCall = "const doTime = calendarios;\nvoid apenasDeMembrosAtivos;\n";
    const withResultDiscarded =
      "async function f() { await apenasDeMembrosAtivos(admin, calendarios); return calendarios; }\n";

    expect(filtroNoCaminho(withoutCall, "sem.ts").chamado, "o detector não viu a ausência da chamada").toBe(false);
    const discarded = filtroNoCaminho(withResultDiscarded, "descartado.ts");
    expect(discarded.chamado).toBe(true);
    expect(
      discarded.consumido,
      "chamar o filtro e seguir com a lista crua passa pelo detector — ele estaria vigiando a menção, não o corte",
    ).toBe(false);

    const correct = "async function f() { const doTime = await apenasDeMembrosAtivos(admin, calendarios); return doTime; }\n";
    expect(filtroNoCaminho(correct, "ok.ts"), "o detector reprova o código CERTO — reprovaria a rota que faz tudo direito").toEqual({
      chamado: true,
      consumido: true,
    });
  });

  it.each(cronsOfCalendarOfGoogle())(
    "%s passes connections through filter before using Google token",
    (cron) => {
      const { chamado: called, consumido: consumed } = filtroNoCaminho(sourceOfCron(cron), `${cron}/route.ts`);

      expect(
        called,
        `${cron} usa o token do Google sem perguntar quem ainda é do time: a agenda PESSOAL de quem saiu da empresa volta a ser lida para dentro dela, e o token não expira porque o RH desligou a pessoa`,
      ).toBe(true);
      expect(
        consumed,
        `${cron} chama o filtro e segue com a lista crua — o corte virou enfeite, e o ex-funcionário continua sincronizando`,
      ).toBe(true);
    },
  );
});
