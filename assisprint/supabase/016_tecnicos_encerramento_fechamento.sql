-- AssisPrint 016: técnicos só veem os chamados direcionados a eles, técnicos terceirizados com tabela de serviços,
-- encerramento com relatório (fotos, vídeo, contador e assinatura) e fechamento de fornecedores (dia 21).

-- ---------- Papéis ----------
alter table usuarios drop constraint if exists usuarios_papel_check;
alter table usuarios add constraint usuarios_papel_check check (papel in ('admin', 'tecnico', 'terceirizado', 'cliente'));

-- Equipe = só administradores (acesso total). Técnicos e terceirizados: só o que foi direcionado a eles.
create or replace function eh_equipe() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.usuarios where user_id = auth.uid() and ativo and papel = 'admin');
$$;
create or replace function eh_tecnico() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.usuarios where user_id = auth.uid() and ativo and papel in ('tecnico', 'terceirizado'));
$$;
-- chamado direcionado ao técnico logado
create or replace function tec_chamado(c bigint) returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_tecnico() and exists (select 1 from public.chamados x where x.id = c and x.atendente_id = auth.uid());
$$;
-- equipamento com chamado em aberto direcionado ao técnico logado
create or replace function tec_ver_equip(e bigint) returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_tecnico() and exists (select 1 from public.chamados x where x.equipamento_id = e and x.atendente_id = auth.uid() and x.status <> 'Concluído');
$$;
create or replace function tec_ver_ativo(a bigint) returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_tecnico() and exists (select 1 from public.chamados x where x.ativo_id = a and x.atendente_id = auth.uid() and x.status <> 'Concluído');
$$;

-- ---------- Serviços dos terceirizados ----------
create table if not exists tecnico_servicos (
  id bigserial primary key,
  user_id uuid not null references usuarios(user_id) on delete cascade,
  descricao text not null check (length(trim(descricao)) > 0),
  valor numeric(12,2) not null check (valor >= 0),
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);
alter table tecnico_servicos enable row level security;
create policy ts_admin on tecnico_servicos for all using (eh_admin()) with check (eh_admin());
create policy ts_proprio on tecnico_servicos for select using (user_id = auth.uid());

-- ---------- Chamado: serviço do terceirizado e encerramento ----------
alter table chamados
  add column if not exists servico_id bigint references tecnico_servicos(id) on delete set null,
  add column if not exists servico_desc text,
  add column if not exists servico_valor numeric(12,2),
  add column if not exists encerramento jsonb;
-- encerramento: { contador, contador_pb, contador_cor, serie, modelo, numero_ativo, ip, fotos[], videos[], assinatura,
--   assinante, justificativa, remoto, tecnico, em }

