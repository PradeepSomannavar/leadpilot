const t = (text: string) => text;

const TYPE_OF_STAGE: Record<string, string> = {
  concluida: "Completed",
  semTraducao: "Rótulo que a fixture vermelha deixou sem tradução",
};

export function EntriesSelector() {
  return (
    <select>
      {Object.entries(TYPE_OF_STAGE).map(([value, label]) => (
        <option key={value} value={value}>
          {t(label)}
        </option>
      ))}
    </select>
  );
}

export function ValuesList() {
  return <ul>{Object.values(TYPE_OF_STAGE).map((label) => <li key={label}>{t(label)}</li>)}</ul>;
}
