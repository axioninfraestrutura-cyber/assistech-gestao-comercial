-- AssisPrint 014 — segurança do agente
-- 1) Um token por computador (criado na instalação com a chave do cliente). O banco guarda só o hash do token:
--    nem quem lê o banco consegue se passar pelo computador. Bloquear um computador corta só ele.
-- 2) Versões do agente: o pacote criptografado e assinado fica aqui, entregue só a agentes com token válido
--    (função agente-pacote). Ninguém lê esta tabela pelo site: só as funções do servidor.

alter table agente_eventos drop constraint if exists agente_eventos_acao_check;
alter table agente_eventos add constraint agente_eventos_acao_check
  check (acao in ('instalado', 'removido', 'recusado', 'chave_nova', 'bloqueado', 'desbloqueado'));

create table if not exists agente_tokens (
  id bigserial primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  maquina_id text not null,
  maquina text,
  token_hash text not null unique,
  criado_em timestamptz not null default now(),
  visto_em timestamptz,
  versao text,
  bloqueado_em timestamptz,
  bloqueado_por uuid,
  unique (cliente_id, maquina_id)
);
create index if not exists agente_tokens_cliente on agente_tokens (cliente_id);
alter table agente_tokens enable row level security;
drop policy if exists at_equipe on agente_tokens;
create policy at_equipe on agente_tokens for select to authenticated using (eh_equipe());

-- bloquear / desbloquear um computador (só administradores); o hash do token nunca sai do banco
create or replace function public.bloquear_agente(t bigint, bloquear boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then raise exception 'Somente administradores'; end if;
  update agente_tokens set bloqueado_em = case when bloquear then now() else null end,
                           bloqueado_por = case when bloquear then auth.uid() else null end
   where id = t;
  insert into agente_eventos (cliente_id, acao, maquina, maquina_id, detalhe)
    select cliente_id, case when bloquear then 'bloqueado' else 'desbloqueado' end, maquina, maquina_id,
           case when bloquear then 'Computador bloqueado no painel' else 'Computador desbloqueado no painel' end
      from agente_tokens where id = t;
end $$;
revoke all on function public.bloquear_agente(bigint, boolean) from public, anon;
grant execute on function public.bloquear_agente(bigint, boolean) to authenticated;

-- a coluna token_hash não pode ser lida pelo site, nem por quem é da equipe
revoke all on agente_tokens from anon, authenticated;
grant select (id, cliente_id, maquina_id, maquina, criado_em, visto_em, versao, bloqueado_em, bloqueado_por) on agente_tokens to authenticated;

create table if not exists agente_versoes (
  versao text primary key,
  percentual int not null check (percentual between 0 and 100),
  sha256 text not null,
  dados text not null,          -- agente criptografado (AES-256), em base64
  assinatura text not null,     -- RSA-SHA256 de "AssisPrint-Agente|versao|percentual|sha256", em base64
  publicado_em timestamptz not null default now()
);
alter table agente_versoes enable row level security;   -- sem políticas: só as funções do servidor leem
revoke all on agente_versoes from anon, authenticated;
