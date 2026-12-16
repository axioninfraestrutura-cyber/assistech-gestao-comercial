-- Sistemas (módulos) liberados para cada pessoa: comercial, logistica, compras, financeiro, helpdesk
alter table public.perfis add column if not exists modulos text[] not null default '{}';
update public.perfis set modulos = array['comercial'] where aprovado and papel <> 'admin' and modulos = '{}';

-- Administrador acessa tudo; os demais só os módulos liberados
create or replace function public.tem_modulo(m text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and aprovado and (papel = 'admin' or m = any(modulos)));
$$;

-- Dados do Comercial exigem o módulo comercial
do $$ declare t text; begin
  foreach t in array array['leads','contatos','atividades','historico','portais_fornecedor','plataformas_compras'] loop
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format('create policy %I on public.%I for all using (public.tem_modulo(''comercial'')) with check (public.tem_modulo(''comercial''))', t || '_all', t);
  end loop;
end $$;

-- A própria pessoa não pode mudar papel, aprovação nem módulos
drop policy if exists perfis_update_self on public.perfis;
create policy perfis_update_self on public.perfis for update using (id = auth.uid())
  with check (id = auth.uid()
    and papel = (select p.papel from public.perfis p where p.id = auth.uid())
    and aprovado = (select p.aprovado from public.perfis p where p.id = auth.uid())
    and modulos = (select p.modulos from public.perfis p where p.id = auth.uid()));
