import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/useSuspendTenant", () => ({ useSuspendTenant: () => ({ mutate: vi.fn(), isPending: false }) }));

import { SuspendDialog } from "./SuspendDialog";

describe("SuspendDialog", () => {
  it("diz o que a suspensão para e o que ela descarta sem volta — e não promete reversão", () => {
    render(<SuspendDialog open onClose={() => {}} organizationId="org-1" />);
    const descricao = screen.getByText(/The company loses access, and its AI, sends and automations stop\./);
    expect(descricao).toHaveTextContent("Queued messages and scheduled tasks are discarded and don't go out on reactivation; ongoing follow-ups resume where they stopped.");
    expect(descricao).toHaveTextContent("ongoing follow-ups resume where they stopped");
    expect(screen.queryByText(/pode ser revertida/)).toBeNull();
  });
});
