/** O QUE AINDA IMPEDE DE PUBLICAR O AGENTE — a régua do botão "Publicar". */

/** O estado de uma credencial da organização — espelha `credentialStatus`. */
export type EstadoDaCredencial =
  "validated" | "validating" | "unvalidated" | "invalid" | "inactive";

export interface ChaveDaVersao {
  /** A pessoa escolheu "a chave desta instalação" (a do `.env`)? */
  daInstalacao: boolean;
  /** Esta instalação tem chave DESTE provedor no ambiente? */
  instalacaoTemChaveDoProvedor: boolean;
  /**
   * O estado da credencial da organização escolhida. `null` = nenhuma linha
   * casou com a escolha — o que, fora do caso `daInstalacao`, significa que não …
   */
  estadoDaCredencialDaOrg: EstadoDaCredencial | null;
}

export interface NumeroDaVersao {
  /**
   * O estado do canal, como vem de `channel_sessions.status`. `null` = nenhum
   * número escolhido ainda — rascunho legítimo, bloqueio só da publicação.
   */
  estado: string | null;
}

export interface EntradaDoBloqueio {
  /** Há rascunho VIGENTE para publicar (ver `versoes-da-tela.ts`). */
  temRascunhoVigente: boolean;
  /** O formulário passa nas próprias réguas de campo. */
  formularioValido: boolean;
  /** Há edição na tela que ainda não foi salva no rascunho. */
  alteracoesNaoSalvas: boolean;
  provedor: string;
  chave: ChaveDaVersao;
  numero: NumeroDaVersao;
  /** Membro de um roteador: o canal de entrada pertence ao roteador, não à versão. */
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

/**
 * O canal está de pé? O banco grava `WORKING` em maiúsculas (é o enum do provider do canal) e
 * parte do produto normaliza para minúsculas — as duas formas são o mesmo estado …
 */
function canalNoAr(estado: string): boolean {
  return estado.toUpperCase() === "WORKING";
}

/** O primeiro motivo que impede a publicação, ou `null` quando nada impede. */
export function bloqueioDePublicacao(e: EntradaDoBloqueio): MotivoDeBloqueio | null {
  if (!e.temRascunhoVigente) return { codigo: "sem_rascunho" };
  if (!e.formularioValido) return { codigo: "formulario_invalido" };
  if (e.alteracoesNaoSalvas) return { codigo: "alteracoes_nao_salvas" };

  if (e.chave.daInstalacao) {
    // A escolha é legítima, mas só se a chave EXISTIR no ambiente.
    if (!e.chave.instalacaoTemChaveDoProvedor) {
      return { codigo: "instalacao_sem_chave_do_provedor", provedor: e.provedor };
    }
  } else {
    const estado = e.chave.estadoDaCredencialDaOrg;
    if (estado === null) return { codigo: "sem_chave", provedor: e.provedor };
    if (estado !== "validated") {
      return { codigo: "chave_nao_utilizavel", provedor: e.provedor, estado };
    }
  }

  // Canal explícito prevalece. Se não houver, SOMENTE um vínculo real com
  // roteador pode fornecer o estado do seu canal;
  const estado = e.numero.estado ?? e.roteador?.estadoDoCanal ?? null;
  if (estado === null) return { codigo: "sem_numero" };
  if (!canalNoAr(estado)) {
    return { codigo: "numero_desconectado", estado };
  }

  return null;
}
