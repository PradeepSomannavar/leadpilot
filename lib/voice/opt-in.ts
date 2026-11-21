/** A CHAMADA DE VOZ SÓ EXISTE ONDE A INSTALAÇÃO A OFERECE **E** A ORGANIZAÇÃO A PEDIU. */

/** O que a organização escolheu. `null` = nunca escolheu, e isso é "desligado". */
export type EscolhaDeVoz = boolean | null;

/** A regra inteira, isolada em função pura para ser testável sem banco e sem env. */
export function chamadaDeVozLigada(
  escolhaDaOrg: EscolhaDeVoz,
  instalacaoOferece: boolean,
): boolean {
  return instalacaoOferece && (escolhaDaOrg ?? false);
}

/** Como a tela precisa enxergar o estado: três respostas, não uma. */
export type EstadoDaVoz = {
  ligada: boolean;
  instalacaoOferece: boolean;
  escolhaDaOrg: EscolhaDeVoz;
  motivo: "ligada" | "instalacao_nao_oferece" | "organizacao_nao_ligou";
};

export function estadoDaVoz(
  escolhaDaOrg: EscolhaDeVoz,
  instalacaoOferece: boolean,
): EstadoDaVoz {
  const ligada = chamadaDeVozLigada(escolhaDaOrg, instalacaoOferece);
  // A ordem importa: sem serviço na instalação, a escolha da organização é
  // irrelevante e dizer "você não ligou" mandaria o admin clicar um botão que …
  const motivo = ligada
    ? "ligada"
    : !instalacaoOferece
      ? "instalacao_nao_oferece"
      : "organizacao_nao_ligou";
  return { ligada, instalacaoOferece, escolhaDaOrg, motivo };
}

/** A instalação oferece o serviço? */
export function instalacaoOfereceVoz(baseUrl: string | undefined | null): boolean {
  return (baseUrl ?? "").trim() !== "";
}
