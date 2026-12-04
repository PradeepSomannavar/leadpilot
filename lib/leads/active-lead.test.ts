import { describe, it, expect } from "vitest";

import { resolveActiveLeadForContact, type LeadCandidate } from "./active-lead";

const DEFAULT_PIPE = "pipe-default";
const OTHER_PIPE = "pipe-outro";

const ORG = "org-a";

const lead = (over: Partial<LeadCandidate> & { id: string }): LeadCandidate => ({
  organization_id: ORG,
  pipeline_id: DEFAULT_PIPE,
  status: "open",
  last_activity_at: "2026-07-20T10:00:00.000Z",
  created_at: "2026-07-01T10:00:00.000Z",
  ...over,
});

describe("resolveActiveLeadForContact — routing", () => {
  it("one open deal: obvious route", () => {
    expect(resolveActiveLeadForContact([lead({ id: "l-1" })], { defaultPipelineId: DEFAULT_PIPE }))
      .toEqual({ routed: true, leadId: "l-1" });
  });

  it("single open deal OUTSIDE default pipeline still routes (single-pipeline user)", () => {
    expect(
      resolveActiveLeadForContact([lead({ id: "l-1", pipeline_id: OTHER_PIPE })], {
        defaultPipelineId: DEFAULT_PIPE,
      }),
    ).toEqual({ routed: true, leadId: "l-1" });
  });

  it("most recently active open deal wins", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "velho", last_activity_at: "2026-07-01T10:00:00.000Z" }),
        lead({ id: "novo", last_activity_at: "2026-07-23T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r).toEqual({ routed: true, leadId: "novo" });
  });

  it("default pipeline preferred over newer external lead", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "default-antigo", last_activity_at: "2026-07-10T10:00:00.000Z" }),
        lead({ id: "fora-recente", pipeline_id: OTHER_PIPE, last_activity_at: "2026-07-24T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r).toEqual({ routed: true, leadId: "default-antigo" });
  });

  it("deal without activity falls back to creation date", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "sem-atividade", last_activity_at: null, created_at: "2026-07-24T10:00:00.000Z" }),
        lead({ id: "com-atividade", last_activity_at: "2026-07-02T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r).toEqual({ routed: true, leadId: "sem-atividade" });
  });

  it("closed deals do not count: won/lost deal is out", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "ganho", status: "won", last_activity_at: "2026-07-24T10:00:00.000Z" }),
        lead({ id: "aberto", last_activity_at: "2026-07-02T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r).toEqual({ routed: true, leadId: "aberto" });
  });

  it("recalculates automatically when target closes: disappears without stored state", () => {
    const before = [lead({ id: "l-1", last_activity_at: "2026-07-24T10:00:00.000Z" }), lead({ id: "l-2" })];
    expect(resolveActiveLeadForContact(before, { defaultPipelineId: DEFAULT_PIPE }))
      .toEqual({ routed: true, leadId: "l-1" });

    const after = before.map((l) => (l.id === "l-1" ? { ...l, status: "won" as const } : l));
    expect(resolveActiveLeadForContact(after, { defaultPipelineId: DEFAULT_PIPE }))
      .toEqual({ routed: true, leadId: "l-2" });
  });
});

describe("resolveActiveLeadForContact — refusing to choose", () => {
  it("no open deals: no_open_lead (activity goes to event_log)", () => {
    expect(
      resolveActiveLeadForContact([lead({ id: "l-1", status: "lost" })], {
        defaultPipelineId: DEFAULT_PIPE,
      }),
    ).toEqual({ routed: false, reason: "no_open_lead", candidateIds: [] });
  });

  it("contact without any deals: no_open_lead", () => {
    expect(resolveActiveLeadForContact([])).toEqual({
      routed: false,
      reason: "no_open_lead",
      candidateIds: [],
    });
  });

  it("last-activity tie: does NOT guess", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "a", last_activity_at: "2026-07-24T10:00:00.000Z" }),
        lead({ id: "b", last_activity_at: "2026-07-24T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r).toEqual({
      routed: false,
      reason: "ambiguous_open_leads",
      candidateIds: ["a", "b"],
    });
  });

  it("tie across pipelines without configured default: does NOT guess", () => {
    const r = resolveActiveLeadForContact([
      lead({ id: "a", pipeline_id: DEFAULT_PIPE, last_activity_at: "2026-07-24T10:00:00.000Z" }),
      lead({ id: "b", pipeline_id: OTHER_PIPE, last_activity_at: "2026-07-24T10:00:00.000Z" }),
    ]);
    expect(r.routed).toBe(false);
    if (r.routed) return;
    expect(r.reason).toBe("ambiguous_open_leads");
    expect(r.candidateIds.sort()).toEqual(["a", "b"]);
  });

  it("tiebreaker only considers top: a lagging third does not create ambiguity", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "a", last_activity_at: "2026-07-24T10:00:00.000Z" }),
        lead({ id: "b", last_activity_at: "2026-07-24T10:00:00.000Z" }),
        lead({ id: "c", last_activity_at: "2026-07-01T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r).toEqual({
      routed: false,
      reason: "ambiguous_open_leads",
      candidateIds: ["a", "b"],
    });
  });

  it("corrupted date does not silently route to wrong lead", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "quebrado", last_activity_at: "não é data" }),
        lead({ id: "tambem-quebrado", last_activity_at: "tampouco" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );

    expect(r.routed).toBe(false);
  });
});

describe("resolveActiveLeadForContact — tenancy", () => {
  it("rejects candidates from different organizations: throws rather than routing", () => {
    expect(() =>
      resolveActiveLeadForContact(
        [
          lead({ id: "l-a", organization_id: "org-a" }),
          lead({ id: "l-b", organization_id: "org-b" }),
        ],
        { defaultPipelineId: DEFAULT_PIPE },
      ),
    ).toThrow(/candidates from 2 different organizations/);
  });

  it("genuine ambiguity within organization still returns routed:false without throwing", () => {
    const r = resolveActiveLeadForContact(
      [
        lead({ id: "l-1", last_activity_at: "2026-07-20T10:00:00.000Z" }),
        lead({ id: "l-2", last_activity_at: "2026-07-20T10:00:00.000Z" }),
      ],
      { defaultPipelineId: DEFAULT_PIPE },
    );
    expect(r.routed).toBe(false);
  });

  it("single organization does not throw", () => {
    expect(() =>
      resolveActiveLeadForContact([lead({ id: "l-1" }), lead({ id: "l-2" })], {
        defaultPipelineId: DEFAULT_PIPE,
      }),
    ).not.toThrow();
  });
});
