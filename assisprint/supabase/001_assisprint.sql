-- AssisPrint — banco próprio (projeto Supabase "assisprint", separado do sistema dos funcionários)
-- Gestão de impressoras em contrato de outsourcing, no estilo PrintWayy:
-- clientes → equipamentos → leituras de contador (agente coletor SNMP) → páginas por mês → faturamento.
-- Quem entra: equipe da Assistech (admin / técnico) vê tudo; cliente vê só as impressoras dele.

-- ---------- Usuários do AssisPrint ----------
create table if not exists public.usuarios (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text not null,
  email text not null,
  papel text not null check (papel in ('admin', 'tecnico', 'cliente')),
  cliente_id bigint,
  ativo boolean not null default true,
  telefone text,
  created_at timestamptz not null default now()
);

-- ---------- Clientes do outsourcing ----------
create table if not exists public.clientes (
  id bigserial primary key,
  nome text not null,
  cnpj text,
  contato text, email text, telefone text, endereco text,
  franquia_pb integer not null default 0,
  franquia_cor integer not null default 0,
  valor_mensal numeric(12,2) not null default 0,
  valor_excedente_pb numeric(10,4) not null default 0,
  valor_excedente_cor numeric(10,4) not null default 0,
  dia_fechamento smallint not null default 1 check (dia_fechamento between 1 and 28),
  observacoes text,
  ativo boolean not null default true,
  token_agente uuid not null default gen_random_uuid() unique,  -- chave do agente coletor deste cliente
  agente_visto_em timestamptz,
  agente_versao text,
  agente_maquina text,
  created_at timestamptz not null default now()
);
alter table public.usuarios drop constraint if exists usuarios_cliente_fk;
alter table public.usuarios add constraint usuarios_cliente_fk foreign key (cliente_id) references public.clientes(id) on delete cascade;
alter table public.usuarios drop constraint if exists usuarios_cliente_ck;
alter table public.usuarios add constraint usuarios_cliente_ck check (papel <> 'cliente' or cliente_id is not null);

-- ---------- Equipamentos ----------
create table if not exists public.equipamentos (
  id bigserial primary key,
  cliente_id bigint not null references public.clientes(id) on delete cascade,
  apelido text,
  fabricante text, modelo text, serie text, ip text, mac text,
  setor text,
  colorida boolean not null default false,
  ativo boolean not null default true,
  status text not null default 'desconhecido',   -- ok | aviso | erro | offline | desconhecido
  status_texto text,
  contador_total bigint, contador_pb bigint, contador_cor bigint,
  ultima_leitura_em timestamptz,
  instalada_em date,
  observacoes text,
  created_at timestamptz not null default now()
);
create unique index if not exists equip_serie_uk on public.equipamentos (cliente_id, serie) where serie is not null and serie <> '';
create index if not exists equip_cliente_idx on public.equipamentos (cliente_id);

-- ---------- Leituras de contador ----------
create table if not exists public.leituras (
  id bigserial primary key,
  equipamento_id bigint not null references public.equipamentos(id) on delete cascade,
  lida_em timestamptz not null default now(),
  total bigint, pb bigint, cor bigint,
  origem text not null default 'agente',            -- agente | manual
  autor_id uuid references auth.users(id) on delete set null
);
create index if not exists leit_equip_idx on public.leituras (equipamento_id, lida_em desc);

-- ---------- Suprimentos (toner, cilindro, kit…) ----------
create table if not exists public.suprimentos (
  equipamento_id bigint not null references public.equipamentos(id) on delete cascade,
  nome text not null,
  cor text,
  nivel integer, capacidade integer, percentual integer,
  atualizado_em timestamptz not null default now(),
  primary key (equipamento_id, nome)
);

