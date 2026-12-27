export const PROSPECTING_REQUEST_PREFIX = "prospecting:";

export function prospectingRequest(id: string): string {
  return `${PROSPECTING_REQUEST_PREFIX}${id}`;
}
