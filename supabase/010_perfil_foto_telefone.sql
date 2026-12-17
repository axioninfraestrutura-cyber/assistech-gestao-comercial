-- Meu perfil: foto e telefone de contato
alter table public.perfis
  add column if not exists telefone text,
  add column if not exists foto_url text;
grant update (telefone, foto_url) on public.perfis to authenticated;

-- Fotos de perfil: leitura pública (aparecem no topo e nos quadros); cada pessoa só envia/troca/apaga na própria pasta (<id>/...)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatares', 'avatares', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists avatares_enviar on storage.objects;
create policy avatares_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'avatares' and split_part(name, '/', 1) = auth.uid()::text);
drop policy if exists avatares_trocar on storage.objects;
create policy avatares_trocar on storage.objects for update to authenticated
  using (bucket_id = 'avatares' and split_part(name, '/', 1) = auth.uid()::text);
drop policy if exists avatares_apagar on storage.objects;
create policy avatares_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'avatares' and split_part(name, '/', 1) = auth.uid()::text);
