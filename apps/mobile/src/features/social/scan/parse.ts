/**
 * The friend code inside a scanned QR (SOC-05), or null when the QR is not one of ours. A friend's
 * QR holds their invite link, `{link origin}/invite/{code}` (`GET /v1/friends/invite` hands out
 * the path), so the link must be on this app's link domain, optionally under a variant path
 * (`/jee/invite/{code}`), or use an app scheme (`smriti-jee://invite/{code}`). Codes follow the
 * web app's check: 4 to 40 letters, digits, `_` or `-`.
 */
/** SOC-04's invite screen for a scanned code: `via=qr` makes its accept say so (`POST /v1/friends/invite/{code}/accept`). */
export const scannedInviteHref = (code: string): string => `/invite/${encodeURIComponent(code)}?via=qr`;

export function inviteCodeFromQr(data: string, linkPrefix: string): string | null {
  const host = /^https:\/\/([^/?#]+)/i.exec(linkPrefix)?.[1]?.toLowerCase();
  const m = /^(?:https:\/\/([^/?#]+)|smriti-[a-z]+:\/)(?:\/[a-z]+)?\/invite\/([A-Za-z0-9_-]{4,40})\/?(?:[?#].*)?$/i.exec(data.trim());
  if (!m || !m[2]) return null;
  if (m[1] !== undefined && m[1].toLowerCase() !== host) return null;
  return m[2];
}
