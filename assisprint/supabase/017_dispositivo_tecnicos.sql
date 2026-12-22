-- AssisPrint 017: técnicos e terceirizados voltam a registrar o celular para receber avisos na barra do Android
-- (a 016 restringiu eh_equipe() aos administradores e o registro do aparelho ficou só para eles).
create or replace function public.registrar_dispositivo()
 returns text language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare t text;
begin
  if not (eh_equipe() or eh_tecnico()) then raise exception 'Somente a equipe da Assistech'; end if;
  t := encode(gen_random_bytes(32), 'hex');
  insert into dispositivos (token, user_id) values (t, auth.uid());
  return t;
end $function$;
