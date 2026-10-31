import type { HttpResponse } from '@smriti/app-core';

export function raw(status: number, text: string, contentType: string): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => JSON.parse(text) as unknown,
    text: async () => text,
    headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? contentType : null) },
  };
}

export function json(status: number, data: unknown): HttpResponse {
  return raw(status, JSON.stringify(data), 'application/json');
}
