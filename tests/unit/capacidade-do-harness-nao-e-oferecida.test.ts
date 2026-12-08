import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { joinCatalogWithHandlers } from "@/lib/mcp/tools/catalogo-servido";
import {
  HARNESS_TOOLS,
  HARNESS_IDS,
  harnessReason,
} from "@/lib/mcp/tools/ferramentas-do-harness";
import {
  automaticPackageCapabilities,
  criticalPackageCapabilities,
  type SelectableCapability,
} from "@/lib/mcp/tools/selecao-por-pacote";
import { BLOCKED_TOOL_IDS } from "@/lib/agent-engine/edge/crm/mcp-tools";


const SERVIDO = joinCatalogWithHandlers(allTools, TOOL_CATALOG);


const TO_SELECTION: ReadonlyArray<SelectableCapability> = SERVIDO.map((c) => ({
  name: c.id,
  risco: c.risco,
  pacotes: c.pacotes,
  marcavel: c.marcavel,
}));


const PACKAGES = Array.from(new Set(SERVIDO.flatMap((c) => c.pacotes)));

describe("harness capacity is not offered as markable", () => {
  it("the engine and screen read the SAME list — two lists would silently diverge", () => {


    expect(HARNESS_IDS.size).toBeGreaterThan(0);
    expect([...BLOCKED_TOOL_IDS].sort()).toEqual([...HARNESS_IDS].sort());
  });

  it("all harness capacity exists in the catalog and arrives on the screen as NOT markable, with the reason", () => {
    for (const { id, motivo: reason } of HARNESS_TOOLS) {


      const servida = SERVIDO.find((c) => c.id === id);
      expect(servida, `controle: ${id} existe no catálogo servido`).toBeDefined();

      expect(servida?.marcavel, `${id} não pode ser marcável na tela`).toBe(false);
      expect(servida?.motivo_nao_marcavel, `${id} precisa chegar com o motivo`).toBe(reason);

      expect(reason.length).toBeGreaterThan(40);
      expect(servida?.rotulo.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("the rest of the catalog remains remarkable — it's no excuse to hide capacity", () => {
    const notMarcaveis = SERVIDO.filter((c) => !c.marcavel).map((c) => c.id);
    expect(notMarcaveis.sort()).toEqual([...HARNESS_IDS].sort());

    for (const c of SERVIDO) {
      if (c.marcavel) expect(c.motivo_nao_marcavel, `${c.id} é marcável`).toBeNull();
    }
  });

  it("no package offers what the turn drops — neither automatic nor crit", () => {
    let offered = 0;
    for (const packageValue of PACKAGES) {
      const automatic = automaticPackageCapabilities(TO_SELECTION, packageValue);
      const critical = criticalPackageCapabilities(TO_SELECTION, packageValue);
      offered += automatic.length + critical.length;
      for (const name of [...automatic, ...critical]) {
        expect(
          HARNESS_IDS.has(name),
          `o pacote ${packageValue} oferece ${name}, que o engine descarta`,
        ).toBe(false);
      }
    }

    expect(offered).toBeGreaterThan(0);
    expect(PACKAGES.length).toBeGreaterThan(0);
  });

  it("'meet' packet count does not promise more than the engine delivers", () => {
    const inCatalog = SERVIDO.filter((c) => c.pacotes.includes("atender"));
    const harnessInPackage = inCatalog.filter((c) => HARNESS_IDS.has(c.id));


    expect(harnessInPackage.map((c) => c.id)).toContain("crm_send_whatsapp_message");

    const offered = automaticPackageCapabilities(TO_SELECTION, "atender");
    const critical = criticalPackageCapabilities(TO_SELECTION, "atender");
    expect(offered.length + critical.length).toBe(inCatalog.length - harnessInPackage.length);

    expect(critical).not.toContain("crm_send_whatsapp_message");
    expect(automaticPackageCapabilities(TO_SELECTION, "atender")).not.toContain(
      "crm_send_whatsapp_message",
    );
  });

  it("the reason the screen shows is pt-BR and does not leak the brand name to the customer", () => {
    for (const { id, motivo: reason } of HARNESS_TOOLS) {
      expect(reason, id).toBe(harnessReason(id));

      expect(reason).toMatch(/The agent|There's|doesn't|isn't/i);
    }

    expect(harnessReason("crm_nome_que_nao_existe")).toBeNull();
  });
});
