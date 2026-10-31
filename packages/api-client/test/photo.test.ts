import { expect, it, vi } from "vitest";
import { createApiClient, uploadDoubtPhoto } from "../src";

it("uploads JPEG bytes with auth, exam and idempotency headers", async () => {
  const bytes = new Uint8Array([255, 216, 255, 0, 128, 217]);
  const fetch = vi.fn(async (req: Request) => {
    expect(req.url).toBe("http://api.test/v1/ai/doubt-photos?exam=jee");
    expect(req.headers.get("content-type")).toBe("image/jpeg");
    expect(req.headers.get("authorization")).toBe("Bearer token");
    expect(req.headers.get("idempotency-key")).toBe("key-1");
    expect(new Uint8Array(await req.arrayBuffer())).toEqual(bytes);
    return Response.json({ id: "p1", status: "read", question_text: "Question" }, { status: 201 });
  });
  const api = createApiClient({ baseUrl: "http://api.test", getAccessToken: () => "token" });
  const result = await uploadDoubtPhoto(api, new Blob([bytes], { type: "image/jpeg" }), "key-1", "jee", fetch);
  expect(result).toMatchObject({ id: "p1", status: "read" });
});
