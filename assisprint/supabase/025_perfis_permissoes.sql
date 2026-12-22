-- Perfis de acesso e permissões (por tela e por ação).
-- Cada acesso tem um perfil (usuarios.papel -> perfis.chave). O perfil tem um tipo:
--   equipe  = equipe interna da Assistech (site completo, conforme as permissões)
--   tecnico = técnicos da Assistech e terceirizados (veem só os chamados direcionados a eles)
--   cliente = acessos dos clientes (veem só a própria empresa)
-- O perfil "admin" pode tudo e não é editável. Cada acesso pode ter ajustes individuais
-- (usuarios.permissoes: { "chave": true|false }) que valem por cima do perfil.

create table if not exists perfis (
  chave text primary key check (chave ~ '^[a-z][a-z0-9_]{1,30}$'),
  nome text not null,
  descricao text,
  tipo text not null check (tipo in ('equipe', 'tecnico', 'cliente')),
  permissoes jsonb not null default '{}'::jsonb,
  sistema boolean not null default false,
  ordem int not null default 100,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table perfis enable row level security;

insert into perfis (chave, nome, descricao, tipo, sistema, ordem, permissoes) values
('admin', 'Administrador', 'Acesso total ao sistema, inclusive perfis e permissões.', 'equipe', true, 1, '{}'),
('suporte', 'Suporte técnico', 'Central de atendimento: chamados, impressoras, parque de TI e agente coletor.', 'equipe', true, 2,
 '{"painel.ver":true,"clientes.ver":true,"equipamentos.ver":true,"equipamentos.editar":true,"leituras.lancar":true,"ti.ver":true,"ti.editar":true,
   "chamados.ver":true,"chamados.abrir":true,"chamados.atender":true,"chamados.direcionar":true,"chamados.finalizar":true,"chamados.reabrir":true,"chamados.editar":true,
   "relatorios.ver":true,"documentos.ver":true,"agente.gerenciar":true}'),
('financeiro', 'Financeiro', 'Contratos, faturamento, fechamentos, fornecedores e relatórios.', 'equipe', true, 3,
 '{"painel.ver":true,"clientes.ver":true,"clientes.editar":true,"contratos.ver":true,"contratos.editar":true,"equipamentos.ver":true,"ti.ver":true,
   "chamados.ver":true,"faturamento.ver":true,"faturamento.fechar":true,"fornecedores.ver":true,"relatorios.ver":true,"relatorios.exportar":true,
   "documentos.ver":true,"documentos.editar":true}'),
('compras', 'Compras', 'Pedidos de toner e suprimentos: vê e atende os pedidos de toner.', 'equipe', true, 4,
 '{"painel.ver":true,"clientes.ver":true,"equipamentos.ver":true,"ti.ver":true,"chamados.ver_toner":true,"chamados.atender":true,"chamados.finalizar":true,
   "relatorios.ver":true}'),
('comercial', 'Comercial', 'Clientes, contratos e propostas; abre chamados para os clientes.', 'equipe', true, 5,
 '{"painel.ver":true,"clientes.ver":true,"clientes.criar":true,"clientes.editar":true,"contratos.ver":true,"contratos.editar":true,"equipamentos.ver":true,"ti.ver":true,
   "chamados.ver":true,"chamados.abrir":true,"relatorios.ver":true,"documentos.ver":true,"documentos.editar":true}'),
('tecnico', 'Técnico Assistech', 'Técnico da equipe: atende e finaliza os chamados direcionados a ele (aplicativo).', 'tecnico', true, 10,
 '{"chamados.atender":true,"chamados.finalizar":true,"equipamentos.ver":true,"ti.ver":true}'),
('terceirizado', 'Técnico terceirizado', 'Prestador de serviço: atende os chamados direcionados a ele, com serviços de valor fixo.', 'tecnico', true, 11,
 '{"chamados.atender":true,"chamados.finalizar":true,"equipamentos.ver":true,"ti.ver":true}'),
('cliente_admin', 'Gestor do cliente', 'Administra a empresa no portal: vê tudo da empresa e gerencia os acessos dos colaboradores.', 'cliente', true, 20,
 '{"portal.equipamentos":true,"portal.parque":true,"portal.consumo":true,"portal.valores":true,"portal.relatorios":true,"portal.chamados_abrir":true,
   "portal.chamados_todos":true,"portal.chamados_reabrir":true,"portal.documentos":true,"portal.acessos":true}'),
('cliente', 'Usuário do cliente', 'Colaborador do cliente: acompanha impressoras e abre chamados.', 'cliente', true, 21,
 '{"portal.equipamentos":true,"portal.parque":true,"portal.consumo":true,"portal.valores":true,"portal.relatorios":true,"portal.chamados_abrir":true,
   "portal.chamados_todos":true,"portal.chamados_reabrir":true,"portal.documentos":true}')
on conflict (chave) do nothing;

-- usuarios: perfil por chave, ajustes individuais
alter table usuarios drop constraint if exists usuarios_papel_check;
alter table usuarios drop constraint if exists usuarios_cliente_ck;
alter table usuarios add column if not exists permissoes jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'usuarios_papel_fk') then
    alter table usuarios add constraint usuarios_papel_fk foreign key (papel) references perfis(chave) on update cascade;
  end if;
