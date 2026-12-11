-- Pre-rendered maths for server question bodies (TRD §4: maths is rendered at content build, the
-- device never typesets). tools/content-publish fills it with the same MathJax SVG map a bundle
-- carries (content-schema RenderedMath, keyed by the TeX with its delimiters), for every `$...$`
-- and `$$...$$` in the body in both languages. The API returns the entries a caller may see next
-- to `media` on attempts, solutions and the daily challenge.
-- Additive: a defaulted column on a service-only table, so RLS and grants stay as they are
-- (20261030200001: no access for anon or authenticated).
alter table content.question_bodies add column math jsonb not null default '{}'::jsonb;
