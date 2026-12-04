
export type EscolhaDeVoz = boolean | null;

export function chamadaDeVozLigada(
  choiceOfOrg: EscolhaDeVoz,
  installationOffers: boolean,
): boolean {
  return installationOffers && (choiceOfOrg ?? false);
}

export type EstadoDaVoz = {
  ligada: boolean;
  instalacaoOferece: boolean;
  escolhaDaOrg: EscolhaDeVoz;
  motivo: "ligada" | "instalacao_nao_oferece" | "organizacao_nao_ligou";
};

export function estadoDaVoz(
  choiceOfOrgLocal: EscolhaDeVoz,
  installationOffersLocal: boolean,
): EstadoDaVoz {
  const enabled = chamadaDeVozLigada(choiceOfOrgLocal, installationOffersLocal);
  const reason = enabled
    ? "ligada"
    : !installationOffersLocal
      ? "instalacao_nao_oferece"
      : "organizacao_nao_ligou";
  return { ligada: enabled, instalacaoOferece: installationOffersLocal, escolhaDaOrg: choiceOfOrgLocal, motivo: reason };
}

export function instalacaoOfereceVoz(baseUrl: string | undefined | null): boolean {
  return (baseUrl ?? "").trim() !== "";
}
