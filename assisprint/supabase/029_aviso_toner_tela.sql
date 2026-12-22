-- AssisPrint 029: aviso de toner na tela do Windows (janela "Toner acabando" do agente)
-- Cada computador com o agente tem a chave "Aviso de toner na tela" (desligada por padrão).
-- Nos computadores ligados, o agente mostra às 10h e às 16h a janela com as impressoras da empresa abaixo do limite
-- (limite e aviso ligado/desligado da tela Toner). "Avisar toner baixo agora" faz a janela aparecer na próxima coleta.

alter table ativos add column if not exists aviso_toner_tela boolean not null default false;
alter table clientes add column if not exists toner_aviso_em timestamptz;

-- Liga/desliga a janela em computadores do agente.
-- Equipe: "Configurar e disparar avisos de toner" ou "Gerenciar o agente". Cliente: só da própria empresa, com "Instalar o agente".
create or replace function ativo_aviso_toner(ids bigint[], ligar boolean) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if eh_equipe() then
    if not (pode('toner.alertas') or pode('agente.gerenciar')) then raise exception 'Sem permissão para escolher onde aparece o aviso de toner.'; end if;
    update ativos set aviso_toner_tela = coalesce(ligar, false)
    where id = any(ids) and origem = 'agente' and tipo <> 'monitor';
  else
    if meu_cliente() is null or not pode('portal.agente') then raise exception 'Sem permissão para escolher onde aparece o aviso de toner.'; end if;
    update ativos set aviso_toner_tela = coalesce(ligar, false)
    where id = any(ids) and origem = 'agente' and tipo <> 'monitor' and cliente_id = meu_cliente();
  end if;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function ativo_aviso_toner(bigint[], boolean) from public, anon;
grant execute on function ativo_aviso_toner(bigint[], boolean) to authenticated;

-- O que a janela do computador mostra (usado só pelo servidor, na resposta do inventário do agente)
create or replace function toner_tela(p_ativo bigint) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'ligado', a.aviso_toner_tela,
    'disparo', c.toner_aviso_em,
    'impressoras', coalesce((
      select json_agg(x order by x.menor, x.nome) from (
        select e.id, coalesce(nullif(e.apelido, ''), nullif(e.modelo, ''), 'Impressora') as nome, e.modelo, e.setor, e.ip, e.limite_toner as limite,
               min(s.percentual) as menor,
               json_agg(json_build_object('nome', s.nome, 'cor', s.cor, 'pct', s.percentual) order by s.percentual) as toners
        from equipamentos e join suprimentos s on s.equipamento_id = e.id
        where e.cliente_id = a.cliente_id and e.ativo and e.monitorar and e.alerta_toner
          and s.percentual is not null and s.percentual >= 0 and s.percentual < e.limite_toner
          and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor'
        group by e.id) x), '[]'::json))
  from ativos a join clientes c on c.id = a.cliente_id
  where a.id = p_ativo and a.aviso_toner_tela;
$$;
revoke all on function toner_tela(bigint) from public, anon, authenticated;
grant execute on function toner_tela(bigint) to service_role;

-- "Avisar toner baixo agora" também marca a hora do disparo nas empresas avisadas: a janela aparece na próxima coleta
create or replace function toner_avisar(ids bigint[]) returns json
language plpgsql security definer set search_path = public as $$
declare r record; msg text; a_id bigint; novos int := 0; lembretes int := 0; resolvidos int := 0; imps int := 0;
begin
  if not pode('toner.alertas') then raise exception 'Sem permissão para disparar avisos de toner.'; end if;
  for r in
    select e.id, e.limite_toner as lim, s.nome
    from equipamentos e join suprimentos s on s.equipamento_id = e.id
    where e.id = any(ids) and e.ativo and e.monitorar and e.alerta_toner
      and s.percentual is not null and s.percentual >= 0 and s.percentual < e.limite_toner
      and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor'
    order by e.id
  loop
    msg := r.nome || ' abaixo de ' || r.lim || '%';
    select id into a_id from alertas where equipamento_id = r.id and tipo = 'toner_baixo' and mensagem = msg and resolvido_em is null limit 1;
    if found then update alertas set resolvido_em = now() where id = a_id; lembretes := lembretes + 1; else novos := novos + 1; end if;
    insert into alertas (equipamento_id, tipo, mensagem) values (r.id, 'toner_baixo', msg);
  end loop;
  update alertas al set resolvido_em = now()
  from equipamentos e
  where al.equipamento_id = e.id and e.id = any(ids) and al.tipo = 'toner_baixo' and al.resolvido_em is null and al.mensagem like '% abaixo de %'
    and (not e.alerta_toner or not exists (select 1 from suprimentos s where s.equipamento_id = e.id and s.percentual is not null and s.percentual >= 0
         and s.percentual < e.limite_toner and al.mensagem = s.nome || ' abaixo de ' || e.limite_toner || '%'));
  get diagnostics resolvidos = row_count;
  select count(distinct e.id) into imps
  from equipamentos e join suprimentos s on s.equipamento_id = e.id
  where e.id = any(ids) and e.ativo and e.monitorar and e.alerta_toner and s.percentual is not null and s.percentual >= 0 and s.percentual < e.limite_toner
    and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor';
  update clientes set toner_aviso_em = now()
  where id in (select distinct e.cliente_id from equipamentos e join suprimentos s on s.equipamento_id = e.id
               where e.id = any(ids) and e.ativo and e.monitorar and e.alerta_toner and s.percentual is not null and s.percentual >= 0 and s.percentual < e.limite_toner
                 and s.nome !~* 'cilindro|drum|imaging|fotocondutor|photo ?conductor|\mopc\M|unidade de imagem|tambor');
  return json_build_object('impressoras', imps, 'novos', novos, 'lembretes', lembretes, 'resolvidos', resolvidos);
end $$;

-- a hora do disparo é gravada pelo próprio toner_avisar: não conta como edição dos dados do cliente
create or replace function clientes_guarda() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cont text[] := array['franquia_pb','franquia_cor','valor_mensal','valor_excedente_pb','valor_excedente_cor','dia_fechamento','modalidade',
                       'valor_franquia_pb','valor_franquia_cor','valor_a3_pb','valor_a3_cor','contrato'];
  a jsonb := to_jsonb(old); b jsonb := to_jsonb(new); k text; mc boolean := false; mo boolean := false;
begin
  if auth.uid() is null or eh_admin() then return new; end if;
  for k in select jsonb_object_keys(b) loop
    if k like 'agente_%' or k = 'token_agente' or k = 'toner_aviso_em' then continue; end if;
    if a -> k is distinct from b -> k then if k = any(cont) then mc := true; else mo := true; end if; end if;
  end loop;
  if mc and not pode('contratos.editar') then raise exception 'Sem permissão para alterar os valores do contrato.'; end if;
  if mo and not pode('clientes.editar') then raise exception 'Sem permissão para alterar os dados do cliente.'; end if;
  return new;
end $$;
