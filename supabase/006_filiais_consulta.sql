-- Data em que a quantidade de filiais foi buscada automaticamente na Receita (pela raiz do CNPJ)
alter table public.leads add column if not exists filiais_consultado_em timestamptz;
