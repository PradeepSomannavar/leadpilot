import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { PROVIDER_EM_QUE_O_NUMERO_E_A_CONEXAO as QR } from "@/lib/channels/capabilities";
import { bancoFalso, filtros } from "@/tests/helpers/banco-falso-da-cobranca";

import { excedenteDoPlano, lerUsoDaOrganizacao } from "./uso";

describe("excedenteDoPlano — required removals to fit (D-4)", () => {
  it.each([
    [{ assentos: 5, canais: 2 }, { max_assentos: 3, max_canais: 1 }, { assentos: 2, canais: 1 }],
    [{ assentos: 3, canais: 2 }, { max_assentos: 3, max_canais: 1 }, { canais: 1 }],
    [{ assentos: 9, canais: 9 }, { max_assentos: null, max_canais: null }, {}],
    [{ assentos: 0, canais: 0 }, { max_assentos: 1, max_canais: 1 }, {}],
  ])("Usage %o on plan %o → %o", (usage, plan, expected) => {
    expect(excedenteDoPlano(usage, plan)).toEqual(expected);
  });
});

describe("lerUsoDaOrganizacao — same counts as limit triggers (spec §5)", () => {
  it("Counts only this organization's active nontemporary members and unarchived non-wacalls channels", async () => {
    const b = bancoFalso((c) => ({ count: c.tabela === "user_organizations" ? 4 : 2 }));
    expect(await lerUsoDaOrganizacao(b.cliente as unknown as SupabaseClient, "org-1")).toEqual({ assentos: 4, canais: 2 });
    const members = b.cadeias.find((c) => c.tabela === "user_organizations")!;
    expect(filtros(members)).toEqual([
      ["eq", "organization_id", "org-1"],
      ["is", "revoked_at", null],
      ["eq", "provisional_until_handover", false],
    ]);
    const channels = b.cadeias.find((c) => c.tabela === "channel_sessions")!;
    expect(filtros(channels)).toEqual([
      ["eq", "organization_id", "org-1"],
      ["is", "archived_at", null],
      ["neq", "provider", "wacalls"],
      ["or", `provider.neq.${QR},phone_number.not.is.null,status.not.in.(FAILED,STOPPED)`],
    ]);
  });

  it("Failed reading returns null so the caller returns 500, never claims the plan fits", async () => {
    const b = bancoFalso((c) => (c.tabela === "channel_sessions" ? { error: { message: "boom" } } : { count: 1 }));
    expect(await lerUsoDaOrganizacao(b.cliente as unknown as SupabaseClient, "org-1")).toBeNull();
  });
});

describe("Application counts match trigger counts", () => {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const body = (fn: string) => {
    const start = baseline.lastIndexOf(`create or replace function public.${fn}()`);
    expect(start, `${fn} sumiu do baseline`).toBeGreaterThan(-1);
    return baseline.slice(start, baseline.indexOf("$$;", start));
  };

  it("Seats require null revoked_at and nontemporary membership", () => {
    const c = body("fn_trava_assentos_do_plano");
    expect(c).toContain("uo.revoked_at is null");
    expect(c).toContain("not uo.provisional_until_handover");
  });

  it("Channels exclude archived, wacalls and dead numberless rows (#3416)", () => {
    const c = body("fn_trava_canais_do_plano");
    expect(c).toContain("cs.archived_at is null");
    expect(c).toContain("cs.provider <> 'wacalls'");
    expect(c).toContain(`cs.provider <> '${QR}' or cs.phone_number is not null or cs.status not in ('FAILED', 'STOPPED')`);
    expect(c).toContain(`new.provider = '${QR}' and new.phone_number is null and new.status in ('FAILED', 'STOPPED')`);
  });

  it("Revival uses the same rules and checks only dead numberless QR-paired channels", () => {
    const startLocal = baseline.lastIndexOf("create or replace function public.fn_vaga_ao_reviver_canal(");
    expect(startLocal, "fn_vaga_ao_reviver_canal sumiu do baseline").toBeGreaterThan(-1);
    const c = baseline.slice(startLocal, baseline.indexOf("$$;", startLocal));
    expect(c).toContain(`cs.provider <> '${QR}' or cs.phone_number is not null or cs.status not in ('FAILED', 'STOPPED')`);
    expect(c).toContain(`or v_canal.provider <> '${QR}'`);
  });
});
