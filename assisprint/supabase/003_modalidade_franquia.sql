-- AssisPrint 003: contrato com franquia ou sem franquia (cobrado por página)
-- franquia: o cliente paga a franquia inteira (páginas da franquia x preço da franquia) e o que passar pelo preço excedente.
-- pagina:   sem franquia; cada página é cobrada pelo preço por página (guardado em valor_excedente_pb/cor).

alter table clientes
  add column if not exists modalidade text not null default 'franquia' check (modalidade in ('franquia','pagina')),
  add column if not exists valor_franquia_pb numeric(12,6) not null default 0 check (valor_franquia_pb >= 0),
  add column if not exists valor_franquia_cor numeric(12,6) not null default 0 check (valor_franquia_cor >= 0);

comment on column clientes.modalidade is 'franquia = paga a franquia inteira (páginas x preço) + excedente; pagina = sem franquia, cobra cada página pelo preço';
comment on column clientes.valor_franquia_pb is 'Preço por página dentro da franquia P&B (valor da franquia = franquia_pb x este preço)';
comment on column clientes.valor_franquia_cor is 'Preço por página dentro da franquia colorida';

-- clientes usa permissão por coluna (o token do agente não é lido pelo site): libera a leitura das colunas novas
grant select (modalidade, valor_franquia_pb, valor_franquia_cor) on clientes to authenticated;
