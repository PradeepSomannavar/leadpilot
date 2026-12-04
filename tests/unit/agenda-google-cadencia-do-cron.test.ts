import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { JANELA_DE_RENOVACAO_MS } from "@/app/api/v1/cron/agenda-google-refresh/route";

const ENTRYPOINT = readFileSync(
  path.join(process.cwd(), "docker/scheduler/entrypoint.sh"),
  "utf8",
);


function intervalInMinutes(route: string): number | null {
  const row = ENTRYPOINT.split("\n").find(
    (l) => l.includes(`api/v1/cron/${route}`) && l.includes("|"),
  );
  if (!row) return null;
  const minute = row.split("|")[0]?.trim().split(/\s+/)[0] ?? "";
  if (minute === "*") return 1;
  const step = /^\*\/(\d+)$/.exec(minute);
  if (step?.[1]) return Number(step[1]);

  if (/^\d+$/.test(minute)) return 60;
  return null;
}

describe("the cadence of Google calendar rounds", () => {
  it("o CONTROL: the cadence reader works on a known route", () => {
    expect(intervalInMinutes("agent-dispatcher")).toBe(1);
    expect(intervalInMinutes("contact-phones")).toBe(30);
  });

  it("renewal runs CLEARLY within the window — otherwise the token expires between ticks", () => {
    const windowInMinutes = JANELA_DE_RENOVACAO_MS / 60_000;
    const interval = intervalInMinutes("agenda-google-refresh");
    expect(interval).not.toBeNull();
    expect(interval!).toBeLessThan(windowInMinutes);
  });

  it("sync resumes paging faster than renewing credentials", () => {
    const renovation = intervalInMinutes("agenda-google-refresh");
    const sync = intervalInMinutes("agenda-google-sync");
    expect(renovation).not.toBeNull();
    expect(sync).not.toBeNull();
    expect(sync).toBe(1);
    expect(sync).toBeLessThan(renovation!);
  });

  it("sync has a longer term than the default — it goes through pagination", () => {
    const row = ENTRYPOINT.split("\n").find((l) => l.includes("api/v1/cron/agenda-google-sync"));
    const deadline = Number(row?.split("|")[1] ?? 0);
    expect(deadline).toBeGreaterThan(60);
  });
});
