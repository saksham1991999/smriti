import { unwrap, type ApiClient, type Schemas } from "./client";

/** Upload the already prepared JPEG as bytes, with the client's auth and device headers. */
export function uploadDoubtPhoto(
  api: ApiClient,
  photo: Blob,
  key: string,
  exam: string | null,
  fetch?: (input: Request) => Promise<Response>,
): Promise<Schemas["DoubtPhotoOut"]> {
  return unwrap(api.POST("/v1/ai/doubt-photos", {
    params: { query: { exam }, header: { "Idempotency-Key": key } },
    headers: { "Content-Type": "image/jpeg" },
    body: "",
    bodySerializer: () => photo,
    ...(fetch ? { fetch } : {}),
  }), api);
}