end $$;

-- ---------- funções de acesso ----------
create or replace function meu_tipo() returns text language sql stable security definer set search_path = public as $$
  select p.tipo from usuarios u join perfis p on p.chave = u.papel where u.user_id = auth.uid() and u.ativo;
$$;
-- A pessoa logada tem a permissão? (admin: sempre; ajuste individual vale por cima do perfil)
create or replace function pode(p text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when u.papel = 'admin' then true
                else coalesce((u.permissoes ->> p)::boolean, (pf.permissoes ->> p)::boolean, false) end
    from usuarios u join perfis pf on pf.chave = u.papel
    where u.user_id = auth.uid() and u.ativo), false);
$$;
-- Quem da equipe interna tem a permissão (para avisos no sino)
create or replace function usuarios_com_perm(p text) returns setof uuid language sql stable security definer set search_path = public as $$
  select u.user_id from usuarios u join perfis pf on pf.chave = u.papel
  where u.ativo and pf.tipo = 'equipe'
    and (u.papel = 'admin' or coalesce((u.permissoes ->> p)::boolean, (pf.permissoes ->> p)::boolean, false));
$$;
create or replace function eh_equipe() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(meu_tipo() = 'equipe', false);
$$;
create or replace function eh_tecnico() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(meu_tipo() = 'tecnico', false);
$$;
create or replace function meu_cliente() returns bigint language sql stable security definer set search_path = public as $$
  select u.cliente_id from usuarios u join perfis p on p.chave = u.papel where u.user_id = auth.uid() and u.ativo and p.tipo = 'cliente';
$$;
create or replace function usuarios_do_cliente(p_cliente bigint, p_pref text) returns setof uuid language sql stable security definer set search_path = public as $$
  select u.user_id from usuarios u join perfis p on p.chave = u.papel
  where u.ativo and p.tipo = 'cliente' and u.cliente_id = p_cliente and coalesce((u.prefs ->> p_pref)::boolean, true);
$$;
revoke all on function pode(text), meu_tipo(), usuarios_com_perm(text) from public, anon;
grant execute on function pode(text), meu_tipo() to authenticated;
grant execute on function usuarios_com_perm(text) to service_role;

-- ---------- guardas (triggers) ----------
-- usuarios: perfil válido; cliente exige empresa; perfil, ajustes e situação só pela tela de Acessos (função usuarios)
create or replace function usuarios_guarda() returns trigger language plpgsql security definer set search_path = public as $$
declare t text;
begin
  select tipo into t from perfis where chave = new.papel;
  if t is null then raise exception 'Perfil de acesso inválido.'; end if;
  if t = 'cliente' and new.cliente_id is null then raise exception 'Escolha o cliente deste acesso.'; end if;
  if t <> 'cliente' then new.cliente_id := null; end if;
  if auth.uid() is null or eh_admin() then return new; end if;
  if tg_op = 'UPDATE' and (new.papel is distinct from old.papel or new.permissoes is distinct from old.permissoes
     or new.ativo is distinct from old.ativo or new.cliente_id is distinct from old.cliente_id or new.email is distinct from old.email) then
    raise exception 'Perfil, permissões e situação do acesso só mudam pela tela de Acessos.';
  end if;
  return new;
