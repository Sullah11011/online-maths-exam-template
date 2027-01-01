-- Runs every minute inside the database:
--   1. marks papers whose two hours are over, even if the browser was closed
--   2. asks the server to send any unsent results to Google Sheets
-- Change the project address below if you install this on another Supabase project.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule('exam-finish-expired', '* * * * *', $$ select public.exam_finalize_expired() $$);
select cron.schedule('exam-send-results', '* * * * *', $$
  select net.http_post(url := 'https://YOUR_PROJECT_REF.supabase.co/functions/v1/exam/sync', body := '{}'::jsonb)
  where exists (select 1 from public.settings where sheet_url is not null)
    and exists (select 1 from public.attempts where status = 'submitted' and sheet_status <> 'sent')
$$);
