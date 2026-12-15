-- Install atomically after deploying the matching Oracle engine. Existing positions start with trailing disabled.
set local lock_timeout='2s';
alter table public.positions add column trailing_pips integer check (trailing_pips between 1 and 100000);
create index positions_with_trail on public.positions(symbol) where trailing_pips is not null;

create function private.fresh_mark(sym text) returns boolean language sql stable set search_path='' as $$
  select exists(select from public.prices where symbol=sym and price>0 and
    updated_at>statement_timestamp()-interval '20 seconds' and updated_at<=statement_timestamp()+interval '2 seconds')
  and (right(sym,3)='USD' or exists(
    select from public.prices where symbol in (right(sym,3)||'USD','USD'||right(sym,3)) and price>0
    and updated_at>statement_timestamp()-interval '20 seconds' and updated_at<=statement_timestamp()+interval '2 seconds'))
$$;
create function private.live_risk_writer() returns boolean language sql stable set search_path='' as $$
  select exists(select from private.tpp_writer where singleton and enabled and valid_until>statement_timestamp())
$$;
create function private.require_live_marks() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not private.live_risk_writer() then raise exception 'Entries paused while risk monitoring reconnects.'; end if;
  if not private.fresh_mark(new.symbol) or exists(select 1 from public.positions p
      where p.account_id=new.account_id and not private.fresh_mark(p.symbol)) then
    raise exception 'Entries paused. Waiting for current account quotes.';
  end if;
  return new;
end $$;
create trigger live_marks_positions before insert on public.positions for each row execute function private.require_live_marks();
create trigger live_marks_orders before insert on public.orders for each row execute function private.require_live_marks();

-- Entry-price break-even is gross of commissions. Active trailing never loosens the previous stop.
create function private.protect_position(p_user_id uuid,p_position_id uuid,p_mode text,p_pips integer default null)
returns public.positions language plpgsql security definer set search_path='' as $$
declare pos public.positions; mid numeric; next_stop numeric; distance numeric;
begin
  select * into pos from public.positions where id=p_position_id for update;
  if not found then raise exception 'Position already closed'; end if;
  if not exists(select from public.accounts where id=pos.account_id and user_id=p_user_id and status in ('active','funded'))
    then raise insufficient_privilege; end if;
  if p_mode='off' then
    update public.positions set trailing_pips=null where id=pos.id returning * into pos;
    return pos;
  end if;
  if not private.live_risk_writer() or not private.fresh_mark(pos.symbol) then raise exception 'Wait for a live quote and risk checks.'; end if;
  select price into strict mid from public.prices where symbol=pos.symbol;
  if p_mode='entry' then next_stop:=pos.open_price;
  elsif p_mode='trail' and p_pips between 1 and 100000 then
    distance:=p_pips*power(10::numeric,1-pos.digits);
    next_stop:=round(mid+case when pos.direction='buy' then -distance else distance end,pos.digits);
  else raise exception 'Invalid protection setting'; end if;
  if next_stop<=0 or (pos.direction='buy' and mid<=next_stop) or (pos.direction='sell' and mid>=next_stop)
    then raise exception 'The stop must be on the protective side of the market.'; end if;
  if pos.stop_loss is not null then
    next_stop:=case when pos.direction='buy' then greatest(pos.stop_loss,next_stop) else least(pos.stop_loss,next_stop) end;
  end if;
  update public.positions set stop_loss=next_stop,
    trailing_pips=case when p_mode='trail' then p_pips else trailing_pips end
    where id=pos.id returning * into pos;
  return pos;
