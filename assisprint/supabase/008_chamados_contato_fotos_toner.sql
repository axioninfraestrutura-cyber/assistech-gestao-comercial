-- Chamados: contato (nome, telefone, WhatsApp), fotos, pedido de toner por cor, quem está atendendo e quem finalizou
alter table chamados
  add column if not exists contato_nome text,
  add column if not exists contato_telefone text,
  add column if not exists contato_whatsapp text,
  add column if not exists fotos text[] not null default '{}',
  add column if not exists toner jsonb,               -- {"preto":2,"ciano":1,...} nos pedidos de toner
  add column if not exists atendente_id uuid,
  add column if not exists atendente_nome text,
  add column if not exists atendimento_em timestamptz,
  add column if not exists concluido_por text;

drop policy if exists ch_cliente_abrir on chamados;
create policy ch_cliente_abrir on chamados for insert to authenticated with check (
  cliente_id = meu_cliente() and status = 'Aberto' and aberto_por = auth.uid() and resposta is null
  and atendente_id is null and atendente_nome is null and concluido_por is null
  and (equipamento_id is null or ver_equip(equipamento_id)));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chamados', 'chamados', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "chamados fotos ver" on storage.objects for select to authenticated
  using (bucket_id = 'chamados' and (eh_equipe() or (storage.foldername(name))[1] = meu_cliente()::text));
create policy "chamados fotos enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'chamados' and (eh_equipe() or (storage.foldername(name))[1] = meu_cliente()::text));
create policy "chamados fotos apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'chamados' and eh_equipe());
