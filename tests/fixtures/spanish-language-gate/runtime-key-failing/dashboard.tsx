const t = (text: string) => text;

const LABELS: Record<string, string> = { receita: "Receita do mês" };

export function IndicatorDashboard({ indicador }: { indicador: string }) {
  const label = LABELS[indicador] ?? indicador;
  return (
    <div>
      <p>{t(label)}</p>
      <p>{t(`Meta de ${indicador} batida`)}</p>
    </div>
  );
}
