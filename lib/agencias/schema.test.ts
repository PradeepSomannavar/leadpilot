import { describe, expect, it } from "vitest";
import { agencySettingsSchema } from "./schema";

describe("agency configuration", () => {
  it("accepts a zero limit to block new creations without disabling management", () => {
    expect(agencySettingsSchema.parse({ habilitada: true, limite_clientes: 0 })).toEqual({
      habilitada: true,
      limite_clientes: 0,
    });
  });
  it.each([-1, 1.5, 10001, NaN, Infinity, "10", null])(
    "rejects invalid quota %s",
    (limit_customers) => {
      expect(
        agencySettingsSchema.safeParse({ habilitada: true, limite_clientes: limit_customers }).success,
      ).toBe(false);
    },
  );
  it("rejects fields attempting privilege escalation", () => {
    expect(
      agencySettingsSchema.safeParse({
        habilitada: true,
        limite_clientes: 10,
        is_platform_admin: true,
      }).success,
    ).toBe(false);
  });
});