end $$;
drop trigger if exists usuarios_guarda on usuarios;
create trigger usuarios_guarda before insert or update on usuarios for each row execute function usuarios_guarda();

-- perfis: admin não muda; perfis do sistema não são apagados; ninguém concede o que não tem
create or replace function perfis_guarda() returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if tg_op = 'DELETE' then
    if old.sistema then raise exception 'Perfis padrão do sistema não podem ser apagados.'; end if;
    if exists (select 1 from usuarios where papel = old.chave) then raise exception 'Há acessos usando este perfil. Troque o perfil deles antes de apagar.'; end if;
    return old;
  end if;
  if (tg_op = 'UPDATE' and old.chave = 'admin') or (tg_op = 'INSERT' and new.chave = 'admin') then
    raise exception 'O perfil Administrador tem acesso total e não pode ser alterado.';
  end if;
  if tg_op = 'UPDATE' and (new.chave <> old.chave or new.tipo <> old.tipo or new.sistema <> old.sistema) then
    raise exception 'A chave e o tipo do perfil não mudam depois de criado.';
  end if;
  if tg_op = 'INSERT' then new.sistema := false; end if;
  new.atualizado_em := now();
  if auth.uid() is not null and not eh_admin() then
    for k in select key from jsonb_each(new.permissoes) where value = 'true'::jsonb loop
      if not pode(k) and (tg_op = 'INSERT' or coalesce((old.permissoes ->> k)::boolean, false) = false) then
        raise exception 'Você não pode conceder uma permissão que não tem (%).', k;
      end if;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists perfis_guarda on perfis;
create trigger perfis_guarda before insert or update or delete on perfis for each row execute function perfis_guarda();

-- clientes: dados cadastrais (clientes.editar) x valores do contrato (contratos.editar)
create or replace function clientes_guarda() returns trigger language plpgsql security definer set search_path = public as $$
declare
  cont text[] := array['franquia_pb','franquia_cor','valor_mensal','valor_excedente_pb','valor_excedente_cor','dia_fechamento','modalidade',
                       'valor_franquia_pb','valor_franquia_cor','valor_a3_pb','valor_a3_cor','contrato'];
  a jsonb := to_jsonb(old); b jsonb := to_jsonb(new); k text; mc boolean := false; mo boolean := false;
begin
  if auth.uid() is null or eh_admin() then return new; end if;
  for k in select jsonb_object_keys(b) loop
    if k like 'agente_%' or k = 'token_agente' then continue; end if;
    if a -> k is distinct from b -> k then if k = any(cont) then mc := true; else mo := true; end if; end if;
  end loop;
  if mc and not pode('contratos.editar') then raise exception 'Sem permissão para alterar os valores do contrato.'; end if;
  if mo and not pode('clientes.editar') then raise exception 'Sem permissão para alterar os dados do cliente.'; end if;
  return new;
end $$;
drop trigger if exists clientes_guarda on clientes;
create trigger clientes_guarda before update on clientes for each row execute function clientes_guarda();
create or replace function clientes_guarda_novo() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not eh_admin() and not pode('contratos.editar') and
     (coalesce(new.valor_mensal, 0) <> 0 or coalesce(new.franquia_pb, 0) <> 0 or coalesce(new.franquia_cor, 0) <> 0
      or coalesce(new.valor_excedente_pb, 0) <> 0 or coalesce(new.valor_excedente_cor, 0) <> 0
      or coalesce(new.valor_franquia_pb, 0) <> 0 or coalesce(new.valor_franquia_cor, 0) <> 0) then
    raise exception 'Sem permissão para definir os valores do contrato.';
  end if;
  return new;
