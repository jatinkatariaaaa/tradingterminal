-- Revert only with an approved window. Keep existing fixed stops.
begin;
set local lock_timeout='2s';
lock table public.positions in share row exclusive mode;
do $rollback$
declare def text:=pg_get_functiondef('private.evaluate_infrastructure()'::regprocedure);
  marker text:='check_set := check_set || private.resilience_checks(); ';
begin
 if exists(select from public.positions where trailing_pips is not null) then
    raise exception 'Resolve active trailing stops before rollback';
 end if;
 if strpos(def,marker)=0 then raise exception 'Unexpected infrastructure monitor'; end if;
 execute replace(def,marker,'');
end $rollback$;
drop trigger live_marks_positions on public.positions;
drop trigger live_marks_orders on public.orders;
drop trigger ratchet_protective_stops on public.prices;
drop trigger protect_active_trail on public.positions;
drop function public.protect_position(uuid,uuid,text,integer);
drop function private.protect_position(uuid,uuid,text,integer);
drop function private.require_live_marks(),private.ratchet_positions(),private.prevent_looser_stop(),private.resilience_checks();
drop function private.fresh_mark(text),private.live_risk_writer();
drop index public.positions_with_trail;
alter table public.positions drop column trailing_pips;
commit;
