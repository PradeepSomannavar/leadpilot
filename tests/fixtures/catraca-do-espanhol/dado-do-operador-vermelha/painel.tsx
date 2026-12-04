const t = (text: string) => text;

export function PainelDoTipo({ tipo: type }: { tipo: string }) {
  return <p>{t(type)}</p>;
}
