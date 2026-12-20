create extension if not exists pg_net;
create extension if not exists pg_cron;
create table triada_private.scans(id uuid primary key default gen_random_uuid(), secret uuid default gen_random_uuid(),started timestamptz default now(), started_by text, job bigint, status text default 'queued', report jsonb default '{}',added integer default 0);
alter table triada_private.scans enable row level security;
create function triada_private.launch(origin text) returns uuid language plpgsql security definer set search_path='' as $$
declare r triada_private.scans; n bigint;
begin
perform pg_advisory_xact_lock(539871);
select * into r from triada_private.scans where started>now()-interval '60 seconds' order by started desc limit 1;
if found then return r.id; end if;
insert into triada_private.scans(started_by) values(origin) returning * into r;
select net.http_post(url:='https://mzcdiazfsmcwhjqiqvtj.supabase.co/functions/v1/triada-search',headers:='{"Content-Type":"application/json"}'::jsonb,body:=jsonb_build_object('ticket',r.secret),timeout_milliseconds:=60000) into n;
update triada_private.scans set job=n where id=r.id;
delete from triada_private.scans where started<now()-interval '14 days';
return r.id;
end $$;
revoke all on function triada_private.launch(text) from public,anon,authenticated;
create function public.triada_scan(start_search boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
begin
if not exists(select from public.kontur_crm_pages_access where auth_user_id=auth.uid() and role='admin' and active and workspace_id in(select workspace_id from public.kontur_crm_bridge)) then raise insufficient_privilege;end if;
if start_search then perform triada_private.launch('manual');end if;
return coalesce((select jsonb_agg(to_jsonb(t)) from (select id,started,started_by,case when status in ('running','queued') and started<now()-interval '90 seconds' then 'timeout' else status end as status,report,added from triada_private.scans order by started desc limit 10)t),'[]');
end $$;
revoke all on function public.triada_scan(boolean) from public,anon;
grant execute on function public.triada_scan(boolean) to authenticated;
create function public.triada_worker(ticket uuid,result jsonb default null) returns boolean language plpgsql security definer set search_path='' as $$
declare r triada_private.scans; a jsonb;
begin
select * into r from triada_private.scans where secret=ticket and started>now()-interval '2 minutes' for update;
if not found then return false;end if;
if result is null and r.status='queued' then update triada_private.scans set status='running' where id=r.id;return true;end if;
if result is null or r.status<>'running' then return false;end if;
if result->>'status' in ('ok','partial') then a=triada_private.collect(result->'items');end if;
update triada_private.scans set secret=null,status=result->>'status',report=result-'items'-'status',added=coalesce(jsonb_array_length(a),0) where id=r.id;
return true;
end $$;
revoke all on function public.triada_worker(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.triada_worker(uuid,jsonb) to service_role;
notify pgrst,'reload schema';