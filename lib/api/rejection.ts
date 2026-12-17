
import { ApiError } from "@/lib/api/types";
import { fail } from "@/lib/api/wrappers";

export function rejectionResponse(err: unknown, requestId: string): Response {
  if (err instanceof ApiError) {
    return fail(err.code, err.message, err.status, { requestId, details: err.details });
  }
  throw err;
}
