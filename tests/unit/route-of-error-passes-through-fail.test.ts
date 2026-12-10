import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = join(__dirname, "..", "..");

const STILL_HAND = [
  "app/api/v1/admin/platform-admins/route.ts",
  "app/api/v1/anuncios/google/[org]/route.ts",
  "app/api/v1/anuncios/meta/[org]/route.ts",
  "app/api/v1/channel-sessions/[id]/qr/route.ts",
  "app/api/v1/contacts/[id]/avatar/route.ts",
  "app/api/v1/cron/agenda-google-push/route.ts",
  "app/api/v1/cron/agenda-google-refresh/route.ts",
  "app/api/v1/cron/agenda-google-sync/route.ts",
  "app/api/v1/mcp-oauth/callback/[servidor]/route.ts",
  "app/api/v1/mcp-oauth/iniciar/[state]/route.ts",
  "app/api/v1/onboarding/whatsapp/qr/route.ts",
  "app/api/v1/rastreio/[id]/route.ts",
  "app/api/v1/voice/events/route.ts",
  "app/api/v1/voice/sessions/status/route.ts",
  "app/api/v1/webhooks/meta/[token]/route.ts",
  "app/email-templates/[modelo]/route.ts",
];


function routes(dir = join(ROOT, "app")): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) output.push(...routes(path));
    else if (entry.name === "route.ts") output.push(path);
  }
  return output;
}

function responsesOfErrorHand(source: string): number {
  const functionObjectnativecode = /(NextResponse\.json|new NextResponse|new Response)\(/g;
  let total = 0;
  for (let m = functionObjectnativecode.exec(source); m; m = functionObjectnativecode.exec(source)) {
    const excerpt = source.slice(m.index, m.index + 400);
    if (/status:\s*[45]\d\d/.test(excerpt)) total++;
  }
  return total;
}

describe("error response goes through fail()", () => {
  it("no NEW route responds to error outside of fail()", () => {
    const out = routes()
      .map((p) => ({
        arquivo: relative(ROOT, p).split(sep).join("/"),
        n: responsesOfErrorHand(readFileSync(p, "utf8")),
      }))
      .filter((r) => r.n > 0)
      .map((r) => r.arquivo)
      .filter((a) => !STILL_HAND.includes(a))
      .sort();

    expect(out).toEqual([]);
  });

  it("the debt list does not age: migrated entry leaves the list", () => {
    const migradas = STILL_HAND.filter((a) => responsesOfErrorHand(readFileSync(join(ROOT, a), "utf8")) === 0);

    expect(migradas).toEqual([]);
  });
});
