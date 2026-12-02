import * as fs from "node:fs";
import * as path from "node:path";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  membros: vi.fn(),
  carteira: vi.fn(),
  definir: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("@/hooks/inbox/useAssignableMembers", () => ({ useAssignableMembers: deps.membros }));
vi.mock("@/hooks/contacts/useCarteiraDoContato", () => ({
  useCarteiraDoContato: deps.carteira,
  useDefinirCarteira: deps.definir,
}));

import { InternalTaskForm } from "@/app/app/ai/followups/[id]/_components/forms/InternalTaskForm";
import { ActionConfigForm } from "@/app/app/webhooks/_components/ActionConfigForm";
import { CartaoDaCarteira } from "@/components/contacts/CartaoDaCarteira";
import { rotuloDoMembro, sufixoDoMembro } from "@/lib/users/rotulo-do-atendente";


const UUID = "4fa3917a-9c1e-4b6d-8f2a-5d7c1e0b3a44";
const WITHOUT_NAME = { user_id: UUID, role: "agent", full_name: null };
const WITH_NAME = { user_id: "u-ana", role: "agent", full_name: "Ana Lima" };


const WITHOUT_OWNER = { contact_id: "c1", dono_user_id: null, qualificado: false, pode_alterar: true };

const t = (key: string) => key;

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.membros.mockReturnValue({ data: [WITH_NAME, WITHOUT_NAME], isLoading: false });
  deps.carteira.mockReturnValue({ isLoading: false, data: WITHOUT_OWNER });
  deps.definir.mockReturnValue({ mutate: deps.mutate, isPending: false });
});
afterEach(cleanup);

describe("the member label ruler (#3023)", () => {
  it("with name: the registered name, without inventing anything", () => {
    expect(rotuloDoMembro({ full_name: "Ana Lima", user_id: UUID }, t)).toBe("Ana Lima");
    expect(rotuloDoMembro({ full_name: "  Ana Lima  ", user_id: UUID }, t)).toBe("Ana Lima");
  });

  it("with email and without a name: email", () => {
    expect(rotuloDoMembro({ full_name: null, email: "ana@loja.test", user_id: UUID }, t)).toBe(
      "ana@loja.test",
    );

    expect(rotuloDoMembro({ full_name: "   ", email: "  ana@loja.test ", user_id: UUID }, t)).toBe(
      "ana@loja.test",
    );
  });

  it("no name and no email: `Atendente` + hash suffix, never the uuid", () => {
    const label = rotuloDoMembro({ full_name: null, email: null, user_id: UUID }, t);
    expect(label).toBe(`Agent ${sufixoDoMembro(UUID)}`);


    expect(label).not.toContain(UUID);
    expect(label).not.toContain(UUID.slice(0, 8));
    expect(label).not.toContain("4fa3917a");
  });

  it("without anything (not even id): the generic label, still the same text", () => {
    expect(rotuloDoMembro({ full_name: null, email: null, user_id: null }, t)).toBe(
      "Agent with no name",
    );
    expect(rotuloDoMembro({}, t)).toBe("Agent with no name");
  });

  it("the suffix is stable and distinguishes two unnamed members", () => {
    const a = sufixoDoMembro(UUID);
    expect(sufixoDoMembro(UUID)).toBe(a);
    expect(sufixoDoMembro("outro-id-qualquer")).not.toBe(a);
    expect(a).toHaveLength(4);


    expect(rotuloDoMembro({ user_id: UUID }, t)).toBe(rotuloDoMembro({ user_id: UUID }, t));
  });
});

describe("the issue screens show the helper label", () => {
  it("contact portfolio: owner selector lists member without uuid", () => {
    render(<CartaoDaCarteira contactId="c1" />);
    const selector = screen.getByTestId("carteira-seletor");
    const options = within(selector as HTMLElement)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(options).toContain("Ana Lima");
    expect(options).toContain(`Agent ${sufixoDoMembro(UUID)}`);
    for (const option of options) expect(option).not.toContain("4fa3917a");
  });

  it("internal follow-up task: «Assign to» uses the same ruler", async () => {
    render(
      <InternalTaskForm
        config={{ titulo: "Call back", atribuir_a: "dono_do_lead" } as never}
        onChange={() => {}}
      />,
    );
    const trigger = document.getElementById("internal-task-atribuir");
    expect(trigger).not.toBeNull();
    fireEvent.click(trigger as HTMLElement);
    const list = await screen.findByRole("listbox");
    const labels = within(list)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(labels).toContain(`Agent ${sufixoDoMembro(UUID)}`);
    expect(labels.some((r) => r.includes("4fa3917a"))).toBe(false);
  });

  it("webhook action (assign owner): member selector does not show uuid", async () => {
    render(
      <ActionConfigForm
        action={{ type: "assign_owner", config: { user_id: "" } } as never}
        onChange={() => {}}
      />,
    );


    const [, selectorOfMember] = screen.getAllByRole("combobox");
    fireEvent.click(selectorOfMember as HTMLElement);
    const list = await screen.findByRole("listbox");
    const labels = within(list)
      .getAllByRole("option")
      .map((o) => o.textContent ?? "");
    expect(labels).toContain(`Agent ${sufixoDoMembro(UUID)}`);
    expect(labels.some((r) => r.includes("4fa3917a"))).toBe(false);
  });
});

describe("the fence: no screen reassembles the label on its own", () => {
  const ROOT = process.cwd();
  const FOLDERS = ["components", "app", "lib", "hooks"];

  const ARRANJO_OLD = /full_name[^\n]{0,40}\?\?[^\n]{0,60}user_?[iI]d/;

  function filesSource(dir: string, achados: string[] = []): string[] {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const relativo = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        filesSource(relativo, achados);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        achados.push(relativo);
      }
    }
    return achados;
  }

  it("there is no `full_name ?? <uuid>` left in screen, route or hook", () => {
    const infratores: string[] = [];
    for (const file of FOLDERS.flatMap((p) => filesSource(p))) {
      const source = fs.readFileSync(path.join(ROOT, file), "utf8");


      if (file === path.join("lib", "users", "rotulo-do-atendente.ts")) continue;
      if (ARRANJO_OLD.test(source)) infratores.push(file);
    }
    expect(infratores).toEqual([]);
  });

  it("the points that the issue listed read the helper label", () => {
    const POINTS = [
      "components/inbox/ReassignDialog.tsx",
      "components/inbox/composer/MentionMenu.tsx",
      "components/contacts/CartaoDaCarteira.tsx",
      "components/inbox/ParticipantesDaConversa.tsx",
      "app/app/ai/followups/[id]/_components/forms/InternalTaskForm.tsx",
      "app/app/tasks/planos/_client.tsx",
      "app/app/webhooks/_components/ActionConfigForm.tsx",
      "app/app/settings/tenant/agenda/page.tsx",

    ];
    const withoutHelper = POINTS.filter((file) => {
      const source = fs.readFileSync(path.join(ROOT, file), "utf8");


      return !/rotulo-do-atendente|identidade-do-responsavel/.test(source);
    });
    expect(withoutHelper).toEqual([]);
  });
});
