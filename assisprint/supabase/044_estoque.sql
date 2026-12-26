-- AssisPrint 044: estoque de suprimentos e peças (tela Toner > Estoque)
-- Cada item tem tipo, código, marca, modelo, quantidade, cor, vida útil padrão (páginas), preços e observação.
-- Compatibilidade: os modelos de impressora em que o item serve, cada um com a sua vida útil (se diferente da padrão).
-- A vida útil do toner é usada no chamado automático de manutenção (toner que rendeu bem menos que o esperado).

create table if not exists estoque_itens (
  id bigserial primary key,
  tipo text not null check (tipo in ('Toner', 'Cilindro', 'Unidade de imagem', 'Fusor', 'Peça', 'Outro')),
  codigo text,
  marca text,
  modelo text not null,
  quantidade int not null default 0 check (quantidade >= 0),
  cor text not null default 'nao_aplica' check (cor in ('nao_aplica', 'preto', 'ciano', 'magenta', 'amarelo')),
  vida_util int check (vida_util is null or vida_util between 1 and 10000000),
  preco_custo numeric(12,2) not null default 0,
  preco_venda numeric(12,2) not null default 0,
  observacao text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create table if not exists estoque_compat (
  id bigserial primary key,
  item_id bigint not null references estoque_itens(id) on delete cascade,
  modelo_impressora text not null,
  vida_util int check (vida_util is null or vida_util between 1 and 10000000)
);
create index if not exists estoque_compat_item on estoque_compat (item_id);

alter table estoque_itens enable row level security;
alter table estoque_compat enable row level security;
revoke all on estoque_itens, estoque_compat from anon;
grant select, insert, update, delete on estoque_itens, estoque_compat to authenticated;
grant usage on sequence estoque_itens_id_seq, estoque_compat_id_seq to authenticated;
drop policy if exists ei_ver on estoque_itens; drop policy if exists ei_editar on estoque_itens;
create policy ei_ver on estoque_itens for select to authenticated using (pode('estoque.ver') or pode('estoque.editar'));
create policy ei_editar on estoque_itens for all to authenticated using (pode('estoque.editar')) with check (pode('estoque.editar'));
drop policy if exists ec_ver on estoque_compat; drop policy if exists ec_editar on estoque_compat;
create policy ec_ver on estoque_compat for select to authenticated using (pode('estoque.ver') or pode('estoque.editar'));
create policy ec_editar on estoque_compat for all to authenticated using (pode('estoque.editar')) with check (pode('estoque.editar'));

create or replace function estoque_atualizado() returns trigger language plpgsql as $$
begin new.atualizado_em := now(); return new; end $$;
drop trigger if exists estoque_atualizado on estoque_itens;
create trigger estoque_atualizado before update on estoque_itens for each row execute function estoque_atualizado();

-- nome de modelo comparável: só letras e números, maiúsculo ("HP LaserJet M428f-M429f" -> "HPLASERJETM428FM429F")
create or replace function modelo_chave(t text) returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g')) $$;

-- vida útil do toner de uma cor para um modelo de impressora: a da compatibilidade em que um dos modelos cadastrados
-- (separados por / ou vírgula) tem todas as partes com número no nome da impressora ("HP M428" serve para
-- "HP LaserJet Pro M428f-M429f"; "KYOCERA FS1060 / FS1125" serve para "FS-1060DN"). Sem vida útil na compatibilidade,
-- vale a padrão do item. Entre vários, o de maior vida útil.
create or replace function vida_util_toner(p_modelo text, p_cor text) returns int
language sql stable security definer set search_path = public as $$
  select max(coalesce(c.vida_util, i.vida_util))
  from estoque_itens i join estoque_compat c on c.item_id = i.id
  where i.tipo = 'Toner' and (i.cor = p_cor or i.cor = 'nao_aplica') and length(modelo_chave(p_modelo)) >= 3
    and exists (
      select 1 from regexp_split_to_table(upper(c.modelo_impressora), '[/,;]') alt
      where exists (select 1 from regexp_split_to_table(alt, '[^A-Z0-9]+') t where t ~ '[0-9]')
        and not exists (select 1 from regexp_split_to_table(alt, '[^A-Z0-9]+') t where t ~ '[0-9]' and position(t in modelo_chave(p_modelo)) = 0)) $$;
revoke all on function vida_util_toner(text, text) from public, anon;