end $$;
drop trigger if exists clientes_guarda_novo on clientes;
create trigger clientes_guarda_novo before insert on clientes for each row execute function clientes_guarda_novo();

-- equipamentos: cadastro (equipamentos.editar), preços (contratos.editar), contadores (leituras.lancar)
create or replace function equipamentos_guarda() returns trigger language plpgsql security definer set search_path = public as $$
declare
  precos text[] := array['valor_mensal','valor_pagina_pb','valor_pagina_cor','valor_pagina_a3_pb','valor_pagina_a3_cor'];
  conts text[] := array['contador_total','contador_pb','contador_cor','contador_a3_pb','contador_a3_cor','ultima_leitura_em'];
  a jsonb; b jsonb := to_jsonb(new); k text; mp boolean := false; mc boolean := false; mo boolean := false;
begin
  if auth.uid() is null or eh_admin() then return new; end if;
  if tg_op = 'INSERT' then
    if not pode('equipamentos.editar') then raise exception 'Sem permissão para cadastrar impressoras.'; end if;
    if not pode('contratos.editar') and (coalesce(new.valor_mensal, 0) <> 0 or new.valor_pagina_pb is not null or new.valor_pagina_cor is not null
       or new.valor_pagina_a3_pb is not null or new.valor_pagina_a3_cor is not null) then
      raise exception 'Sem permissão para definir os valores da impressora.';
    end if;
    return new;
  end if;
  a := to_jsonb(old);
  for k in select jsonb_object_keys(b) loop
    if a -> k is distinct from b -> k then
      if k = any(precos) then mp := true; elsif k = any(conts) then mc := true; else mo := true; end if;
    end if;
  end loop;
  if mp and not pode('contratos.editar') then raise exception 'Sem permissão para alterar os valores da impressora.'; end if;
  if mo and not pode('equipamentos.editar') then raise exception 'Sem permissão para editar a impressora.'; end if;
  if mc and not (pode('leituras.lancar') or pode('equipamentos.editar')) then raise exception 'Sem permissão para lançar contadores.'; end if;
  return new;
end $$;
drop trigger if exists equipamentos_guarda on equipamentos;
create trigger equipamentos_guarda before insert or update on equipamentos for each row execute function equipamentos_guarda();

-- chamados: cada ação da equipe interna tem a sua permissão
create or replace function chamado_guarda_permissoes() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or eh_admin() or not eh_equipe() then return new; end if;
  if tg_op = 'INSERT' then
    if not pode('chamados.abrir') then raise exception 'Sem permissão para abrir chamados.'; end if;
    if new.atendente_id is not null and not pode('chamados.direcionar') and not (new.atendente_id = auth.uid() and pode('chamados.atender')) then
      raise exception 'Sem permissão para direcionar chamados.';
    end if;
    return new;
  end if;
  if (new.cliente_id, new.equipamento_id, new.ativo_id, new.tipo, new.descricao, new.toner, new.contato_nome, new.contato_telefone, new.contato_whatsapp)
     is distinct from (old.cliente_id, old.equipamento_id, old.ativo_id, old.tipo, old.descricao, old.toner, old.contato_nome, old.contato_telefone, old.contato_whatsapp)
     and not pode('chamados.editar') then
    raise exception 'Sem permissão para editar os dados do chamado.';
  end if;
  if (new.atendente_id is distinct from old.atendente_id or (new.servico_id, new.servico_valor, new.servico_desc) is distinct from (old.servico_id, old.servico_valor, old.servico_desc))
     and not pode('chamados.direcionar') and not (new.atendente_id = auth.uid() and pode('chamados.atender')) then
    raise exception 'Sem permissão para direcionar chamados.';
  end if;
  if new.status is distinct from old.status then
    if old.status = 'Concluído' and coalesce(current_setting('ap.garantia', true), '') <> '1' and not pode('chamados.reabrir') then
      raise exception 'Sem permissão para reabrir chamados.';
    elsif new.status = 'Concluído' and not pode('chamados.finalizar') then
      raise exception 'Sem permissão para finalizar chamados.';
    elsif new.status = 'Em atendimento' and not pode('chamados.atender') then
      raise exception 'Sem permissão para atender chamados.';
    elsif new.status = 'Aberto' and old.status = 'Em atendimento' and not (pode('chamados.direcionar') or pode('chamados.atender')) then
      raise exception 'Sem permissão para devolver o chamado para a fila.';
    end if;
  end if;
  if new.status = 'Concluído' and old.status <> 'Concluído' and new.encerramento is null and not pode('chamados.dispensar_relatorio') then
    raise exception 'Sem permissão para finalizar sem o relatório de atendimento.';
  end if;
  return new;
