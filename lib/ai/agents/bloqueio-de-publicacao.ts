


export type EstadoDaCredencial =
  "validated" | "validating" | "unvalidated" | "invalid" | "inactive";

export interface ChaveDaVersao {

  daInstalacao: boolean;

  instalacaoTemChaveDoProvedor: boolean;

  estadoDaCredencialDaOrg: EstadoDaCredencial | null;
}

export interface NumeroDaVersao {

  estado: string | null;
}

export interface EntradaDoBloqueio {

  temRascunhoVigente: boolean;

  formularioValido: boolean;

  alteracoesNaoSalvas: boolean;
  provedor: string;
  chave: ChaveDaVersao;
  numero: NumeroDaVersao;

  roteador?: { estadoDoCanal: string | null } | null;
}

export type MotivoDeBloqueio =
  | { codigo: "sem_rascunho" }
  | { codigo: "formulario_invalido" }
  | { codigo: "alteracoes_nao_salvas" }
  | { codigo: "instalacao_sem_chave_do_provedor"; provedor: string }
  | { codigo: "sem_chave"; provedor: string }
  | { codigo: "chave_nao_utilizavel"; provedor: string; estado: EstadoDaCredencial }
  | { codigo: "sem_numero" }
  | { codigo: "numero_desconectado"; estado: string };


function liveChannel(state: string): boolean {
  return state.toUpperCase() === "WORKING";
}


export function bloqueioDePublicacao(e: EntradaDoBloqueio): MotivoDeBloqueio | null {
  if (!e.temRascunhoVigente) return { codigo: "sem_rascunho" };
  if (!e.formularioValido) return { codigo: "formulario_invalido" };
  if (e.alteracoesNaoSalvas) return { codigo: "alteracoes_nao_salvas" };

  if (e.chave.daInstalacao) {

    if (!e.chave.instalacaoTemChaveDoProvedor) {
      return { codigo: "instalacao_sem_chave_do_provedor", provedor: e.provedor };
    }
  } else {
    const state = e.chave.estadoDaCredencialDaOrg;
    if (state === null) return { codigo: "sem_chave", provedor: e.provedor };
    if (state !== "validated") {
      return { codigo: "chave_nao_utilizavel", provedor: e.provedor, estado: state };
    }
  }



  const state = e.numero.estado ?? e.roteador?.estadoDoCanal ?? null;
  if (state === null) return { codigo: "sem_numero" };
  if (!liveChannel(state)) {
    return { codigo: "numero_desconectado", estado: state };
  }

  return null;
}
