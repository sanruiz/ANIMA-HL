import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

/** Asks the proxy for a file WordPress serves with this Content-Type. */
function getAsset(path: string, contentType: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("bytes", { headers: { "Content-Type": contentType } }))
  );
  return GET(new Request(`https://mall.test/assets/${path}`), {
    params: Promise.resolve({ path: path.split("/") }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /assets content type", () => {
  it.each(["uploads/foto.avif", "uploads/FOTO.AVIF"])(
    "serves %s as AVIF when WordPress sends a generic binary",
    async (path) => {
      const response = await getAsset(path, "application/octet-stream; charset=binary");

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/avif");
    }
  );

  it("still rejects any other generic binary", async () => {
    const response = await getAsset("uploads/archivo.exe", "application/octet-stream");

    expect(response.status).toBe(415);
  });

  it("keeps the type WordPress sends when it is specific", async () => {
    const jpeg = await getAsset("uploads/foto.jpg", "image/jpeg");
    const html = await getAsset("uploads/falso.avif", "text/html");

    expect(jpeg.headers.get("content-type")).toBe("image/jpeg");
    expect(html.status).toBe(415);
  });
});
