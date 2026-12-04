import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const inbound = read("lib/agent-engine/agent/inbound-turn.ts");
const followUp = read("lib/agent-engine/agent/followup-turn.ts");
const memory = read("lib/agent-engine/agent/memoria-envio.ts");


describe("fixed follow-up has no near-dup gate (decision maintained and documented)", () => {
  it("the module does not import the pure ruler nor the window memory", () => {
    expect(followUp).not.toContain("encontraDuplicado");
    expect(followUp).not.toContain("corposEnviadosDesdeUltimaInbound");
    expect(followUp).not.toContain("from './near-dup'");
    expect(followUp).not.toContain("from './memoria-envio'");
  });

  it("the `duplicate_suppressed` outcome no longer exists in type and consumption", () => {
    expect(followUp).not.toContain("duplicate_suppressed");
    expect(followUp).toMatch(
      /type EnvioFixoDesfecho =\s*\| \{ kind: "sent" \}\s*\| \{ kind: "deferred"; until: Date; reason: string \}\s*\| \{ kind: "skipped" \};/,
    );
  });

  it("operator text in flow step and `{{volta}}` loop are never blocked", () => {
    const iHandoff = followUp.indexOf("isLeadInHandoff(pool, tenantId, leadId,");
    const iDispatch = followUp.indexOf("const context = await getLeadContext(", iHandoff);
    expect(iHandoff).toBeGreaterThan(-1);
    expect(iDispatch).toBeGreaterThan(iHandoff);
    const pathFixed = followUp.slice(iHandoff, iDispatch);
    expect(pathFixed).not.toContain("encontraDuplicado");
    expect(pathFixed).not.toContain("corposEnviadosDesdeUltimaInbound");

    expect(pathFixed).toContain("{{volta}}");
    expect(pathFixed).toContain("SEM gate near-dup AQUI (#2996, item 2");
  });

  it("promise re-response protection continues pointing to the turn gate", () => {


    expect(followUp).toContain("runAgentTurn");
    expect(inbound).toContain("dupTrava.checar(body)");
    expect(inbound).toContain("corposEnviadosDesdeUltimaInbound(");
  });
});


describe("never delivered and never shipped outside of the contract, both ways", () => {
  it("inbound: suppression comes BEFORE the dispatch chain and before any outcome", () => {
    const gi = inbound.indexOf("dupTrava.checar(body)");
    expect(gi).toBeGreaterThan(-1);
    const ri = inbound.indexOf("runBeforeSend(", gi);
    expect(ri).toBeGreaterThan(gi);


    expect(inbound.slice(gi, ri)).not.toContain("outcomes.push");
  });

  it("empty body is structurally undispatchable (schema min(1))", () => {
    expect(inbound).toMatch(/body: z\.string\(\)\.min\(1\)\.describe\(/);
  });

  it("the suppression window is limited: outbound since the last inbound, with a ceiling", () => {


    expect(memory).toContain("export async function corposEnviadosDesdeUltimaInbound(");
    expect(memory).toContain("direction = 'inbound'");
    expect(memory).toContain("direction = 'outbound'");
    expect(memory).toContain("limit $4");
    expect(memory).toMatch(/LIMITE_PADRAO = 15/);
  });

  it("message `failed` is left OUTSIDE the window — failure does not block the next attempt (#2996, item 4)", () => {
    expect(memory).toContain("and coalesce(m.status, '') <> 'failed'");
    expect(memory).toContain("m.created_at > coalesce(u.em, '-infinity'::timestamptz)");
    expect(memory).toContain("m.created_at > now() - ($3::bigint * interval '1 millisecond')");
  });
});
