-- Terceirizado: nome da empresa e CPF ou CNPJ (opcionais), gravados no acesso dele.
alter table usuarios add column if not exists empresa_nome text;
alter table usuarios add column if not exists documento text;
grant select (empresa_nome, documento), insert (empresa_nome, documento), update (empresa_nome, documento) on usuarios to authenticated;
