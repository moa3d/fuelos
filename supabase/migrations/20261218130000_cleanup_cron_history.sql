-- FuelOS — scale review, item 18 (2026-12-18): delete old temporary data automatically.
-- pg_cron keeps one row per job run forever (the 15-minute complaints job alone adds ~96 a day).
-- Keep 7 days of run history for troubleshooting; delete the rest every night at 03:23 UTC.
-- Not touched on purpose: public.audit_log (a business record), net._http_response (pg_net already
-- expires it after 6 hours), auth tokens (managed by Supabase Auth).
-- Applied on the live project with the owner's approval on 2026-12-18 (first cleanup removed 7,186 rows).
-- cron.schedule with an existing job name updates that job, so re-running this file is safe.
select cron.schedule(
  'fuelos-cleanup-cron-history',
  '23 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