-- ---------- Alertas ----------
create table if not exists public.alertas (
  id bigserial primary key,
  equipamento_id bigint not null references public.equipamentos(id) on delete cascade,
  tipo text not null,                                -- toner_baixo | erro | offline
  mensagem text not null,
  criado_em timestamptz not null default now(),
  resolvido_em timestamptz
);
create unique index if not exists alerta_aberto_uk on public.alertas (equipamento_id, tipo, mensagem) where resolvido_em is null;

-- ---------- Chamados (pedido de toner, defeito, suporte) ----------
create table if not exists public.chamados (
  id bigserial primary key,
  cliente_id bigint not null references public.clientes(id) on delete cascade,
  equipamento_id bigint references public.equipamentos(id) on delete set null,
  tipo text not null default 'Suporte',              -- Toner | Defeito | Suporte | Outro
  descricao text not null,
  status text not null default 'Aberto',             -- Aberto | Em atendimento | Concluído
  solicitante text,
  aberto_por uuid references auth.users(id) on delete set null,
  resposta text,
  created_at timestamptz not null default now(),
  concluido_em timestamptz
);
create index if not exists cham_cliente_idx on public.chamados (cliente_id, created_at desc);

-- ---------- Funções de acesso ----------
create or replace function public.eh_equipe() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.usuarios where user_id = auth.uid() and ativo and papel in ('admin', 'tecnico'));
$$;
create or replace function public.eh_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.usuarios where user_id = auth.uid() and ativo and papel = 'admin');
$$;
create or replace function public.meu_cliente() returns bigint language sql stable security definer set search_path = public as $$
  select cliente_id from public.usuarios where user_id = auth.uid() and ativo and papel = 'cliente';
$$;
create or replace function public.ver_equip(e bigint) returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_equipe() or exists (select 1 from public.equipamentos x where x.id = e and x.cliente_id = public.meu_cliente());
$$;
revoke execute on function public.eh_equipe(), public.eh_admin(), public.meu_cliente(), public.ver_equip(bigint) from anon, public;
grant execute on function public.eh_equipe(), public.eh_admin(), public.meu_cliente(), public.ver_equip(bigint) to authenticated;

-- O primeiro login criado no projeto vira administrador do AssisPrint; os demais são cadastrados pela equipe.
create or replace function public.novo_login() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.usuarios where papel = 'admin') then
    insert into public.usuarios (user_id, nome, email, papel)
    values (new.id, coalesce(new.raw_user_meta_data->>'nome', split_part(new.email, '@', 1)), new.email, 'admin')
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.novo_login();

-- ---------- RLS ----------
alter table public.usuarios enable row level security;
alter table public.clientes enable row level security;
alter table public.equipamentos enable row level security;
alter table public.leituras enable row level security;
alter table public.suprimentos enable row level security;
alter table public.alertas enable row level security;
alter table public.chamados enable row level security;

create policy usu_ver on public.usuarios for select to authenticated using (user_id = auth.uid() or public.eh_equipe());
create policy usu_admin on public.usuarios for all to authenticated using (public.eh_admin()) with check (public.eh_admin());

create policy cli_equipe on public.clientes for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy cli_cliente on public.clientes for select to authenticated using (id = public.meu_cliente());
create policy eq_equipe on public.equipamentos for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy eq_cliente on public.equipamentos for select to authenticated using (cliente_id = public.meu_cliente());
create policy le_equipe on public.leituras for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy le_cliente on public.leituras for select to authenticated using (public.ver_equip(equipamento_id));
create policy su_equipe on public.suprimentos for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy su_cliente on public.suprimentos for select to authenticated using (public.ver_equip(equipamento_id));
create policy al_equipe on public.alertas for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy al_cliente on public.alertas for select to authenticated using (public.ver_equip(equipamento_id));
create policy ch_equipe on public.chamados for all to authenticated using (public.eh_equipe()) with check (public.eh_equipe());
create policy ch_cliente_ver on public.chamados for select to authenticated using (cliente_id = public.meu_cliente());
create policy ch_cliente_abrir on public.chamados for insert to authenticated
  with check (cliente_id = public.meu_cliente() and status = 'Aberto' and aberto_por = auth.uid() and resposta is null
              and (equipamento_id is null or public.ver_equip(equipamento_id)));

