// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { readRejectionMessage } from "@/lib/calendar/google/calendar-executor";
import { GoogleHttpError, googleTransport } from "@/lib/calendar/google/transport";

const ROOT = process.cwd();

function catchOfFunction(path: string, name: string, marcador: string): string {
  const text = readFileSync(join(ROOT, path), "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const catches: string[] = [];

  const visit = (inValue: ts.Node): void => {
    if (ts.isFunctionDeclaration(inValue) && inValue.name?.text === name) {
      const searchesCatch = (child: ts.Node): void => {
        if (ts.isCatchClause(child)) catches.push(child.getText(source));
        ts.forEachChild(child, searchesCatch);
      };
      searchesCatch(inValue);
      return;
    }
    ts.forEachChild(inValue, visit);
  };

  visit(source);
  const result = catches.find((block) => block.includes(marcador)) ?? "";
  expect(
    result,
    `não encontrei em ${name} o catch responsável por ${marcador}`,
  ).not.toBe("");
  return result;
}

async function refusalInReading(): Promise<unknown> {
  const body = {
    error: {
      code: 400,
      status: "INVALID_ARGUMENT",
      message: "Invalid attendee: maria.souza@exemplo.test não pode ser convidada",
      errors: [
        {
          domain: "global",
          reason: "invalid",
          message: "Invalid attendee: maria.souza@exemplo.test — Consulta de rotina",
        },
      ],
    },
  };
  const api = googleTransport("test-token", async () =>
    new Response(JSON.stringify(body), {
      status: 400,
      headers: { "content-type": "application/json; charset=UTF-8" },
    }),
  );

  return api
    .page("primary/calendar@example.test", {
      generation: "00000000-0000-4000-8000-000000000001",
      mode: "incremental",
      base_sync_token: "sync-token",
      page_token: null,
      window_start: "2026-09-17T00:00:00.000Z",
      window_end: "2026-09-18T00:00:00.000Z",
    })
    .then(
      () => null,
      (error: unknown) => error,
    );
}

describe("Google errors are sanitized at the point where they persist", () => {
  it("incremental reading preserves motive/status without persisting human text", async () => {
    const error = await refusalInReading();
    expect(error).toBeInstanceOf(GoogleHttpError);

    const message = readRejectionMessage(error);
    expect(message).toContain("invalid");
    expect(message).toContain("HTTP 400");
    expect(message).not.toContain("maria.souza@exemplo.test");
    expect(message).not.toContain("Invalid attendee");
    expect(message).not.toContain("Consulta de rotina");
    expect(message).not.toContain("@");
  });

  it("local reading error continues with generic phrase, without echoing free detail", () => {
    const message = readRejectionMessage(
      new Error("segredo interno maria.souza@exemplo.test"),
    );
    expect(message).toBe(
      "The reading didn't finish. Try syncing again in the settings.",
    );
    expect(message).not.toContain("@");
  });

  it("post persists the sanitized function in the actual catch, not e.message", () => {
    const catchReal = catchOfFunction(
      "lib/calendar/google/sync-executor.ts",
      "reconcileAppointment",
      "publicationRejectionMessage",
    );
    expect(catchReal).toContain("publicationRejectionMessage(e, metodoEmVoo)");
    expect(catchReal).toContain('call("error", { message })');
    expect(catchReal).not.toMatch(/\be\.message\b/);
  });

  it("read persists the sanitized function in the actual catch, not e.message", () => {
    const catchReal = catchOfFunction(
      "lib/calendar/google/calendar-executor.ts",
      "syncCalendar",
      "readRejectionMessage",
    );
    expect(catchReal).toContain("readRejectionMessage(e)");
    expect(catchReal).not.toMatch(/\be\.message\b/);
  });
});
