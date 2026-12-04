

import type { STATUS_DA_CADENCIA } from "./vocabulario";

export type StatusDaCadencia = (typeof STATUS_DA_CADENCIA)[number];

export interface PassoEmail {
  id: string;
  tipo: "email";
  assunto: string;
  corpo: string;

  mesmaConversa: boolean;
}

export interface PassoEspera {
  id: string;
  tipo: "espera";

  diasUteis: number;
}

export type CondicaoDoRamo =
  | { tipo: "abriu"; vezes: number; dentroDeDias: number }
  | { tipo: "clicou"; dentroDeDias: number }
  | { tipo: "respondeu"; dentroDeDias: number };

export interface PassoRamo {
  id: string;
  tipo: "ramo";
  condicao: CondicaoDoRamo;
  sim: Passo[];
  nao: Passo[];
}

export interface PassoWhatsapp {
  id: string;
  tipo: "whatsapp";
  mensagem: string;
}

export interface PassoTarefa {
  id: string;
  tipo: "tarefa";
  titulo: string;

  prazoDias: number;
}

export type Passo = PassoEmail | PassoEspera | PassoRamo | PassoWhatsapp | PassoTarefa;
export type TipoDePasso = Passo["tipo"];

export type DiaDaSemana = "seg" | "ter" | "qua" | "qui" | "sex" | "sab" | "dom";

export interface ConfiguracaoDaCadencia {

  tagDoSegmento: string;

  somenteEmailValidado: boolean;

  caixaPadraoId: string | null;
  janela: { inicio: string; fim: string; dias: DiaDaSemana[] };
  fuso: string;

  limiteDiarioPorCaixa: number;
  paradas: {
    respondeu: boolean;
    bounce: boolean;
    descadastro: boolean;
    ganhoOuPerdido: boolean;
  };
}

export interface Cadencia {
  id: string;
  nome: string;
  status: StatusDaCadencia;
  configuracao: ConfiguracaoDaCadencia;
  passos: Passo[];
  criadaEm: string;
  atualizadaEm: string;
}


export interface CaixaDeEnvio {
  id: string;
  endereco: string;
  nomeDoRemetente: string;
  dono: string | null;
  limiteDiario: number;
}
