


export const NO_CHANNEL_ERROR = "service_channel_not_found";


export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const { message } = error as { message?: unknown };
    if (typeof message === "string" && message.length > 0) return message;
  }
  return String(error);
}


export function isMissingServiceChannel(error: unknown): boolean {
  return errorMessage(error) === NO_CHANNEL_ERROR;
}
