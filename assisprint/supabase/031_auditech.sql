-- AssisPrint 031 — Auditech: auditoria de impressões
-- O agente instalado no servidor de impressão (opção "Auditar impressões" no instalador) lê o registro de impressão do
-- Windows (PrintService/Operational, evento 307 + cópias do evento 805) e envia: quem imprimiu, de qual computador,
-- em qual impressora, nome do documento, páginas e data/hora. O conteúdo dos documentos NÃO é coletado.
-- Leitura: Assistech com "auditech.ver"; cliente (só a própria empresa) com "portal.auditech". Gravação: só o servidor.

create table if not exists impressoes (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  filial_id bigint references filiais(id) on delete set null,
  token_id bigint references agente_tokens(id) on delete set null,
  servidor text not null,                 -- computador com o agente que registrou (servidor de impressão)
  registro bigint not null,               -- nº do evento no log do Windows (evita repetir)
  trabalho integer,                       -- nº do trabalho na fila
  impresso_em timestamptz not null,
  usuario text,                           -- usuário do Windows (DOMINIO\usuario)
  computador text,                        -- computador de onde saiu a impressão
  ativo_id bigint references ativos(id) on delete set null,
  setor text,                             -- do computador (parque de TI) ou, sem ele, da impressora
  impressora text,                        -- nome da fila no servidor
  porta text,
  equipamento_id bigint references equipamentos(id) on delete set null,
  documento text,
  paginas integer,                        -- páginas do documento (uma cópia)
  copias integer not null default 1,
  folhas integer generated always as (coalesce(paginas, 0) * greatest(copias, 1)) stored,
  bytes bigint,
  recebido_em timestamptz not null default now(),
  unique (cliente_id, servidor, registro, impresso_em)
);
create index if not exists impressoes_cli_em on impressoes (cliente_id, impresso_em desc);
create index if not exists impressoes_eq_em on impressoes (equipamento_id, impresso_em desc);
create index if not exists impressoes_cli_setor on impressoes (cliente_id, setor, impresso_em desc);

alter table impressoes enable row level security;
drop policy if exists imp_equipe on impressoes;
create policy imp_equipe on impressoes for select to authenticated using (eh_equipe() and pode('auditech.ver'));
drop policy if exists imp_cliente on impressoes;
create policy imp_cliente on impressoes for select to authenticated using (cliente_id = meu_cliente() and pode('portal.auditech'));
revoke insert, update, delete on impressoes from anon, authenticated;

-- qual computador audita e quando enviou por último (aparece na aba Agente coletor)
alter table agente_tokens add column if not exists auditech_em timestamptz;
alter table ativos add column if not exists auditech_em timestamptz;

-- Gestor do cliente já vem com a permissão; na Assistech, admin vê tudo e os demais perfis recebem pela tela de Acessos
update perfis set permissoes = permissoes || '{"portal.auditech": true}'::jsonb where chave = 'cliente_admin';

-- Resumo por pessoa, setor, computador ou impressora (relatório e totais da aba Auditech). Respeita as permissões acima.
create or replace function auditech_resumo(c bigint, de timestamptz, ate timestamptz, por text)
returns table (chave text, trabalhos bigint, folhas bigint, ultimo timestamptz)
language plpgsql stable security invoker set search_path = public as $$
begin
  if por not in ('usuario', 'setor', 'computador', 'impressora') then raise exception 'Agrupamento inválido'; end if;
  return query execute format(
    'select coalesce(nullif(%1$I, %2$L), %3$L) as chave, count(*)::bigint, coalesce(sum(folhas), 0)::bigint, max(impresso_em)
       from impressoes where cliente_id = $1 and impresso_em >= $2 and impresso_em <= $3
      group by 1 order by 3 desc, 1', por, '', '(não informado)')
    using c, de, ate;
end $$;
revoke all on function auditech_resumo(bigint, timestamptz, timestamptz, text) from public, anon;
grant execute on function auditech_resumo(bigint, timestamptz, timestamptz, text) to authenticated;
