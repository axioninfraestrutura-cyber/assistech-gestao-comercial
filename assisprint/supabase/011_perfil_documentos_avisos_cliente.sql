-- AssisPrint 011: menu do usuário (Meus dados, Configurações, Meus documentos) e avisos para o cliente.

-- 1) Perfil: foto, cargo e preferências (configurações) de cada usuário
alter table usuarios add column if not exists foto_url text;
alter table usuarios add column if not exists cargo text;
alter table usuarios add column if not exists prefs jsonb not null default '{}'::jsonb;

-- o próprio usuário altera só os campos pessoais (não muda papel, empresa nem acesso)
create or replace function atualizar_meu_perfil(p jsonb) returns usuarios language plpgsql security definer set search_path = public as $$
declare r usuarios;
begin
  if auth.uid() is null then raise exception 'Entre no sistema'; end if;
  if p ? 'nome' and coalesce(trim(p->>'nome'), '') = '' then raise exception 'Informe o seu nome'; end if;
  update usuarios set
    nome     = case when p ? 'nome' then trim(p->>'nome') else nome end,
    telefone = case when p ? 'telefone' then nullif(trim(p->>'telefone'), '') else telefone end,
    cargo    = case when p ? 'cargo' then nullif(trim(p->>'cargo'), '') else cargo end,
    foto_url = case when p ? 'foto_url' then nullif(p->>'foto_url', '') else foto_url end,
    prefs    = case when p ? 'prefs' and jsonb_typeof(p->'prefs') = 'object' then prefs || (p->'prefs') else prefs end
  where user_id = auth.uid() returning * into r;
  return r;
end $$;
revoke all on function atualizar_meu_perfil(jsonb) from public, anon;
grant execute on function atualizar_meu_perfil(jsonb) to authenticated;

-- fotos de perfil: pasta com o id do usuário; cada um só mexe na própria
insert into storage.buckets (id, name, public) values ('avatares', 'avatares', true) on conflict (id) do nothing;
drop policy if exists "avatares enviar" on storage.objects;
drop policy if exists "avatares trocar" on storage.objects;
drop policy if exists "avatares apagar" on storage.objects;
create policy "avatares enviar" on storage.objects for insert to authenticated with check (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatares trocar" on storage.objects for update to authenticated using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatares apagar" on storage.objects for delete to authenticated using (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);

-- 2) Documentos do cliente (contratos, aditivos, propostas…): a Assistech anexa, o cliente vê e baixa
create table if not exists documentos (
  id bigint generated always as identity primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  tipo text not null default 'Contrato' check (tipo in ('Contrato', 'Aditivo', 'Proposta', 'Nota fiscal', 'Boleto', 'Relatório', 'Outro')),
  titulo text not null,
  descricao text,
  arquivo text not null,          -- caminho no storage: <cliente_id>/<arquivo>
  nome_arquivo text,
  tamanho bigint,
  vigencia_inicio date,
  vigencia_fim date,
  criado_por uuid default auth.uid(),
  criado_por_nome text,
  created_at timestamptz not null default now()
);
create index if not exists documentos_cliente_idx on documentos (cliente_id, created_at desc);
alter table documentos enable row level security;
drop policy if exists doc_equipe on documentos;
drop policy if exists doc_cliente on documentos;
create policy doc_equipe on documentos for all to authenticated using (eh_equipe()) with check (eh_equipe());
create policy doc_cliente on documentos for select to authenticated using (cliente_id = meu_cliente());

insert into storage.buckets (id, name, public) values ('documentos', 'documentos', false) on conflict (id) do nothing;
drop policy if exists "documentos ver" on storage.objects;
drop policy if exists "documentos enviar" on storage.objects;
drop policy if exists "documentos apagar" on storage.objects;
create policy "documentos ver" on storage.objects for select to authenticated using (bucket_id = 'documentos' and (eh_equipe() or (storage.foldername(name))[1] = meu_cliente()::text));
create policy "documentos enviar" on storage.objects for insert to authenticated with check (bucket_id = 'documentos' and eh_equipe());
create policy "documentos apagar" on storage.objects for delete to authenticated using (bucket_id = 'documentos' and eh_equipe());