end $$;
drop trigger if exists chamado_guarda_permissoes on chamados;
create trigger chamado_guarda_permissoes before insert or update on chamados for each row execute function chamado_guarda_permissoes();

-- ---------- regras de leitura e escrita (RLS) ----------
-- clientes
drop policy if exists cli_equipe on clientes;
drop policy if exists cli_ver on clientes; drop policy if exists cli_criar on clientes; drop policy if exists cli_editar on clientes; drop policy if exists cli_excluir on clientes;
create policy cli_ver on clientes for select to authenticated using (eh_equipe());
create policy cli_criar on clientes for insert to authenticated with check (pode('clientes.criar'));
create policy cli_editar on clientes for update to authenticated using (pode('clientes.editar') or pode('contratos.editar') or pode('agente.gerenciar')) with check (eh_equipe());
create policy cli_excluir on clientes for delete to authenticated using (pode('clientes.excluir'));

-- filiais
drop policy if exists fil_equipe on filiais;
drop policy if exists fil_ver on filiais; drop policy if exists fil_escrever on filiais;
create policy fil_ver on filiais for select to authenticated using (eh_equipe());
create policy fil_escrever on filiais for all to authenticated using (pode('clientes.editar')) with check (pode('clientes.editar'));

-- equipamentos e dados da coleta
drop policy if exists eq_equipe on equipamentos;
drop policy if exists eq_ver on equipamentos; drop policy if exists eq_criar on equipamentos; drop policy if exists eq_editar on equipamentos; drop policy if exists eq_excluir on equipamentos;
create policy eq_ver on equipamentos for select to authenticated using (eh_equipe());
create policy eq_criar on equipamentos for insert to authenticated with check (pode('equipamentos.editar'));
create policy eq_editar on equipamentos for update to authenticated using (pode('equipamentos.editar') or pode('leituras.lancar') or pode('contratos.editar')) with check (eh_equipe());
create policy eq_excluir on equipamentos for delete to authenticated using (pode('equipamentos.excluir'));

drop policy if exists le_equipe on leituras;
drop policy if exists le_ver on leituras; drop policy if exists le_escrever on leituras;
create policy le_ver on leituras for select to authenticated using (eh_equipe());
create policy le_escrever on leituras for all to authenticated using (pode('leituras.lancar')) with check (pode('leituras.lancar'));

drop policy if exists su_equipe on suprimentos;
drop policy if exists su_ver on suprimentos; drop policy if exists su_escrever on suprimentos;
create policy su_ver on suprimentos for select to authenticated using (eh_equipe());
create policy su_escrever on suprimentos for all to authenticated using (pode('equipamentos.editar')) with check (pode('equipamentos.editar'));

drop policy if exists al_equipe on alertas;
drop policy if exists al_ver on alertas; drop policy if exists al_escrever on alertas;
create policy al_ver on alertas for select to authenticated using (eh_equipe());
create policy al_escrever on alertas for all to authenticated using (pode('equipamentos.editar')) with check (pode('equipamentos.editar'));