end $$;
-- Only grant the service entrypoint, never make helper functions available to clients.
revoke all on function private.protect_position(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function private.protect_position(uuid,uuid,text,integer) to service_role;
create function public.protect_position(p_user_id uuid,p_position_id uuid,p_mode text,p_pips integer default null)
returns public.positions language sql security invoker set search_path='' as $$
 select private.protect_position(p_user_id,p_position_id,p_mode,p_pips)
$$;
revoke all on function public.protect_position(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.protect_position(uuid,uuid,text,integer) to service_role;

create function private.ratchet_positions() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.updated_at<=old.updated_at or new.updated_at<=statement_timestamp()-interval '20 seconds'
    or new.updated_at>statement_timestamp()+interval '2 seconds' or new.price<=0 then return null; end if;
  with targets as (
    select p.id,round(new.price+(case when direction='buy' then -1 else 1 end)*trailing_pips*
      power(10::numeric,1-digits),digits) as level from public.positions p
      where p.symbol=new.symbol and p.trailing_pips is not null and exists(
        select from public.accounts a where a.id=p.account_id and a.status in ('active','funded'))
      for update of p skip locked
  )
  update public.positions p set stop_loss=t.level from targets t where p.id=t.id and t.level>0
    and (p.stop_loss is null or (p.direction='buy' and t.level>p.stop_loss) or (p.direction='sell' and t.level<p.stop_loss));
  return null;
end $$;
create trigger ratchet_protective_stops after update on public.prices for each row
  when(old.price is distinct from new.price) execute function private.ratchet_positions();
create function private.prevent_looser_stop() returns trigger language plpgsql set search_path='' as $$
begin
  if new.trailing_pips is not null and old.stop_loss is not null and
    (new.stop_loss is null or (new.direction='buy' and new.stop_loss<old.stop_loss)
       or (new.direction='sell' and new.stop_loss>old.stop_loss))
    then raise exception 'Disable trailing before loosening the stop.'; end if;
  return new;
end $$;
create trigger protect_active_trail before update of stop_loss on public.positions for each row execute function private.prevent_looser_stop();

-- Reuse the independent one-minute database monitor, open-incident deduplication and recovery notifications.
create function private.resilience_checks() returns jsonb language sql stable set search_path='' as $$
  with due as (select count(*) n from public.accounts where status in ('active','funded')
      and public.needs_daily_reset(last_daily_reset_at,now()) and now()>public.forex_session_anchor(now())+interval '90 seconds'),
  writer as (select private.live_risk_writer() ok)
  select jsonb_build_object(
    'writer',jsonb_build_object('label','Oracle risk lease','state',case when ok then 'ok' else 'critical' end,
      'detail',case when ok then 'Active cycle lease' else 'No active risk lease. Entries protected.' end),
    'rollover',jsonb_build_object('label','Daily drawdown reset','state',case when n>0 then 'critical' else 'ok' end,
      'detail',n||' overdue accounts · 17:00 New York'),
    'exposure',jsonb_build_object('label','Open market quotes','state',case when gaps>0 then 'critical' else 'ok' end,
      'detail',gaps||' missing or delayed instruments with exposure'))
  from due,writer,(select count(*) gaps from (
    select p.symbol from public.positions p join public.accounts a on a.id=p.account_id and a.status in ('active','funded')
    union select symbol from public.orders where status='working'
  ) x where not private.fresh_mark(x.symbol) and (right(x.symbol,4)='/USD' or
      (now() at time zone 'UTC' < date_trunc('week',now() at time zone 'UTC')+interval '4 days 22 hours'
       or now() at time zone 'UTC' >= date_trunc('week',now() at time zone 'UTC')+interval '6 days 22 hours'))) g
$$;
revoke all on function private.fresh_mark(text),private.live_risk_writer(),private.require_live_marks(),
 private.ratchet_positions(),private.prevent_looser_stop(),private.resilience_checks() from public,anon,authenticated;
do $patch$
declare def text:=pg_get_functiondef('private.evaluate_infrastructure()'::regprocedure);
  marker text:='for component_key,item in select * from jsonb_each(check_set) loop';
begin
 if strpos(def,marker)=0 or strpos(def,'resilience_checks')>0 then raise exception 'Unexpected infrastructure monitor'; end if;
 execute replace(def,marker,'check_set := check_set || private.resilience_checks(); '||marker);
end $patch$;
