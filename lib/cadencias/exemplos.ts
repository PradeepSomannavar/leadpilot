/**
 * Dados de exemplo enquanto a cadência só existe no front.
 *
 * TEMPORÁRIO: quando as tabelas e a API da cadência existirem, a tela passa a
 * ler de lá e este arquivo vira fixture de teste.
 */
import type { Cadencia, ConfiguracaoDaCadencia } from "./tipos";

export function configuracaoPadrao(): ConfiguracaoDaCadencia {
  return {
    tagDoSegmento: "",
    somenteEmailValidado: false,
    caixaPadraoId: null,
    janela: { inicio: "08:00", fim: "18:00", dias: ["seg", "ter", "qua", "qui", "sex"] },
    fuso: "America/Sao_Paulo",
    limiteDiarioPorCaixa: 40,
    paradas: { respondeu: false, bounce: false, descadastro: true, ganhoOuPerdido: true },
  };
}

export function cadenciaDeExemplo(): Cadencia {
  const agora = new Date().toISOString();
  return {
    id: "exemplo-papel-e-celulose",
    nome: "Papel e celulose — primeira abordagem",
    status: "rascunho",
    criadaEm: agora,
    atualizadaEm: agora,
    configuracao: { ...configuracaoPadrao(), tagDoSegmento: "papel-e-celulose" },
    passos: [
      {
        id: "ex-1",
        tipo: "email",
        assunto: "{{primeiro_nome}}, an idea for {{segmento}}",
        corpo:
          "Hi {{primeiro_nome}},\n\nI saw that {{segmento}} works in pulp and paper and wanted to understand how you currently organize support for distributors.\n\nDoes it make sense to talk for 15 minutes this week?\n\n{{vendedor}}",
        mesmaConversa: false,
      },
      { id: "ex-2", tipo: "espera", diasUteis: 3 },
      {
        id: "ex-3",
        tipo: "ramo",
        condicao: { tipo: "abriu", vezes: 2, dentroDeDias: 3 },
        sim: [
          {
            id: "ex-4",
            tipo: "whatsapp",
            mensagem:
              "Hi {{primeiro_nome}}, this is {{vendedor}}. I sent you an email about {{segmento}} — can I explain it here in 2 minutes?",
          },
          { id: "ex-5", tipo: "tarefa", titulo: "Call {{primeiro_nome}} ({{segmento}})", prazoDias: 1 },
        ],
        nao: [
          {
            id: "ex-6",
            tipo: "email",
            assunto: "",
            corpo:
              "{{primeiro_nome}}, retomando o e-mail acima — consegue me dizer quem cuida disso na {{segmento}}?\n\n{{vendedor}}",
            mesmaConversa: true,
          },
          { id: "ex-7", tipo: "espera", diasUteis: 4 },
          {
            id: "ex-8",
            tipo: "email",
            assunto: "Encerrando por aqui",
            corpo:
              "{{primeiro_nome}}, I don't want to flood your inbox. If it makes sense in the future, just reply to this email.\n\n{{vendedor}}",
            mesmaConversa: false,
          },
        ],
      },
    ],
  };
}
