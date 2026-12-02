import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { hashContract } from "@/lib/channels/meta/contract-hash";
import {
  TEMPLATE_STATUS_DISABLED,
  planSync,
  templatesToRows,
  type LocalTemplate,
  type MetaTemplateRow,
} from "@/lib/channels/meta/template-sync";

const FIXTURE: unknown = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
);

const ORG = "11111111-1111-4000-8000-000000000001";
const WABA = "2434045433735175";

function rows(): MetaTemplateRow[] {
  return templatesToRows(FIXTURE, ORG, WABA);
}

function row(name: string): MetaTemplateRow {
  const found = rows().find((r) => r.name === name);
  if (!found) throw new Error(`fixture sem ${name}`);
  return found;
}


function payload(...templates: Record<string, unknown>[]): unknown {
  return { data: templates };
}

const BODY_1 = [{ type: "BODY", text: "Oi {{1}}" }];

describe("templatesToRows — local mirror exits Meta's response, no retyping", () => {
  it("the 5 real templates become 5 lines, stamped with org and WABA", () => {
    const out = rows();
    expect(out).toHaveLength(5);
    expect(new Set(out.map((r) => r.organization_id))).toEqual(new Set([ORG]));
    expect(new Set(out.map((r) => r.waba_id))).toEqual(new Set([WABA]));
    expect(out.map((r) => `${r.name}/${r.language}`)).toContain(
      "jaspers_market_order_confirmation_v1/en_US",
    );
  });

  it("contract_hash is DERIVED from components — it never comes from Meta nor is it typed", () => {
    const r = row("jaspers_market_order_confirmation_v1");
    expect(r.contract_hash).toBe(hashContract(r.components, r.parameter_format));

    expect(r.contract_hash).not.toBe(row("jaspers_market_plain_text_v1").contract_hash);
  });

  it("missing parameter_format is worth POSITIONAL — this is what the Meta assumes", () => {

    expect(new Set(rows().map((r) => r.parameter_format))).toEqual(new Set(["POSITIONAL"]));
  });

  it("NAMED changes the hash of the SAME components — otherwise the flip to NAMED passes silently", () => {
    const [posicional] = templatesToRows(
      payload({ name: "t", language: "pt_BR", status: "APPROVED", components: BODY_1 }),
      ORG,
      WABA,
    );
    const [named] = templatesToRows(
      payload({
        name: "t",
        language: "pt_BR",
        status: "APPROVED",
        parameter_format: "NAMED",
        components: BODY_1,
      }),
      ORG,
      WABA,
    );
    expect(named!.parameter_format).toBe("NAMED");
    expect(named!.contract_hash).not.toBe(posicional!.contract_hash);
  });

  it("rejected_reason 'NONE' becomes null — Meta sends the literal in an approved template", () => {
    const [approved] = templatesToRows(
      payload({
        name: "t",
        language: "pt_BR",
        status: "APPROVED",
        rejected_reason: "NONE",
        components: BODY_1,
      }),
      ORG,
      WABA,
    );
    expect(approved!.rejected_reason).toBeNull();

    const [refused] = templatesToRows(
      payload({
        name: "t",
        language: "pt_BR",
        status: "REJECTED",
        rejected_reason: "INCORRECT_CATEGORY",
        components: BODY_1,
      }),
      ORG,
      WABA,
    );
    expect(refused!.rejected_reason).toBe("INCORRECT_CATEGORY");
  });

  it("quality_score comes as an OBJECT in the Graph API and is flattened to the score", () => {
    const [r] = templatesToRows(
      payload({
        name: "t",
        language: "pt_BR",
        status: "APPROVED",
        quality_score: { score: "GREEN", date: 1785252764 },
        components: BODY_1,
      }),
      ORG,
      WABA,
    );
    expect(r!.quality_score).toBe("GREEN");
    expect(row("hello_world").quality_score).toBeNull();
  });

  it("unknown status THROUGH — this is the reason the column does not have CHECK", () => {
    const [r] = templatesToRows(
      payload({ name: "t", language: "pt_BR", status: "LIMIT_EXCEEDED", components: BODY_1 }),
      ORG,
      WABA,
    );
    expect(r!.status).toBe("LIMIT_EXCEEDED");
  });

  it("payload without `data` overflows — returning [] silently would disable everything afterwards", () => {
    expect(() => templatesToRows({ error: { message: "token inválido" } }, ORG, WABA)).toThrow(
      /data/,
    );
    expect(() => templatesToRows(null, ORG, WABA)).toThrow(/data/);
  });

  it("template without name/language overflows — mirror key is pair", () => {
    expect(() => templatesToRows(payload({ status: "APPROVED", components: [] }), ORG, WABA)).toThrow(
      /name/,
    );
  });
});

