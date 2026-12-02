import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";


const TYPES: Array<[tipo: string, quebraOSilencio: boolean, porque: string]> = [
  ["ai_turn", true, "a IA falou com o cliente"],
  ["note", true, "alguém registrou trabalho no negócio"],
  ["lead_edited", true, "humano mexeu nos dados"],
  ["stage_changed", true, "humano moveu o negócio"],
  ["next_action_approved", true, "humano decidiu agir"],
  ["send_vetoed", false, "o envio não chegou ao cliente"],
  ["handoff_triggered", false, "passar para humano é promessa, não atendimento"],
  ["next_action_dismissed", false, "decidiu NÃO agir: fica sem próximo passo"],
  ["lead_cooled", false, "É A OBSERVAÇÃO DO SILÊNCIO — o caso que motivou tudo"],
  ["lead_reactivated", false, "observação de sistema, ninguém falou com ninguém"],
];

function measureClock(type: string): { antes: string; depois: string } {
  const org = randomUUID();
  const pipe = randomUUID();
  const stage = randomUUID();
  const lead = randomUUID();
  const output = sql(`
    begin;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${org}', 'relogio-${type}', 'Relogio ${type}', 'Relogio ${type}');
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${pipe}', '${org}', 'Relogio', 'relogio');
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${stage}', '${org}', '${pipe}', 'Novo', 'novo', 1000);
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, last_activity_at, position_in_stage)
      values ('${lead}', '${org}', '${pipe}', '${stage}', 'frio',
              now() - interval '30 days', 1000);

    select last_activity_at from public.crm_leads where id = '${lead}';

    insert into public.crm_lead_activities
      (organization_id, lead_id, type, source_module, source_id, performed_at, actor_kind, evidence)
      values ('${org}', '${lead}', '${type}', 'crm', '${lead}', now(), 'system', '{}'::jsonb);

    select last_activity_at from public.crm_leads where id = '${lead}';
    rollback;
  `);
  const rows = output.split("\n").filter((l) => l.includes("+00"));
  return { antes: rows[0] ?? "", depois: rows[1] ?? "" };
}

describe("0079 · the silent clock", () => {
  afterEach(() => {
    sql(`analyze public.crm_leads;`);
  });

  for (const [type, breaksSilence, why] of TYPES) {
    it(`${type}: ${breaksSilence ? "ANDA" : "não anda"} — ${why}`, () => {
      const { antes: before, depois: after } = measureClock(type);


      expect(before).not.toBe("");
      expect(after).not.toBe("");
      if (breaksSilence) expect(after).not.toBe(before);
      else expect(after).toBe(before);
    });
  }

  it("the cycle does NOT self-destruct: observing silence does not break it", () => {
    const { antes: before, depois: after } = measureClock("lead_cooled");
    const age = (iso: string): number => (Date.now() - new Date(iso).getTime()) / 3_600_000;
    expect(age(before)).toBeGreaterThan(700);
    expect(after).toBe(before);
  });
});
