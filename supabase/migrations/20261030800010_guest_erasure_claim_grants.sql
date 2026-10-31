-- Hosted projects may have default grants for new tables. Keep erase claims service-only.
revoke all on app.guest_erasure_claims from public, anon, authenticated;
