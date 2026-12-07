const t = (text: string) => text;

export function TypeDashboard({ tipo: type }: { tipo: string }) {
  return <p>{t(type)}</p>;
}
