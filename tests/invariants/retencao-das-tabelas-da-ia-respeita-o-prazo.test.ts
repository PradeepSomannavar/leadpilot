import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "05870587-2222-4000-8000-000000000001";
const CONTACT = "05870587-2222-4000-8000-000000000002";
const SESSION = "05870587-2222-4000-8000-000000000003";

const account = (q: string): number => Number(lastLine(sql(q)));

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'org-retencao-0587-prazo', 'Org Retencao 0587 Prazo LTDA', 'Org 0587 Prazo')
      on conflict (id) do nothing;
    insert into contacts (id, organization_id, name, phone_number)
      values ('${CONTACT}', '${ORG}', 'Lead 0587 Prazo', '+5511900587101')
      on conflict (id) do nothing;
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
      values ('${SESSION}', '${ORG}', '\\x00', 'retencao-0587-prazo')
      on conflict (id) do nothing;
  `);
});

beforeEach(() => {
  sql(`
    delete from lead_checkpoints where organization_id = '${ORG}';
    delete from pacing_ledger where organization_id = '${ORG}';
    delete from outbound_copies where organization_id = '${ORG}';
    delete from llm_calls where organization_id = '${ORG}';
  `);
});

describe("AI telemetry — standard 400, floor 100", () => {
  const rows = (...idades: number[]) =>
    sql(`
      insert into llm_calls (organization_id, provider, model, created_at)
      select '${ORG}', 'anthropic', 'claude', now() - make_interval(days => d) from unnest(array[${idades.join(",")}]) d;
    `);
  const restam = () =>
    sql(`select string_agg((extract(day from now() - created_at))::int::text, ',' order by created_at)
           from llm_calls where organization_id = '${ORG}'`);

  it("term 200: the 150-day period stays, the 250-day period leaves", () => {
    rows(250, 150);
    expect(account(`select public.fn_expurgar_telemetria_de_ia_vencida(200, 10000)`)).toBe(1);
    expect(restam()).toBe("150");
  });

  it("null is the default of 400: the one with 350 days stays, the one with 450 leaves", () => {
    rows(450, 350);
    expect(account(`select public.fn_expurgar_telemetria_de_ia_vencida(null, 10000)`)).toBe(1);
    expect(restam()).toBe("350");
  });
});

describe("shipping rate — standard 2, floor 2", () => {


  const sends = (...idadesInHours: number[]) =>
    sql(`
      insert into pacing_ledger (organization_id, channel_session_id, sent_at)
      select '${ORG}', '${SESSION}', now() - make_interval(hours => h) from unnest(array[1, ${idadesInHours.join(",")}]) h;
    `);
  const restam = () => account(`select count(*) from pacing_ledger where organization_id = '${ORG}'`);

  it("deadline 5: the 4-day period stays, the 6-day period leaves", () => {
    sends(6 * 24, 4 * 24);
    expect(account(`select public.fn_expurgar_ritmo_de_envio_vencido(5, 10000)`)).toBe(1);
    expect(restam()).toBe(2);
  });

  it("null is the default of 2: the 36-hour one stays, the 3-day one leaves", () => {
    sends(3 * 24, 36);
    expect(account(`select public.fn_expurgar_ritmo_de_envio_vencido(null, 10000)`)).toBe(1);
    expect(restam()).toBe(2);
  });
});

describe("copies sent — standard 30, floor 7 (outside the 20 window)", () => {


  const copias = (...idades: number[]) =>
    sql(`
      insert into outbound_copies (organization_id, channel_session_id, normalized_text, normalized_hash, sent_at)
      select '${ORG}', '${SESSION}', 'janela ' || g, md5('janela ' || g), now() - make_interval(days => 1, secs => g)
        from generate_series(1, 20) g;
      insert into outbound_copies (organization_id, channel_session_id, normalized_text, normalized_hash, sent_at)
      select '${ORG}', '${SESSION}', 'caso ' || d, md5('caso ' || d), now() - make_interval(days => d)
        from unnest(array[${idades.join(",")}]) d;
    `);
  const restam = () =>
    sql(`select string_agg(normalized_text, ',' order by sent_at)
           from outbound_copies where organization_id = '${ORG}' and normalized_text like 'caso %'`);

  it("deadline 15: the 10-day period stays, the 20-day period leaves", () => {
    copias(20, 10);
    expect(account(`select public.fn_expurgar_copias_enviadas_vencidas(15, 10000)`)).toBe(1);
    expect(restam()).toBe("caso 10");
  });

  it("null is the default of 30: the 25-day one stays, the 35-day one goes", () => {
    copias(35, 25);
    expect(account(`select public.fn_expurgar_copias_enviadas_vencidas(null, 10000)`)).toBe(1);
    expect(restam()).toBe("caso 25");
  });
});

describe("checkpoints overcome — standard 180, floor 30", () => {


  const checkpoints = (...idades: number[]) =>
    sql(`
      insert into lead_checkpoints (organization_id, contact_id, created_at)
      select '${ORG}', '${CONTACT}', now() - make_interval(days => d) from unnest(array[${idades.join(",")}, 1]) d;
    `);
  const restam = () =>
    sql(`select string_agg((extract(day from now() - created_at))::int::text, ',' order by created_at)
           from lead_checkpoints where organization_id = '${ORG}'`);

  it("term 60: the 45-day period stays, the 75-day period leaves", () => {
    checkpoints(75, 45);
    expect(account(`select public.fn_expurgar_checkpoints_superados(60, 10000)`)).toBe(1);
    expect(restam()).toBe("45,1");
  });

  it("null is the default of 180: the one with 150 days stays, the one with 210 leaves", () => {
    checkpoints(210, 150);
    expect(account(`select public.fn_expurgar_checkpoints_superados(null, 10000)`)).toBe(1);
    expect(restam()).toBe("150,1");
  });
});
