


export interface SelectableVersion {
  id: string;
  version_number: number;
  status: string;
}

export interface DisplayVersions<T extends SelectableVersion> {

  draft: T | null;

  published: T | null;

  base: T | null;

  draftObsoleto: T | null;
}

function newest<T extends SelectableVersion>(versions: readonly T[]): T | null {
  return versions.reduce<T | null>(
    (a, b) => (a !== null && a.version_number > b.version_number ? a : b),
    null,
  );
}

export function chooseDisplayVersions<T extends SelectableVersion>(
  versions: readonly T[],

  publishedVersionId?: string | null,
): DisplayVersions<T> {
  const published =
    publishedVersionId !== undefined
      ? (versions.find((v) => v.id === publishedVersionId) ?? null)
      : (versions.find((v) => v.status === "published") ?? null);
  const draftLocal = newest(versions.filter((v) => v.status === "draft"));


  const obsolete =
    draftLocal !== null && published !== null && draftLocal.version_number < published.version_number;

  const draft = obsolete ? null : draftLocal;
  const base = draft ?? published ?? newest(versions);

  return { draft, published, base, draftObsoleto: obsolete ? draftLocal : null };
}
