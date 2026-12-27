export const isBlueReadReceipt = (url: string | undefined): boolean =>
  (url ?? "").split("?")[0] === "/api/sendSeen";
