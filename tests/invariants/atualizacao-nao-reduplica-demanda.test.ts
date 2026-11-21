import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

const MARCADOR_INICIO = "-- ---- Índice de Atrito + DEMANDAS";
/** Todo rótulo de bloco do apêndice tem esta forma; o próximo encerra o nosso. */
const MARCADOR_PROXIMO = "\n-- ---- ";

/** O bloco do apêndice que o `update.sh` re-aplica, lido do arquivo de verdade. */
function blocoDoApendice(): string {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const inicio = baseline.indexOf(MARCADOR_INICIO);
  if (inicio < 0) {
    throw new Error(
      `marcador ${MARCADOR_INICIO} não encontrado em supabase/baseline.sql — ` +
        "a extração não pode devolver bloco vazio em silêncio",
    );
  }
  const fim = baseline.indexOf(MARCADOR_PROXIMO, inicio + MARCADOR_INICIO.length);
  const bloco = fim < 0 ? baseline.slice(inicio) : baseline.slice(inicio, fim);
  // Sem estas conferências, um bloco truncado passaria como "não duplicou".
  if (!/insert into public\.demandas/.test(bloco)) {
    throw new Error("bloco extraído não contém o insert de demandas (extração quebrada)");
  }
  if (!/'derivada'/.test(bloco)) {
    throw new Error("bloco extraído não contém o backfill R2 (extração quebrada)");
  }
  return bloco;
}

// Namespace pela migration (0392), como manda meta-templates-rls.test.ts.
/** Contato COM mensagem de entrada: o trigger da 0138 já abriu a demanda dele. */
const CT_COM_DEMANDA = "0392cccc-0000-4000-8000-000000000001";
const CV_COM_DEMANDA = "0392cccc-1111-4000-8000-000000000001";
/** Contato SEM mensagem nenhuma: não há demanda, e R2 deve derivar uma. */
const CT_SEM_DEMANDA = "0392cccc-0000-4000-8000-000000000002";
const CV_SEM_DEMANDA = "0392cccc-1111-4000-8000-000000000002";
/** Contato com derivada HISTÓRICA e uma 'inbound' mais nova (conversa reaberta). */
const CT_REABERTA = "0392cccc-0000-4000-8000-000000000003";
const CV_REABERTA = "0392cccc-1111-4000-8000-000000000003";
/** A duplicata que o caso 3 planta para provar a auto-cura. */
const DEMANDA_DUPLICATA = "0392cccc-2222-4000-8000-000000000001";
const DEMANDA_HISTORICA = "0392cccc-2222-4000-8000-000000000002";
const DEMANDA_INBOUND_NOVA = "0392cccc-2222-4000-8000-000000000003";

function demandasDepoisDeReaplicar(contato: string): number {
  const saida = sql(`
    begin;
    ${blocoDoApendice()}
    select count(*) from public.demandas where contact_id = '${contato}';
    rollback;
  `);
  const numeros = saida
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^\d+$/.test(l));
  const ultimo = numeros[numeros.length - 1];
  if (ultimo === undefined) {
    throw new Error(`nenhuma contagem na saída do psql: ${saida}`);
  }
  return Number(ultimo);
}

function demandasAgora(contato: string): number {
  return Number(
    lastLine(sql(`select count(*) from public.demandas where contact_id = '${contato}';`)),
  );
}