revoke all on all tables in schema public from anon;

-- O token do agente não aparece em consultas normais (nem para o cliente): só pelas funções abaixo, para a equipe.
revoke select on public.clientes from authenticated;
grant select (id, nome, cnpj, contato, email, telefone, endereco, franquia_pb, franquia_cor, valor_mensal, valor_excedente_pb,
  valor_excedente_cor, dia_fechamento, observacoes, ativo, agente_visto_em, agente_versao, agente_maquina, created_at) on public.clientes to authenticated;
create or replace function public.token_agente(c bigint) returns uuid language sql stable security definer set search_path = public as $$
  select token_agente from public.clientes where id = c and public.eh_equipe();
$$;
create or replace function public.novo_token_agente(c bigint) returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid := gen_random_uuid();
begin
  if not public.eh_equipe() then raise exception 'sem acesso'; end if;
  update public.clientes set token_agente = t where id = c;
  return t;
end $$;
revoke execute on function public.token_agente(bigint), public.novo_token_agente(bigint) from anon, public;
grant execute on function public.token_agente(bigint), public.novo_token_agente(bigint) to authenticated;

-- ---------- Páginas impressas ----------
-- Por equipamento num período: maior contador até o fim − último contador antes do início (ou o primeiro do período).
create or replace function public.consumo(c bigint, de timestamptz, ate timestamptz)
returns table (equipamento_id bigint, total bigint, pb bigint, cor bigint, leitura_inicial timestamptz, leitura_final timestamptz)
language sql stable security invoker set search_path = public as $$
  select e.id,
    greatest(coalesce(f.total, 0) - coalesce(i.total, 0), 0),
    greatest(coalesce(f.pb, 0) - coalesce(i.pb, 0), 0),
    greatest(coalesce(f.cor, 0) - coalesce(i.cor, 0), 0),
    i.lida_em, f.lida_em
  from public.equipamentos e
  left join lateral (
    select * from public.leituras l where l.equipamento_id = e.id and l.lida_em <= ate order by l.lida_em desc limit 1) f on true
  left join lateral (
    select * from (
      (select * from public.leituras l where l.equipamento_id = e.id and l.lida_em < de order by l.lida_em desc limit 1)
      union all
      (select * from public.leituras l where l.equipamento_id = e.id and l.lida_em >= de and l.lida_em <= ate order by l.lida_em limit 1)
    ) x order by x.lida_em limit 1) i on true
  where e.cliente_id = c;
$$;
-- Total de páginas por mês de um cliente (para o gráfico)
create or replace function public.consumo_mensal(c bigint, meses int default 12)
returns table (mes date, total bigint, pb bigint, cor bigint)
language sql stable security invoker set search_path = public as $$
  select m::date, sum(x.total)::bigint, sum(x.pb)::bigint, sum(x.cor)::bigint
  from generate_series(date_trunc('month', now()) - make_interval(months => greatest(meses, 1) - 1), date_trunc('month', now()), interval '1 month') m
  cross join lateral public.consumo(c, m, m + interval '1 month' - interval '1 second') x
  group by m order by m;
$$;
revoke execute on function public.consumo(bigint, timestamptz, timestamptz), public.consumo_mensal(bigint, int) from anon, public;
grant execute on function public.consumo(bigint, timestamptz, timestamptz), public.consumo_mensal(bigint, int) to authenticated;

-- Tempo real: o painel atualiza quando chega leitura ou chamado
alter publication supabase_realtime add table public.equipamentos, public.chamados;

-- A tela de login só oferece "criar o primeiro administrador" enquanto ainda não existe nenhum
create or replace function public.tem_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.usuarios where papel = 'admin');
$$;
grant execute on function public.tem_admin() to anon, authenticated;
