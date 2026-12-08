import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import {
  CATEGORIES,
  readRows,
  summarize,
} from "@/scripts/demandas-derivadas-de-arquivada.leitura";

import { GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

const QUERY = join("supabase", "diagnostico", "demandas-derivadas-de-arquivada.sql");


const MARCADOR_START = "-- ---- Índice de Atrito + DEMANDAS";
const MARCADOR_NEXT = "\n-- ---- ";

const STORES_OF_2825 = "where cv.status <> 'archived'";

const NEXT_STEP_OF_ARCHIVING = "Revisar atendimento e registrar o desfecho da demanda";

function blockBeforeOf2825(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const start = baseline.indexOf(MARCADOR_START);
  if (start < 0) {
    throw new Error(`marcador ${MARCADOR_START} não encontrado em supabase/baseline.sql`);
  }
  const end = baseline.indexOf(MARCADOR_NEXT, start + MARCADOR_START.length);
  const block = end < 0 ? baseline.slice(start) : baseline.slice(start, end);
  if (!block.includes("'derivada'")) {
    throw new Error("bloco extraído não contém o backfill R2 (extração quebrada)");
  }
  if (!block.includes(STORES_OF_2825)) {
    throw new Error(
      `a guarda '${STORES_OF_2825}' sumiu do apêndice — o seed não reproduziria a instalação antiga`,
    );
  }
  return block.replace(STORES_OF_2825, "where true");
}

const SESSION_2 = "2992aaaa-2222-4000-8000-000000000002";

const CT_CLEANS = "2992aaaa-0000-4000-8000-000000000001";
const CT_AMBIGUOUS = "2992aaaa-0000-4000-8000-000000000002";
const CT_CARD = "2992aaaa-0000-4000-8000-000000000003";
const CT_LEGITIMATE = "2992aaaa-0000-4000-8000-000000000004";
const CTWITHOUTVINCULO = "2992aaaa-0000-4000-8000-000000000005";
const CT_LIVE = "2992aaaa-0000-4000-8000-000000000006";

const CV_CLEANS = "2992aaaa-1111-4000-8000-000000000001";
const CV_AMBIGUOUS_1 = "2992aaaa-1111-4000-8000-000000000002";
const CV_AMBIGUOUS_2 = "2992aaaa-1111-4000-8000-000000000003";
const CV_CARD = "2992aaaa-1111-4000-8000-000000000004";
const CV_LEGITIMATE = "2992aaaa-1111-4000-8000-000000000005";
const CVWITHOUTVINCULO = "2992aaaa-1111-4000-8000-000000000006";
const CV_LIVE = "2992aaaa-1111-4000-8000-000000000007";

const CONTACTS = [CT_CLEANS, CT_AMBIGUOUS, CT_CARD, CT_LEGITIMATE, CTWITHOUTVINCULO, CT_LIVE];
const CONVERSATIONS = [CV_CLEANS, CV_AMBIGUOUS_1, CV_AMBIGUOUS_2, CV_CARD, CV_LEGITIMATE, CVWITHOUTVINCULO, CV_LIVE];

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");


const COLUMNS = [
  "categoria",
  "motivo",
  "organization_id",
  "demanda_id",
  "aberta_em",
  "estado",
  "conversas",
  "canais",
  "no_card",
  "mensagens",
  "checkpoints",
  "tarefas",
] as const;

function requestDerivadaOf(conversation: string): string {
  const output = sql(`
    select d.id
      from public.demandas d
      join public.demanda_conversas dc on dc.demanda_id = d.id
     where d.origem = 'derivada' and dc.conversation_id = '${conversation}';
  `).trim();
  const rows = output.split("\n").filter((row) => row.trim() !== "");
  if (rows.length !== 1) {
    throw new Error(`esperava UMA demanda derivada para a conversa ${conversation}, achei ${rows.length}: ${output}`);
  }
  return (rows[0] ?? "").trim();
}


const REQUEST: Record<string, string> = {
  limpa: "",
  ambigua: "",
  card: "",
  legitima: "",
  sem_vinculo: "",
  viva: "",
};

function measure() {
  const query = readFileSync(join(process.cwd(), QUERY), "utf8");
  const output = sql(`
    begin transaction read only;
    ${query}
    commit;
  `);
  const cruas: Record<string, unknown>[] = [];
  for (const row of output.split("\n")) {
    const fields = row.split("|");
    if (fields.length !== COLUMNS.length) continue;
    const object: Record<string, unknown> = {};
    COLUMNS.forEach((column, index) => {
      object[column] = fields[index];
    });
    cruas.push(object);
  }
  return { linhas: readRows(cruas as ReadonlyArray<Record<string, unknown>>), cruas };
}

function ofSemente<T extends { readonly demanda_id: string }>(rows: readonly T[]): T[] {
  const semeadas = new Set(Object.values(REQUEST));
  return rows.filter((l) => semeadas.has(l.demanda_id));
}


function snapshot(): string {
  return sql(`
    select 'demandas', count(*)::text from public.demandas where contact_id in (${list(CONTACTS)})
    union all
    select 'vinculos', count(*)::text from public.demanda_conversas dc
      join public.demandas d on d.id = dc.demanda_id
     where d.contact_id in (${list(CONTACTS)})
    union all
    select 'abertas', count(*)::text from public.demandas
     where contact_id in (${list(CONTACTS)}) and fechada_em is null
    union all
    select 'com-desfecho', count(*)::text from public.demandas
     where contact_id in (${list(CONTACTS)}) and desfecho is not null
  `);
}

beforeAll(() => {
  seedGov();

  sql(`
    delete from public.messages where contact_id in (${list(CONTACTS)});
    delete from public.demanda_conversas
     where demanda_id in (select id from public.demandas where contact_id in (${list(CONTACTS)}));
    delete from public.demandas where contact_id in (${list(CONTACTS)});
    delete from public.conversations where contact_id in (${list(CONTACTS)});
    delete from public.contacts where id in (${list(CONTACTS)});
    delete from public.channel_sessions where id = '${SESSION_2}';

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT_CLEANS}',      '${GOV_ORG}', '2992 derivada limpa'),
      ('${CT_AMBIGUOUS}',    '${GOV_ORG}', '2992 compartilhada entre canais'),
      ('${CT_CARD}',       '${GOV_ORG}', '2992 com card apontando'),
      ('${CT_LEGITIMATE}',   '${GOV_ORG}', '2992 com proximo passo de gente'),
      ('${CTWITHOUTVINCULO}', '${GOV_ORG}', '2992 sem vinculo'),
      ('${CT_LIVE}',       '${GOV_ORG}', '2992 conversa reaberta');

    -- DO + exception, e não ON CONFLICT: channel_sessions tem unique DEFERRABLE
    -- (phone_per_org) que o ON CONFLICT sem arbiter rejeita — mesma forma do
    -- seedGov (issue #207).
    do $gov$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION_2}', '${GOV_ORG}', 'gov-inv-2992', '\\x00'::bytea);
    exception when unique_violation then null; end $gov$;

    -- Todas nascem 'open' e são arquivadas pelo COMANDO da porta de API, não por
    -- UPDATE à mão: é o caminho que carimba status_changed_at/service_closed_at,
    -- e sem ele o backfill estouraria em demandas_desfecho_coerente.
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, created_at) values
      ('${CV_CLEANS}',       '${GOV_ORG}', '${CT_CLEANS}',       '${GOV_SESSION}', 'open', '2026-08-01T10:00:00Z'),
      ('${CV_AMBIGUOUS_1}',   '${GOV_ORG}', '${CT_AMBIGUOUS}',     '${GOV_SESSION}', 'open', '2026-08-02T10:00:00Z'),
      ('${CV_AMBIGUOUS_2}',   '${GOV_ORG}', '${CT_AMBIGUOUS}',     '${SESSION_2}',    'open', '2026-08-02T11:00:00Z'),
      ('${CV_CARD}',        '${GOV_ORG}', '${CT_CARD}',        '${GOV_SESSION}', 'open', '2026-08-03T10:00:00Z'),
      ('${CV_LEGITIMATE}',    '${GOV_ORG}', '${CT_LEGITIMATE}',    '${GOV_SESSION}', 'open', '2026-08-04T10:00:00Z'),
      ('${CVWITHOUTVINCULO}', '${GOV_ORG}', '${CTWITHOUTVINCULO}', '${GOV_SESSION}', 'open', '2026-08-05T10:00:00Z'),
      ('${CV_LIVE}',        '${GOV_ORG}', '${CT_LIVE}',        '${GOV_SESSION}', 'open', '2026-08-06T10:00:00Z');

    select public.fn_service_status('${GOV_ORG}', '${CV_CLEANS}',       'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_AMBIGUOUS_1}',   'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_AMBIGUOUS_2}',   'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_CARD}',        'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_LEGITIMATE}',    'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CVWITHOUTVINCULO}', 'archived', null);
    select public.fn_service_status('${GOV_ORG}', '${CV_LIVE}',        'archived', null);
  `);



  sql(`begin; ${blockBeforeOf2825()} commit;`);



  REQUEST.limpa = requestDerivadaOf(CV_CLEANS);
  REQUEST.ambigua = requestDerivadaOf(CV_AMBIGUOUS_1);
  REQUEST.card = requestDerivadaOf(CV_CARD);
  REQUEST.legitima = requestDerivadaOf(CV_LEGITIMATE);
  REQUEST.sem_vinculo = requestDerivadaOf(CVWITHOUTVINCULO);
  REQUEST.viva = requestDerivadaOf(CV_LIVE);

  sql(`
    -- 2) Um canal só não é o caso da #2822: o vínculo do segundo canal entra na
    --    MESMA demanda (é o que o caminho nativo faz quando o cliente muda de
    --    canal), e a derivada que o backfill criou para a conversa 2 sai — o
    --    retrato final de produção tem UMA demanda com dois vínculos.
    insert into public.demanda_conversas (organization_id, demanda_id, conversation_id, service_revision)
    select '${GOV_ORG}', '${REQUEST.ambigua}', '${CV_AMBIGUOUS_2}', c.service_revision
      from public.conversations c where c.id = '${CV_AMBIGUOUS_2}'
    on conflict do nothing;
    delete from public.demandas d
     where d.contact_id = '${CT_AMBIGUOUS}'
       and d.id <> '${REQUEST.ambigua}';

    -- 3) O card aponta para a derivada, e a conversa volta a ser arquivada pelo
    --    MESMO comando de produção — que grava o próximo passo de arquivamento
    --    na demanda do card. É a armadilha: card + texto automático, e mesmo
    --    assim ambígua.
    --    A ordem importa e foi medida: reabrir ZERA o current_demanda_id
    --    (fn_service_status, bloco da 0222), então o ponteiro é plantado
    --    DEPOIS da reabertura e ANTES do arquivamento — arquivar preserva o card
    --    (é terminal) e carimba o próximo passo nele.
    select public.fn_service_status('${GOV_ORG}', '${CV_CARD}', 'open', null);
    update public.conversations set current_demanda_id = '${REQUEST.card}' where id = '${CV_CARD}';
    select public.fn_service_status('${GOV_ORG}', '${CV_CARD}', 'archived', null);

    -- 4) Próximo passo escrito por gente, diferente do texto do arquivamento.
    update public.demandas set proximo_passo = 'ligar de volta amanha de manha'
     where id = '${REQUEST.legitima}';

    -- 5) Vínculo apagado: a demanda existe, a conversa existe, a ligação não.
    delete from public.demanda_conversas dc
     using public.demandas d
     where dc.demanda_id = d.id and d.contact_id = '${CTWITHOUTVINCULO}';

    -- 6) A conversa reabre depois do backfill: a demanda passa a ter canal vivo
    --    e sai do universo (não é resíduo de nada).
    select public.fn_service_status('${GOV_ORG}', '${CV_LIVE}', 'open', null);
  `);
});

describe("the diagnosis separates waste from legitimate demand in an installation prior to #2825", () => {
  it("precondition: the scenario is what the query assumes (six derivatives, seven conversations)", () => {


    const derivadas = sql(`select count(*) from public.demandas
      where contact_id in (${list(CONTACTS)}) and origem = 'derivada';`).trim();
    expect(derivadas).toBe("6");
    const archived = sql(`select count(*) from public.conversations
      where id in (${list(CONVERSATIONS)}) and status = 'archived';`).trim();
    expect(archived).toBe("6");
    expect(
      sql(`select proximo_passo from public.demandas where contact_id = '${CT_CARD}';`).trim(),
      "o comando de arquivar não gravou o próximo passo automático — a armadilha do caso 3 não está montada",
    ).toBe(NEXT_STEP_OF_ARCHIVING);
  });

  it("1. clean derivative: archived, untouched single conversation — the backfill signature", () => {
    const { linhas: rows } = measure();
    const ofCleans = rows.find((l) => l.demanda_id === REQUEST.limpa);
    expect(ofCleans, "a derivada limpa não apareceu na medição").toBeDefined();
    expect(ofCleans?.categoria).toBe("derivada_limpa");
    expect(ofCleans?.motivo).toBe("conversa_arquivada_sem_mais_nada");
    expect(ofCleans?.conversas).toBe(1);
    expect(ofCleans?.canais).toBe(1);
    expect(ofCleans?.no_card).toBe(false);
  });

  it("2. ambiguous: demand shared between two channels is not waste", () => {
    const { linhas: rows } = measure();
    const ofAmbiguous = rows.find((l) => l.demanda_id === REQUEST.ambigua);
    expect(ofAmbiguous, "a demanda de dois canais não apareceu na medição").toBeDefined();
    expect(ofAmbiguous?.categoria).toBe("ambigua");
    expect(ofAmbiguous?.motivo).toBe("compartilhada_entre_canais");
    expect(ofAmbiguous?.conversas).toBe(2);
    expect(ofAmbiguous?.canais).toBe(2);
  });

  it("3. ambiguous: card pointing to it, EVEN with the next step of archiving", () => {
    const { linhas: rows } = measure();
    const ofCard = rows.find((l) => l.demanda_id === REQUEST.card);
    expect(ofCard, "a demanda com card não apareceu na medição").toBeDefined();


    expect(ofCard?.categoria).toBe("ambigua");
    expect(ofCard?.motivo).toBe("card_aponta_para_ela");
    expect(ofCard?.no_card).toBe(true);
  });

  it("4. legitimate: next step written by us", () => {
    const { linhas: rows } = measure();
    const ofLegitimate = rows.find((l) => l.demanda_id === REQUEST.legitima);
    expect(ofLegitimate, "a demanda trabalhada não apareceu na medição").toBeDefined();
    expect(ofLegitimate?.categoria).toBe("legitima");
    expect(ofLegitimate?.motivo).toBe("proximo_passo_de_gente");
  });

  it("5. legitimate: without a link, the query does not classify what it does not explain", () => {
    const { linhas: rows } = measure();
    const withoutBond = rows.find((l) => l.demanda_id === REQUEST.sem_vinculo);
    expect(withoutBond, "a demanda sem vínculo não apareceu na medição").toBeDefined();
    expect(withoutBond?.categoria).toBe("legitima");
    expect(withoutBond?.motivo).toBe("sem_vinculo");
    expect(withoutBond?.conversas).toBe(0);
  });

  it("the count per category is that of the seed, and the reopened conversation is OUT", () => {


    expect(new Set(Object.values(REQUEST).filter((id) => id !== "")).size).toBe(6);
    const rows = ofSemente(measure().linhas);
    const summary = summarize(rows);
    expect(summary.total, "o universo contou a demanda com canal vivo").toBe(5);
    expect(summary.porCategoria.derivada_limpa).toBe(1);
    expect(summary.porCategoria.ambigua).toBe(2);
    expect(summary.porCategoria.legitima).toBe(2);
    for (const category of CATEGORIES) {
      expect(summary.porCategoria[category]).toBeGreaterThanOrEqual(0);
    }
    const ofLive = rows.find((l) => l.demanda_id === REQUEST.viva);
    expect(ofLive, "a derivada de conversa reaberta entrou na conta").toBeUndefined();

    expect(summary.porOrganizacao.map((o) => o.organization_id)).toEqual([GOV_ORG]);
  });

  it("the query is read-only: it runs in a read only transaction and does not change a line", () => {
    const before = snapshot();
    const rows = ofSemente(measure().linhas);
    const after = snapshot();
    expect(rows.length).toBeGreaterThan(0);
    expect(after, "o diagnóstico escreveu no banco").toBe(before);
    expect(
      sql(`select count(*) from public.demandas
            where contact_id in (${list(CONTACTS)}) and (desfecho is not null or fechada_em is not null);`).trim(),
    ).toBe("0");
  });
});
