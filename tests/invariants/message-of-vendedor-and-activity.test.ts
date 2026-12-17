import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";

import { sql } from "./gov-helpers";

const DAYS_TRINTA = "now() - interval '30 days'";


function oneDayMoreOld(clock: string): string {
  return `(${clock}) - interval '1 day'`;
}


const LABELS = [
  "abertoA",
  "abertoB",
  "ganho",
  "perdido",
  "deOutroContato",
  "deOutraOrg",
] as const;

type Label = (typeof LABELS)[number];
type Reading = { antes: string; depois: string };

type Momento = "antes" | "depois";

interface message {

  direction?: "outbound" | "inbound";

  sentVia?: string;

  type?: string;

  metadata?: string;

  createdAt?: string;
  organizacaoDeOutra?: boolean;
}


interface Ids {
  org: string;
  outraOrg: string;
  pipeline: string;
  outraPipeline: string;
  etapa: string;
  outraEtapa: string;
  sessao: string;
  contato: string;
  outroContato: string;
  contatoDeOutraOrg: string;
  conversa: string;
  abertoA: string;
  abertoB: string;
  ganho: string;
  perdido: string;
  deOutroContato: string;
  deOutraOrg: string;
}

function sortear(): Ids {
  return {
    org: randomUUID(),
    outraOrg: randomUUID(),
    pipeline: randomUUID(),
    outraPipeline: randomUUID(),
    etapa: randomUUID(),
    outraEtapa: randomUUID(),
    sessao: randomUUID(),
    contato: randomUUID(),
    outroContato: randomUUID(),
    contatoDeOutraOrg: randomUUID(),
    conversa: randomUUID(),
    abertoA: randomUUID(),
    abertoB: randomUUID(),
    ganho: randomUUID(),
    perdido: randomUUID(),
    deOutroContato: randomUUID(),
    deOutraOrg: randomUUID(),
  };
}

function benchSQL(b: Ids, clockLocal: string, clockB: string): string {
  return `
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${b.org}', 'inv-2953-a', 'Inv 2953 A', 'Inv 2953 A'),
             ('${b.outraOrg}', 'inv-2953-b', 'Inv 2953 B', 'Inv 2953 B');
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${b.pipeline}', '${b.org}', 'Inv 2953 A', 'inv-2953-a'),
             ('${b.outraPipeline}', '${b.outraOrg}', 'Inv 2953 B', 'inv-2953-b');
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${b.etapa}', '${b.org}', '${b.pipeline}', 'Novo', 'novo', 1000),
             ('${b.outraEtapa}', '${b.outraOrg}', '${b.outraPipeline}', 'Novo', 'novo', 1000);
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${b.sessao}', '${b.org}', 'inv-2953', '\\x00'::bytea);
    insert into public.contacts (id, organization_id, display_name)
      values ('${b.contato}', '${b.org}', 'Vendedor 2953'),
             ('${b.outroContato}', '${b.org}', 'Outro contato 2953'),
             ('${b.contatoDeOutraOrg}', '${b.outraOrg}', 'Contato da outra organização');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${b.conversa}', '${b.org}', '${b.contato}', '${b.sessao}', 'open');
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, contact_id, title, status, lost_reason, closed_at, last_activity_at, position_in_stage)
      values
        ('${b.abertoA}', '${b.org}', '${b.pipeline}', '${b.etapa}', '${b.contato}',
         'Aberto A', 'open', null, null, ${clockLocal}, 1000),
        ('${b.abertoB}', '${b.org}', '${b.pipeline}', '${b.etapa}', '${b.contato}',
         'Aberto B', 'open', null, null, ${clockB}, 2000),
        ('${b.ganho}', '${b.org}', '${b.pipeline}', '${b.etapa}', '${b.contato}',
         'Ganho', 'won', null, now(), ${clockLocal}, 3000),
        ('${b.perdido}', '${b.org}', '${b.pipeline}', '${b.etapa}', '${b.contato}',
         'Perdido', 'lost', 'no_response', now(), ${clockLocal}, 4000),
        ('${b.deOutroContato}', '${b.org}', '${b.pipeline}', '${b.etapa}', '${b.outroContato}',
         'Aberto de outro contato', 'open', null, null, ${clockLocal}, 5000),
        ('${b.deOutraOrg}', '${b.outraOrg}', '${b.outraPipeline}', '${b.outraEtapa}', '${b.contatoDeOutraOrg}',
         'Aberto na outra organização', 'open', null, null, ${clockLocal}, 6000);`;
}


function messageSQL(b: Ids, m: message): string {
  return `
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, created_at, metadata)
    values ('${m.organizacaoDeOutra ? b.outraOrg : b.org}', '${b.conversa}', '${b.sessao}', '${b.contato}',
            '${m.type ?? "text"}', '${m.direction ?? "outbound"}', 'sent', '${m.sentVia ?? "user"}',
            ${m.createdAt ?? "now()"}, ${m.metadata ?? "'{}'"}::jsonb);`;
}

interface BenchMeasurement {

  relogios: Map<Label, Reading>;

  candidatos: Record<Momento, LeadCandidate[]>;
  ids: Ids;
}

