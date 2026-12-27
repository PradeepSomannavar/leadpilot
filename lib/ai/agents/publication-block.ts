


export type CredentialState =
  "validated" | "validating" | "unvalidated" | "invalid" | "inactive";

export interface VersionKey {

  daInstalacao: boolean;

  instalacaoTemChaveDoProvedor: boolean;

  estadoDaCredencialDaOrg: CredentialState | null;
}

export interface VersionNumber {

  estado: string | null;
}

export interface PublicationBlockInput {

  temRascunhoVigente: boolean;

  formularioValido: boolean;

  alteracoesNaoSalvas: boolean;
  provedor: string;
  chave: VersionKey;
  numero: VersionNumber;

  roteador?: { estadoDoCanal: string | null } | null;
}

export type BlockReason =
  | { codigo: "sem_rascunho" }
  | { codigo: "formulario_invalido" }
  | { codigo: "alteracoes_nao_salvas" }
  | { codigo: "instalacao_sem_chave_do_provedor"; provedor: string }
  | { codigo: "sem_chave"; provedor: string }
  | { codigo: "chave_nao_utilizavel"; provedor: string; estado: CredentialState }
  | { codigo: "sem_numero" }
  | { codigo: "numero_desconectado"; estado: string };


function liveChannel(state: string): boolean {
  return state.toUpperCase() === "WORKING";
}


export function publicationBlock(e: PublicationBlockInput): BlockReason | null {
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
