import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { applyFilters } from "@/lib/kanban/filters";
import { marcadoresDoCard, cardTemMarcador } from "@/lib/kanban/marcadores-do-card";
import type { Lead } from "@/lib/types/leads";

const base: Lead = {
  id: "lead-1",
  organization_id: "org-1",
  pipeline_id: "pil-1",
  stage_id: "st-1",
  contact_id: "c-1",
  title: "Deal",
  description: null,
  status: "open",
  lost_reason: null,
  position_in_stage: 1000,
  value_cents: null,
  currency: null,
  owner_user_id: null,
  owner_kind: null,
  owner_agent_id: null,
  assigned_at: null,
  last_activity_at: null,
  stage_changed_at: "2026-07-20T10:00:00Z",
  expected_close_date: null,
  closed_at: null,
  source: "manual",
  source_metadata: {},
  external_id: null,
  custom_fields: {},
  tags: [],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  created_by_user_id: null,
};

const card = (patch: Partial<Lead>): Lead => ({ ...base, ...patch });

describe("markersDoCard — the two boxes in a single list", () => {
  it("combines the deal marker with the contact marker", () => {
    expect(marcadoresDoCard(card({ tags: ["recompra"], contact_tags: ["vip"] }))).toEqual([
      "recompra",
      "vip",
    ]);
  });

  it("does not repeat the marker that exists in both", () => {
    expect(marcadoresDoCard(card({ tags: ["vip"], contact_tags: ["vip"] }))).toEqual(["vip"]);
  });

  it("also joins the markers of the contact's CONVERSATIONS (owner's decision, 19/09)", () => {
    expect(
      marcadoresDoCard(
        card({ tags: ["recompra"], contact_tags: ["vip"], conversation_tags: ["reclamacao", "vip"] }),
      ),
    ).toEqual(["recompra", "vip", "reclamacao"]);
  });

  it("contactless business doesn't break — `contact_tags` is optional", () => {
    expect(marcadoresDoCard(card({ tags: ["recompra"], contact_id: null }))).toEqual(["recompra"]);
  });
});

describe("applyFilters — filter by marker", () => {
  const filter = (leads: Lead[], tag: string) =>
    applyFilters(leads, { tag }).map((l) => l.id);

  it("find the card using the CONTACT marker — the reported defect", () => {
    const leads = [
      card({ id: "com", contact_tags: ["vip"] }),
      card({ id: "sem", contact_tags: ["outro"] }),
    ];
    expect(filter(leads, "vip")).toEqual(["com"]);
  });

  it("⛔ CONTROL: keep finding it using the BUSINESS marker", () => {
    const leads = [card({ id: "com", tags: ["recompra"] }), card({ id: "sem", tags: [] })];
    expect(filter(leads, "recompra")).toEqual(["com"]);
  });

  it("Find the card using the CONVERSATION marker — the third box", () => {
    const leads = [
      card({ id: "com", conversation_tags: ["reclamacao"] }),
      card({ id: "sem", conversation_tags: ["outro"] }),
    ];
    expect(filter(leads, "reclamacao")).toEqual(["com"]);
  });

  it("marker that does not exist in either of the two does not match", () => {
    const leads = [card({ id: "a", tags: ["recompra"], contact_tags: ["vip"] })];
    expect(filter(leads, "inexistente")).toEqual([]);
    expect(cardTemMarcador(leads[0]!, "inexistente")).toBe(false);
  });
});

describe("the calling points — the rule is only valid if the person using it calls it", () => {
  it("frame route appends the contact's markers and returns them", () => {
    const source = readFileSync("app/api/v1/pipelines/[id]/board/route.ts", "utf8");
    expect(source, "withMarcadoresDoContato não é chamada na rota").toMatch(
      /(?:leadsComMarcadores|dealsWithMarkers)\s*=\s*await (?:withMarcadoresDoContato|withContactMarkers)\(/,
    );
    expect(source, "o resultado de withMarcadoresDoContato não chega à resposta").toMatch(
      /leads:\s*(?:leadsComMarcadores|dealsWithMarkers)\.leads/,
    );
  });

  it("the board conversation query brings the `tags` and returns them on the card", () => {
    const source = readFileSync("app/api/v1/pipelines/[id]/board/route.ts", "utf8");
    expect(source, "withConversas não seleciona `tags` das conversas").toMatch(
      /from\("conversations"\)\s*\.select\("[^"]*\btags\b[^"]*"\)/,
    );
    expect(source, "o card não recebe `conversation_tags`").toContain("conversation_tags:");
  });

  it("the selector OFFERS the markers by the same rule", () => {
    const source = readFileSync("components/kanban/FilterBar.tsx", "utf8");
    expect(source, "FilterBar não monta as opções com marcadoresDoCard(l)").toContain(
      "marcadoresDoCard(l)",
    );
  });

  it("the CASA filter by the same rule", () => {
    const source = readFileSync("lib/kanban/filters.ts", "utf8");
    expect(source, "applyFilters não filtra com a régua das três caixas").toContain(
      "cardTemMarcador(lead, m)",
    );
  });
});
