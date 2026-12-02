import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { criarTravaDeDuplicata } from "@/lib/agent-engine/agent/near-dup";

const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
const bodySend = (() => {
  const i = SOURCE.indexOf("send_message: tool({");
  const j = SOURCE.indexOf("update_lead_state: tool({", i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return SOURCE.slice(i, j);
})();

describe("send_message never resends repeat of the same turn", () => {
  it("o execute refuses next duplicate with TEACHING error (ok:false, never delivered)", () => {
    expect(bodySend).toMatch(
      /const corpoRepetido = dupTrava\.checar\(body\);\s*if \(corpoRepetido !== null\) \{\s*runLog\.info\('duplicate_suppressed/,
    );
    expect(bodySend).toContain("code: 'duplicate_suppressed'");
    expect(bodySend).toMatch(/code: 'duplicate_suppressed',\s*message:/);
  });

  it("the refusal comes before the sending ceiling — duplicates do not use up the shift quota", () => {
    const dup = bodySend.indexOf("'duplicate_suppressed'");
    const ceiling = bodySend.indexOf("'max_sends_per_turn'");
    expect(dup).toBeGreaterThan(-1);
    expect(ceiling).toBeGreaterThan(-1);
    expect(dup).toBeLessThan(ceiling);
  });

  it("empty body is checked first — order empty → duplicate → dimension", () => {
    const empty = bodySend.indexOf("'corpo_vazio'");
    const dup = bodySend.indexOf("'duplicate_suppressed'");
    expect(empty).toBeGreaterThan(-1);
    expect(dup).toBeGreaterThan(empty);
  });
});

describe("duplicate memory only grows with REAL sending and is seeded by history", () => {
  it("accepted candidate (sent/already_sent/queued) PROMOTES from in-flight to memory", () => {


    expect(SOURCE).toMatch(
      /if \(outcome\.kind === 'sent' \|\| outcome\.kind === 'already_sent' \|\| outcome\.kind === 'queued'\) \{\s*dupTrava\.promover\(body\);/,
    );
  });

  it("the turn sows the memory with what has already come out since the last inbound (covers follow-up)", () => {


    expect(SOURCE).toContain("corposEnviadosDesdeUltimaInbound(");
    expect(SOURCE).toMatch(/dupTrava\.semear\(jaDito\)/);
  });
});


describe("preview safety: seeding does not call liveJob() in preview", () => {
  const blockOfSeeding = (() => {
    const i = SOURCE.indexOf("MEMÓRIA DE DUPLICATA CRUZADA");
    expect(i).toBeGreaterThan(-1);
    return SOURCE.slice(i, i + 1600);
  })();

  it("the seeding guard carries `!preview &&` (same form as the sister guard)", () => {
    expect(blockOfSeeding).toContain("if (!preview && turnoVaiFalarComOLead(liveJob()))");


    expect(blockOfSeeding).not.toMatch(/if \(turnoVaiFalarComOLead\(liveJob\(\)\)\)/);
  });
});


describe("flight reservation closes the race of parallel tool calls", () => {
  it("`checar` → `reservar` synchronous on the pass path and before the chain", () => {
    const gi = bodySend.indexOf("dupTrava.checar(body)");
    const ri = bodySend.indexOf("dupTrava.reservar(body)");
    expect(gi).toBeGreaterThan(-1);
    expect(ri).toBeGreaterThan(gi);
    const endRamSuppression = bodySend.indexOf("if (claimsCurrentInboundIsEmpty", gi);
    expect(endRamSuppression).toBeGreaterThan(gi);
    expect(endRamSuppression).toBeLessThan(ri);
    expect(bodySend.slice(endRamSuppression, ri)).not.toMatch(/\bawait\b/);
    expect(ri).toBeLessThan(bodySend.indexOf("runBeforeSend(", gi));
    expect(ri).toBeLessThan(bodySend.indexOf("respostaFicouObsoleta", gi));
  });

  it("every non-accepted attempt releases the reservation (explicit returns + finally)", () => {


    const obs = bodySend.indexOf("turnoDescartado = true;");
    expect(obs).toBeGreaterThan(-1);
    expect(bodySend.slice(obs, obs + 220)).toContain("dupTrava.liberar(body)");
    const prep = bodySend.indexOf("if (!preparadas.ok) {");
    expect(prep).toBeGreaterThan(-1);
    expect(bodySend.slice(prep, prep + 240)).toContain("dupTrava.liberar(body);");


    expect(bodySend).toMatch(
      /code: 'internal_error'[\s\S]*\} finally \{[\s\S]*dupTrava\.liberar\(body\);/,
    );
  });

  it("the checked candidate never suppresses herself (reserve AFTER checking)", () => {
    const gi = bodySend.indexOf("dupTrava.checar(body)");
    const ri = bodySend.indexOf("dupTrava.reservar(body)");
    expect(ri).toBeGreaterThan(gi);


    expect(bodySend.slice(gi, ri)).not.toContain("dupTrava.reservar");
  });
});


describe("pre-chain window under try/catch: frees buffer and re-throws error intact", () => {
  const window = (() => {
    const ri = bodySend.indexOf("dupTrava.reservar(body)");
    const end = bodySend.indexOf("// Cadeia de guardrails", ri);
    expect(ri).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(ri);
    const ti = bodySend.lastIndexOf("try {", ri);
    expect(ti).toBeGreaterThan(-1);
    return { fonte: bodySend.slice(ti, end), fim: end };
  })();

  it("the two pre-chain queries are AFTER the reservation and BEFORE the catch that releases", () => {
    const { fonte: source } = window;
    const iReserve = source.indexOf("dupTrava.reservar(body);");
    const iObs = source.indexOf("await respostaFicouObsoleta(");
    const iFotos = source.indexOf("await prepararFotosDoProduto(");
    const iCatch = source.indexOf("} catch (err) {");
    expect(iReserve).toBeGreaterThan(-1);
    expect(iObs).toBeGreaterThan(iReserve);
    expect(iFotos).toBeGreaterThan(iObs);
    expect(iCatch).toBeGreaterThan(iFotos);
    expect(source).toMatch(/\} catch \(err\) \{[\s\S]*?dupTrava\.liberar\(body\);\s*throw err;/);
    expect(source).not.toContain("internal_error");


    expect(source).not.toMatch(/finally/);
  });

  it("the failed translation and the finally that releases remain untouched WITHIN the chain", () => {
    const chain = bodySend.slice(window.fim);
    expect(chain).toMatch(
      /code: 'internal_error'[\s\S]*\} finally \{[\s\S]*dupTrava\.liberar\(body\);/,
    );
    expect(chain).toContain("dupTrava.promover(body);");
  });

  it("Once the orphan reserve is released, the equivalent attempt is NOT suppressed (real crash)", () => {
    const t = criarTravaDeDuplicata();
    const body = "Olá! Sua entrega sai amanhã de manhã, tudo certo?";
    t.reservar(body);
    expect(t.checar(body)).not.toBeNull();
    t.liberar(body);
    expect(t.checar(body)).toBeNull();
  });
});


describe("suppression becomes activity in the business timeline (without PII)", () => {
  it("emits `send_vetoed` for the existing vocabulary, within the suppression branch", () => {
    const gi = bodySend.indexOf("dupTrava.checar(body)");
    const emit = bodySend.indexOf("await emitAgentActivityForContact({", gi);
    const endRam = bodySend.indexOf("if (claimsCurrentInboundIsEmpty", gi);
    expect(gi).toBeGreaterThan(-1);
    expect(emit).toBeGreaterThan(gi);
    expect(endRam).toBeGreaterThan(emit);
    const block = bodySend.slice(gi, endRam);
    expect(block).toContain("type: 'send_vetoed'");
    expect(block).toContain("sourceModule: 'near-dup'");
    expect(block).toContain("reason: vetoReason('near_dup', 'duplicate_suppressed')");


    expect(block).toMatch(/code: 'duplicate_suppressed',\s*message:/);

    expect(block).toMatch(/try \{\s*const roteou = await emitAgentActivityForContact\(\{/);
    expect(block).toContain("if (!roteou.routed)");
    expect(block).toContain("runLog.warn('atividade da supressão near-dup não gravada'");
  });

  it("the payload only carries ids and sizes — never the message text (PII)", () => {
    const emit = bodySend.indexOf("await emitAgentActivityForContact({");
    const payloadStart = bodySend.indexOf("payload: {", emit);
    const payloadEnd = bodySend.indexOf("}", bodySend.indexOf("candidato_len", payloadStart));
    expect(payloadStart).toBeGreaterThan(-1);
    const payload = bodySend.slice(payloadStart, payloadEnd);
    expect(payload).toContain("prior_len");
    expect(payload).toContain("candidato_len");
    expect(payload).toContain("conversation_id");

    expect(payload).not.toMatch(/:\s*(body|corpoRepetido)\s*[,}]/);
  });
});
