-- Assistech • Gestão Comercial — esquema do banco (Supabase / Postgres)

-- ============ PERFIS DE USUÁRIO ============
create table if not exists public.perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null default '',
  email text not null default '',
  papel text not null default 'vendedor' check (papel in ('admin','vendedor')),
  aprovado boolean not null default false,
  created_at timestamptz not null default now()
);

-- O primeiro usuário cadastrado vira administrador aprovado; os demais aguardam aprovação.
create or replace function public.novo_usuario()
returns trigger language plpgsql security definer set search_path = public as $$
declare primeiro boolean;
begin
  select not exists (select 1 from public.perfis) into primeiro;
  insert into public.perfis (id, nome, email, papel, aprovado)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1)),
          new.email,
          case when primeiro then 'admin' else 'vendedor' end,
          primeiro);
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.novo_usuario();

create or replace function public.usuario_aprovado()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and aprovado);
$$;

create or replace function public.usuario_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid() and aprovado and papel = 'admin');
$$;

-- ============ LEADS ============
create table if not exists public.leads (
  id bigint generated always as identity primary key,
  empresa text not null,
  nome_fantasia text,
  cnpj text,
  cnae text,
  segmento text,
  categoria text,                -- Saúde, Indústria (PIM), Varejo/Empresas, CRM
  base_origem text,              -- planilha de origem
  prioridade text check (prioridade in ('A','B','C')),
  etapa text not null default 'Prospecção' check (etapa in
    ('Prospecção','Novo Lead','Contato','Qualificado','Reunião','Proposta','Negociação','Fechado','Perdido')),
  situacao text,
  contato_nome text,
  contato_cargo text,
  telefone text,
  whatsapp text,
  email text,
  site text,
  bairro text,
  endereco text,
  cidade text default 'Manaus/AM',
  oportunidade text,             -- produtos/serviços de interesse
  valor_estimado numeric(14,2),
  responsavel_id uuid references public.perfis(id) on delete set null,
  responsavel_nome text,
  proxima_acao text,
  data_proxima_acao timestamptz,
  data_primeiro_contato date,
  data_ultimo_contato timestamptz,
  data_reuniao timestamptz,
  motivo_perda text,
  observacoes text,
  created_by uuid references public.perfis(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists leads_etapa_idx on public.leads (etapa);
create index if not exists leads_categoria_idx on public.leads (categoria);
create index if not exists leads_resp_idx on public.leads (responsavel_id);
create index if not exists leads_prox_idx on public.leads (data_proxima_acao);
create index if not exists leads_empresa_idx on public.leads (lower(empresa));

-- ============ CONTATOS ADICIONAIS ============
create table if not exists public.contatos (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.leads(id) on delete cascade,
  nome text not null,
  cargo text,
  telefone text,
  whatsapp text,
  email text,
  principal boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists contatos_lead_idx on public.contatos (lead_id);

-- ============ AGENDA / ATIVIDADES ============
create table if not exists public.atividades (
  id bigint generated always as identity primary key,
  lead_id bigint references public.leads(id) on delete cascade,
  tipo text not null default 'Ligação' check (tipo in
    ('Ligação','WhatsApp','E-mail','Reunião','Visita','Proposta','Follow-up','Tarefa')),
  titulo text not null,
  descricao text,
  data_hora timestamptz not null,
  duracao_min int default 30,
  status text not null default 'Agendada' check (status in ('Agendada','Concluída','Cancelada')),
  resultado text,
  responsavel_id uuid references public.perfis(id) on delete set null default auth.uid(),
  created_by uuid references public.perfis(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists atividades_data_idx on public.atividades (data_hora);
create index if not exists atividades_lead_idx on public.atividades (lead_id);

-- ============ HISTÓRICO / OBSERVAÇÕES ============
create table if not exists public.historico (
  id bigint generated always as identity primary key,
  lead_id bigint not null references public.leads(id) on delete cascade,
  tipo text not null default 'Nota',   -- Nota, Etapa, Situação, Atividade, Importação, Ligação...
  descricao text not null,
  autor_id uuid references public.perfis(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists historico_lead_idx on public.historico (lead_id, created_at desc);

-- ============ PORTAIS DE FORNECEDOR / PLATAFORMAS ============
create table if not exists public.portais_fornecedor (
  id bigint generated always as identity primary key,
  empresa text not null,
  segmento text,
  link text,
  forma_acesso text,
  validacao text,
  status_comercial text default 'Não iniciado',
  responsavel_nome text,
  data_cadastro date,
  observacoes text,
  created_at timestamptz not null default now()
);

create table if not exists public.plataformas_compras (
  id bigint generated always as identity primary key,
  nome text not null,
  site text,
  prioridade text,
  tipo text default 'Plataforma de compras',
  status text default 'Não cadastrado',
  observacoes text
);

-- ============ GATILHOS ============
create or replace function public.leads_antes_update()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists leads_updated on public.leads;
create trigger leads_updated before update on public.leads
  for each row execute function public.leads_antes_update();

create or replace function public.leads_log_mudancas()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.etapa is distinct from old.etapa then
    insert into public.historico (lead_id, tipo, descricao, autor_id)
    values (new.id, 'Etapa', 'Etapa alterada: ' || coalesce(old.etapa,'—') || ' → ' || new.etapa, auth.uid());
  end if;
  if new.situacao is distinct from old.situacao then
    insert into public.historico (lead_id, tipo, descricao, autor_id)
    values (new.id, 'Situação', 'Situação: ' || coalesce(old.situacao,'—') || ' → ' || coalesce(new.situacao,'—'), auth.uid());
  end if;
  if new.responsavel_id is distinct from old.responsavel_id then
    insert into public.historico (lead_id, tipo, descricao, autor_id)
    values (new.id, 'Responsável', 'Responsável alterado para ' ||
      coalesce((select nome from public.perfis where id = new.responsavel_id), '—'), auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists leads_log on public.leads;
create trigger leads_log after update on public.leads
  for each row execute function public.leads_log_mudancas();

-- ============ SEGURANÇA (RLS) ============
alter table public.perfis enable row level security;
alter table public.leads enable row level security;
alter table public.contatos enable row level security;
alter table public.atividades enable row level security;
alter table public.historico enable row level security;
alter table public.portais_fornecedor enable row level security;
alter table public.plataformas_compras enable row level security;

drop policy if exists perfis_select on public.perfis;
create policy perfis_select on public.perfis for select to authenticated
  using (id = auth.uid() or public.usuario_aprovado());
drop policy if exists perfis_update_admin on public.perfis;
create policy perfis_update_admin on public.perfis for update to authenticated
  using (public.usuario_admin()) with check (public.usuario_admin());
drop policy if exists perfis_update_self on public.perfis;
create policy perfis_update_self on public.perfis for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and papel = (select p.papel from public.perfis p where p.id = auth.uid()) and aprovado = (select p.aprovado from public.perfis p where p.id = auth.uid()));
drop policy if exists perfis_delete_admin on public.perfis;
create policy perfis_delete_admin on public.perfis for delete to authenticated
  using (public.usuario_admin() and id <> auth.uid());

do $$
declare t text;
begin
  foreach t in array array['leads','contatos','atividades','historico','portais_fornecedor','plataformas_compras'] loop
    execute format('drop policy if exists %1$s_all on public.%1$s', t);
    execute format('create policy %1$s_all on public.%1$s for all to authenticated using (public.usuario_aprovado()) with check (public.usuario_aprovado())', t);
  end loop;
end $$;

-- ============ VISÕES PARA O DASHBOARD ============
create or replace view public.v_funil with (security_invoker = true) as
  select etapa, count(*)::int as quantidade, coalesce(sum(valor_estimado),0) as valor
  from public.leads group by etapa;

create or replace view public.v_categorias with (security_invoker = true) as
  select coalesce(categoria,'Outros') as categoria, etapa, count(*)::int as quantidade
  from public.leads group by 1,2;

create or replace view public.v_responsaveis with (security_invoker = true) as
  select coalesce(p.nome, l.responsavel_nome, 'Sem responsável') as responsavel,
         count(*)::int as total,
         count(*) filter (where l.etapa not in ('Prospecção','Fechado','Perdido'))::int as em_andamento,
         count(*) filter (where l.etapa = 'Fechado')::int as fechados,
         count(*) filter (where l.data_proxima_acao < now() and l.etapa not in ('Fechado','Perdido'))::int as vencidos
  from public.leads l left join public.perfis p on p.id = l.responsavel_id
  group by 1;
