-- Mantém perfis.email igual ao e-mail de login quando o usuário troca o e-mail
create or replace function public.sincronizar_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    update public.perfis set email = new.email where id = new.id;
  end if;
  return new;
end $$;
revoke execute on function public.sincronizar_email() from public, anon, authenticated;
drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email after update of email on auth.users
  for each row execute function public.sincronizar_email();
