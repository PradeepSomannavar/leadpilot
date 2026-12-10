import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Appointment } from "@/components/calendar/types";
import type { ListedAppointment } from "@/lib/calendar/consulta";
import { ok } from "@/lib/api/wrappers";

const getSpy = vi.fn(async (urlLocal: string): Promise<unknown> => ({ data: [] }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => getSpy(url) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useAppointments } from "@/hooks/calendar/useAgendamentos";

const CROP = { de: "2026-09-01T03:00:00.000Z", ate: "2026-09-08T03:00:00.000Z" };

const MARIA: ListedAppointment = {
  id: "ag-1",
  titulo: "Consultation",
  iniciaEm: "2026-09-02T13:00:00.000Z",
  terminaEm: "2026-09-02T13:30:00.000Z",
  fuso: "America/Sao_Paulo",
  situacao: "confirmed",
  donoId: "u-ana",
  contatoId: "c-maria",
  contatoNome: "Maria Ferraz",
  convidadosDaEquipe: ["u-bia"],
  tipo: { id: "t-consulta", slug: "consulta", nome: "Consultation" },
};


async function bodyOfRoute(appointments: ListedAppointment[]): Promise<unknown> {
  return (await ok(appointments).json()) as unknown;
}

function newWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: qc }, children);
  };
}

function unique(list: Appointment[]): Appointment {
  expect(
    list.length,
    "a rota devolveu um compromisso e a grade recebeu outra coisa — sem este " +
      "corte, toda asserção abaixo mediria `undefined` e diria a consequência errada",
  ).toBe(1);
  return list[0] as Appointment;
}


async function thatGridReceives(body: unknown): Promise<Appointment[]> {
  getSpy.mockResolvedValueOnce(body);
  const { result } = renderHook(() => useAppointments(CROP), { wrapper: newWrapper() });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  return result.current.data ?? [];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the appointment crosses the route to the grid", () => {
  it("every field that the query PRODUCES and the grid draws arrives with a value", async () => {
    const block = unique(await thatGridReceives(await bodyOfRoute([MARIA])));

    expect(block.id, "sem id a grade não sabe qual bloco foi clicado, e abrir um abre outro").toBe(
      "ag-1",
    );
    expect(block.titulo, "bloco sem título na grade é um retângulo mudo").toBe("Consultation");
    expect(
      block.responsavelId,
      "é o responsável que decide a COR e a coluna do bloco — sem ele todos " +
        "os compromissos do dia caem na mesma trilha e a agenda da equipe vira uma pilha",
    ).toBe("u-ana");
    expect(
      block.convidadosDaEquipe,
      "sem a lista, 'ver só a agenda de' esconde o compromisso de quem foi convidado",
    ).toEqual(["u-bia"]);
    expect(
      block.tipoId,
      "sem o tipo, remarcar depois de um refetch volta a usar o tipo selecionado na " +
        "grade, e remarcar um serviço manda duração e leva 422 (#4507)",
    ).toBe("t-consulta");
    expect(
      block.comeca,
      "sem início o bloco não tem onde pousar na grade e o horário some da tela",
    ).toBe("2026-09-02T13:00:00.000Z");
    expect(
      block.termina,
      "sem fim a altura do bloco não existe: o horário parece livre e alguém marca por cima",
    ).toBe("2026-09-02T13:30:00.000Z");
    expect(
      block.situacao,
      "sem situação o cancelado é desenhado igual ao confirmado, e o paciente " +
        "cancelado continua ocupando o horário aos olhos de quem atende",
    ).toBe("confirmed");
  });

  it("QuemSeraAtendido ← contatoName: the grid says WHOSE appointment is", async () => {
    const block = unique(await thatGridReceives(await bodyOfRoute([MARIA])));

    expect(
      block.quemSeraAtendido,
      'este é o campo que já se perdeu uma vez: sem ele o card diz "Consulta" e ' +
        "não diz com quem — quem atende abre a tela e não sabe quem vai chegar",
    ).toBe("Maria Ferraz");
  });

  it("...and PAR: without contact, the field is ABSENT — never 'null' written on the screen", async () => {


    const block = unique(
      await thatGridReceives(await bodyOfRoute([{ ...MARIA, contatoId: null, contatoNome: null }])),
    );

    expect(
      block.quemSeraAtendido,
      'compromisso sem contato (bloqueio, reunião interna) precisa chegar ausente: ' +
        'a string "null" viraria o nome do paciente na grade',
    ).toBeUndefined();
  });
});

describe("void control — the probe sees the divergence", () => {
  it("divergent field name: SOME value and no one is warned", async () => {
    const { contatoNome: contactName, ...withoutName } = MARIA;
    const bodyRenamed = await bodyOfRoute([
      { ...withoutName, contato_nome: contactName } as unknown as ListedAppointment,
    ]);

    const block = unique(await thatGridReceives(bodyRenamed));

    expect(block.id, "o compromisso continua chegando — é isso que torna a perda invisível").toBe(
      "ag-1",
    );
    expect(
      block.quemSeraAtendido,
      "com o campo renomeado o nome evapora na travessia: é ESTE o desfecho que a " +
        "cerca existe para transformar em vermelho antes do merge",
    ).toBeUndefined();
    expect(
      vi.mocked(showApiError),
      "e não há toast, não há erro, não há log: a tela mostra a agenda inteira " +
        "com um campo a menos e ninguém tem como perceber",
    ).not.toHaveBeenCalled();
  });

  it("the body that cases use has CONTENT — I'm not measuring empty list", async () => {
    const body = (await bodyOfRoute([MARIA])) as { data?: unknown[] };
    expect(Array.isArray(body.data), "o wrapper `ok()` embrulha em `data` — é o que o hook lê").toBe(
      true,
    );
    expect(body.data?.length).toBe(1);
  });
});

describe("Broken envelope fails LOUD, never turns into 'nothing marked'", () => {
  it("response without `data` drops the query instead of returning an empty list", async () => {
    getSpy.mockResolvedValueOnce({ resultado: [MARIA] });
    const { result } = renderHook(() => useAppointments(CROP), { wrapper: newWrapper() });

    await waitFor(() =>
      expect(
        result.current.isPending,
        "a query nunca assentou: nem sucesso nem erro — o hook ficou pendurado",
      ).toBe(false),
    );

    expect(
      result.current.isError,
      "envelope que o hook não entende tem de DERRUBAR a leitura: engolir com " +
        "lista vazia desenha agenda cheia como dia livre, e alguém marca por " +
        "cima de uma consulta que existe",
    ).toBe(true);
    expect(
      result.current.data,
      "lista vazia aqui seria a pior resposta possível: agenda cheia desenhada " +
        "como dia livre, e alguém marca por cima de uma consulta que existe",
    ).toBeUndefined();
    expect(
      vi.mocked(showApiError),
      "quem abriu a tela precisa ver que a leitura falhou — falha fechada na " +
        "ação, aberta na informação",
    ).toHaveBeenCalled();
  });
});