describe("planSync — what disappeared from Meta becomes DISABLED, never DELETE", () => {
  const current: MetaTemplateRow[] = templatesToRows(
    payload(
      { name: "vivo", language: "pt_BR", status: "APPROVED", components: BODY_1 },
      { name: "vivo", language: "pt", status: "APPROVED", components: BODY_1 },
    ),
    ORG,
    WABA,
  );

  function local(...t: LocalTemplate[]): LocalTemplate[] {
    return t;
  }

  it("template that disappeared from Meta is MARKED, not deleted — the config that points to it survives", () => {
    const plan = planSync(
      current,
      local(
        { name: "vivo", language: "pt_BR", status: "APPROVED", contract_hash: current[0]!.contract_hash },
        { name: "sumido", language: "pt_BR", status: "APPROVED", contract_hash: "x" },
      ),
    );
    expect(plan.disable).toEqual([{ name: "sumido", language: "pt_BR" }]);
    expect(plan.counts.disabled).toBe(1);

    expect(plan).not.toHaveProperty("delete");
  });

  it("what is already DISABLED is not rescheduled — otherwise every sync writes for nothing", () => {
    const plan = planSync(
      current,
      local({ name: "sumido", language: "pt_BR", status: TEMPLATE_STATUS_DISABLED, contract_hash: "x" }),
    );
    expect(plan.disable).toEqual([]);
  });

  it("the SAME name in another language does not save the missing pair — the key is (name, language)", () => {
    const plan = planSync(
      current,
      local({ name: "vivo", language: "es_ES", status: "APPROVED", contract_hash: "x" }),
    );
    expect(plan.disable).toEqual([{ name: "vivo", language: "es_ES" }]);
  });

  it("EMPTY payload does not disable anything — WABA/wrong token cannot erase the mirror", () => {
    const plan = planSync(
      [],
      local({ name: "vivo", language: "pt_BR", status: "APPROVED", contract_hash: "x" }),
    );
    expect(plan.disable).toEqual([]);
  });

  it("tell us what CHANGED: new, different contract, different status, and the rest the same", () => {
    const plan = planSync(
      current,
      local({ name: "vivo", language: "pt_BR", status: "APPROVED", contract_hash: "hash-velho" }),
    );
    expect(plan.counts).toEqual({ inserted: 1, updated: 1, unchanged: 0, disabled: 0 });

    const equal = planSync(
      current,
      local(
        { name: "vivo", language: "pt_BR", status: "APPROVED", contract_hash: current[0]!.contract_hash },
        { name: "vivo", language: "pt", status: "APPROVED", contract_hash: current[1]!.contract_hash },
      ),
    );
    expect(equal.counts).toEqual({ inserted: 0, updated: 0, unchanged: 2, disabled: 0 });

    const onlyStatus = planSync(
      current,
      local(
        { name: "vivo", language: "pt_BR", status: "PAUSED", contract_hash: current[0]!.contract_hash },
        { name: "vivo", language: "pt", status: "APPROVED", contract_hash: current[1]!.contract_hash },
      ),
    );
    expect(onlyStatus.counts).toEqual({ inserted: 0, updated: 1, unchanged: 1, disabled: 0 });
  });
});
