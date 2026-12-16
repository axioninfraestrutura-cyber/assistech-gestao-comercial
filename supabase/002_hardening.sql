-- Endurecimento de segurança (recomendações do Supabase Advisor)
alter function public.leads_antes_update() set search_path = public;
revoke execute on function public.leads_log_mudancas() from public, anon, authenticated;
revoke execute on function public.novo_usuario() from public, anon, authenticated;
revoke execute on function public.leads_antes_update() from public, anon, authenticated;
revoke execute on function public.usuario_admin() from public, anon;
revoke execute on function public.usuario_aprovado() from public, anon;
grant execute on function public.usuario_admin() to authenticated;
grant execute on function public.usuario_aprovado() to authenticated;
