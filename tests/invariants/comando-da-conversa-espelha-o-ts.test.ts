import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { comandoDaConversa, type FatosDoComando } from "@/lib/inbox/comando-da-conversa";

import { sql } from "./gov-helpers";

const RAIZ = join(__dirname, "..", "..");
/** Relógio FIXO nos dois lados. Dois relógios fariam a fronteira falhar sozinha. */
const AGORA = "2026-08-30T12:00:00Z";
const AGORA_DATE = new Date(AGORA);

const DONO = "11111111-1111-4111-8111-111111111111";
const ORG = "aaaaaaaa-0000-4000-8000-00000000cd01";

const SILENCIOS: Array<[rotulo: string, valor: string | null]> = [
  ["nulo", null],
  ["menos_infinito", "-infinity"],
  ["passado", "2026-08-30T11:59:59Z"],
  ["fronteira", "2026-08-30T12:00:00Z"],
  ["futuro", "2026-08-30T12:00:01Z"],
  ["infinito", "infinity"],
];

function statusDoCheck(): string[] {
  const bruto = sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_attribute a on a.attrelid = c.oid and a.attnum = any(k.conkey)
      where k.contype = 'c' and c.relname = 'conversations' and a.attname = 'status'`,
  );
  const valores = [...bruto.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!);
  return [...new Set(valores)].sort();
}

describe("comando da conversa: o banco espelha o TypeScript", () => {
  const STATUS = statusDoCheck();

  it("o domínio de status veio do CHECK, e não de uma lista digitada aqui", () => {
    // Se esta asserção cair, o corpus abaixo encolheu sem ninguém notar — e um
    // corpus menor fica verde por não testar, que é o pior tipo de verde.
    expect(STATUS.length).toBeGreaterThanOrEqual(6);
    expect(STATUS).toContain("open");
    expect(STATUS).toContain("closed");
  });

  it("A — o espaço de entrada INTEIRO dá a mesma resposta nos dois lados", () => {
    const casos: Array<{ fatos: FatosDoComando; chave: string }> = [];
    for (const status of STATUS) {
      for (const dono of [null, DONO]) {
        for (const [rotulo, silencio] of SILENCIOS) {
          for (const fh of [false, true]) {
            for (const ib of [false, true]) {
             for (const gr of [false, true]) {
              casos.push({
                chave: `${status}|${dono ? "dono" : "sem"}|${rotulo}|fh=${fh}|ib=${ib}|grupo=${gr}`,
                fatos: {
                  status,
                  assigned_to_user_id: dono,
                  bot_silenced_until: silencio,
                  force_human: fh,
                  is_blocked: ib,
                  // Grupo (migration 0482): sem dono é sempre 'aguardando'.
                  is_group: gr,
                  automaticoDaOrg: true,
                },
              });
             }
            }
          }
        }
      }
    }
    expect(casos).toHaveLength(STATUS.length * 2 * SILENCIOS.length * 2 * 2 * 2);

    const values = casos
      .map((c, i) => {
        const f = c.fatos;
        const s = f.bot_silenced_until === null ? "null" : `'${f.bot_silenced_until}'`;
        const d = f.assigned_to_user_id === null ? "null" : `'${f.assigned_to_user_id}'`;
        return `(${i}, '${f.status}', ${d}::uuid, ${s}::timestamptz, ${f.force_human}, ${f.is_blocked}, ${f.is_group})`;
      })
      .join(",\n");

    const saida = sql(
      `select i || '=' || public.fn_comando_da_conversa(st, dono, sil, fh, ib, '${AGORA}'::timestamptz, gr)
         from (values\n${values}\n) as t(i, st, dono, sil, fh, ib, gr) order by i`,
    );
    const doBanco = new Map(
      saida
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [i, v] = l.split("=");
          return [Number(i), v!] as const;
        }),
    );
    expect(doBanco.size).toBe(casos.length);

    const divergentes: string[] = [];
    casos.forEach((c, i) => {
      const ts = comandoDaConversa(c.fatos, AGORA_DATE).comando.quem;
      const bd = doBanco.get(i);
      if (ts !== bd) divergentes.push(`${c.chave}: ts=${ts} banco=${bd}`);
    });
    expect(divergentes, `TS e banco discordam em ${divergentes.length} caso(s)`).toEqual([]);
  });

  it("B — o CALL SITE também espelha: comando_da_conversa(c) sobre linhas reais", () => {
    const linhas = [
      { n: 1, status: "open", dono: null, sil: null, fh: false, ib: false },
      { n: 2, status: "open", dono: null, sil: null, fh: true, ib: false },
      { n: 3, status: "open", dono: null, sil: null, fh: false, ib: true },
      { n: 4, status: "open", dono: null, sil: "infinity", fh: false, ib: false },
      { n: 5, status: "open", dono: DONO, sil: "infinity", fh: false, ib: false },
      { n: 6, status: "closed", dono: null, sil: null, fh: false, ib: false },
      { n: 7, status: "pending", dono: null, sil: null, fh: false, ib: false },
      { n: 8, status: "resolved", dono: null, sil: null, fh: false, ib: false },
      // Grupo (migration 0482): o wrapper tem de passar `c.is_group` — sem dono,
      // 'aguardando'; com dono, 'humano'; fechado, 'encerrada'.
      { n: 9, status: "open", dono: null, sil: null, fh: false, ib: false, grupo: true },
      { n: 10, status: "open", dono: DONO, sil: null, fh: false, ib: false, grupo: true },
      { n: 11, status: "closed", dono: null, sil: null, fh: false, ib: false, grupo: true },
    ];

    sql(`
      delete from conversations where organization_id = '${ORG}';
      delete from contacts where organization_id = '${ORG}';
      update public.ai_agents set published_version_id = null where organization_id = '${ORG}';
      delete from public.ai_agent_versions where organization_id = '${ORG}';
      delete from public.ai_agents where organization_id = '${ORG}';
      delete from channel_sessions where organization_id = '${ORG}';
      delete from organizations where id = '${ORG}';
      insert into auth.users (id, email)
        values ('${DONO}', 'dono-espelho@deskcomm.test') on conflict (id) do nothing;
      insert into organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'espelho-comando', 'Espelho LTDA', 'Espelho');
      insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
        values ('${ORG}', '${ORG}', '\\x00', 'espelho-sess');
      -- A organização deste bloco TEM agente publicado, e isso passou a ser
      -- medição, não suposição: desde a issue #4012 o wrapper devolve ninguém
      -- (e não automático) para conversa sem dono numa org SEM agente, e o
      -- automaticoDaOrg: true que este bloco passa ao TS só é honesto se o
      -- banco disser o mesmo. Sem estas linhas o bloco mediria a divergência
      -- nova em vez do que veio medir (o bit do contato, o grupo, o dono).
      -- A versão é publicada NA SESSÃO das conversas: a segunda metade da #4012
      -- pergunta pelo NÚMERO (fn_automatico_da_conversa), e sem agente nesta
      -- sessão o wrapper responderia aguardando por um fato que este bloco
      -- também não veio medir.
      -- A ordem é agente -> versão -> ponteiro: as duas FKs se cruzam.
      insert into ai_agents (id, organization_id, name, system_prompt)
        values ('aaaaaaaa-0000-4000-8000-00000000ba01', '${ORG}', 'Espelho', 'prompt');
      insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, published_at)
        values ('aaaaaaaa-0000-4000-8000-00000000ba02', '${ORG}', 'aaaaaaaa-0000-4000-8000-00000000ba01',
                1, 'prompt', 'anthropic', 'claude-sonnet-4-6', '${ORG}', 'published', now());
      update ai_agents set published_version_id = 'aaaaaaaa-0000-4000-8000-00000000ba02'
       where id = 'aaaaaaaa-0000-4000-8000-00000000ba01';
      ${linhas
        .map(
          (l) => `
      insert into contacts (id, organization_id, force_human, is_blocked)
        values ('aaaaaaaa-0000-4000-8000-00000000c${String(l.n).padStart(3, "0")}', '${ORG}', ${l.fh}, ${l.ib});
      insert into conversations (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, bot_silenced_until, is_group, group_chat_id)
        values ('aaaaaaaa-0000-4000-8000-00000000e${String(l.n).padStart(3, "0")}', '${ORG}',
                'aaaaaaaa-0000-4000-8000-00000000c${String(l.n).padStart(3, "0")}', '${ORG}', '${l.status}',
                ${l.dono ? `'${l.dono}'` : "null"}, ${l.sil ? `'${l.sil}'` : "null"},
                ${l.grupo === true}, ${l.grupo === true ? `'${l.n}@g.us'` : "null"});`,
        )
        .join("\n")}
    `);

    const saida = sql(
      `select right(c.id::text, 3) || '=' || public.comando_da_conversa(c)
         from conversations c where c.organization_id = '${ORG}' order by c.id`,
    );
    const doBanco = new Map(
      saida
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          const [k, v] = l.split("=");
          return [Number(k), v!] as const;
        }),
    );
    expect(doBanco.size).toBe(linhas.length);

    for (const l of linhas) {
      const ts = comandoDaConversa(
        {
          status: l.status,
          assigned_to_user_id: l.dono,
          bot_silenced_until: l.sil,
          force_human: l.fh,
          is_blocked: l.ib,
          is_group: l.grupo === true,
          automaticoDaOrg: true,
          // O número do fixture tem agente publicado (ver o insert acima): o
          // fato por número não rebaixa nenhuma das linhas abaixo.
          automaticoDaConversa: true,
        },
        // O wrapper usa `now()` do banco; estas linhas não ficam na fronteira do
        // relógio de propósito (só `infinity`/`null`), então a comparação é estável.
        new Date(),
      ).comando.quem;
      expect(doBanco.get(l.n), `linha ${l.n} (${l.status}, fh=${l.fh}, ib=${l.ib})`).toBe(ts);
    }
  });

  it("C — quem o banco chama de 'automatico', o MOTOR realmente atende", () => {
    const handoff = readFileSync(join(RAIZ, "lib/agent-engine/agent/human-handoff.ts"), "utf8");
    const corpo = handoff.slice(handoff.indexOf("export async function isLeadInHandoff"));
    const predicado = corpo.slice(corpo.indexOf("`") + 1, corpo.indexOf("[tenantId, leadId]"));
    const sqlDoMotor = predicado
      .slice(0, predicado.lastIndexOf("`"))
      .replace(/\$1/g, `'${ORG}'`)
      .replace(/\$2/g, "c.id")
      .trim()
      .replace(/,\s*$/, "");
    expect(sqlDoMotor, "o SQL do motor não foi extraído — o formato do fonte mudou").toContain(
      "bot_silenced_until",
    );

    const antesDoSend = readFileSync(
      join(RAIZ, "lib/agent-engine/guardrails/before-send.ts"),
      "utf8",
    );
    expect(
      antesDoSend,
      "o stopGate mudou de forma — reveja este bloco antes de confiar nele",
    ).toContain("is_blocked or force_human");

    // Para cada conversa com `comando_da_conversa = 'automatico'`, o motor tem de
    // concordar: sem handoff no lead E sem parada dura no contato.
    const conflitos = sql(
      `select coalesce(string_agg(right(v.id::text, 3), ','), '')
         from conversations v
         join contacts c on c.id = v.contact_id
        where v.organization_id = '${ORG}'
          and public.comando_da_conversa(v) = 'automatico'
          and (
            (c.force_human or exists (
               select 1 from conversations w
                where w.organization_id = '${ORG}' and w.contact_id = c.id
                  and w.bot_silenced_until is not null and w.bot_silenced_until > now()))
            or (c.is_blocked or c.force_human)
          )`,
    ).trim();
    expect(
      conflitos,
      `o banco diz 'automatico' em conversa(s) que o motor recusa: ${conflitos}`,
    ).toBe("");
  });

  it("D — o chip do cabeçalho tem rótulo para TODO status do CHECK", () => {
    const fonte = readFileSync(join(RAIZ, "components/inbox/ConversationHeader.tsx"), "utf8");
    const bloco = fonte.slice(
      fonte.indexOf("const STATUS_LABEL"),
      fonte.indexOf("};", fonte.indexOf("const STATUS_LABEL")),
    );
    const semComentarios = bloco.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    for (const st of STATUS) {
      expect(semComentarios, `STATUS_LABEL não cobre '${st}' — o call site é '?? status'`).toMatch(
        new RegExp(`\\b${st}\\s*:`),
      );
    }
  });
});
