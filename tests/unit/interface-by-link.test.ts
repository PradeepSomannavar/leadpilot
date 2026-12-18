import { describe, expect, it } from "vitest";
import { NAV_CATALOG } from "@/lib/navigation/catalog";
import {
  interfaceDestinations,
  interfaceHome,
  interfaceSettingsSchema,
  interfaceHasDestination,
  readInterface,
} from "@/lib/navigation/interface";
import { sidebarGroups, searchable, hubSections } from "@/lib/navigation/registry";
import { signInviteToken, verifyInviteToken } from "@/lib/auth/invite-token";
const complete = { preset: "full" } as const;
const simplified = { preset: "simplified" } as const;
const granular = { preset: "full", destinations: ["/app/products"] } as const;
const hrefs = (settings: unknown, role: "agent" | "admin" = "admin", platform = false) =>
  interfaceDestinations(settings, platform, role).map((d) => d.href);
describe("interface por vínculo é apresentação", () => {
  it("legado completa acompanha catálogo e não duplica IDs", () => {
    expect(hrefs(null)).toEqual(NAV_CATALOG.filter((d) => !("agenciaOnly" in d && d.agenciaOnly)).map((d) => d.href));
    expect(new Set(NAV_CATALOG.map((d) => d.href)).size).toBe(NAV_CATALOG.length);
  });
  it("o catálogo registra agência sem conceder a porta aos vínculos comuns", () => {
    expect(NAV_CATALOG.some((d) => d.href === "/app/settings/organizacoes")).toBe(true);
    expect(hrefs(complete)).not.toContain("/app/settings/organizacoes");
    expect(hrefs(complete, "admin", true)).not.toContain("/app/settings/organizacoes");
  });
  it("simplificada tem operação e Conexões somente quando papel permite", () => {
    expect(hrefs(simplified)).toContain("/app/connections");
    expect(hrefs(simplified, "agent")).not.toContain("/app/connections");
    expect(hrefs(simplified)).not.toContain("/app/ai/credentials");
    expect(hrefs(simplified)).toEqual(
      expect.arrayContaining([
        "/app/inbox",
        "/app/agenda",
        "/app/contacts",
        "/app/kanban",
        "/app/tasks",
      ]),
    );
  });
  it("admin plataforma também respeita seleção; completa não promove atendente", () => {
    expect(hrefs(simplified, "admin", true)).not.toContain("/app/ai/credentials");
    expect(hrefs(complete, "agent")).not.toContain("/app/settings/tenant");
  });
  it("granular hub-only tem porta, home e busca úteis, sem grupos vazios", () => {
    const settings = interfaceSettingsSchema.parse(granular);
    expect(sidebarGroups(false, "admin", settings).map((g) => g.group.id)).toEqual([
      "crm",
      "organizacao",
    ]);
    expect(
      hubSections("crm", false, "admin", settings)
        .flatMap((s) => s.items)
        .map((d) => d.href),
    ).toEqual(["/app/products"]);
    expect(searchable(false, "admin", settings).map((d) => d.href)).toContain("/app/products");
    expect(interfaceHome(settings, false, "admin")).toBe("/app/products");
    expect(hrefs(settings)).toEqual(
      expect.arrayContaining(["/app/team", "/app/settings/profile", "/app/settings/security"]),
    );
  });
  it("escrita recusa arbitrário/vazio; leitura remove obsoleto e degrada sem lançar", () => {
    expect(
      interfaceSettingsSchema.safeParse({ preset: "full", destinations: ["https://evil.test"] })
        .success,
    ).toBe(false);
    expect(interfaceSettingsSchema.safeParse({ preset: "full", destinations: [] }).success).toBe(
      false,
    );
    expect(readInterface({ preset: "simplified", destinations: ["/removed", "/app/tasks"] })).toEqual({
      settings: { preset: "simplified", destinations: ["/app/tasks"] },
      needsAdjustment: true,
    });
    expect(readInterface({ preset: "simplified", destinations: ["/removed"] }).settings).toEqual(
      complete,
    );
    expect(
      interfaceHasDestination({ preset: "full", destinations: ["/app/ai/credentials"] }, "agent"),
    ).toBe(false);
  });
  it("token novo preserva escolha, token antigo omite e usa default na leitura", () => {
    const payload = {
      invite_id: "f2210000-0000-4000-8000-000000000001",
      email: "guest@local.test",
      organization_id: "f2210000-0000-4000-8000-000000000002",
      role: "agent",
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    expect(
      verifyInviteToken(signInviteToken({ ...payload, interface_settings: simplified }))
        ?.interface_settings,
    ).toEqual(simplified);
    expect(
      readInterface(verifyInviteToken(signInviteToken(payload))?.interface_settings).settings,
    ).toEqual(complete);
  });
});
