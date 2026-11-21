import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import type { Pessoa } from "@/components/agenda/tipos";
import {
  CAMPOS_DA_LISTA,
  PAPEL_MINIMO_DA_LISTA,
  motivoDaFalhaNaLista,
} from "@/lib/agenda/lista-de-pessoas";
import { resolverResponsavelDoPainel } from "@/lib/agenda/responsavel-do-painel";
import {
  MENSAGEM_UNICA_QUE_NAO_DISTINGUIA,
  mensagemDoDiaSemJanela,
} from "@/lib/agenda/o-que-falta-no-dia";

afterEach(cleanup);

/** Terça, 15 de setembro de 2026, meio-dia — hora de parede do processo. */
const AGORA = new Date("2026-09-15T12:00:00");
const DONA: Pessoa = { id: "dona", nome: "Ana", trilha: 1 };
const ATENDENTE = "atendente";

describe("(a) 'Você' é de quem está logado, não de quem não deu para listar", () => {
  it("sem a lista da equipe, a jornada da dona NÃO vira 'Você'", () => {
    // Estado do defeito: `pessoas: []` porque `GET /api/v1/team` deu 403 para o
    // atendente, e a agenda é a da dona (`donoId` dela).
    const pessoa = resolverResponsavelDoPainel({
      pessoas: [],
      donoId: DONA.id,
      usuarioId: ATENDENTE,
    });

    expect(pessoa.nome).not.toBe("You");
    expect(pessoa.id).toBe(DONA.id);
  });

  it("a própria agenda continua dizendo 'Você'", () => {
    const pessoa = resolverResponsavelDoPainel({
      pessoas: [],
      donoId: ATENDENTE,
      usuarioId: ATENDENTE,
    });

    expect(pessoa.nome).toBe("You");
  });

  it("com a lista em mãos, o nome é o do dono da agenda", () => {
    const pessoa = resolverResponsavelDoPainel({
      pessoas: [DONA, { id: ATENDENTE, nome: "Bruno", trilha: 2 }],
      donoId: DONA.id,
      usuarioId: ATENDENTE,
    });

    expect(pessoa.nome).toBe("Ana");
  });

  it("sem dono definido, a agenda é de quem está logado", () => {
    const pessoa = resolverResponsavelDoPainel({
      pessoas: [DONA, { id: ATENDENTE, nome: "Bruno", trilha: 2 }],
      donoId: null,
      usuarioId: ATENDENTE,
    });

    expect(pessoa.nome).toBe("You");
  });

  it("o painel da dona não escreve 'Você' em lugar nenhum", () => {
    render(
      <PainelDeMarcacao
        ancora={AGORA}
        agora={AGORA}
        responsavel={resolverResponsavelDoPainel({
          pessoas: [],
          donoId: DONA.id,
          usuarioId: ATENDENTE,
        })}
        fuso="America/Sao_Paulo"
        horariosPorDia={{}}
        onConfirmar={vi.fn(async () => undefined)}
      />,
    );

    expect(screen.getByTestId("painel-de-marcacao").textContent).not.toContain("You");
  });
});

type Props = Partial<ComponentProps<typeof PainelDeMarcacao>>;

function montar(sobre: Props = {}) {
  render(
    <PainelDeMarcacao
      ancora={AGORA}
      agora={AGORA}
      responsavel={DONA}
      fuso="America/Sao_Paulo"
      // Nenhuma janela consultada: o painel abre na âncora (terça, 15) e a
      // grade só tem quarta.
      horariosPorDia={{}}
      permiteEncaixe
      {...sobre}
      onConfirmar={vi.fn(async () => undefined)}
    />,
  );
}