-- parque de TI
drop policy if exists at_equipe on ativos;
drop policy if exists ati_ver on ativos; drop policy if exists ati_criar on ativos; drop policy if exists ati_editar on ativos; drop policy if exists ati_excluir on ativos;
create policy ati_ver on ativos for select to authenticated using (eh_equipe());
create policy ati_criar on ativos for insert to authenticated with check (pode('ti.editar'));
create policy ati_editar on ativos for update to authenticated using (pode('ti.editar')) with check (pode('ti.editar'));
create policy ati_excluir on ativos for delete to authenticated using (pode('ti.excluir'));
drop policy if exists au_equipe on ativo_uso;
drop policy if exists au_ver on ativo_uso; drop policy if exists au_escrever on ativo_uso;
create policy au_ver on ativo_uso for select to authenticated using (eh_equipe());
create policy au_escrever on ativo_uso for all to authenticated using (pode('ti.editar')) with check (pode('ti.editar'));
drop policy if exists ah_equipe on ativo_historico;
drop policy if exists ah_ver on ativo_historico; drop policy if exists ah_escrever on ativo_historico;
create policy ah_ver on ativo_historico for select to authenticated using (eh_equipe());
create policy ah_escrever on ativo_historico for all to authenticated using (pode('ti.editar')) with check (pode('ti.editar'));

-- chamados
drop policy if exists ch_equipe on chamados;
drop policy if exists ch_ver on chamados; drop policy if exists ch_abrir on chamados; drop policy if exists ch_editar on chamados; drop policy if exists ch_excluir on chamados;
create policy ch_ver on chamados for select to authenticated using (pode('chamados.ver') or (pode('chamados.ver_toner') and tipo = 'Toner'));
create policy ch_abrir on chamados for insert to authenticated with check (eh_equipe() and pode('chamados.abrir'));
create policy ch_editar on chamados for update to authenticated
  using ((pode('chamados.ver') or (pode('chamados.ver_toner') and tipo = 'Toner'))
         and (pode('chamados.atender') or pode('chamados.direcionar') or pode('chamados.finalizar') or pode('chamados.reabrir') or pode('chamados.editar')))
  with check (eh_equipe());
create policy ch_excluir on chamados for delete to authenticated using (pode('chamados.excluir'));
-- portal do cliente: impressoras e parque de TI conforme as permissões do perfil
drop policy if exists eq_cliente on equipamentos;
create policy eq_cliente on equipamentos for select to authenticated using (cliente_id = meu_cliente() and (pode('portal.equipamentos') or pode('portal.chamados_abrir')));
drop policy if exists at_cliente on ativos;
create policy at_cliente on ativos for select to authenticated using (cliente_id = meu_cliente() and (pode('portal.parque') or pode('portal.chamados_abrir')));
-- cliente: abre se puder; vê os chamados da empresa (ou só os que abriu)
drop policy if exists ch_cliente_ver on chamados;
create policy ch_cliente_ver on chamados for select to authenticated
  using (cliente_id = meu_cliente() and (pode('portal.chamados_todos') or aberto_por = auth.uid()));
alter policy ch_cliente_abrir on chamados with check (
  pode('portal.chamados_abrir') and (cliente_id = meu_cliente()) and (status = 'Aberto') and (aberto_por = auth.uid()) and (resposta is null)
  and (atendente_id is null) and (atendente_nome is null) and (concluido_por is null)
  and ((equipamento_id is null) or ver_equip(equipamento_id))
  and ((ativo_id is null) or exists (select 1 from ativos a where a.id = chamados.ativo_id and a.cliente_id = meu_cliente())));

drop policy if exists ev_equipe on chamado_eventos;
drop policy if exists ev_ver on chamado_eventos; drop policy if exists ev_anotar on chamado_eventos; drop policy if exists ev_admin on chamado_eventos;
create policy ev_ver on chamado_eventos for select to authenticated
  using (eh_equipe() and exists (select 1 from chamados c where c.id = chamado_eventos.chamado_id));
create policy ev_anotar on chamado_eventos for insert to authenticated
  with check (eh_equipe() and exists (select 1 from chamados c where c.id = chamado_eventos.chamado_id));
