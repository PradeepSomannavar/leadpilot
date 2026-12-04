import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/branding/saida", () => ({ outputBranding: vi.fn(async () => ({ nome: "Branding" })) }));

import { GET } from "@/app/auth/partner-return/[estado]/route";
import { isPublicPath } from "@/lib/auth/public-paths";

const STATE = `${"A".repeat(40)}.${"0".repeat(64)}`;
const ACCOUNT = "b".repeat(24);
const PERFIL = "a".repeat(24);

async function destination(state: string, query: string): Promise<string> {
  const answer = await GET(
    new Request(`http://localhost/auth/partner-return/${state}${query}`),
    {
      params: Promise.resolve({ estado: state }),
    },
  );
  expect(answer.status).toBe(200);
  const html = await answer.text();
  const script = html.match(/<script>(.*?)<\/script>/)?.[1] ?? "";
  return JSON.parse(
    script.replace(/^window\.location\.replace\(/, "").replace(/\);$/, ""),
  ) as string;
}

describe("back connection by one click", () => {
  it("only the state in the exact format is public — no piggyback subpaths", () => {
    expect(isPublicPath(`/auth/partner-return/${STATE}`)).toBe(true);
    expect(isPublicPath(`/auth/partner-return/${STATE}/admin`)).toBe(false);
    expect(isPublicPath("/auth/partner-return/qualquer-coisa")).toBe(false);
    expect(isPublicPath("/auth/partner-return")).toBe(false);
  });

  it("connected: passes status, account and profile — and nothing else from the query", async () => {
    const target = await destination(
      STATE,
      `?connected=whatsapp&profileId=${PERFIL}&accountId=${ACCOUNT}&username=%2B13105551234&connect_token=SEGREDO`,
    );
    const url = new URL(target, "http://localhost");
    expect(url.pathname).toBe("/app/connections");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      aba: "parceiro",
      parceiro_estado: STATE,
      parceiro_conta: ACCOUNT,
      parceiro_perfil: PERFIL,
    });
    expect(target).not.toContain("SEGREDO");
    expect(target).not.toContain("13105551234");
  });

  it("Meta refusal: passes on the known code, and replaces the strange one with the generic one", async () => {
    expect(
      new URL(
        await destination(STATE, "?error=connection_cancelled&platform=whatsapp"),
        "http://x",
      ).searchParams.get("parceiro_erro"),
    ).toBe("connection_cancelled");
    expect(
      new URL(await destination(STATE, "?error=%3Cscript%3E"), "http://x").searchParams.get(
        "parceiro_erro",
      ),
    ).toBe("whatsapp_error");
  });

  it.each([
    [
      "estado fora do formato",
      "nao-e-estado",
      `?connected=whatsapp&profileId=${PERFIL}&accountId=${ACCOUNT}`,
    ],
    ["conta fora do formato", STATE, `?connected=whatsapp&profileId=${PERFIL}&accountId=../../x`],
    ["sem conta nem erro", STATE, "?connected=whatsapp"],
  ])("%s: just go back to the tab, without going over anything", async (name, state, query) => {
    expect(await destination(state, query)).toBe("/app/connections?aba=parceiro");
  });
});
