-- Setup for journey #883 — the OWNER'S Google Calendar, without real Google.
-- Applied with psql to Postgres in the local qa-l10 stack (127.0.0.1:60322), as
-- superuser, after baseline.sql. These three tables are read by collection:
--   fn_agenda_ocupacao_google_do_dono → calendar_selected_external_events
--     (view over calendar_external_events, filtered by
--      fn_google_counts_for_conflicts, which queries calendar_connection_calendars)
--     joins calendar_connections (user_id = dona, status);
--   fn_agenda_conexoes_google_do_dono → calendar_connections (status, last_sync_at);
--   fn_google_coverage → calendar_connection_calendars (sync_coverage, last_sync_at,
--     access_role, available) — populated so coverage is COMPLETE and the
--     warning "Ocupação do Google ainda não verificada" is not counted.
-- The event title is sensitive ON PURPOSE: it must not appear on screen.
with dona as (
  select u.id as user_id, uo.organization_id
    from auth.users u join public.user_organizations uo on uo.user_id = u.id
   where u.email = 'dona.l10@qa.local' and uo.role = 'admin'
), conexao as (
  insert into public.calendar_connections
    (organization_id, user_id, provider, account_email, status, last_sync_at, scopes)
  select organization_id, user_id, 'google_calendar', 'dona.pessoal@gmail.test',
         'healthy', now(), array['https://www.googleapis.com/auth/calendar']
    from dona
  returning id, organization_id
), agenda as (
  insert into public.calendar_connection_calendars
    (organization_id, connection_id, external_calendar_id, name, is_primary,
     counts_for_conflicts, is_destination, access_role, available, time_zone,
     last_sync_at, sync_error, sync_coverage)
  select organization_id, id, 'dona.pessoal@gmail.test', 'Pessoal', true,
         true, false, 'owner', true, 'America/Sao_Paulo',
         now(), null,
         jsonb_build_object('window_start', '2026-09-01T00:00:00Z', 'window_end', '2026-12-31T00:00:00Z')
    from conexao
  returning organization_id, connection_id, external_calendar_id
)
insert into public.calendar_external_events
  (organization_id, connection_id, external_calendar_id, external_event_id, title,
   starts_at, ends_at, is_all_day, status, transparency)
select organization_id, connection_id, external_calendar_id, 'evt-qa-l10-cardio',
       'Cardiologista particular - exame de esforco',
       '2026-09-21T10:00:00-03:00', '2026-09-21T11:00:00-03:00', false, 'confirmed', 'opaque'
  from agenda;
