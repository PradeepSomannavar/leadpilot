import { beforeAll, describe, expect, it } from "vitest";

import { PROVEDORES_DE_COBRANCA } from "@/lib/cobranca/vocabulario";

import { countAs, sql } from "./gov-helpers";
import { criarOrg, criarUsuarios, erroDe, numero, uuid, valor, vincular } from "./cobranca-helpers";

const P = "c0b3a001-0000-4000-8000";
const ORG = uuid(P, 1);
const VIEWER = uuid(P, 11);


function event(provider: string, externalId: string, org: string | null = null): string {
  return `insert into public.webhook_events_log (organization_id, provider, raw_body, external_id, event_type, status)
    values (${org === null ? "null" : `'${org}'`}, '${provider}',
            '{"id":"${externalId}","type":"invoice.paid"}', '${externalId}', 'invoice.paid', 'received')`;
}

beforeAll(() => {
  criarUsuarios([[VIEWER, "viewer-a-0601@invariant.test"]]);
  criarOrg(ORG, "cob-webhook-a");
  vincular(VIEWER, ORG, "viewer");
});

describe("webhook_events_log supports billing providers", () => {
  it("⭐ every charging vocabulary provider is included in the file", () => {
    expect(PROVEDORES_DE_COBRANCA.length).toBeGreaterThan(0);
    for (const providerLocal of PROVEDORES_DE_COBRANCA) {
      expect(erroDe(`${event(providerLocal, `evt_aceito_${providerLocal}`)};`), providerLocal).toBe("");
    }
  });

  it("control: outside provider continues to be refused by CHECK", () => {
    const e = erroDe(`${event("mercadopago", "evt_recusado")};`);
    expect(e).toContain("23514");
    expect(e).toContain("webhook_events_log_provider_check");
  });
});

describe("inv. 8 — one billing event, one line", () => {
  it("⭐ the same event from the same provider is 23505 in the billing index", () => {
    sql(`${event("stripe", "evt_repetido")};`);
    const e = erroDe(`${event("stripe", "evt_repetido")};`);
    expect(e).toContain("23505");
    expect(e).toContain("uniq_webhook_events_log_cobranca");
    expect(
      numero(`select count(*) from public.webhook_events_log where provider = 'stripe' and external_id = 'evt_repetido';`),
    ).toBe(1);
  });

  it("the same id on another billing provider is another event", () => {
    sql(`${event("stripe", "evt_dos_dois")};`);
    expect(erroDe(`${event("asaas", "evt_dos_dois")};`)).toBe("");
  });

  it("control: the index is partial — the channel file continues to accept repeated ids", () => {
    sql(`${event("generic", "evt_de_canal", ORG)};`);
    expect(erroDe(`${event("generic", "evt_de_canal", ORG)};`)).toBe("");
    expect(
      numero(`select count(*) from public.webhook_events_log where provider = 'generic' and external_id = 'evt_de_canal';`),
    ).toBe(2);
  });

  it("the index is unique and has the spec predicate", () => {
    const def = valor(`select pg_get_indexdef('public.uniq_webhook_events_log_cobranca'::regclass);`);
    expect(def).toContain("CREATE UNIQUE INDEX");
    expect(def).toContain("(provider, external_id)");
    expect(def).toContain("'stripe'::text, 'asaas'::text");
  });
});

describe("inv. 1 (part of file) — tenant does not read the billing line", () => {
  it("⭐ A viewer reads 0 lines with provider stripe or asaas", () => {
    sql(`${event("stripe", "evt_invisivel")}; ${event("asaas", "evt_invisivel")};`);
    expect(
      numero(`select count(*) from public.webhook_events_log where provider in ('stripe', 'asaas');`),
    ).toBeGreaterThanOrEqual(2);
    expect(
      countAs(VIEWER, `select count(*) from public.webhook_events_log where provider in ('stripe', 'asaas');`),
    ).toBe(0);
  });

  it("control: the same viewer reads the channel line of the org itself (the probe sees it)", () => {
    sql(`${event("generic", "evt_visivel", ORG)};`);
    expect(countAs(VIEWER, `select count(*) from public.webhook_events_log where external_id = 'evt_visivel';`)).toBe(1);
  });
});