create table if not exists chamado_adicionais (
  id bigserial primary key,
  chamado_id bigint not null references chamados(id) on delete cascade,
  descricao text not null check (length(trim(descricao)) > 0),
  valor numeric(12,2) not null,
  criado_por uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table chamado_adicionais enable row level security;
create policy cad_admin on chamado_adicionais for all using (eh_admin()) with check (eh_admin());

create table if not exists fechamentos (
  id bigserial primary key,
  tecnico_id uuid references usuarios(user_id) on delete set null,
  tecnico_nome text not null,
  de date not null, ate date not null,
  qtd integer not null default 0,
  total numeric(12,2) not null default 0,
  itens jsonb not null default '[]',
  criado_por uuid default auth.uid(),
  criado_por_nome text,
  created_at timestamptz not null default now()
);
alter table fechamentos enable row level security;
create policy fe_admin on fechamentos for all using (eh_admin()) with check (eh_admin());

-- Técnico não muda direcionamento, serviço, valores nem a empresa; e só finaliza com o relatório completo
create or replace function chamado_guarda_tecnico() returns trigger language plpgsql security definer set search_path = public as $$
declare enc jsonb := new.encerramento;
begin
  if eh_admin() or auth.uid() is null then return new; end if;
  if eh_tecnico() then
    if new.atendente_id is distinct from old.atendente_id or new.cliente_id is distinct from old.cliente_id
       or new.equipamento_id is distinct from old.equipamento_id or new.ativo_id is distinct from old.ativo_id
       or new.servico_id is distinct from old.servico_id or new.servico_valor is distinct from old.servico_valor or new.servico_desc is distinct from old.servico_desc then
      raise exception 'Só o responsável pelos técnicos altera direcionamento, serviço e equipamento do chamado.';
    end if;
    if new.status = 'Aberto' and old.status <> 'Aberto' then raise exception 'Só o responsável reabre chamados.'; end if;
    if old.status = 'Concluído' and (new.status <> 'Concluído' or new.encerramento is distinct from old.encerramento) then
      raise exception 'Chamado finalizado não pode ser alterado pelo técnico.';
    end if;
    if new.status = 'Concluído' and old.status <> 'Concluído' then
      if enc is null or coalesce(jsonb_array_length(enc->'fotos'), 0) < 1 or coalesce(jsonb_array_length(enc->'videos'), 0) < 1 then
        raise exception 'Para finalizar: anexe ao menos uma foto e um vídeo do atendimento.';
      end if;
      if coalesce(enc->>'assinatura', '') = '' and length(trim(coalesce(enc->>'justificativa', ''))) < 5 then
        raise exception 'Para finalizar: colha a assinatura do responsável ou escreva a justificativa.';
      end if;
      if coalesce(trim(enc->>'assinante'), '') = '' then raise exception 'Para finalizar: informe o nome do responsável pelo atendimento.'; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists chamado_guarda_tecnico on chamados;
create trigger chamado_guarda_tecnico before update on chamados for each row execute function chamado_guarda_tecnico();

-- ---------- Permissões do técnico (o que foi direcionado a ele) ----------
create policy ch_tecnico_ver on chamados for select using (eh_tecnico() and atendente_id = auth.uid());
create policy ch_tecnico_atualizar on chamados for update using (eh_tecnico() and atendente_id = auth.uid()) with check (atendente_id = auth.uid());
create policy ev_tecnico_ver on chamado_eventos for select using (tec_chamado(chamado_id));
create policy ev_tecnico_anotar on chamado_eventos for insert with check (tipo = 'nota' and autor_id = auth.uid() and tec_chamado(chamado_id));
create policy eq_tecnico on equipamentos for select using (tec_ver_equip(id));
create policy su_tecnico on suprimentos for select using (tec_ver_equip(equipamento_id));
create policy le_tecnico on leituras for select using (tec_ver_equip(equipamento_id));
create policy al_tecnico on alertas for select using (tec_ver_equip(equipamento_id));
create policy at_tecnico on ativos for select using (tec_ver_ativo(id));
create policy au_tecnico on ativo_uso for select using (tec_ver_ativo(ativo_id));
create policy ah_tecnico on ativo_historico for select using (tec_ver_ativo(ativo_id));

-- Empresas dos chamados do técnico: só nome, endereço e telefone (sem contrato nem valores)
create or replace function tec_clientes() returns table (id bigint, nome text, endereco text, telefone text, contato text)
language sql stable security definer set search_path = public as $$
  select c.id, c.nome, c.endereco, c.telefone, c.contato from clientes c
  where public.eh_equipe() or exists (select 1 from chamados x where x.cliente_id = c.id and x.atendente_id = auth.uid() and public.eh_tecnico())
  order by c.nome;
$$;
revoke all on function tec_clientes() from public, anon;
grant execute on function tec_clientes() to authenticated;

-- Fotos, vídeos e assinatura: técnico envia e vê só os arquivos dos chamados dele (pasta cliente/chamado/...)
create or replace function tec_arquivo(caminho text) returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_tecnico() and exists (select 1 from public.chamados x where x.atendente_id = auth.uid()
    and (split_part(caminho, '/', 2) = x.id::text or caminho = any(x.fotos)));
$$;
create policy "chamados tecnico enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'chamados' and public.tec_arquivo(name) and split_part(name, '/', 2) ~ '^[0-9]+$');
create policy "chamados tecnico ver" on storage.objects for select to authenticated
  using (bucket_id = 'chamados' and public.tec_arquivo(name));
update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm', 'video/3gpp', 'video/x-matroska']
where id = 'chamados';

-- Notificações de chamado novo / atualizado pelo cliente: só para os administradores (eles direcionam)
create or replace function public.chamado_notificar()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare
  ch chamados; num text; emp text; resumo text;
begin
  select * into ch from chamados where id = new.chamado_id;
  if not found then return new; end if;
  num := 'Nº ' || lpad(ch.id::text, 4, '0');
  select nome into emp from clientes where id = ch.cliente_id;
  resumo := left(coalesce(new.texto, case when cardinality(new.fotos) > 0 then 'Nova foto' else '' end), 140);
  if new.tipo = 'abertura' then
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select u.user_id, ch.id, 'novo', 'Novo chamado ' || num, coalesce(emp, '') || ' · ' || ch.tipo || coalesce(' · ' || nullif(resumo, ''), '')
    from usuarios u where u.ativo and u.papel = 'admin' and u.user_id is distinct from new.autor_id;
  elsif new.tipo = 'atendente' then
    if ch.atendente_id is not null and ch.atendente_id is distinct from new.autor_id then
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
      values (ch.atendente_id, ch.id, 'transferido', 'Chamado ' || num || ' direcionado para você',
              coalesce(emp, '') || coalesce(' · ' || ch.servico_desc, '') || coalesce(' · por ' || new.autor_nome, ''));
    end if;
  elsif ch.atendente_id is not null then
    if ch.atendente_id is distinct from new.autor_id then
      insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
      values (ch.atendente_id, ch.id, 'atualizado', 'Chamado ' || num || ' atualizado',
              coalesce(new.autor_nome || ': ', '') || coalesce(nullif(resumo, ''), coalesce(emp, '')));
    end if;
  elsif new.autor_papel = 'cliente' then
    insert into notificacoes (user_id, chamado_id, tipo, titulo, texto)
    select u.user_id, ch.id, 'atualizado', 'Chamado ' || num || ' atualizado pelo cliente', coalesce(emp, '') || coalesce(': ' || nullif(resumo, ''), '')
    from usuarios u where u.ativo and u.papel = 'admin';
  end if;
  return new;
end $function$;
