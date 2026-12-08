import { describe, expect, it } from "vitest";

import {
  destinationsFor,
  isEditable,
  isCampaignStatus,
  isTerminal,
  canTransition,
} from "./maquina-de-estados";
import { CAMPAIGN_STATUSES, type CampaignStatus } from "./tipos";

describe("campaign state machine", () => {
  it("covers ALL vocabulary states: a missing transition-table row would crash production", () => {
    for (const status of CAMPAIGN_STATUSES) {
      expect(() => destinationsFor(status)).not.toThrow();
    }
  });

  it("accepts Spec 12 §7.3 transitions", () => {
    const valid: Array<[CampaignStatus, CampaignStatus]> = [
      ["draft", "preparing"],
      ["preparing", "ready"],
      ["preparing", "failed"],
      ["ready", "running"],
      ["ready", "scheduled"],
      ["ready", "draft"],
      ["scheduled", "running"],
      ["scheduled", "paused"],
      ["scheduled", "cancelled"],
      ["running", "paused"],
      ["running", "completed"],
      ["running", "cancelled"],
      ["running", "failed"],
      ["paused", "running"],
      ["paused", "scheduled"],
      ["paused", "cancelled"],
      ["failed", "draft"],
    ];
    for (const [from, to] of valid) {
      expect(canTransition(from, to), `${from} -> ${to}`).toEqual({ pode: true });
    }
  });

  it("rejects unlisted transitions and names both states", () => {
    const forbidden: Array<[CampaignStatus, CampaignStatus]> = [
      ["draft", "running"],
      ["draft", "completed"],
      ["ready", "completed"],
      ["completed", "running"],
      ["cancelled", "running"],
      ["cancelled", "draft"],
      ["paused", "completed"],
      ["running", "ready"],
      ["failed", "running"],
    ];
    for (const [from, to] of forbidden) {
      const r = canTransition(from, to);
      expect(r.pode, `${from} -> ${to}`).toBe(false);
      if (!r.pode) expect(r.motivo).toContain(to);
    }
  });

  it("SAME-state transitions are not progress: double clicks do not advance", () => {
    const r = canTransition("running", "running");
    expect(r.pode).toBe(false);
    if (!r.pode) expect(r.motivo).toContain("The campaign is already in \"");
  });

  it("terminal states are exactly completed and cancelled", () => {
    const terminal = CAMPAIGN_STATUSES.filter((s) => isTerminal(s));
    expect(terminal).toEqual(["completed", "cancelled"]);
  });

  it("only drafts are editable: post-snapshot edits would change prepared messages", () => {
    expect(isEditable("draft")).toBe(true);
    for (const status of CAMPAIGN_STATUSES.filter((s) => s !== "draft")) {
      expect(isEditable(status), status).toBe(false);
    }
  });

  it("treats legacy database values as unknown, not valid", () => {
    expect(isCampaignStatus("running")).toBe(true);
    expect(isCampaignStatus("done")).toBe(false);
    expect(isCampaignStatus("")).toBe(false);
  });
});