create policy ev_admin on chamado_eventos for all to authenticated using (eh_admin()) with check (eh_admin());
drop policy if exists ev_cliente_ver on chamado_eventos;
create policy ev_cliente_ver on chamado_eventos for select to authenticated
  using (exists (select 1 from chamados c where c.id = chamado_eventos.chamado_id and c.cliente_id = meu_cliente()));

drop policy if exists cad_admin on chamado_adicionais;
drop policy if exists cad_ver on chamado_adicionais; drop policy if exists cad_escrever on chamado_adicionais;
create policy cad_ver on chamado_adicionais for select to authenticated using (pode('faturamento.ver') or pode('chamados.editar'));
create policy cad_escrever on chamado_adicionais for all to authenticated using (pode('faturamento.fechar') or pode('chamados.editar')) with check (pode('faturamento.fechar') or pode('chamados.editar'));

-- faturamento e fornecedores
drop policy if exists fe_admin on fechamentos;
drop policy if exists fe_ver on fechamentos; drop policy if exists fe_escrever on fechamentos;
create policy fe_ver on fechamentos for select to authenticated using (pode('faturamento.ver') or pode('fornecedores.ver'));
create policy fe_escrever on fechamentos for all to authenticated using (pode('faturamento.fechar')) with check (pode('faturamento.fechar'));

drop policy if exists ts_admin on tecnico_servicos;
drop policy if exists ts_ver on tecnico_servicos; drop policy if exists ts_escrever on tecnico_servicos;
create policy ts_ver on tecnico_servicos for select to authenticated using (pode('fornecedores.ver') or pode('chamados.direcionar') or pode('acessos.ver'));
create policy ts_escrever on tecnico_servicos for all to authenticated using (pode('acessos.editar')) with check (pode('acessos.editar'));

-- documentos
drop policy if exists doc_equipe on documentos;
drop policy if exists doc_ver on documentos; drop policy if exists doc_escrever on documentos;
create policy doc_ver on documentos for select to authenticated using (pode('documentos.ver'));
create policy doc_escrever on documentos for all to authenticated using (pode('documentos.editar')) with check (pode('documentos.editar'));
drop policy if exists doc_cliente on documentos;
create policy doc_cliente on documentos for select to authenticated using (cliente_id = meu_cliente() and pode('portal.documentos'));

-- agente coletor
drop policy if exists ae_equipe on agente_eventos;
drop policy if exists ae_ver on agente_eventos;
create policy ae_ver on agente_eventos for select to authenticated using (eh_equipe());
drop policy if exists at_equipe on agente_tokens;
drop policy if exists atk_ver on agente_tokens;
create policy atk_ver on agente_tokens for select to authenticated using (eh_equipe());

-- usuarios: a própria linha; equipe vê todos; gestor do cliente vê os da empresa
drop policy if exists usu_ver on usuarios;
create policy usu_ver on usuarios for select to authenticated
  using (user_id = auth.uid() or eh_equipe() or (cliente_id = meu_cliente() and pode('portal.acessos')));
drop policy if exists usu_editar on usuarios;
create policy usu_editar on usuarios for update to authenticated using (pode('acessos.editar')) with check (pode('acessos.editar'));

-- perfis: todos os logados leem; só quem pode editar perfis grava
drop policy if exists pf_ver on perfis; drop policy if exists pf_escrever on perfis;
create policy pf_ver on perfis for select to authenticated using (true);
create policy pf_escrever on perfis for all to authenticated using (pode('perfis.editar')) with check (pode('perfis.editar'));
grant select, insert, update, delete on perfis to authenticated;

-- arquivos de documentos
drop policy if exists "documentos ver" on storage.objects;
create policy "documentos ver" on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and (pode('documentos.ver') or ((storage.foldername(name))[1] = meu_cliente()::text and pode('portal.documentos'))));
drop policy if exists "documentos enviar" on storage.objects;
create policy "documentos enviar" on storage.objects for insert to authenticated with check (bucket_id = 'documentos' and pode('documentos.editar'));
drop policy if exists "documentos apagar" on storage.objects;
create policy "documentos apagar" on storage.objects for delete to authenticated using (bucket_id = 'documentos' and pode('documentos.editar'));

