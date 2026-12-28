-- 051 · Ajustes de segurança antes da produção (revisão de 27/12/2026)
--
-- 1) Funções de gatilho (trigger) não podem ser chamadas por fora, nem por quem não entrou no sistema.
--    O gatilho continua funcionando: o Postgres só confere essa permissão quando o gatilho é criado.
-- 2) Funções sem "search_path" fixo passam a usar só o esquema public (evita trocar uma função por outra de mesmo nome).
-- 3) Fotos de perfil (avatares): só imagens e no máximo 2 MB por arquivo.

-- 1) gatilhos fechados para chamada direta
revoke execute on function public.chamado_guarda_garantia()   from public, anon, authenticated;
revoke execute on function public.chamado_guarda_prioridade() from public, anon, authenticated;
revoke execute on function public.trg_avisar_cotas()          from public, anon, authenticated;
revoke execute on function public.trg_avisar_cotas_cliente()  from public, anon, authenticated;
revoke execute on function public.trg_cotas_minimo_cota()     from public, anon, authenticated;
revoke execute on function public.trg_cotas_minimo_extra()    from public, anon, authenticated;
revoke execute on function public.estoque_atualizado()        from public, anon, authenticated;
revoke execute on function public.rota_parada_unica()         from public, anon, authenticated;

-- 2) search_path fixo
alter function public.estoque_atualizado()                          set search_path = public;
alter function public.rota_parada_unica()                           set search_path = public;
alter function public.modelo_chave(text)                            set search_path = public;
alter function public.entrega_previsao(timestamp with time zone)    set search_path = public;

-- 3) fotos de perfil: só imagem, até 2 MB (o site e o app já reduzem a foto para JPEG antes de enviar)
update storage.buckets
   set file_size_limit = 2097152,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'avatares';
