
export type VoiceSelection = boolean | null;

export function isVoiceCallingEnabled(
  choiceOfOrg: VoiceSelection,
  installationOffers: boolean,
): boolean {
  return installationOffers && (choiceOfOrg ?? false);
}

export type VoiceState = {
  ligada: boolean;
  instalacaoOferece: boolean;
  escolhaDaOrg: VoiceSelection;
  motivo: "ligada" | "instalacao_nao_oferece" | "organizacao_nao_ligou";
};

export function voiceState(
  choiceOfOrgLocal: VoiceSelection,
  installationOffersLocal: boolean,
): VoiceState {
  const enabled = isVoiceCallingEnabled(choiceOfOrgLocal, installationOffersLocal);
  const reason = enabled
    ? "ligada"
    : !installationOffersLocal
      ? "instalacao_nao_oferece"
      : "organizacao_nao_ligou";
  return { ligada: enabled, instalacaoOferece: installationOffersLocal, escolhaDaOrg: choiceOfOrgLocal, motivo: reason };
}

export function doesInstallationOfferVoice(baseUrl: string | undefined | null): boolean {
  return (baseUrl ?? "").trim() !== "";
}
