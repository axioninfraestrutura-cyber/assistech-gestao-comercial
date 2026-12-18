-- AssisPrint 005: número do ativo (patrimônio) da impressora, único entre todas as impressoras
alter table equipamentos add column if not exists numero_ativo text;
comment on column equipamentos.numero_ativo is 'Número do ativo (patrimônio) da Assistech que identifica a impressora';
create unique index if not exists equipamentos_numero_ativo_uk on equipamentos (upper(trim(numero_ativo))) where numero_ativo is not null and trim(numero_ativo) <> '';
