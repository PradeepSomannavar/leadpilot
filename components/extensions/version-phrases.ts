type Translate = (text: string) => string;
const withN = (textLocal: string, n: number) => textLocal.replace("{n}", String(n));

export function activeOrganizations(t: Translate, n: number): string {
  if (n === 0) return t("No organization has this extension active.");
  if (n === 1) return t("1 organization has this extension active.");
  return withN(t("{n} organizations have this extension active."), n);
}

export function organizationsWithExtensionEnabled(t: Translate, n: number): string {
  if (n === 0) return t("no organization with it active");
  if (n === 1) return t("1 organization with it active");
  return withN(t("{n} organizations with it active"), n);
}

export function disabledOrganizations(t: Translate, n: number): string {
  if (n === 0) return t("no organization deactivated");
  if (n === 1) return t("1 organization deactivated");
  return withN(t("{n} organizations deactivated"), n);
}

export function remainActive(t: Translate, n: number): string {
  if (n === 0) return t("No organization has it active now.");
  if (n === 1) {
    return t(
      "1 organization has this extension active and will keep it active, with today's configuration.",
    );
  }
  return withN(
    t(
      "{n} organizations have this extension active and will keep it active, with today's configuration.",
    ),
    n,
  );
}

export function loseVisibility(t: Translate, n: number): string {
  if (n === 0) {
    return t(
      "No organization has it active now; each one's configuration stays saved.",
    );
  }
  if (n === 1) {
    return t(
      "1 organization with it active stops seeing the guides now; its configuration stays saved.",
    );
  }
  return withN(
    t(
      "{n} organizations with it active stop seeing the guides now; each one's configuration stays saved.",
    ),
    n,
  );
}

export function usedBeforeRemoval(t: Translate, n: number): string {
  if (n === 0) return t("No organization was using it when it was removed.");
  if (n === 1) {
    return t(
      "1 organization was using it and won't see it again on its own: its administrator needs to activate it again.",
    );
  }
  return withN(
    t(
      "{n} organizations were using it, and none will see it again on its own: each one's administrator needs to activate it again.",
    ),
    n,
  );
}