-- 3) Avisos para o cliente (sino). link = tela que abre ao clicar.
alter table notificacoes add column if not exists link text;
alter table notificacoes alter column chamado_id drop not null;

-- usuários ativos de um cliente que querem um tipo de aviso (preferência ligada por padrão)
create or replace function usuarios_do_cliente(p_cliente bigint, p_pref text) returns setof uuid language sql stable security definer set search_path = public as $$
  select user_id from usuarios where ativo and papel = 'cliente' and cliente_id = p_cliente and coalesce((prefs->>p_pref)::boolean, true);
$$;
revoke all on function usuarios_do_cliente(bigint, text) from public, anon, authenticated;

-- chamados: além da equipe (regras da 010), o cliente é avisado do que a Assistech faz no chamado dele
create or replace function chamado_notificar_cliente() returns trigger language plpgsql security definer set search_path = public as $$
declare ch chamados; num text; titulo text; resumo text;
begin
  if new.tipo = 'abertura' or coalesce(new.autor_papel, '') = 'cliente' then return new; end if;
  select * into ch from chamados where id = new.chamado_id;
  if not found then return new; end if;
  num := 'Nº ' || lpad(ch.id::text, 4, '0');
  resumo := left(coalesce(nullif(new.texto, ''), case when cardinality(new.fotos) > 0 then 'A Assistech adicionou uma foto' else '' end), 160);
  titulo := case
    when new.tipo = 'status' and ch.status = 'Concluído' then 'Chamado ' || num || ' finalizado'
    when new.tipo = 'status' then 'Chamado ' || num || ': ' || lower(ch.status)
    when new.tipo = 'atendente' then 'Chamado ' || num || ' em atendimento'
    else 'Nova resposta no chamado ' || num end;
  insert into notificacoes (user_id, chamado_id, tipo, titulo, texto, link)
  select u, ch.id, 'chamado', titulo, nullif(resumo, ''), '#/chamado?id=' || ch.id
  from usuarios_do_cliente(ch.cliente_id, 'av_chamados') u where u is distinct from new.autor_id;
  return new;
end $$;
drop trigger if exists chamado_notificar_cliente on chamado_eventos;
create trigger chamado_notificar_cliente after insert on chamado_eventos for each row execute function chamado_notificar_cliente();

-- impressoras: toner baixo, erro ou sem comunicação (os alertas já não se repetem enquanto estão abertos)
create or replace function alerta_notificar_cliente() returns trigger language plpgsql security definer set search_path = public as $$
declare e equipamentos; nome text;
begin
  select * into e from equipamentos where id = new.equipamento_id;
  if not found or not e.ativo then return new; end if;
  nome := coalesce(nullif(e.apelido, ''), e.modelo, 'Impressora') || coalesce(' · ' || nullif(e.setor, ''), '');
  insert into notificacoes (user_id, tipo, titulo, texto, link)
  select u, case new.tipo when 'toner_baixo' then 'toner' else 'impressora' end,
         case new.tipo when 'toner_baixo' then 'Toner baixo: ' when 'offline' then 'Impressora desligada: ' else 'Impressora com erro: ' end || nome,
         new.mensagem, '#/equip?id=' || e.id
  from usuarios_do_cliente(e.cliente_id, case new.tipo when 'toner_baixo' then 'av_toner' else 'av_erros' end) u;
  return new;
end $$;
drop trigger if exists alerta_notificar_cliente on alertas;
create trigger alerta_notificar_cliente after insert on alertas for each row execute function alerta_notificar_cliente();

-- documento novo
create or replace function documento_notificar_cliente() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into notificacoes (user_id, tipo, titulo, texto, link)
  select u, 'documento', 'Novo documento: ' || new.titulo, new.tipo || coalesce(' · ' || new.descricao, ''), '#/documentos'
  from usuarios_do_cliente(new.cliente_id, 'av_documentos') u;
  return new;
end $$;
drop trigger if exists documento_notificar_cliente on documentos;
create trigger documento_notificar_cliente after insert on documentos for each row execute function documento_notificar_cliente();
