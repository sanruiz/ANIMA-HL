"use client";

import { Home, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

/** WordPress is down or failed for a moment. A page that does not exist uses `not-found.tsx`. */
export default function SiteError({ retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations("siteError");

  return (
    <section className="flex min-h-[calc(100svh-100px)] w-full items-center justify-center overflow-hidden bg-brand-claro px-5 pb-18 pt-36 text-brand-oscuro md:px-8 md:pb-24 md:pt-44">
      <div className="w-full max-w-(--width-max)">
        <p className="mb-5 font-(family-name:--font-ui-stack) text-xs font-medium uppercase tracking-[0.18em] text-brand-verde">
          {t("eyebrow")}
        </p>
        <h1 className="mb-6 max-w-175 font-(family-name:--font-primary) text-[46px] leading-[0.98] font-normal text-brand-oscuro md:text-[72px] lg:text-[92px]">
          {t("heading")}
        </h1>
        <p className="max-w-150 font-(family-name:--font-primary) text-[21px] leading-8 text-brand-oscuro/82 md:text-[27px] md:leading-10">
          {t("lead")}
        </p>

        <div className="mt-10 flex flex-col gap-3 font-(family-name:--font-ui-stack) sm:flex-row">
          <Button
            onClick={() => retry()}
            className="h-11 rounded-none border-brand-oscuro bg-brand-oscuro px-5 text-brand-claro hover:bg-brand-verde"
          >
            <RotateCw aria-hidden className="size-4" />
            {t("retry")}
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-11 rounded-none border-brand-oscuro bg-transparent px-5 text-brand-oscuro hover:bg-brand-beige"
          >
            <Link href="/">
              <Home aria-hidden className="size-4" />
              {t("home")}
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
