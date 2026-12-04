
export function temVersaoNovaNoCatalogo(
  forkedFrom: string | null | undefined,
  currentPlatformVersion: string | undefined,
): boolean {
  return Boolean(forkedFrom && currentPlatformVersion && forkedFrom !== currentPlatformVersion);
}
