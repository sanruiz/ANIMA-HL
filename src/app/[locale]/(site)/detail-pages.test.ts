import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@sanruiz/mall-frontend-core/wp", () => ({ fetchGraphQL: vi.fn() }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

import { fetchGraphQL } from "@sanruiz/mall-frontend-core/wp";
import * as wpPage from "./(wp-pages)/[...uri]/page";
import * as agenda from "./agenda/[slug]/page";
import * as blog from "./blog/[slug]/page";
import * as brands from "./brands/[slug]/page";

const params = Promise.resolve({ locale: "es", slug: "x", uri: ["x"] });

/** Every detail page, with the field its query answers. */
const PAGES = [
  ["agenda", agenda, "event"],
  ["blog", blog, "post"],
  ["brands", brands, "brand"],
  ["wp-pages", wpPage, "page"],
] as const;

beforeEach(() => {
  vi.mocked(fetchGraphQL).mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe.each(PAGES)("%s detail page", (_name, page, field) => {
  it("fails when WordPress fails, instead of answering 404", async () => {
    vi.mocked(fetchGraphQL).mockRejectedValue(new Error("WPGraphQL responded 508"));

    await expect(page.default({ params })).rejects.toThrow("508");
    await expect(page.generateMetadata({ params })).rejects.toThrow("508");
  });

  it("answers 404 when the content does not exist", async () => {
    vi.mocked(fetchGraphQL).mockResolvedValue({ [field]: null });

    await expect(page.default({ params })).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
    expect(await page.generateMetadata({ params })).toEqual({});
  });
});
