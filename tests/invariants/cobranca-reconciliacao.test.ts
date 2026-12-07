import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { subscribe, asAnon, asServer, asUser, createOrganization, createPlan, errorFrom, uuid, value } from "./cobranca-helpers";

const P = "c0b3a002-0000-4000-8000";
const PLAN = uuid(P, 101);
const NEVER_READ = uuid(P, 1);
const CANCELED_SUSPENDED = uuid(P, 2);
const CANCELED_CHECKOUT_RECENT = uuid(P, 3);
const CANCELED_OLD = uuid(P, 4);
const WITHOUTPROVEDOR = uuid(P, 5);
const READ_NOW = uuid(P, 6);
const NOTICE_END = uuid(P, 7);
const ONLY_WON = uuid(P, 8);
const READ_AGO_7_H = uuid(P, 9);
const CANCELED_ADMINISTRATIVE = uuid(P, 10);

function withProvider(
  org: string,
  n: number,
  state: string,
  o: { relidaHa?: string; aviso?: string; checkoutHa?: string } = {},
): void {
  const ago = (interval?: string) => (interval ? `now() - interval '${interval}'` : "null");
  sql(`insert into public.cobranca_assinaturas
         (organization_id, plano_id, estado, provedor, provedor_cliente_id, modo, relida_em, ultimo_aviso, checkout_expira_em)
       values ('${org}', '${PLAN}', '${state}', 'stripe', 'cus_rec_${n}', 'teste', ${ago(o.relidaHa)},
               ${o.aviso ? `'${o.aviso}'` : "null"}, ${ago(o.checkoutHa)});`);
}


function suspend(org: string, kind: "administrativa" | "cobranca"): void {
  sql(`update public.organizations set status = 'suspended', suspended_kind = '${kind}', suspended_at = now()
        where id = '${org}';`);
}


function selected(): Map<string, boolean> {
  const raw = value(
    asServer(
      `select coalesce(string_agg(organization_id::text || '=' || precisa_reler::text, ','), '') from public.fn_cobranca_reconciliaveis()`,
    ),
  );
  return new Map(
    raw
      .split(",")
      .filter(Boolean)
      .map((pair) => {
        const [org, needs] = pair.split("=");
        return [org ?? "", needs === "true"] as const;
      }),
  );
}

beforeAll(() => {
  createPlan({ id: PLAN, nome: "Reconciliação" });
  const orgs = [
    NEVER_READ, CANCELED_SUSPENDED, CANCELED_CHECKOUT_RECENT, CANCELED_OLD, WITHOUTPROVEDOR,
    READ_NOW, NOTICE_END, ONLY_WON, READ_AGO_7_H, CANCELED_ADMINISTRATIVE,
  ];
  orgs.forEach((org, i) => createOrganization(org, `cob-rec-${i + 1}`));
  withProvider(NEVER_READ, 1, "ativa");
  withProvider(CANCELED_SUSPENDED, 2, "cancelada", { relidaHa: "1 day" });
  withProvider(CANCELED_CHECKOUT_RECENT, 3, "cancelada", { relidaHa: "1 day", checkoutHa: "10 days" });
  withProvider(CANCELED_OLD, 4, "cancelada", { relidaHa: "1 day", checkoutHa: "40 days" });
  subscribe(WITHOUTPROVEDOR, PLAN);
  withProvider(READ_NOW, 6, "ativa", { relidaHa: "5 minutes" });
  withProvider(NOTICE_END, 7, "em_atraso", { relidaHa: "2 hours", aviso: "suspende_em_breve" });
  withProvider(ONLY_WON, 8, "em_atraso", { relidaHa: "2 hours", aviso: "venceu" });
  withProvider(READ_AGO_7_H, 9, "ativa", { relidaHa: "7 hours" });
  withProvider(CANCELED_ADMINISTRATIVE, 10, "cancelada", { relidaHa: "1 day" });
  suspend(CANCELED_SUSPENDED, "cobranca");
  suspend(CANCELED_ADMINISTRATIVE, "administrativa");
});

describe("inv. 10 — reconciliation reaches those who may have paid without the webhook arriving", () => {
  it("⭐ canceled org suspended due to charges and canceled with 10 day checkout are included", () => {
    const s = selected();
    expect(s.has(CANCELED_SUSPENDED)).toBe(true);
    expect(s.has(CANCELED_CHECKOUT_RECENT)).toBe(true);
  });

  it("⭐ the old one canceled from an active org, and the one from an org suspended for administrative reasons, are left out", () => {
    const s = selected();
    expect(s.has(CANCELED_OLD)).toBe(false);
    expect(s.has(CANCELED_ADMINISTRATIVE)).toBe(false);
  });

  it("without a provider (free trial without checkout) you are left out: the ruler takes care of it only with the bank", () => {
    expect(selected().has(WITHOUTPROVEDOR)).toBe(false);
  });

  it("needs_reread: never read, read more than 6 hours ago, and final warning without reading for the last hour", () => {
    const s = selected();
    expect(s.get(NEVER_READ)).toBe(true);
    expect(s.get(READ_AGO_7_H)).toBe(true);
    expect(s.get(NOTICE_END)).toBe(true);
    expect(s.get(CANCELED_SUSPENDED)).toBe(true);
  });

  it("control: read for minutes, or late with just the warning 'expired', waits for turn (but continues as a whole)", () => {
    const s = selected();
    expect(s.get(READ_NOW)).toBe(false);
    expect(s.get(ONLY_WON)).toBe(false);
  });

  it("EXECUTE from server only: session and anon receive permission denied", () => {
    for (const e of [
      errorFrom(asUser(uuid(P, 99), "select * from public.fn_cobranca_reconciliaveis()")),
      errorFrom(asAnon("select * from public.fn_cobranca_reconciliaveis()")),
    ]) {
      expect(e).toContain("42501");
      expect(e).toContain("permission denied for function fn_cobranca_reconciliaveis");
    }
    expect(value(`select has_function_privilege('service_role', 'public.fn_cobranca_reconciliaveis()', 'execute')::text;`)).toBe("true");
  });
});
