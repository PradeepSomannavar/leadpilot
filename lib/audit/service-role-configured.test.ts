import { describe, expect, it, vi } from "vitest";

import { env } from "@/lib/env";
import { isServiceRoleConfigured } from "./index";

vi.mock("@/lib/env", () => ({
  env: { SUPABASE_SERVICE_ROLE_KEY: "" },
}));

describe("isServiceRoleConfigured — presença de chave, não comprimento", () => {
  it("chave sb_secret_ (~41 chars, formato novo do Supabase) → true", () => {
    env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_abcdefghijklmnopqrstuvwxyz012345";
    expect(env.SUPABASE_SERVICE_ROLE_KEY.length).toBeLessThan(50);
    expect(isServiceRoleConfigured()).toBe(true);
  });

  it("JWT longo (formato legado do Supabase) → true", () => {
    env.SUPABASE_SERVICE_ROLE_KEY =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNzAwMDAwMDAwfQ.abcdefghijklmnopqrstuvwxyz0123456789ABCDEF";
    expect(isServiceRoleConfigured()).toBe(true);
  });

  it("string vazia → false (ausência de verdade)", () => {
    env.SUPABASE_SERVICE_ROLE_KEY = "";
    expect(isServiceRoleConfigured()).toBe(false);
  });

  it("marcador de placeholder → false", () => {
    env.SUPABASE_SERVICE_ROLE_KEY = "PLACEHOLDER_SUPABASE_SERVICE_ROLE_KEY";
    expect(isServiceRoleConfigured()).toBe(false);
  });
});
