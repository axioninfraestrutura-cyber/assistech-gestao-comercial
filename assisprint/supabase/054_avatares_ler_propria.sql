-- AssisPrint — foto de perfil: cada pessoa pode ler os arquivos da PRÓPRIA pasta em "avatares".
-- Sem esta regra o envio da foto falhava para todos ("new row violates row-level security policy"):
-- o servidor de arquivos lê de volta o que acabou de gravar e, para trocar uma foto (upsert), precisa ler a antiga.
-- As fotos continuam abertas pelo link público (o bucket é público); listar as pastas dos outros continua bloqueado.
drop policy if exists "avatares ver propria" on storage.objects;
create policy "avatares ver propria" on storage.objects for select to authenticated
  using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
