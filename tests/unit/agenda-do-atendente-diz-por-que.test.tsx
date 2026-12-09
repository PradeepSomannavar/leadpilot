import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BookingPanel } from "@/components/calendar/PainelDeMarcacao";
import type { Person } from "@/components/calendar/tipos";
import {
  PEOPLE_LIST_FIELDS,
  MIN_PEOPLE_LIST_ROLE,
  peopleListFailureReason,
} from "@/lib/calendar/lista-de-pessoas";
import { resolveDashboardOwner } from "@/lib/calendar/responsavel-do-painel";
import {
  OLD_GENERIC_NO_SLOTS_MESSAGE,
  dayWithoutWindowMessage,
} from "@/lib/calendar/o-que-falta-no-dia";

afterEach(cleanup);


const NOW = new Date("2026-09-15T12:00:00");
const OWNER: Person = { id: "dona", nome: "Ana", trilha: 1 };
const ATTENDANT = "atendente";

describe("(a) 'You' belongs to those who are logged in, not those who failed to list", () => {
  it("without the team list, the owner's journey does NOT become 'You'", () => {


    const person = resolveDashboardOwner({
      pessoas: [],
      donoId: OWNER.id,
      usuarioId: ATTENDANT,
    });

    expect(person.nome).not.toBe("You");
    expect(person.id).toBe(OWNER.id);
  });

  it("the agenda itself keeps saying 'You'", () => {
    const person = resolveDashboardOwner({
      pessoas: [],
      donoId: ATTENDANT,
      usuarioId: ATTENDANT,
    });

    expect(person.nome).toBe("You");
  });

  it("with the list in hand, the name is that of the owner of the agenda", () => {
    const person = resolveDashboardOwner({
      pessoas: [OWNER, { id: ATTENDANT, nome: "Bruno", trilha: 2 }],
      donoId: OWNER.id,
      usuarioId: ATTENDANT,
    });

    expect(person.nome).toBe("Ana");
  });

  it("no defined owner, the agenda belongs to whoever is logged in", () => {
    const person = resolveDashboardOwner({
      pessoas: [OWNER, { id: ATTENDANT, nome: "Bruno", trilha: 2 }],
      donoId: null,
      usuarioId: ATTENDANT,
    });

    expect(person.nome).toBe("You");
  });

  it("the owner's panel doesn't write 'You' anywhere", () => {
    render(
      <BookingPanel
        ancora={NOW}
        agora={NOW}
        responsavel={resolveDashboardOwner({
          pessoas: [],
          donoId: OWNER.id,
          usuarioId: ATTENDANT,
        })}
        fuso="America/Sao_Paulo"
        horariosPorDia={{}}
        onConfirmar={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByTestId("painel-de-marcacao").textContent).not.toContain("You");
  });
});

type Props = Partial<ComponentProps<typeof BookingPanel>>;

function build(about: Props = {}) {
  render(
    <BookingPanel
      ancora={NOW}
      agora={NOW}
      responsavel={OWNER}
      fuso="America/Sao_Paulo"


      horariosPorDia={{}}
      permiteEncaixe
      {...about}
      onConfirmar={vi.fn(async () => undefined)}
    />,
  );
}

describe("(b) time off and non-existent work require different things", () => {
  it("the time off INSIDE the journey says that the day is outside of it", () => {
    const slack = dayWithoutWindowMessage(true);

    expect(slack).toContain("This day is outside the published schedule (day off or no office hours).");


    expect(slack).not.toBe(OLD_GENERIC_NO_SLOTS_MESSAGE);
  });

  it("those who have never published a day hear the other case, not the one about time off", () => {
    const withoutJourney = dayWithoutWindowMessage(false);

    expect(withoutJourney).toContain("No schedule published yet — no day opens.");
    expect(withoutJourney).not.toContain("fora da jornada publicada");
    expect(withoutJourney).not.toBe(dayWithoutWindowMessage(true));
  });

  it("the panel says the case of slack without repeating the phrase that did not distinguish", () => {
    build({
      publicouHorarios: true,
      horarioInicial: { instante: "2026-09-15T13:00:00.000Z", rotulo: "10:00" },
    });

    const text = screen.getByTestId("painel-de-marcacao").textContent ?? "";

    expect(text).not.toContain(OLD_GENERIC_NO_SLOTS_MESSAGE);
  });

  it("without any journey, the screen doesn't pretend it's just the day that is empty", () => {
    build({ publicouHorarios: false });



    expect(screen.queryByTestId("encaixe")).toBeNull();
    const block = screen.getByTestId("sem-jornada-publicada").textContent ?? "";

    expect(block).toContain("The support schedule hasn't been published yet");
    expect(screen.getByTestId("painel-de-marcacao").textContent).not.toContain(
      "fora da jornada publicada",
    );
  });

  it("the phrase about the day off appears LITERALLY on the screen — `t(variável)` escaped the guard", () => {
    const screenLocal = source("components/calendar/PainelDeMarcacao.tsx");

    expect(screenLocal).toContain(`t(${JSON.stringify(dayWithoutWindowMessage(true))})`);
  });
});

const ROOT = process.cwd();

function source(rel: string): string {
  return readFileSync(`${ROOT}/${rel}`, "utf8");
}

describe("(c) the Attendant reads the list of people on the agenda", () => {
  it("the minimum role on the list is that of the Attendant, not that of the person who reads the team", () => {
    expect(MIN_PEOPLE_LIST_ROLE).toBe("agent");
  });

  it("the exposed list is minimal: calendar label, no separate email or last access", () => {
    expect([...PEOPLE_LIST_FIELDS]).toEqual(["user_id", "role", "full_name", "display_label"]);
    expect(PEOPLE_LIST_FIELDS).not.toContain("email");
    expect(PEOPLE_LIST_FIELDS).not.toContain("last_sign_in_at");
  });

  it("the list route uses the minimum role and only selects what the bar uses", () => {
    const route = source("app/api/v1/agenda/pessoas/route.ts");

    expect(route).toContain("requireRole(MIN_PEOPLE_LIST_ROLE");
    expect(route).toContain('.select("user_id, role")');
    expect(route).not.toContain("selectedEmail");
    expect(route).not.toContain('select("user_id, role, email');
  });

  it("the agenda asks for the minimum list, not the team route", () => {
    const hook = source("hooks/calendar/usePessoasDaAgenda.ts");

    expect(hook).toContain("ROTA_DA_LISTA_DE_PESSOAS");
    expect(hook).not.toContain('apiClient.get<{ data: MembroDto[] }>("/api/v1/team")');
  });

  it("when the list does not appear, the screen says WHAT permission it is", () => {
    const notice = peopleListFailureReason(403);

    expect(notice).toContain("Seeing someone else's calendar requires reading the team list (agent role or above), and your role doesn't allow it.");
    expect(notice).toContain("Seeing someone else's calendar requires reading the team list (agent role or above), and your role doesn't allow it.");

    expect(notice).not.toBe("You don't have permission for this action.");
    expect(notice).not.toContain("You don't have permission for this action");

    const hook = source("hooks/calendar/usePessoasDaAgenda.ts");
    expect(hook).toContain("peopleListFailureReason");
  });
});

describe("(d) the schedule does not assign the list of people to the team route", () => {
  it("screen and page don't call `/api/v1/team`", () => {
    for (const file of ["app/app/agenda/_client.tsx", "app/app/agenda/page.tsx"]) {
      expect(source(file), file).not.toMatch(/apiClient\.[a-z]+[^\n]*\/api\/v1\/team/);
    }
  });

  it("the two sentences that said to come from `/api/v1/team` were rewritten", () => {


    expect(source("app/app/agenda/_client.tsx")).not.toContain(
      "AS PESSOAS SÃO REAIS: vêm de `/api/v1/team`",
    );
    expect(source("app/app/agenda/page.tsx")).not.toContain("leitura de `/api/v1/team`");
  });

  it("the screen points to the minimum list, which is the path that exists", () => {
    expect(source("app/app/agenda/_client.tsx")).toContain("/api/v1/agenda/pessoas");
  });
});
