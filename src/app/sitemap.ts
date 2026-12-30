import type { MetadataRoute } from "next";
import { routing } from "@/i18n/routing";
import { collectionTag } from "@/lib/cache-tags";
import { BRAND_SLUGS_QUERY, NEWS_SLUGS_QUERY } from "@/lib/queries";
import { getLanguageAlternates, getLocalizedUrl } from "@/lib/seo";
import type { BrandSlugsResponse, EventSlugsResponse, NewsSlugsResponse } from "@/lib/types";
import { fetchGraphQL } from "@/lib/wp";

const STATIC_PATHS = [
  "/",
  "/about",
  "/brands",
  "/gastronomy",
  "/agenda",
  "/blog",
  "/map",
] as const;

/**
 * WPGraphQL answers at most 100 nodes per request, whatever `first` says, and
 * the agenda has more events than that. The core's EVENT_SLUGS_QUERY takes no
 * cursor, so this one does.
 */
const EVENT_SLUGS_PAGE_QUERY = /* GraphQL */ `
  query EventSlugsPage($after: String) {
    events(first: 100, after: $after) {
      nodes {
        id
        slug
        modified
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

type EventSlugsPage = {
  events: EventSlugsResponse["events"] & {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
};

const MAX_EVENT_PAGES = 20;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries = routing.locales.flatMap((locale) =>
    STATIC_PATHS.map((pathname) => ({
      url: getLocalizedUrl(locale, pathname),
      lastModified: new Date(),
      alternates: {
        languages: getLanguageAlternates(pathname),
      },
    }))
  );

  const postEntries = await getPostEntries();
  const brandEntries = await getBrandEntries();
  const eventEntries = await getEventEntries();

  return [...staticEntries, ...postEntries, ...brandEntries, ...eventEntries];
}

async function getPostEntries(): Promise<MetadataRoute.Sitemap> {
  const entries = await Promise.all(
    routing.locales.map(async (locale) => {
      try {
        const data = await fetchGraphQL<NewsSlugsResponse>({
          query: NEWS_SLUGS_QUERY,
          locale,
          revalidate: 3600,
          tags: [collectionTag("post")],
        });

        return data.posts.nodes
          .filter((post) => post.slug)
          .map((post) => {
            const pathname = `/blog/${post.slug}`;
            return {
              url: getLocalizedUrl(locale, pathname),
              lastModified: post.modified ?? post.date ?? undefined,
              alternates: {
                languages: getLanguageAlternates(pathname),
              },
            };
          });
      } catch (err) {
        console.error(`[sitemap] error cargando posts para ${locale}:`, err);
        return [];
      }
    })
  );

  return entries.flat();
}

async function getBrandEntries(): Promise<MetadataRoute.Sitemap> {
  const entries = await Promise.all(
    routing.locales.map(async (locale) => {
      try {
        const data = await fetchGraphQL<BrandSlugsResponse>({
          query: BRAND_SLUGS_QUERY,
          locale,
          revalidate: 3600,
          tags: [collectionTag("brand")],
        });

        return data.brands.nodes
          .filter((brand) => brand.slug)
          .map((brand) => {
            const pathname = `/brands/${brand.slug}`;
            return {
              url: getLocalizedUrl(locale, pathname),
              lastModified: brand.modified ?? undefined,
              alternates: {
                languages: getLanguageAlternates(pathname),
              },
            };
          });
      } catch (err) {
        console.error(`[sitemap] error cargando marcas para ${locale}:`, err);
        return [];
      }
    })
  );

  return entries.flat();
}

async function getEventEntries(): Promise<MetadataRoute.Sitemap> {
  const entries = await Promise.all(
    routing.locales.map(async (locale) => {
      try {
        const events = await getAllEventSlugs(locale);

        return events
          .filter((event) => event.slug)
          .map((event) => {
            const pathname = `/agenda/${event.slug}`;
            return {
              url: getLocalizedUrl(locale, pathname),
              lastModified: event.modified ?? undefined,
              alternates: {
                languages: getLanguageAlternates(pathname),
              },
            };
          });
      } catch (err) {
        console.error(`[sitemap] error cargando eventos para ${locale}:`, err);
        return [];
      }
    })
  );

  return entries.flat();
}

async function getAllEventSlugs(locale: string) {
  const events: EventSlugsResponse["events"]["nodes"] = [];
  let after: string | null = null;

  for (let page = 0; page < MAX_EVENT_PAGES; page += 1) {
    const data: EventSlugsPage = await fetchGraphQL<EventSlugsPage>({
      query: EVENT_SLUGS_PAGE_QUERY,
      variables: { after },
      locale,
      revalidate: 3600,
      tags: [collectionTag("event")],
    });
    events.push(...data.events.nodes);

    after = data.events.pageInfo.endCursor;
    if (!data.events.pageInfo.hasNextPage || !after) break;
  }

  return events;
}
