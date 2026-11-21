const t = (texto: string) => texto;

export function PainelDoTipo({ tipo }: { tipo: string }) {
  return <p>{t(tipo)}</p>;
}
