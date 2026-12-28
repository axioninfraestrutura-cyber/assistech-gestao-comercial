-- AssisPrint 053: o ponto no mapa (lat, lng) das empresas pode ser lido como o das filiais (046 liberou só o das filiais).
-- Usado no mapa de Atendimento por região (Relatórios e Fechamentos). Cada login continua vendo só as empresas que já via (RLS).
grant select (lat, lng) on public.clientes to authenticated;
