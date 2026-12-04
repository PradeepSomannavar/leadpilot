
export function composerBloqueadoAteAssumir(entry: {

  ligada: boolean | undefined;

  donoDaConversa: string | null;

  atendenteId: string | null;

  participanteAtivo?: boolean;
}): boolean {
  if (!entry.ligada) return false;


  if (!entry.atendenteId) return false;
  if (entry.participanteAtivo) return false;
  return entry.donoDaConversa !== entry.atendenteId;
}
