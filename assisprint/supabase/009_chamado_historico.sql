-- Histórico do chamado: anotações, fotos e mudanças de status (registradas sozinhas pelo banco)
create table if not exists chamado_eventos (
  id bigint generated always as identity primary key,
  chamado_id bigint not null references chamados(id) on delete cascade,
  tipo text not null default 'nota' check (tipo in ('abertura', 'nota', 'status', 'atendente')),
  texto text,
  fotos text[] not null default '{}',
  autor_id uuid default auth.uid(),
  autor_nome text,
  autor_papel text,
  created_at timestamptz not null default now()
);
create index if not exists chamado_eventos_chamado on chamado_eventos (chamado_id, created_at);
alter table chamado_eventos enable row level security;

create policy ev_equipe on chamado_eventos for all to authenticated using (eh_equipe()) with check (eh_equipe());
create policy ev_cliente_ver on chamado_eventos for select to authenticated
  using (exists (select 1 from chamados c where c.id = chamado_id and c.cliente_id = meu_cliente()));
create policy ev_cliente_anotar on chamado_eventos for insert to authenticated
  with check (tipo = 'nota' and autor_id = auth.uid()
    and exists (select 1 from chamados c where c.id = chamado_id and c.cliente_id = meu_cliente()));
grant select, insert on chamado_eventos to authenticated;
grant update, delete on chamado_eventos to authenticated;

-- nome e papel de quem escreveu vêm do cadastro (não dá para se passar por outra pessoa)
create or replace function chamado_evento_autor() returns trigger language plpgsql security definer set search_path = public as $$
begin
  select u.nome, u.papel into new.autor_nome, new.autor_papel from usuarios u where u.user_id = auth.uid();
  new.autor_id := auth.uid();
  return new;
end $$;
create trigger chamado_evento_autor before insert on chamado_eventos for each row execute function chamado_evento_autor();

-- abertura, troca de status e de atendente entram no histórico automaticamente
create or replace function chamado_registrar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into chamado_eventos (chamado_id, tipo, texto, fotos) values (new.id, 'abertura', new.descricao, new.fotos);
  else
    if new.atendente_nome is distinct from old.atendente_nome and new.atendente_nome is not null then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'atendente', new.atendente_nome || ' assumiu o atendimento');
    end if;
    if new.status is distinct from old.status then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'status',
        case new.status when 'Concluído' then 'Chamado finalizado' || coalesce(': ' || new.resposta, '')
                        when 'Em atendimento' then 'Chamado em atendimento'
                        else 'Chamado reaberto' end);
    end if;
  end if;
  return new;
end $$;
create trigger chamado_registrar after insert or update on chamados for each row execute function chamado_registrar();

-- histórico dos chamados que já existiam
insert into chamado_eventos (chamado_id, tipo, texto, fotos, created_at)
select id, 'abertura', descricao, fotos, created_at from chamados c
where not exists (select 1 from chamado_eventos e where e.chamado_id = c.id);
update chamado_eventos e set autor_id = c.aberto_por, autor_nome = coalesce(u.nome, c.contato_nome, c.solicitante), autor_papel = u.papel
from chamados c left join usuarios u on u.user_id = c.aberto_por
where e.chamado_id = c.id and e.tipo = 'abertura' and e.autor_id is null;

alter publication supabase_realtime add table chamado_eventos;
