import { unwrap, type components } from '@smriti/api-client';

import type { SmritiApp } from './app';

type S = components['schemas'];

/** One ME-23 row: a PDF book or a DPDP data copy, with its status and (when ready) its signed link. */
export type ExportRow = S['ExportOut'];

export const loadExports = async (app: SmritiApp): Promise<ExportRow[]> => (await unwrap(app.api.GET('/v1/exports'))).exports;

/** The DPDP "copy of my data": queued now, ready later; the same key never requests twice. */
export const requestDataExport = (app: SmritiApp) =>
  app.idempotent('data-export', (k) => unwrap(app.api.POST('/v1/exports/data', { params: { header: { 'Idempotency-Key': k } } })));