function measureWithRouter(
  m: message,
  opts: { relogio?: string; relogioDeB?: string } = {},
): BenchMeasurement {
  const b = sortear();
  const clockLocal = opts.relogio ?? DAYS_TRINTA;
  const clockB = opts.relogioDeB ?? oneDayMoreOld(clockLocal);



  const map = LABELS.map((r) => `('${r}', '${b[r]}'::uuid)`).join(",\n        ");

  const reading = (moment: string): string => `
    select 'relogio|${moment}|' || v.rotulo || '|' || coalesce(l.last_activity_at::text, 'NULO')
      from (values
        ${map}
      ) as v(rotulo, id)
      join public.crm_leads l on l.id = v.id
     order by v.rotulo;

    select 'cand|${moment}|' || l.id || '|' || l.organization_id || '|' || l.pipeline_id || '|' || l.status
           || '|' || coalesce(extract(epoch from l.last_activity_at)::text, 'NULO')
           || '|' || extract(epoch from l.created_at)::text
      from public.crm_leads l
     where l.contact_id = '${b.contato}'
       and l.status = 'open'
     order by l.id;`;

  const output = sql(`
    begin;

    ${benchSQL(b, clockLocal, clockB)}

    ${reading("antes")}

    ${messageSQL(b, m)}

    ${reading("depois")}

    rollback;
  `);

  const relogios = new Map<Label, Reading>();
  const candidates: Record<Momento, LeadCandidate[]> = { antes: [], depois: [] };

  for (const row of output.split("\n")) {
    const fields = row.split("|");
    const type = fields[0];
    const moment = fields[1];
    if (moment !== "antes" && moment !== "depois") continue;

    if (type === "relogio") {
      const label = fields[2] as Label;
      const current = relogios.get(label) ?? { antes: "", depois: "" };
      current[moment] = fields[3] ?? "";
      relogios.set(label, current);
      continue;
    }

    if (type === "cand") {
      candidates[moment].push({
        id: fields[2]!,
        organization_id: fields[3]!,
        pipeline_id: fields[4]!,
        status: fields[5] as LeadCandidate["status"],
        last_activity_at: fields[6] === "NULO" ? null : new Date(Number(fields[6]) * 1000).toISOString(),
        created_at: new Date(Number(fields[7]) * 1000).toISOString(),
      });
    }
  }

  return { relogios, candidatos: candidates, ids: b };
}


function measure(m: message, clock: string = DAYS_TRINTA): Map<Label, Reading> {
  return measureWithRouter(m, { relogio: clock }).relogios;
}

function check(reading: Map<Label, Reading>, moveram: readonly Label[]): void {
  expect(
    [...reading.keys()].sort(),
    "a bancada não foi lida inteira — algum negócio não existe, e o caso abaixo passaria por vacuidade",
  ).toEqual([...LABELS].sort());

  for (const label of LABELS) {
    const { antes: before, depois: after } = reading.get(label)!;


    expect(before, `${label} sem leitura de partida`).not.toBe("");
    expect(before, `${label} nasceu sem relógio — a bancada não montou o caso`).not.toBe("NULO");
    expect(after, `${label} sem leitura final`).not.toBe("");
    if (moveram.includes(label)) {
      expect(
        after,
        `${label} NÃO andou com a fala do vendedor — é o defeito da issue #2953: o radar de risco segue marcando negócio trabalhado como frio`,
      ).not.toBe(before);
    } else {
      expect(after, `${label} andou e não podia`).toBe(before);
    }
  }
}

const OTOPOABERTODOCONTACT = ["abertoA"] as const;

