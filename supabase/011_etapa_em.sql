-- Data em que o lead entrou na etapa atual (usada pelo filtro de período do Dashboard)
alter table public.leads add column if not exists etapa_em timestamptz;

select set_config('app.manter_updated_at', 'on', true); -- não mexe na data de alteração
-- Preenche: última mudança de etapa registrada no histórico; sem histórico, a data de inclusão do lead
update public.leads l set etapa_em = coalesce(
  (select max(h.created_at) from public.historico h where h.lead_id = l.id and h.tipo = 'Etapa'),
  l.created_at)
where l.etapa_em is null;

alter table public.leads alter column etapa_em set default now();

create or replace function public.leads_etapa_em() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.etapa_em := coalesce(new.etapa_em, now());
  elsif new.etapa is distinct from old.etapa then new.etapa_em := now();
  end if;
  return new;
end $$;
drop trigger if exists leads_etapa_em on public.leads;
create trigger leads_etapa_em before insert or update of etapa on public.leads
  for each row execute function public.leads_etapa_em();

create index if not exists leads_etapa_em_idx on public.leads (etapa_em);
create index if not exists leads_created_at_idx on public.leads (created_at);
create index if not exists leads_updated_at_idx on public.leads (updated_at);
