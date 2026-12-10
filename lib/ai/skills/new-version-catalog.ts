
export function hasNewCatalogVersion(
  forkedFrom: string | null | undefined,
  currentPlatformVersion: string | undefined,
): boolean {
  return Boolean(forkedFrom && currentPlatformVersion && forkedFrom !== currentPlatformVersion);
}
