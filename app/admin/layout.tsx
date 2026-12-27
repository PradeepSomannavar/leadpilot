import type { ReactNode } from "react";

/**
 * Outermost /admin layout — intentionally minimal so that
 * `app/admin/forbidden` (sibling of the `(protected)` group) can render …
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
