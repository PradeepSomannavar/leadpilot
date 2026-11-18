"use client";

import { useT } from "@/hooks/i18n/useT";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AuditoriaDoSite } from "@/components/prospecting/AuditoriaDoSite";
import { safePublicLink, type ProspectEnrichment } from "@/lib/prospecting/schema";

function BusinessLink({ value, label }: { value: string | null; label?: string }) {
  const href = safePublicLink(value);
  if (!href) return null;
  const host = new URL(href).hostname.replace(/^www\./, "");
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="block break-all underline underline-offset-2"
    >
      {label ?? host}
    </a>
  );
}

export function LeadEnrichment({
  data,
  loading,
  error,
  onRetry,
  sobrescritaVocabulario,
}: {
  data: (ProspectEnrichment & { collected_at: string }) | null;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  sobrescritaVocabulario?: Record<string, string> | null;
}) {
  const t = useT();
  const locale = useLocaleDeData();
  const collected = data ? new Date(data.collected_at) : null;
  return (
    <section data-testid="inbox-enrichment" className="min-w-0 rounded-lg border p-3 text-xs">
      <h3 className="font-semibold">{t("About the company")}</h3>
      {error ? (
        <div className="mt-2 space-y-2">
          <p className="text-muted-foreground">
            {t("We couldn't load the enrichment.")}
          </p>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t("Try again")}
          </Button>
        </div>
      ) : loading ? (
        <Skeleton className="mt-2 h-20 w-full" />
      ) : !data ? (
        <p className="mt-2 text-muted-foreground">
          {t("No enrichment data for this contact.")}
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          <div>
            <p className="font-medium break-words">{data.name}</p>
            {data.category && <p className="mt-1 text-muted-foreground">{data.category}</p>}
          </div>
          {data.address && (
            <div>
              <h4 className="text-muted-foreground">{t("Address")}</h4>
              <p className="mt-1 break-words">{data.address}</p>
            </div>
          )}
          {(data.rating !== null || data.reviews !== null) && (
            <div>
              <h4 className="text-muted-foreground">{t("Google reviews")}</h4>
              <p className="mt-1">
                {data.rating !== null && <span>{data.rating} / 5</span>}
                {data.rating !== null && data.reviews !== null && " · "}
                {data.reviews !== null && (
                  <span>
                    {data.reviews} {t("reviews")}
                  </span>
                )}
              </p>
            </div>
          )}
          {safePublicLink(data.website) && (
            <div>
              <h4 className="mb-1 text-muted-foreground">{t("Website")}</h4>
              <BusinessLink value={data.website} />
            </div>
          )}
          {data.emails.length > 0 && (
            <div>
              <h4 className="mb-1 text-muted-foreground">{t("Business emails")}</h4>
              {Array.from(new Set(data.emails)).map((email) => (
                <p className="break-all" key={email}>
                  {email}
                </p>
              ))}
            </div>
          )}
          {data.socials.some((url) => safePublicLink(url)) && (
            <div>
              <h4 className="mb-1 text-muted-foreground">{t("Social media")}</h4>
              {Array.from(new Set(data.socials)).map((url) => (
                <BusinessLink
                  key={url}
                  value={url}
                  label={
                    safePublicLink(url)
                      ? new URL(url).hostname.replace(/^www\./, "") +
                        new URL(url).pathname.replace(/\/$/, "")
                      : undefined
                  }
                />
              ))}
            </div>
          )}
          {data.site && (
            <AuditoriaDoSite
              site={data.site}
              nota={data.rating}
              numAvaliacoes={data.reviews}
              temInstagram={/instagram/i.test(data.socials.join(","))}
              ofertas={["site"]}
              nicho={data.category ?? ""}
              status=""
              sobrescritaVocabulario={sobrescritaVocabulario ?? null}
            />
          )}
          <div className="space-y-1 border-t pt-2 text-muted-foreground">
            <p>
              {t("Source: business search")}
              {collected &&
                !Number.isNaN(collected.getTime()) &&
                ` · ${format(collected, "P", { locale })}`}
            </p>
            <BusinessLink value={data.maps_url} label={t("View on Google Maps")} />
            <p>{t("Public data collected in the search; it may have changed.")}</p>
          </div>
        </div>
      )}
    </section>
  );
}
