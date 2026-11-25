import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { FollowupFlowDetailRow } from "@/hooks/followup/useFollowupFlow";

const ORG = "00000000-0000-4000-8000-000000000001";
const ID = "00000000-0000-4000-8000-0000000000f1";

const DB_ROW: Record<string, unknown> = {
  id: ID,
  organization_id: ORG,
  name: "Retomada",
  status: "draft",
  active_version_id: null,
  draft_graph: { nodes: [], edges: [] },
  handoff_policy: "pause",
  send_when_assigned: true,
  trigger_config: {},
  surface: "followup",
  created_at: "2026-11-05T00:00:00.000Z",
  updated_at: "2026-11-05T00:00:00.000Z",
};

function projetar(columns: string, row: Record<string, unknown>) {
  return Object.fromEntries(columns.split(",").map((c) => c.trim()).map((c) => [c, row[c]]));
}

function supabaseFake() {
  return {
    from(table: string) {
      let columns = "*";
      const different: Array<[string, unknown]> = [];
      const chain = {
        select(c: string) {
          columns = c;
          return chain;
        },
        eq: () => chain,
        neq: (c: string, v: unknown) => {
          different.push([c, v]);
          return chain;
        },
        order: () => chain,
        maybeSingle: async () => ({
          data:
            table === "followup_flow_pointers" && different.every(([c, v]) => DB_ROW[c] !== v)
              ? projetar(columns, DB_ROW)
              : null,
          error: null,
        }),
        then: (ok: (r: { data: unknown[]; error: null }) => unknown) => ok({ data: [], error: null }),
      };
      return chain;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => supabaseFake() }));
vi.mock("@/lib/auth/server", () => ({
  requireAuth: async () => ({ id: "u1" }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: "manager" }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: (p: string) => {
    throw new Error(`redirect ${p}`);
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/hooks/followup/useFollowupFlow", () => {
  const mutacao = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useDeleteFollowupFlow: mutacao,
    useDisableFollowupFlow: mutacao,
    usePublishFollowupFlow: mutacao,
    useRenameFollowupFlow: mutacao,
    useRollbackFollowupFlow: mutacao,
    useSaveFollowupFlowDraft: mutacao,
    useUpdateHandoffPolicy: mutacao,
    useUpdateSendWhenAssigned: mutacao,
  };
});
vi.mock("./_components/TriggerConfigControl", () => ({ TriggerConfigControl: () => null }));
    // The canvas (XYFlow) does not render in jsdom; the bar displays the option,
    // and receives the SAME `initialData` that the page passes to the builder.
vi.mock("./_components/FlowBuilder", async () => {
  const { PublishBar } = await import("./_components/PublishBar");
  return {
    FlowBuilder: ({ flowId, initialData }: { flowId: string; initialData: FollowupFlowDetailRow }) => (
      <PublishBar
        flowId={flowId}
        flow={initialData}
        graph={{ nodes: [], edges: [] }}
        dirty={false}
        selection={null}
        onDeleteSelection={() => {}}
        onSaved={() => {}}
        onPublishErrors={() => {}}
        onPublishSuccess={() => {}}
        canAutoFit={false}
      />
    ),
  };
});

import FollowupFlowBuilderPage from "./page";

describe("follow-up editor — reopening reflects the saved option", () => {
  it("opens with the switch ENABLED when send_when_assigned=true", async () => {
    const page = (await FollowupFlowBuilderPage({ params: Promise.resolve({ id: ID }) })) as ReactElement;
    render(page);

    expect(screen.getByTestId("send-when-assigned")).toHaveAttribute("aria-checked", "true");
  });

  it("does not open a service flow in the follow-up editor", async () => {
    DB_ROW.surface = "atendimento";
    try {
      await expect(FollowupFlowBuilderPage({ params: Promise.resolve({ id: ID }) })).rejects.toThrow("notFound");
    } finally {
      DB_ROW.surface = "followup";
    }
  });
});
