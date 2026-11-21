import { describe, expect, it } from "vitest";

import {
  agendaExternaNuncaLida,
  ocupadosDoDono,
  SITUACOES_QUE_LIBERAM,
  SITUACOES_QUE_OCUPAM,
  type LinhaDeAgendamento,
  type LinhaDeEventoExterno,
} from "@/lib/agenda/ocupados";
import { SITUACOES_DO_AGENDAMENTO } from "@/lib/agenda/tipos";

const jan = (h: number) => new Date(`2026-03-09T${String(h).padStart(2, "0")}:00:00Z`);

const agendamento = (status: string, h = 12): LinhaDeAgendamento => ({
  starts_at: jan(h).toISOString(),
  ends_at: jan(h + 1).toISOString(),
  status,
});

const externo = (
  transparency: string,
  status: string,
  situacaoDaConexao: string,
  h = 15,
): LinhaDeEventoExterno => ({
  starts_at: jan(h).toISOString(),
  ends_at: jan(h + 1).toISOString(),
  transparency,
  status,
  situacaoDaConexao,
});

describe("agendamentos do próprio CRM", () => {
  it("confirmado e concluído ocupam", () => {
    const r = ocupadosDoDono([agendamento("confirmed"), agendamento("completed", 14)], []);
    expect(r.ocupados).toHaveLength(2);
  });

  it("PENDENTE ocupa — senão dois pacientes pedem o mesmo horário", () => {
    // "Aguardando confirmação" é um pedido em cima daquele horário. Não contar
    // faria o segundo pedido ser aceito e um dos dois levar bolo.
    expect(ocupadosDoDono([agendamento("pending")], []).ocupados).toHaveLength(1);
  });

  it("cancelado NÃO ocupa — o horário voltou a existir", () => {
    expect(ocupadosDoDono([agendamento("cancelled")], []).ocupados).toEqual([]);
  });

  it("não compareceu NÃO ocupa horário futuro", () => {
    expect(ocupadosDoDono([agendamento("no_show")], []).ocupados).toEqual([]);
  });

  it("status desconhecido OCUPA — falha fechada na ação", () => {
    // Vocabulário aberto: se alguém acrescentar uma situação no banco e
    // esquecer daqui, o desfecho seguro é bloquear, não oferecer.
    expect(ocupadosDoDono([agendamento("um_status_que_nao_existe_ainda")], []).ocupados).toHaveLength(1);
  });
});

describe("eventos que vieram do Google", () => {
  it("opaco e confirmado ocupa", () => {
    expect(ocupadosDoDono([], [externo("opaque", "confirmed", "healthy")]).ocupados).toHaveLength(1);
  });

  it("TRANSPARENTE não ocupa — é o 'livre' do Google", () => {
    expect(ocupadosDoDono([], [externo("transparent", "confirmed", "healthy")]).ocupados).toEqual([]);
  });

  it("cancelado no Google não ocupa; TENTATIVO ocupa", () => {
    expect(ocupadosDoDono([], [externo("opaque", "cancelled", "healthy")]).ocupados).toEqual([]);
    expect(ocupadosDoDono([], [externo("opaque", "tentative", "healthy")]).ocupados).toHaveLength(1);
  });
});