describe("0686 · the seller's message is a business activity", () => {
  it("(1) speaks via the CRM Inbox (sent_via='user'): stamps the open TOP of the contact, and only it", () => {
    check(measure({ sentVia: "user", direction: "outbound" }), OTOPOABERTODOCONTACT);
  });

  it("(2) speaks through the connected device (sent_via='external_device'): stamps the open top of the contact", () => {
    check(measure({ sentVia: "external_device", direction: "outbound" }), OTOPOABERTODOCONTACT);
  });

  it("(3) speaks in the old CRM sending vocabulary (sent_via='crm'): stamps the open top of the contact", () => {
    check(measure({ sentVia: "crm", direction: "outbound" }), OTOPOABERTODOCONTACT);
  });

  it("(4) AI message (sent_via='ai') does not stamp: the business clock belongs to PEOPLE", () => {
    check(measure({ sentVia: "ai", direction: "outbound" }), []);
  });

  it("(5) automation message (sent_via='automation') does not stamp", () => {
    check(measure({ sentVia: "automation", direction: "outbound" }), []);
  });

  it("(6) emoji reaction (type='reaction') is not speech", () => {
    check(measure({ sentVia: "external_device", type: "reaction" }), []);
  });

  it("(7) system warning (sent_via='system', type='system') is not speech", () => {
    check(measure({ sentVia: "system", type: "system" }), []);
  });

  it("(8) imported history (metadata.historico_importado='true') is not currently supported", () => {
    check(
      measure({ sentVia: "external_device", metadata: `'{"historico_importado": "true"}'` }),
      [],
    );
  });

  it("(8b) history imported also in boolean form (metadata.historico_importado=true)", () => {
    check(measure({ sentVia: "external_device", metadata: `'{"historico_importado": true}'` }), []);
  });

  it("(9) the CUSTOMER's speech (inbound) is not the seller's job: whoever waits for a response is the risk that the radar should show", () => {
    check(measure({ sentVia: "external_device", direction: "inbound" }), []);
  });

  it("(10) sending from ANOTHER organization does not go through the tenant, even pointing to the SAME contact", () => {
    const other = measure({ sentVia: "user", direction: "outbound", organizacaoDeOutra: true });
    check(other, []);



    const same = measure({ sentVia: "user", direction: "outbound" });
    check(same, OTOPOABERTODOCONTACT);
  });

  it("(11) the date NEVER goes backwards: deal with a NEWER watch that the message remains untouched", () => {
    check(
      measure(
        { sentVia: "user", direction: "outbound", createdAt: "now() - interval '10 days'" },
        "now() - interval '1 hour'",
      ),
      [],
    );
  });

  it("(11b) and the same human sending stamps the OLD watch business — the ruler in case (11) has two sides", () => {
    check(
      measure(
        { sentVia: "user", direction: "outbound", createdAt: "now() - interval '10 days'" },
        "now() - interval '30 days'",
      ),
      OTOPOABERTODOCONTACT,
    );
  });

  it("(12) two openings of DIFFERENT clocks: the speech stamps ONLY the top and the router continues in the SAME business", () => {
    const measurement = measureWithRouter({ sentVia: "user", direction: "outbound" });

    expect(
      resolveActiveLeadForContact(measurement.candidatos.antes),
      "a bancada nasceu empatada — sem topo único não há ordem a preservar",
    ).toEqual({ routed: true, leadId: measurement.ids.abertoA });

    expect(
      resolveActiveLeadForContact(measurement.candidatos.depois),
      "a fala do vendedor derrubou o roteador para `ambiguous_open_leads` — a ordem entre os abertos não se preservou",
    ).toEqual({ routed: true, leadId: measurement.ids.abertoA });



    expect(measurement.relogios.get("abertoA")!.depois).not.toBe(measurement.relogios.get("abertoA")!.antes);
    expect(
      measurement.relogios.get("abertoB")!.depois,
      "o TOPO era o `abertoA` e o `abertoB` andou junto — o gatilho voltou a carimbar todos os abertos",
    ).toBe(measurement.relogios.get("abertoB")!.antes);
  });

  it("(13) two open TIED: the speech stamps NOTHING and the ambiguity remains exactly as it was", () => {
    const measurement = measureWithRouter(
      { sentVia: "user", direction: "outbound" },
      { relogioDeB: DAYS_TRINTA },
    );



    const ambiguidade = {
      routed: false,
      reason: "ambiguous_open_leads",
      candidateIds: measurement.candidatos.antes.map((c) => c.id),
    };
    expect(resolveActiveLeadForContact(measurement.candidatos.antes)).toEqual(ambiguidade);

    expect(
      measurement.relogios.get("abertoA")!.depois,
      "o `abertoA` andou num contato com o topo EMPATADO — o gatilho arbitrou uma ambiguidade",
    ).toBe(measurement.relogios.get("abertoA")!.antes);
    expect(
      measurement.relogios.get("abertoB")!.depois,
      "o `abertoB` andou num contato com o topo EMPATADO — o gatilho arbitrou uma ambiguidade",
    ).toBe(measurement.relogios.get("abertoB")!.antes);


    expect(resolveActiveLeadForContact(measurement.candidatos.depois)).toEqual(ambiguidade);
  });

  it("(14) two opens separated by MICROseconds in the same millisecond: draw for the router, and the speech stamps NOTHING", () => {
    const base = "date_trunc('milliseconds', now() - interval '30 days') + interval '250 microseconds'";
    const measurement = measureWithRouter(
      { sentVia: "user", direction: "outbound" },
      { relogio: `(${base}) + interval '500 microseconds'`, relogioDeB: base },
    );


    expect(
      measurement.relogios.get("abertoA")!.antes,
      "a bancada nasceu com os dois relógios iguais no microssegundo — o caso não mediria a precisão",
    ).not.toBe(measurement.relogios.get("abertoB")!.antes);


    const ambiguidade = {
      routed: false,
      reason: "ambiguous_open_leads",
      candidateIds: measurement.candidatos.antes.map((c) => c.id),
    };
    expect(resolveActiveLeadForContact(measurement.candidatos.antes)).toEqual(ambiguidade);



    expect(
      measurement.relogios.get("abertoA")!.depois,
      "o `abertoA` andou num empate de milissegundo — o gatilho comparou em microssegundos e arbitrou a ambiguidade do roteador",
    ).toBe(measurement.relogios.get("abertoA")!.antes);
    expect(measurement.relogios.get("abertoB")!.depois).toBe(measurement.relogios.get("abertoB")!.antes);

    expect(resolveActiveLeadForContact(measurement.candidatos.depois)).toEqual(ambiguidade);
  });
});