-- ---------- funções que exigiam "administrador" passam a exigir a permissão certa ----------
do $$
declare f record; def text;
begin
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('bloquear_agente', 'chave_agente', 'configurar_agente', 'nova_chave_agente', 'novo_token_agente', 'token_agente', 'confirmar_troca') loop
    def := pg_get_functiondef(f.oid);
    if f.proname = 'confirmar_troca' then def := replace(def, 'eh_admin()', 'pode(''equipamentos.editar'')');
    else def := replace(replace(def, 'eh_admin()', 'pode(''agente.gerenciar'')'), 'eh_equipe()', 'pode(''agente.gerenciar'')'); end if;
    execute def;
  end loop;
  -- avisos no sino: quem tem a permissão (não só o administrador)
  select pg_get_functiondef('public.chamado_notificar'::regproc) into def;
  def := replace(def, 'from usuarios u where u.ativo and u.papel = ''admin'' and u.user_id is distinct from new.autor_id',
                      'from usuarios u where u.user_id in (select public.usuarios_com_perm(''chamados.ver'') union select public.usuarios_com_perm(''chamados.direcionar'')) and u.user_id is distinct from new.autor_id');
  def := replace(def, 'select u.user_id from usuarios u where u.ativo and u.papel = ''admin''',
                      'select public.usuarios_com_perm(''chamados.direcionar'')');
  def := replace(def, 'from usuarios u where u.ativo and u.papel = ''admin'';',
                      'from usuarios u where u.user_id in (select public.usuarios_com_perm(''chamados.ver''));');
  execute def;
  select pg_get_functiondef('public.alerta_notificar_cliente'::regproc) into def;
  def := replace(def, 'from usuarios x where x.ativo and x.papel = ''admin'';',
                      'from usuarios x where x.user_id in (select public.usuarios_com_perm(case when new.tipo = ''troca'' then ''equipamentos.editar'' else ''equipamentos.ver'' end));');
  execute def;
end $$;

-- reabrir pela garantia: equipe precisa da permissão; cliente também (portal)
create or replace function reabrir_garantia(p_chamado bigint, p_motivo text) returns void language plpgsql security definer set search_path = public as $$
declare ch chamados; motivo text := trim(coalesce(p_motivo, ''));
begin
  select * into ch from chamados where id = p_chamado for update;
  if not found then raise exception 'Chamado não encontrado.'; end if;
  if not ((eh_equipe() and pode('chamados.reabrir')) or (ch.cliente_id = meu_cliente() and pode('portal.chamados_reabrir'))) then
    raise exception 'Sem permissão para reabrir este chamado.';
  end if;
  if ch.status <> 'Concluído' then raise exception 'Só chamados finalizados podem ser reabertos pela garantia.'; end if;
  if not eh_admin() and (ch.concluido_em is null or ch.concluido_em < now() - interval '30 days') then
    raise exception 'A garantia deste chamado terminou em %.', to_char(coalesce(ch.concluido_em, now()) + interval '30 days', 'DD/MM/YYYY');
  end if;
  if length(motivo) < 5 then raise exception 'Conte o que voltou a acontecer (pelo menos algumas palavras).'; end if;
  perform set_config('ap.garantia', '1', true);
  update chamados set status = 'Aberto', concluido_em = null, concluido_por = null, atendimento_em = null, resposta = null,
    garantia_vezes = garantia_vezes + 1, garantia_em = now()
  where id = ch.id;
  insert into chamado_eventos (chamado_id, tipo, texto) values (ch.id, 'garantia', 'Reaberto pela garantia: ' || motivo);
  perform set_config('ap.garantia', '', true);
end $$;

-- 025c: lista de quem tem cada permissão só pode ser usada pelo servidor
revoke execute on function public.usuarios_com_perm(text) from public, anon, authenticated;
grant execute on function public.usuarios_com_perm(text) to service_role;
