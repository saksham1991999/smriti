/**
 * The student's exports on the server (`/v1/exports`): PDF books and the DPDP copy of their data
 * (SET-11, PRD §16.4). The list has no signed link; a ready export's link comes from its detail,
 * fetched when the student opens it. Every write carries an idempotency key.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { newIdempotencyKey, unwrap, type Schemas } from "@smriti/api-client";
import { useAppStore } from "@smriti/app-core/react";
import { useServices } from "../boot/context";
import type { Services } from "../boot/services";

export type ExportItem = Schemas["ExportOut"];

export const exportKeys = {
  list: ["exports", "list"] as const,
};

export function useExports() {
  const s = useServices();
  const userId = useAppStore((x) => x.session.userId);
  return useQuery({
    queryKey: [...exportKeys.list, userId],
    enabled: !!userId,
    retry: false,
    staleTime: 15_000,
    queryFn: () => unwrap(s.client.GET("/v1/exports"), s.client).then((r) => r.exports),
  });
}

/** The signed link of a ready export, or null while it is not ready (or has expired). */
export async function exportLink(s: Services, id: string): Promise<string | null> {
  const r = await unwrap(
    s.client.GET("/v1/exports/{export_id}", { params: { path: { export_id: id } } }),
    s.client,
  );
  return r.url ?? null;
}

/** DPDP: ask for a copy of the student's data. Once a day; the server answers 429 past that. */
export async function requestDataExport(s: Services): Promise<ExportItem> {
  return unwrap(
    s.client.POST("/v1/exports/data", { params: { header: { "Idempotency-Key": newIdempotencyKey() } } }),
    s.client,
  );
}

export function useExportsRefresh() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: exportKeys.list });
}
