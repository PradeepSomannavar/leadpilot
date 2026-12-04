import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { motivoDoMeet, semSegredos } from "@/lib/agenda/motivo-do-meet";

describe("the reason for the refusal comes fully to the screen", () => {
  it("⛔ `meet_conversation_stale` — the case measured in production", () => {
    const m = motivoDoMeet({ message: "meet_conversation_stale" });
    expect(m.codigo).toBe("meet_conversation_stale");
    expect(m.texto).toMatch(/The support handling this conversation changed\./i);
  });

  it("⛔ the refusal does NOT mention a link — there is no in-person appointment (#2188)", () => {
    const m = motivoDoMeet({ message: "meet_conversation_stale" });
    expect(m.texto).not.toMatch(/link/i);
    expect(m.texto).toMatch(/The support handling this conversation changed\./i);
    expect(m.texto).toMatch(/Choose the current conversation and authorize sending again\./i);
  });

  it("⛔ and it does NOT come back as 5xx — this is what ends the 20 seconds", () => {


    const m = motivoDoMeet({ message: "meet_conversation_stale" });
    expect(m.status).toBe(409);
    expect(m.status).toBeLessThan(500);
    expect(m.naoRepetir).toBe(true);
  });

  it("⛔ `meet_stale` is NOT confused with `meet_conversation_stale`", () => {
    expect(motivoDoMeet({ message: "meet_stale" }).codigo).toBe("meet_stale");
    expect(motivoDoMeet({ message: "meet_conversation_stale" }).codigo).toBe(
      "meet_conversation_stale",
    );
  });

  it("the three reasons for `42501` stop becoming the SAME sentence", () => {
    const phrases = [
      motivoDoMeet({ message: "meet_forbidden" }).texto,
      motivoDoMeet({ message: "meet_mfa_required" }).texto,
      motivoDoMeet({ message: "meet_conversation_unavailable" }).texto,
    ];
    expect(new Set(phrases).size).toBe(3);
    expect(phrases[1]).toMatch(/Confirm two-step verification in this session to send the link\./i);
  });

  it("read the reason also when it comes within a larger message", () => {

    const m = motivoDoMeet({
      message: 'erro ao executar RPC: meet_conversation_stale (PL/pgSQL linha 28)',
    });
    expect(m.codigo).toBe("meet_conversation_stale");
  });

  it("falls into SQLSTATE when the name does not appear — step that already existed", () => {
    expect(motivoDoMeet({ code: "40001" }).status).toBe(409);
    expect(motivoDoMeet({ code: "42501" }).status).toBe(403);
  });

  it("⛔ `PT409` — the code the house uses for permanent refusal", () => {
    const m = motivoDoMeet({ code: "PT409" });
    expect(m.status).toBe(409);
    expect(m.naoRepetir).toBe(true);
  });

  it("⛔ `55P03` — waiting for the lock exceeded the PAPER deadline, and does not disappear in 500", () => {
    const m = motivoDoMeet({ code: "55P03" });
    expect(m.codigo).toBe("meet_ocupado");
    expect(m.status).toBe(409);
    expect(m.naoRepetir).toBe(true);
  });

  it("CONTROL: name beats SQLSTATE when they both come", () => {


    const m = motivoDoMeet({ message: "meet_mfa_required", code: "42501" });
    expect(m.codigo).toBe("mfa_required");
    expect(m.texto).toMatch(/Confirm two-step verification in this session to send the link\./i);
  });

  it("CONTROL: UNKNOWN error remains 500 and keeps repeating", () => {
    for (const strange of [{}, { message: "connection reset" }, null, undefined, "texto"]) {
      const m = motivoDoMeet(strange);
      expect(m.codigo).toBe("internal_error");
      expect(m.status).toBe(500);
      expect(m.naoRepetir).toBe(false);
    }
  });

  it("⛔ `meet_ocupado` — service is currently blocked", () => {
    const m = motivoDoMeet({ message: "meet_ocupado" });
    expect(m.codigo).toBe("meet_ocupado");
    expect(m.texto).toMatch(/This client is being helped right now\./i);
  });

  it("⛔ and he DOESN’T repeat — repeat and what fed the queue", () => {
    const m = motivoDoMeet({ message: "meet_ocupado" });
    expect(m.status).toBe(409);
    expect(m.naoRepetir).toBe(true);
  });

  it("every known reason has its own phrase — otherwise the fix is appearance", () => {
    const names = [
      "meet_conversation_stale",
      "meet_stale",
      "google_conflict_requires_choice",
      "meet_conversation_unavailable",
      "meet_mfa_required",
      "meet_forbidden",
      "meet_action_invalid",
      "meet_ocupado",
    ];
    const phrases = names.map((n) => motivoDoMeet({ message: n }).texto);
    expect(new Set(phrases).size).toBe(names.length);
  });
});

describe("the reason goes to the log WITHOUT a secret, but it will", () => {
  it("⛔ the meeting link does not survive the writing", () => {
    expect(semSegredos("falhou em https://meet.google.com/secret?token=private ao gravar")).toBe(
      "falhou em [link] ao gravar",
    );
  });

  it("⛔ and no other address either — the secret may be in the query", () => {
    expect(semSegredos("POST https://api.exemplo.com/x?key=abc 500")).toBe("POST [link] 500");
  });

  it("the rest of the sentence SURVIVE — this is what allows you to diagnose", () => {
    expect(semSegredos("fetch failed: ECONNREFUSED")).toBe("fetch failed: ECONNREFUSED");
  });

  it("error without message does not become the string 'undefined'", () => {
    expect(semSegredos(undefined)).toBe(null);
    expect(semSegredos("")).toBe(null);
  });

  it("CONTROL: the writing is not empty — text without a link goes through in one piece", () => {
    const phrase = "meet_conversation_stale (PL/pgSQL linha 28)";
    expect(semSegredos(phrase)).toBe(phrase);
  });
});

describe("the route does not delete the reason again when registering", () => {
  const ROUTE = path.join(
    process.cwd(),
    "app",
    "api",
    "v1",
    "agenda",
    "agendamentos",
    "[id]",
    "google",
    "meet",
    "_action.ts",
  );
  const source = fs
    .readFileSync(ROUTE, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

  it('⛔ no `code: "internal_error"` fixed in registry', () => {
    expect(/code:\s*"internal_error"/.test(source), "há um código fixo no registro").toBe(false);
  });

  it("⛔ records derived REASON and SQLSTATE", () => {
    expect(source).toMatch(/code:\s*motivo\.codigo/);
    expect(source).toMatch(/sqlstate:/);
  });

  it("⛔ and NEVER the raw message — it can carry the MEETING LINK", () => {
    expect(source).toMatch(/mensagem:\s*semSegredos\(/);
    expect(/mensagem:\s*error\.message/.test(source), "mensagem crua no log").toBe(false);
    expect(/erro:\s*error instanceof Error/.test(source), "mensagem crua no log").toBe(false);
  });

  it("CONTROL: this fence matches the shape prohibited in real code", () => {


    expect(/error\.message/.test("{ erro: error.message }")).toBe(true);
  });

  it("CONTROL: the fence matches the shape prohibited in real code", () => {


    expect(/code:\s*"internal_error"/.test('{ code: "internal_error" }')).toBe(true);
  });

  it("CONTROL: and cleaning does NOT eat real code along with the comment", () => {


    expect(source).toMatch(/logger\.error\(/);
    expect(source).toMatch(/motivoDoMeet\(/);
  });
});
