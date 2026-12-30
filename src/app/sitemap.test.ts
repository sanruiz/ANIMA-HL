import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sanruiz/mall-frontend-core/wp", () => ({ fetchGraphQL: vi.fn() }));

import { fetchGraphQL } from "@sanruiz/mall-frontend-core/wp";
import { routing } from "@/i18n/routing";
import { getLocalizedUrl } from "@/lib/seo";
import sitemap from "./sitemap";

const node = (slug: string | null) => ({ id: "1", slug, modified: "2026-12-01T10:00:00" });

const LAST_PAGE = { hasNextPage: false, endCursor: null };
const isEventsQuery = (query: string) => query.includes("events(");

describe("sitemap()", () => {
  beforeEach(() => {
    vi.mocked(fetchGraphQL).mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("lists each event under /agenda in every locale", async () => {
    vi.mocked(fetchGraphQL).mockResolvedValue({
      posts: { nodes: [] },
      brands: { nodes: [] },
      events: { nodes: [node("concierto"), node(null)], pageInfo: LAST_PAGE },
    });

    const events = (await sitemap()).filter(({ url }) => url.includes("/agenda/"));

    expect(events.map(({ url }) => url)).toEqual(
      routing.locales.map((locale) => getLocalizedUrl(locale, "/agenda/concierto"))
    );
    expect(events[0].lastModified).toBe("2026-12-01T10:00:00");
  });

  it("follows the cursor past the first 100 events", async () => {
    vi.mocked(fetchGraphQL).mockImplementation(async ({ query, variables }) => {
      if (!isEventsQuery(query)) return { posts: { nodes: [] }, brands: { nodes: [] } };
      return variables?.after === "c1"
        ? { events: { nodes: [node("antiguo")], pageInfo: LAST_PAGE } }
        : { events: { nodes: [node("nuevo")], pageInfo: { hasNextPage: true, endCursor: "c1" } } };
    });

    const urls = (await sitemap()).map(({ url }) => url);

    expect(urls).toContain(getLocalizedUrl("es", "/agenda/nuevo"));
    expect(urls).toContain(getLocalizedUrl("es", "/agenda/antiguo"));
  });

  it("keeps the other entries when the events query fails", async () => {
    vi.mocked(fetchGraphQL).mockImplementation(async ({ query }) => {
      if (isEventsQuery(query)) throw new Error("WPGraphQL responded 508");
      return { posts: { nodes: [node("nota")] }, brands: { nodes: [node("marca")] } };
    });

    const urls = (await sitemap()).map(({ url }) => url);

    expect(urls).toContain(getLocalizedUrl("es", "/blog/nota"));
    expect(urls).toContain(getLocalizedUrl("es", "/brands/marca"));
    expect(urls.some((url) => url.includes("/agenda/"))).toBe(false);
  });
});
