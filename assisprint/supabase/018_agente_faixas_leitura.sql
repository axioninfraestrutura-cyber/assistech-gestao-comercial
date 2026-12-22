-- AssisPrint 018 — o painel lê as faixas de IP do agente (colunas criadas na 015 sem permissão de leitura).
-- O token secreto continua sem leitura; quem vê as linhas continua decidido pelas políticas (RLS) da tabela.
grant select (redes, usar_principal, faixas, config_em) on agente_tokens to authenticated;
