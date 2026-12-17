-- AssisPrint 002: valores por impressora e preço por página com mais casas decimais
-- Cada impressora pode ter um valor mensal (locação) e um preço por página próprio.
-- Sem preço próprio, as páginas dela entram na franquia/excedente do contrato do cliente.

alter table clientes
  alter column valor_excedente_pb type numeric(12,6),
  alter column valor_excedente_cor type numeric(12,6);

alter table equipamentos
  add column if not exists valor_mensal numeric(12,2) not null default 0 check (valor_mensal >= 0),
  add column if not exists valor_pagina_pb numeric(12,6) check (valor_pagina_pb >= 0),
  add column if not exists valor_pagina_cor numeric(12,6) check (valor_pagina_cor >= 0);

comment on column equipamentos.valor_mensal is 'Valor mensal (locação) desta impressora, somado ao valor do contrato';
comment on column equipamentos.valor_pagina_pb is 'Preço por página P&B desta impressora; vazio = usa franquia/excedente do contrato';
comment on column equipamentos.valor_pagina_cor is 'Preço por página colorida desta impressora; vazio = usa franquia/excedente do contrato';
