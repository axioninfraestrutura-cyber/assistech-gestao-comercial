-- Endereço do cliente em partes (CEP, rua, número, complemento, bairro, cidade, UF).
-- A coluna "endereco" continua com o endereço completo numa linha (usada nos relatórios).
alter table public.clientes
  add column if not exists cep text,
  add column if not exists logradouro text,
  add column if not exists numero text,
  add column if not exists complemento text,
  add column if not exists bairro text,
  add column if not exists cidade text,
  add column if not exists uf text;

grant select (cep, logradouro, numero, complemento, bairro, cidade, uf) on public.clientes to authenticated;