beforeAll(() => {
  seedGov();
  const contatos = `'${CT_COM_DEMANDA}', '${CT_SEM_DEMANDA}', '${CT_REABERTA}'`;
  const conversas = `'${CV_COM_DEMANDA}', '${CV_SEM_DEMANDA}', '${CV_REABERTA}'`;
  sql(`
    delete from public.demanda_conversas where conversation_id in (${conversas});
    delete from public.demandas where contact_id in (${contatos});
    delete from public.messages where conversation_id in (${conversas});
    delete from public.conversations where id in (${conversas});
    delete from public.contacts where id in (${contatos});

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT_COM_DEMANDA}', '${GOV_ORG}', 'Update nao reduplica - com demanda'),
      ('${CT_SEM_DEMANDA}', '${GOV_ORG}', 'Update nao reduplica - sem demanda'),
      ('${CT_REABERTA}', '${GOV_ORG}', 'Update nao reduplica - reaberta');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CV_COM_DEMANDA}', '${GOV_ORG}', '${CT_COM_DEMANDA}', '${GOV_SESSION}', 'open'),
      ('${CV_SEM_DEMANDA}', '${GOV_ORG}', '${CT_SEM_DEMANDA}', '${GOV_SESSION}', 'open'),
      ('${CV_REABERTA}', '${GOV_ORG}', '${CT_REABERTA}', '${GOV_SESSION}', 'open');

    -- Só o primeiro recebe mensagem: é o trigger da 0138 quem abre a demanda,
    -- pelo mesmo caminho que a entrada real usa (nada de INSERT à mão em
    -- demandas, que mentiria sobre a origem da linha).
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id,
       type, direction, status, sent_via, body, sent_at)
    values ('${GOV_ORG}', '${CV_COM_DEMANDA}', '${GOV_SESSION}', '${CT_COM_DEMANDA}',
            'text', 'inbound', 'received', 'ai', 'quero saber do meu pedido', now());

    -- A conversa reaberta: a derivada do backfill original (encerrada, e mais
    -- VELHA) e a 'inbound' que o trigger abriu quando o cliente voltou a falar.
    -- Plantadas à mão porque o backfill original não existe mais para rodar:
    -- o que importa aqui é a ORDEM de nascimento, que é o que a cura lê.
    insert into public.demandas
      (id, organization_id, contact_id, aberta_em, origem, estado, dono_kind,
       desfecho, fechada_em, created_at)
    values ('${DEMANDA_HISTORICA}', '${GOV_ORG}', '${CT_REABERTA}', now() - interval '3 days',
            'derivada', 'resolvida', 'ia', 'resolvida', now() - interval '2 days',
            now() - interval '2 days');
    insert into public.demandas (id, organization_id, contact_id, origem, estado, dono_kind)
    values ('${DEMANDA_INBOUND_NOVA}', '${GOV_ORG}', '${CT_REABERTA}', 'inbound', 'aberta', 'ia');
    insert into public.demanda_conversas (organization_id, demanda_id, conversation_id) values
      ('${GOV_ORG}', '${DEMANDA_HISTORICA}', '${CV_REABERTA}'),
      ('${GOV_ORG}', '${DEMANDA_INBOUND_NOVA}', '${CV_REABERTA}');
  `);
});

describe("re-aplicar o baseline (update.sh de um clone) não reduplica demanda", () => {
  it("precondição: o trigger da entrada abriu UMA demanda, e o outro contato não tem nenhuma", () => {
    expect(demandasAgora(CT_COM_DEMANDA)).toBe(1);
    expect(demandasAgora(CT_SEM_DEMANDA)).toBe(0);
    expect(demandasAgora(CT_REABERTA)).toBe(2);
  });

  it("1. o bloco extraído está VIVO: deriva demanda para conversa que não tem nenhuma", () => {
    expect(demandasDepoisDeReaplicar(CT_SEM_DEMANDA)).toBe(1);
  });

  it("2. e NÃO deriva uma segunda para a conversa que o trigger já cobriu", () => {
    // O defeito, se voltar, aparece aqui como 2: a linha 'inbound' do trigger
    // mais uma 'derivada' que o backfill histórico criou por cima dela.
    expect(demandasDepoisDeReaplicar(CT_COM_DEMANDA)).toBe(1);
  });

  it("3. e CURA o clone que já duplicou antes do guard existir", () => {
    sql(`
      insert into public.demandas
        (id, organization_id, contact_id, aberta_em, origem, estado, dono_kind)
      select '${DEMANDA_DUPLICATA}', '${GOV_ORG}', '${CT_COM_DEMANDA}', c.created_at,
             'derivada', 'aberta', 'ia'
        from public.conversations c where c.id = '${CV_COM_DEMANDA}';
      insert into public.demanda_conversas (organization_id, demanda_id, conversation_id)
        values ('${GOV_ORG}', '${DEMANDA_DUPLICATA}', '${CV_COM_DEMANDA}');
    `);
    try {
      expect(demandasAgora(CT_COM_DEMANDA)).toBe(2);
      expect(demandasDepoisDeReaplicar(CT_COM_DEMANDA)).toBe(1);
    } finally {
      sql(`delete from public.demandas where id = '${DEMANDA_DUPLICATA}';`);
    }
  });

  it("4. e NÃO apaga a derivada legítima, mais velha que a 'inbound' da mesma conversa", () => {
    expect(demandasDepoisDeReaplicar(CT_REABERTA)).toBe(2);
  });
});
