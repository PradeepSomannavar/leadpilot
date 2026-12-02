-- The host holds installation FOR UPDATE; admission holds FOR SHARE on the same row.
-- Called only after draining or explicit cancellation; suspension is not enough.
do $$ begin
  perform 1 from bench_state.installation where id=1 for update;
  if exists(select 1 from bench_state.jobs where contract_version<3 and status in ('pending','suspended')) then
    raise exception using errcode='P0001',message='old_jobs_require_drain_or_cancel';
  end if;
  alter table bench_state.records rename column amount_cents to amount_minor;
  update bench_state.installation set schema_version=3 where id=1;
end $$;
