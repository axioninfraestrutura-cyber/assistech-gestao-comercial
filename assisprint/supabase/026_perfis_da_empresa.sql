-- AssisPrint 026 — perfis próprios de cada empresa cliente
-- O gestor do cliente (ou a Assistech) cria perfis só da empresa dele, ex.: "Compras", "Recepção",
-- escolhendo o que cada um vê no portal. Perfis sem empresa (cliente_id nulo) valem para todas.

alter table perfis add column if not exists cliente_id bigint references clientes(id) on delete cascade;
alter table perfis drop constraint if exists perfis_empresa_ck;
alter table perfis add constraint perfis_empresa_ck check (cliente_id is null or tipo = 'cliente');
create index if not exists perfis_cliente_idx on perfis (cliente_id);

-- perfis: regras de sempre + empresa
create or replace function perfis_guarda() returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if tg_op = 'DELETE' then
    -- empresa apagada: os acessos dela vão junto
    if old.cliente_id is not null and not exists (select 1 from clientes where id = old.cliente_id) then
      delete from usuarios where papel = old.chave;
      return old;
    end if;
    if old.sistema then raise exception 'Perfis padrão do sistema não podem ser apagados.'; end if;
    if exists (select 1 from usuarios where papel = old.chave) then raise exception 'Há acessos usando este perfil. Troque o perfil deles antes de apagar.'; end if;
    return old;
  end if;
  if (tg_op = 'UPDATE' and old.chave = 'admin') or (tg_op = 'INSERT' and new.chave = 'admin') then
    raise exception 'O perfil Administrador tem acesso total e não pode ser alterado.';
  end if;
  if tg_op = 'UPDATE' and (new.chave <> old.chave or new.tipo <> old.tipo or new.sistema <> old.sistema
     or new.cliente_id is distinct from old.cliente_id) then
    raise exception 'A chave, o tipo e a empresa do perfil não mudam depois de criado.';
  end if;
  if tg_op = 'INSERT' then new.sistema := false; end if;
  new.atualizado_em := now();
  -- perfil de cliente só tem permissões do portal
  if new.tipo = 'cliente' and exists (select 1 from jsonb_each(new.permissoes) where value = 'true'::jsonb and key not like 'portal.%') then
    raise exception 'Perfis de cliente só têm permissões do portal.';
  end if;
  if auth.uid() is not null and not eh_admin() then
    -- gestor do cliente: só perfis da própria empresa
    if meu_tipo() = 'cliente' and (new.cliente_id is null or new.cliente_id is distinct from meu_cliente()) then
      raise exception 'Você só cria e altera perfis da sua empresa.';
    end if;
    for k in select key from jsonb_each(new.permissoes) where value = 'true'::jsonb loop
      if not pode(k) and (tg_op = 'INSERT' or coalesce((old.permissoes ->> k)::boolean, false) = false) then
        raise exception 'Você não pode conceder uma permissão que não tem (%).', k;
      end if;
    end loop;
  end if;
  return new;
end $$;

-- usuarios: perfil de uma empresa só serve para acessos dessa empresa
create or replace function usuarios_guarda() returns trigger language plpgsql security definer set search_path = public as $$
declare t text; c bigint;
begin
  select tipo, cliente_id into t, c from perfis where chave = new.papel;
  if t is null then raise exception 'Perfil de acesso inválido.'; end if;
  if t = 'cliente' and new.cliente_id is null then raise exception 'Escolha o cliente deste acesso.'; end if;
  if t <> 'cliente' then new.cliente_id := null; end if;
  if c is not null and new.cliente_id is distinct from c then raise exception 'Este perfil é de outra empresa.'; end if;
  if auth.uid() is null or eh_admin() then return new; end if;
  if tg_op = 'UPDATE' and (new.papel is distinct from old.papel or new.permissoes is distinct from old.permissoes
     or new.ativo is distinct from old.ativo or new.cliente_id is distinct from old.cliente_id or new.email is distinct from old.email) then
    raise exception 'Perfil, permissões e situação do acesso só mudam pela tela de Acessos.';
  end if;
  return new;
end $$;

-- quem vê e quem grava perfis
drop policy if exists pf_ver on perfis; drop policy if exists pf_escrever on perfis;
drop policy if exists pf_criar on perfis; drop policy if exists pf_editar on perfis; drop policy if exists pf_excluir on perfis;
create policy pf_ver on perfis for select to authenticated
  using (cliente_id is null or eh_equipe() or cliente_id = meu_cliente());
create policy pf_criar on perfis for insert to authenticated
  with check (pode('perfis.editar') or (tipo = 'cliente' and cliente_id = meu_cliente() and pode('portal.acessos')));
create policy pf_editar on perfis for update to authenticated
  using (pode('perfis.editar') or (cliente_id = meu_cliente() and pode('portal.acessos')))
  with check (pode('perfis.editar') or (tipo = 'cliente' and cliente_id = meu_cliente() and pode('portal.acessos')));
create policy pf_excluir on perfis for delete to authenticated
  using (pode('perfis.editar') or (cliente_id = meu_cliente() and pode('portal.acessos')));
