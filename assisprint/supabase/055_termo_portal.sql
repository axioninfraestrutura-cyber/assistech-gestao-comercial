-- AssisPrint — termo de uso do portal do cliente.
-- Guarda, por pessoa, qual versão do termo ela aceitou e quando (data e hora do servidor).
-- O portal pede o aceite no primeiro acesso e de novo sempre que a versão do termo mudar.
alter table public.usuarios add column if not exists termo_versao text;
alter table public.usuarios add column if not exists termo_aceito_em timestamptz;

create or replace function public.aceitar_termo(p_versao text)
returns public.usuarios
language plpgsql
security definer
set search_path to 'public'
as $$
declare r usuarios;
begin
  if auth.uid() is null then raise exception 'Entre no sistema'; end if;
  if coalesce(trim(p_versao), '') = '' then raise exception 'Versão do termo não informada'; end if;
  update usuarios set termo_versao = trim(p_versao), termo_aceito_em = now()
   where user_id = auth.uid() returning * into r;
  if r.user_id is null then raise exception 'Acesso não encontrado'; end if;
  return r;
end $$;

revoke all on function public.aceitar_termo(text) from public, anon;
grant execute on function public.aceitar_termo(text) to authenticated;