describe("a conexão expirada — DECISÃO 3.2, na versão corrigida", () => {
  it("evento de conexão EXPIRADA CONTINUA ocupando", () => {
    for (const situacao of ["token_expired", "scope_missing", "rate_limited", "error"]) {
      const r = ocupadosDoDono([], [externo("opaque", "confirmed", situacao)]);
      expect({ situacao, ocupa: r.ocupados.length }).toEqual({ situacao, ocupa: 1 });
    }
  });

  it("DESCONECTADA não ocupa — é o único estado que uma PESSOA escolhe", () => {
    const r = ocupadosDoDono([], [externo("opaque", "confirmed", "disconnected")]);
    expect(r.ocupados).toEqual([]);
  });

  it("e a defasagem é DEVOLVIDA, não engolida", () => {
    // Falha fechada na ação, aberta na informação: a tela precisa poder dizer
    // "sua agenda do Google desconectou; estes horários podem estar defasados".
    const r = ocupadosDoDono([], [externo("opaque", "confirmed", "token_expired")]);
    expect(r.fontesDefasadas).toEqual(["token_expired"]);
  });

  it("conexão saudável não gera aviso de defasagem", () => {
    const r = ocupadosDoDono([], [externo("opaque", "confirmed", "healthy")]);
    expect(r.fontesDefasadas).toEqual([]);
  });

  it("a mesma situação em dois eventos aparece UMA vez no aviso", () => {
    const r = ocupadosDoDono(
      [],
      [externo("opaque", "confirmed", "token_expired", 15), externo("opaque", "confirmed", "token_expired", 17)],
    );
    expect(r.ocupados).toHaveLength(2);
    expect(r.fontesDefasadas).toEqual(["token_expired"]);
  });
});

describe("o que o banco pode devolver e não pode derrubar a rota", () => {
  it("intervalo invertido ou vazio é descartado, não vira ocupado negativo", () => {
    const r = ocupadosDoDono(
      [{ starts_at: jan(14).toISOString(), ends_at: jan(12).toISOString(), status: "confirmed" }],
      [],
    );
    expect(r.ocupados).toEqual([]);
  });

  it("data ilegível é descartada em vez de virar Invalid Date no motor", () => {
    const r = ocupadosDoDono([{ starts_at: "nao-e-data", ends_at: "tambem-nao", status: "confirmed" }], []);
    expect(r.ocupados).toEqual([]);
  });
});

describe("toda situação do vocabulário está classificada", () => {
  it("a classificação é EXATAMENTE esta — status novo tem de passar por aqui", () => {
    expect([...SITUACOES_QUE_LIBERAM]).toEqual(["cancelled", "no_show"]);
    expect([...SITUACOES_QUE_OCUPAM]).toEqual(["pending", "confirmed", "completed"]);
    expect([...SITUACOES_QUE_OCUPAM, ...SITUACOES_QUE_LIBERAM].sort()).toEqual(
      [...SITUACOES_DO_AGENDAMENTO].sort(),
    );
  });

  it("e o desfecho SEGURO é o padrão: quem ocupa é a maioria", () => {
    expect(SITUACOES_QUE_OCUPAM.length).toBeGreaterThan(SITUACOES_QUE_LIBERAM.length);
  });
});

describe("a agenda externa é confiável agora?", () => {
  it("sem conexão nenhuma NÃO é alerta — não há nada lá fora", () => {
    expect(agendaExternaNuncaLida([])).toBe(false);
  });

  it("conexão que JÁ sincronizou não é alerta", () => {
    expect(
      agendaExternaNuncaLida([{ status: "healthy", last_sync_at: "2026-08-26T10:00:00Z" }]),
    ).toBe(false);
  });

  it("conexão que NUNCA sincronizou é alerta — há compromisso lá que não veio", () => {
    expect(agendaExternaNuncaLida([{ status: "healthy", last_sync_at: null }])).toBe(true);
  });

  it("uma sincronizada entre várias já basta para não alertar", () => {
    expect(
      agendaExternaNuncaLida([
        { status: "healthy", last_sync_at: null },
        { status: "healthy", last_sync_at: "2026-08-26T10:00:00Z" },
      ]),
    ).toBe(false);
  });

  it("conexão DESCONECTADA não conta — quem desconectou sabe que desconectou", () => {
    // Diferente de "nunca li": aqui houve um ato deliberado, e a tela da agenda
    // já mostra a faixa de reconectar.
    expect(agendaExternaNuncaLida([{ status: "disconnected", last_sync_at: null }])).toBe(false);
  });
});