describe("(b) folga e jornada inexistente pedem coisas diferentes", () => {
  it("a folga DENTRO da jornada diz que o dia está fora dela", () => {
    const folga = mensagemDoDiaSemJanela(true);

    expect(folga).toContain("This day is outside the published schedule (day off or no office hours).");
    // A frase antiga dizia as duas coisas com as mesmas palavras; era ela que
    // fazia a folga parecer jornada que nunca foi configurada.
    expect(folga).not.toBe(MENSAGEM_UNICA_QUE_NAO_DISTINGUIA);
  });

  it("quem nunca publicou jornada ouve o outro caso, não o da folga", () => {
    const semJornada = mensagemDoDiaSemJanela(false);

    expect(semJornada).toContain("No schedule published yet — no day opens.");
    expect(semJornada).not.toContain("fora da jornada publicada");
    expect(semJornada).not.toBe(mensagemDoDiaSemJanela(true));
  });

  it("o painel diz o caso da folga sem repetir a frase que não distinguia", () => {
    montar({
      publicouHorarios: true,
      horarioInicial: { instante: "2026-09-15T13:00:00.000Z", rotulo: "10:00" },
    });

    const texto = screen.getByTestId("painel-de-marcacao").textContent ?? "";

    expect(texto).not.toContain(MENSAGEM_UNICA_QUE_NAO_DISTINGUIA);
  });

  it("sem jornada nenhuma, a tela não finge que é só o dia que está vazio", () => {
    montar({ publicouHorarios: false });

    // Com jornada, a porta do encaixe nem abre — e o que a tela diz é o outro
    // caso, o de quem precisa publicar horários.
    expect(screen.queryByTestId("encaixe")).toBeNull();
    const bloco = screen.getByTestId("sem-jornada-publicada").textContent ?? "";

    expect(bloco).toContain("The support schedule hasn't been published yet");
    expect(screen.getByTestId("painel-de-marcacao").textContent).not.toContain(
      "fora da jornada publicada",
    );
  });

  it("a frase da folga sai LITERAL na tela — `t(variável)` escapava do guarda", () => {
    const tela = fonte("components/agenda/PainelDeMarcacao.tsx");

    expect(tela).toContain(`t(${JSON.stringify(mensagemDoDiaSemJanela(true))})`);
  });
});

const RAIZ = process.cwd();

function fonte(rel: string): string {
  return readFileSync(`${RAIZ}/${rel}`, "utf8");
}

describe("(c) o Atendente lê a lista de pessoas da agenda", () => {
  it("o papel mínimo da lista é o do Atendente, não o de quem lê a equipe", () => {
    expect(PAPEL_MINIMO_DA_LISTA).toBe("agent");
  });

  it("a lista exposta é mínima: rótulo da agenda, sem e-mail separado ou último acesso", () => {
    expect([...CAMPOS_DA_LISTA]).toEqual(["user_id", "role", "full_name", "display_label"]);
    expect(CAMPOS_DA_LISTA).not.toContain("email");
    expect(CAMPOS_DA_LISTA).not.toContain("last_sign_in_at");
  });

  it("a rota da lista usa o papel mínimo e seleciona só o que a barra usa", () => {
    const rota = fonte("app/api/v1/agenda/pessoas/route.ts");

    expect(rota).toContain("requireRole(PAPEL_MINIMO_DA_LISTA");
    expect(rota).toContain('.select("user_id, role")');
    expect(rota).not.toContain("selectedEmail");
    expect(rota).not.toContain('select("user_id, role, email');
  });

  it("a agenda pede a lista mínima, e não a rota da equipe", () => {
    const hook = fonte("hooks/agenda/usePessoasDaAgenda.ts");

    expect(hook).toContain("ROTA_DA_LISTA_DE_PESSOAS");
    expect(hook).not.toContain('apiClient.get<{ data: MembroDto[] }>("/api/v1/team")');
  });

  it("quando a lista não vem, a tela diz de QUE permissão se trata", () => {
    const aviso = motivoDaFalhaNaLista(403);

    expect(aviso).toContain("Seeing someone else's calendar requires reading the team list (agent role or above), and your role doesn't allow it.");
    expect(aviso).toContain("Seeing someone else's calendar requires reading the team list (agent role or above), and your role doesn't allow it.");
    // A frase genérica do aviso de 403 é o que a issue chama de "sem motivo".
    expect(aviso).not.toBe("You don't have permission for this action.");
    expect(aviso).not.toContain("You don't have permission for this action");

    const hook = fonte("hooks/agenda/usePessoasDaAgenda.ts");
    expect(hook).toContain("motivoDaFalhaNaLista");
  });
});

describe("(d) a agenda não atribui a lista de pessoas à rota da equipe", () => {
  it("a tela e a página não chamam `/api/v1/team`", () => {
    for (const arquivo of ["app/app/agenda/_client.tsx", "app/app/agenda/page.tsx"]) {
      expect(fonte(arquivo), arquivo).not.toMatch(/apiClient\.[a-z]+[^\n]*\/api\/v1\/team/);
    }
  });

  it("as duas frases que diziam vir de `/api/v1/team` foram reescritas", () => {
    // As frases EXATAS que a medição de 17/09 leu. Não é vigilância de palavra:
    // é a garantia de que voltar a afirmar isso exige uma decisão consciente.
    expect(fonte("app/app/agenda/_client.tsx")).not.toContain(
      "AS PESSOAS SÃO REAIS: vêm de `/api/v1/team`",
    );
    expect(fonte("app/app/agenda/page.tsx")).not.toContain("leitura de `/api/v1/team`");
  });

  it("a tela aponta para a lista mínima, que é o caminho que existe", () => {
    expect(fonte("app/app/agenda/_client.tsx")).toContain("/api/v1/agenda/pessoas");
  });
});
