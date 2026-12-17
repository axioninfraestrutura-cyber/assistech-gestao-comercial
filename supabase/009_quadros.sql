-- Sistema "Quadros" (estilo Trello): quadros, listas, cartões, etiquetas, membros, checklists,
-- comentários, anexos, datas, capas, arquivamento, favoritos e histórico de atividades.
-- Acesso: precisa do sistema "quadros" liberado. Quadro "equipe" = todos com acesso veem;
-- quadro "privado" = só o criador, os membros convidados e administradores.

create table if not exists public.quadros (
  id bigint generated always as identity primary key,
  nome text not null check (length(trim(nome)) > 0),
  descricao text,
  cor text not null default '#4A1FE0',
  visibilidade text not null default 'equipe' check (visibilidade in ('equipe', 'privado')),
  arquivado boolean not null default false,
  criado_por uuid references public.perfis(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.quadro_membros (
  quadro_id bigint not null references public.quadros(id) on delete cascade,
  perfil_id uuid not null references public.perfis(id) on delete cascade,
  primary key (quadro_id, perfil_id)
);
create table if not exists public.quadro_favoritos (
  quadro_id bigint not null references public.quadros(id) on delete cascade,
  perfil_id uuid not null references public.perfis(id) on delete cascade default auth.uid(),
  primary key (quadro_id, perfil_id)
);
create table if not exists public.quadro_listas (
  id bigint generated always as identity primary key,
  quadro_id bigint not null references public.quadros(id) on delete cascade,
  nome text not null,
  posicao double precision not null default 0,
  arquivada boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.quadro_etiquetas (
  id bigint generated always as identity primary key,
  quadro_id bigint not null references public.quadros(id) on delete cascade,
  nome text not null default '',
  cor text not null
);
create table if not exists public.quadro_cartoes (
  id bigint generated always as identity primary key,
  quadro_id bigint not null references public.quadros(id) on delete cascade,
  lista_id bigint not null references public.quadro_listas(id) on delete cascade,
  titulo text not null check (length(trim(titulo)) > 0),
  descricao text,
  posicao double precision not null default 0,
  capa text,
  data_inicio date,
  data_entrega timestamptz,
  concluido boolean not null default false,
  arquivado boolean not null default false,
  criado_por uuid references public.perfis(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.cartao_etiquetas (
  cartao_id bigint not null references public.quadro_cartoes(id) on delete cascade,
  etiqueta_id bigint not null references public.quadro_etiquetas(id) on delete cascade,
  primary key (cartao_id, etiqueta_id)
);
create table if not exists public.cartao_membros (
  cartao_id bigint not null references public.quadro_cartoes(id) on delete cascade,
  perfil_id uuid not null references public.perfis(id) on delete cascade,
  primary key (cartao_id, perfil_id)
);
create table if not exists public.cartao_checklists (
  id bigint generated always as identity primary key,
  cartao_id bigint not null references public.quadro_cartoes(id) on delete cascade,
  titulo text not null default 'Checklist',
  posicao double precision not null default 0
);
create table if not exists public.checklist_itens (
  id bigint generated always as identity primary key,
  checklist_id bigint not null references public.cartao_checklists(id) on delete cascade,
  texto text not null,
  feito boolean not null default false,
  posicao double precision not null default 0
);
create table if not exists public.cartao_comentarios (
  id bigint generated always as identity primary key,
  cartao_id bigint not null references public.quadro_cartoes(id) on delete cascade,
  autor_id uuid references public.perfis(id) on delete set null default auth.uid(),
  texto text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.cartao_anexos (
  id bigint generated always as identity primary key,
  cartao_id bigint not null references public.quadro_cartoes(id) on delete cascade,
  nome text not null,
  url text,
  caminho text,
  tipo text,
  tamanho bigint,
  criado_por uuid references public.perfis(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.quadro_atividades (
  id bigint generated always as identity primary key,
  quadro_id bigint not null references public.quadros(id) on delete cascade,
  cartao_id bigint references public.quadro_cartoes(id) on delete cascade,
  autor_id uuid references public.perfis(id) on delete set null default auth.uid(),
  texto text not null,
  created_at timestamptz not null default now()
);

create index if not exists quadro_listas_q on public.quadro_listas (quadro_id, posicao);
create index if not exists quadro_cartoes_q on public.quadro_cartoes (quadro_id, lista_id, posicao);
create index if not exists quadro_atividades_q on public.quadro_atividades (quadro_id, created_at desc);
create index if not exists cartao_comentarios_c on public.cartao_comentarios (cartao_id);
create index if not exists cartao_anexos_c on public.cartao_anexos (cartao_id);
create index if not exists checklist_itens_c on public.checklist_itens (checklist_id);
create index if not exists cartao_checklists_c on public.cartao_checklists (cartao_id);

-- Quem pode ver/editar um quadro
create or replace function public.pode_quadro(q bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.tem_modulo('quadros') and exists (
    select 1 from public.quadros x where x.id = q and (
      x.visibilidade = 'equipe' or x.criado_por = auth.uid()
      or exists (select 1 from public.perfis p where p.id = auth.uid() and p.papel = 'admin')
      or exists (select 1 from public.quadro_membros m where m.quadro_id = q and m.perfil_id = auth.uid())));
$$;
create or replace function public.pode_cartao(c bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.pode_quadro((select quadro_id from public.quadro_cartoes where id = c));
$$;
create or replace function public.pode_checklist(c bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.pode_cartao((select cartao_id from public.cartao_checklists where id = c));
$$;
revoke execute on function public.pode_quadro(bigint), public.pode_cartao(bigint), public.pode_checklist(bigint) from public, anon;
grant execute on function public.pode_quadro(bigint), public.pode_cartao(bigint), public.pode_checklist(bigint) to authenticated;

alter table public.quadros enable row level security;
alter table public.quadro_membros enable row level security;
alter table public.quadro_favoritos enable row level security;
alter table public.quadro_listas enable row level security;
alter table public.quadro_etiquetas enable row level security;
alter table public.quadro_cartoes enable row level security;
alter table public.cartao_etiquetas enable row level security;
alter table public.cartao_membros enable row level security;
alter table public.cartao_checklists enable row level security;
alter table public.checklist_itens enable row level security;
alter table public.cartao_comentarios enable row level security;
alter table public.cartao_anexos enable row level security;
alter table public.quadro_atividades enable row level security;

drop policy if exists quadros_ver on public.quadros;
create policy quadros_ver on public.quadros for select to authenticated
  using ((criado_por = auth.uid() and public.tem_modulo('quadros')) or public.pode_quadro(id)); -- o criador vê o quadro logo após criar
drop policy if exists quadros_criar on public.quadros;
create policy quadros_criar on public.quadros for insert to authenticated with check (public.tem_modulo('quadros') and criado_por = auth.uid());
drop policy if exists quadros_editar on public.quadros;
create policy quadros_editar on public.quadros for update to authenticated using (public.pode_quadro(id)) with check (public.tem_modulo('quadros'));
drop policy if exists quadros_excluir on public.quadros;
create policy quadros_excluir on public.quadros for delete to authenticated using (
  public.tem_modulo('quadros') and (criado_por = auth.uid() or exists (select 1 from public.perfis p where p.id = auth.uid() and p.papel = 'admin')));

drop policy if exists favoritos_meus on public.quadro_favoritos;
create policy favoritos_meus on public.quadro_favoritos for all to authenticated
  using (perfil_id = auth.uid()) with check (perfil_id = auth.uid() and public.pode_quadro(quadro_id));

-- Tabelas ligadas direto ao quadro
do $$ declare t text; begin
  foreach t in array array['quadro_membros','quadro_listas','quadro_etiquetas','quadro_cartoes','quadro_atividades'] loop
    execute format('drop policy if exists %1$s_acesso on public.%1$s', t);
    execute format('create policy %1$s_acesso on public.%1$s for all to authenticated using (public.pode_quadro(quadro_id)) with check (public.pode_quadro(quadro_id))', t);
  end loop;
  foreach t in array array['cartao_etiquetas','cartao_membros','cartao_checklists','cartao_comentarios','cartao_anexos'] loop
    execute format('drop policy if exists %1$s_acesso on public.%1$s', t);
    execute format('create policy %1$s_acesso on public.%1$s for all to authenticated using (public.pode_cartao(cartao_id)) with check (public.pode_cartao(cartao_id))', t);
  end loop;
end $$;
drop policy if exists checklist_itens_acesso on public.checklist_itens;
create policy checklist_itens_acesso on public.checklist_itens for all to authenticated
  using (public.pode_checklist(checklist_id)) with check (public.pode_checklist(checklist_id));

-- Comentário só pode ser apagado/editado pelo autor
drop policy if exists cartao_comentarios_acesso on public.cartao_comentarios;
create policy comentarios_ver on public.cartao_comentarios for select to authenticated using (public.pode_cartao(cartao_id));
create policy comentarios_criar on public.cartao_comentarios for insert to authenticated with check (public.pode_cartao(cartao_id) and autor_id = auth.uid());
create policy comentarios_editar on public.cartao_comentarios for update to authenticated using (autor_id = auth.uid()) with check (autor_id = auth.uid());
create policy comentarios_apagar on public.cartao_comentarios for delete to authenticated using (autor_id = auth.uid());

-- Atualiza updated_at do cartão
create or replace function public.cartao_tocar() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists cartao_tocar on public.quadro_cartoes;
create trigger cartao_tocar before update on public.quadro_cartoes for each row execute function public.cartao_tocar();

-- Etiquetas padrão em todo quadro novo (como no Trello)
create or replace function public.quadro_etiquetas_padrao() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.quadro_etiquetas (quadro_id, nome, cor) values
    (new.id, '', '#4BCE97'), (new.id, '', '#F5CD47'), (new.id, '', '#FEA362'),
    (new.id, '', '#F87168'), (new.id, '', '#9F8FEF'), (new.id, '', '#579DFF');
  return new;
end $$;
revoke execute on function public.quadro_etiquetas_padrao() from public, anon, authenticated;
drop trigger if exists quadro_etiquetas_padrao on public.quadros;
create trigger quadro_etiquetas_padrao after insert on public.quadros for each row execute function public.quadro_etiquetas_padrao();

-- Atualização em tempo real entre quem está com o quadro aberto
do $$ declare t text; begin
  foreach t in array array['quadro_listas','quadro_cartoes','cartao_etiquetas','cartao_membros','checklist_itens','cartao_comentarios'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Arquivos anexados aos cartões (privado; caminho = <quadro_id>/<cartao_id>/<arquivo>)
insert into storage.buckets (id, name, public, file_size_limit)
values ('quadros-anexos', 'quadros-anexos', false, 26214400)
on conflict (id) do nothing;
drop policy if exists quadros_anexos_ver on storage.objects;
create policy quadros_anexos_ver on storage.objects for select to authenticated
  using (case when bucket_id = 'quadros-anexos' and split_part(name, '/', 1) ~ '^[0-9]+$' then public.pode_quadro(split_part(name, '/', 1)::bigint) else false end);
drop policy if exists quadros_anexos_enviar on storage.objects;
create policy quadros_anexos_enviar on storage.objects for insert to authenticated
  with check (case when bucket_id = 'quadros-anexos' and split_part(name, '/', 1) ~ '^[0-9]+$' then public.pode_quadro(split_part(name, '/', 1)::bigint) else false end);
drop policy if exists quadros_anexos_apagar on storage.objects;
create policy quadros_anexos_apagar on storage.objects for delete to authenticated
  using (case when bucket_id = 'quadros-anexos' and split_part(name, '/', 1) ~ '^[0-9]+$' then public.pode_quadro(split_part(name, '/', 1)::bigint) else false end);

-- Visitantes sem login não precisam consultar os sistemas liberados
revoke execute on function public.tem_modulo(text) from public, anon;
grant execute on function public.tem_modulo(text) to authenticated;
