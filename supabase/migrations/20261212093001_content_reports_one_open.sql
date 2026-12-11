-- One open content report per student, item and reason (review thread 55). A double tap raced
-- past the select-then-insert in services/content_reports.py and filed two rows. The earliest open
-- copy of each report stays open. Later copies of the same report are set to 'rejected' so the
-- index can be created. Existing rows are the only ones touched; no row is deleted.
update learn.content_reports d
set status = 'rejected'
where d.status = 'open'
  and exists (
    select 1
    from learn.content_reports k
    where k.status = 'open'
      and k.user_id is not distinct from d.user_id
      and k.kind = d.kind
      and k.item_ref = d.item_ref
      and k.reason = d.reason
      and (k.created_at, k.id) < (d.created_at, d.id)
  );

create unique index content_reports_one_open
  on learn.content_reports (user_id, kind, item_ref, reason)
  where status = 'open';
