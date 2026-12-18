-- AssisPrint 012: Parque de TI do cliente ("Meus equipamentos"): computadores, notebooks, monitores e outros,
-- em locação ou do próprio cliente, por setor. O agente instalado em cada computador envia o inventário
-- (função "inventario"); a equipe também pode cadastrar à mão.

create table if not exists ativos (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  tipo text not null default 'desktop' check (tipo in ('desktop', 'notebook', 'all_in_one', 'monitor', 'servidor', 'tablet', 'outro')),
  origem text not null default 'manual' check (origem in ('agente', 'manual')),
  maquina_id text,                       -- identificador do Windows (MachineGuid) ou do monitor (fabricante+modelo+série)
  pai_id bigint references ativos(id) on delete set null,   -- monitor -> computador onde está ligado
  marca text, modelo text, serie text, patrimonio text, hostname text,
  setor text, responsavel text,
  situacao text not null default 'em_uso' check (situacao in ('em_uso', 'reserva', 'manutencao', 'devolvido')),
  vinculo text not null default 'locacao' check (vinculo in ('locacao', 'cliente')),
  valor_locacao numeric(10,2), locacao_inicio date, locacao_fim date, garantia_fim date,
  observacoes text,
  -- resumo para lista e filtros (o detalhe completo fica em specs)
  so text, cpu text, ram_gb numeric(6,1), disco_gb numeric(8,1),
  ip_local text, ip_publico text, mac text,
  usuario_logado text, sessao_estado text, ocioso_seg integer, ultima_atividade timestamptz, ligado_desde timestamptz,
  ultimo_contato timestamptz, inventario_em timestamptz, agente_versao text,
  specs jsonb not null default '{}'::jsonb,
  navegador jsonb, localizacao jsonb,
  ativo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ativos_maquina_uk on ativos (cliente_id, maquina_id) where maquina_id is not null;
create index if not exists ativos_cliente_idx on ativos (cliente_id, setor);
create index if not exists ativos_pai_idx on ativos (pai_id);

-- uso por dia: minutos ligado e minutos com alguém usando (somados a cada coleta do agente)
create table if not exists ativo_uso (
  ativo_id bigint not null references ativos(id) on delete cascade,
  dia date not null,
  ligado_min integer not null default 0,
  uso_min integer not null default 0,
  primeiro timestamptz, ultimo timestamptz,
  primary key (ativo_id, dia)
);

-- o que mudou: usuário, rede/local, hardware, monitor ligado/desligado, edições
create table if not exists ativo_historico (
  id bigint generated always as identity primary key,
  ativo_id bigint not null references ativos(id) on delete cascade,
  tipo text not null,
  texto text not null,
  em timestamptz not null default now()
);
create index if not exists ativo_historico_idx on ativo_historico (ativo_id, em desc);

alter table ativos enable row level security;
alter table ativo_uso enable row level security;
alter table ativo_historico enable row level security;
drop policy if exists at_equipe on ativos;           drop policy if exists at_cliente on ativos;
drop policy if exists au_equipe on ativo_uso;        drop policy if exists au_cliente on ativo_uso;
drop policy if exists ah_equipe on ativo_historico;  drop policy if exists ah_cliente on ativo_historico;
create policy at_equipe on ativos for all to authenticated using (eh_equipe()) with check (eh_equipe());
create policy at_cliente on ativos for select to authenticated using (cliente_id = meu_cliente());
create policy au_equipe on ativo_uso for all to authenticated using (eh_equipe()) with check (eh_equipe());
create policy au_cliente on ativo_uso for select to authenticated using (exists (select 1 from ativos a where a.id = ativo_id and a.cliente_id = meu_cliente()));
create policy ah_equipe on ativo_historico for all to authenticated using (eh_equipe()) with check (eh_equipe());
create policy ah_cliente on ativo_historico for select to authenticated using (exists (select 1 from ativos a where a.id = ativo_id and a.cliente_id = meu_cliente()));

-- soma o uso do dia (chamada só pela função do agente, com a chave de serviço)
create or replace function ativo_somar_uso(p_ativo bigint, p_dia date, p_ligado int, p_uso int, p_em timestamptz) returns void
language sql security definer set search_path = public as $$
  insert into ativo_uso (ativo_id, dia, ligado_min, uso_min, primeiro, ultimo) values (p_ativo, p_dia, p_ligado, p_uso, p_em, p_em)
  on conflict (ativo_id, dia) do update set ligado_min = least(1440, ativo_uso.ligado_min + excluded.ligado_min),
    uso_min = least(1440, ativo_uso.uso_min + excluded.uso_min), ultimo = excluded.ultimo;
$$;
revoke all on function ativo_somar_uso(bigint, date, int, int, timestamptz) from public, anon, authenticated;

-- edição pela equipe fica no histórico
create or replace function ativo_editado() returns trigger language plpgsql security definer set search_path = public as $$
declare mud text[] := '{}';
begin
  new.updated_at := now();
  if auth.uid() is null then return new; end if;   -- mudanças do agente são registradas pela função
  if new.setor is distinct from old.setor then mud := mud || ('setor: ' || coalesce(old.setor, '—') || ' → ' || coalesce(new.setor, '—')); end if;
  if new.responsavel is distinct from old.responsavel then mud := mud || ('responsável: ' || coalesce(new.responsavel, '—')); end if;
  if new.situacao is distinct from old.situacao then mud := mud || ('situação: ' || new.situacao); end if;
  if new.patrimonio is distinct from old.patrimonio then mud := mud || ('patrimônio: ' || coalesce(new.patrimonio, '—')); end if;
  if new.vinculo is distinct from old.vinculo then mud := mud || ('vínculo: ' || new.vinculo); end if;
  if cardinality(mud) > 0 then
    insert into ativo_historico (ativo_id, tipo, texto) values (new.id, 'edicao', 'Editado por ' || coalesce((select nome from usuarios where user_id = auth.uid()), 'equipe') || ': ' || array_to_string(mud, '; '));
  end if;
  return new;
end $$;
drop trigger if exists ativo_editado on ativos;
create trigger ativo_editado before update on ativos for each row execute function ativo_editado();

-- aviso ao cliente: computador em locação sem comunicação é tratado na tela (não gera notificação para não incomodar)

-- ---------------------------------------------------------------------------------------------------------------
-- Chave de instalação do agente: uma por cliente, vista só por administradores. É pedida pelo instalador (.exe)
-- para instalar e também para desinstalar. O token interno do agente nunca aparece para ninguém.
alter table ativos add column if not exists estado jsonb;   -- uso agora: CPU, memória, disco, bateria, rede, programas abertos

create table if not exists agente_chaves (
  cliente_id bigint primary key references clientes(id) on delete cascade,
  chave text not null unique,
  criada_em timestamptz not null default now(),
  criada_por uuid
);
alter table agente_chaves enable row level security;      -- sem políticas: só pelas funções abaixo

create table if not exists agente_eventos (
  id bigint generated always as identity primary key,
  cliente_id bigint references clientes(id) on delete cascade,
  acao text not null check (acao in ('instalado', 'removido', 'recusado', 'chave_nova')),
  maquina text, maquina_id text, ip text, detalhe text,
  em timestamptz not null default now()
);
create index if not exists agente_eventos_idx on agente_eventos (cliente_id, em desc);
alter table agente_eventos enable row level security;
drop policy if exists ae_equipe on agente_eventos;
create policy ae_equipe on agente_eventos for select to authenticated using (eh_equipe());

create or replace function public.gerar_chave_agente() returns text language plpgsql volatile set search_path = public, extensions as $$
declare a constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; b bytea := gen_random_bytes(12); s text := '';
begin
  for i in 0..11 loop s := s || substr(a, (get_byte(b, i) % 31) + 1, 1); end loop;
  return 'AP-' || substr(s, 1, 4) || '-' || substr(s, 5, 4) || '-' || substr(s, 9, 4);
end $$;
revoke all on function public.gerar_chave_agente() from public, anon, authenticated;

-- mostra (e cria na primeira vez) a chave do cliente: só administrador
create or replace function public.chave_agente(c bigint) returns text language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not eh_admin() then raise exception 'Somente administradores veem a chave de instalação.'; end if;
  select chave into k from agente_chaves where cliente_id = c;
  if k is null then
    insert into agente_chaves (cliente_id, chave, criada_por) values (c, gerar_chave_agente(), auth.uid()) returning chave into k;
  end if;
  return k;
end $$;

-- troca a chave (a antiga deixa de instalar e de desinstalar; os agentes instalados continuam enviando)
create or replace function public.nova_chave_agente(c bigint) returns text language plpgsql security definer set search_path = public as $$
declare k text := gerar_chave_agente();
begin
  if not eh_admin() then raise exception 'Somente administradores trocam a chave de instalação.'; end if;
  insert into agente_chaves (cliente_id, chave, criada_por) values (c, k, auth.uid())
    on conflict (cliente_id) do update set chave = excluded.chave, criada_em = now(), criada_por = excluded.criada_por;
  insert into agente_eventos (cliente_id, acao, detalhe) values (c, 'chave_nova', 'Chave trocada por ' || coalesce((select nome from usuarios where user_id = auth.uid()), 'administrador'));
  return k;
end $$;
revoke all on function public.chave_agente(bigint), public.nova_chave_agente(bigint) from public, anon;
grant execute on function public.chave_agente(bigint), public.nova_chave_agente(bigint) to authenticated;
