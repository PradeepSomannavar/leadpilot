const t = (texto: string) => texto;

const ROTULOS: Record<string, string> = { receita: "Receita do mês" };

export function PainelDoIndicador({ indicador }: { indicador: string }) {
  const rotulo = ROTULOS[indicador] ?? indicador;
  return (
    <div>
      <p>{t(rotulo)}</p>
      <p>{t(`Meta de ${indicador} batida`)}</p>
    </div>
  );
}
