-- AssisPrint 041: a cota e as páginas extras nunca ficam abaixo do que já foi impresso no mês
-- Cota + extras do mês >= já impresso, para o computador e para o setor (P&B e coloridas, cada um).
-- Ex.: imprimiu 13 e não tem extra: a cota mínima é 13. Cota 8 + extra 5 e imprimiu 13: a extra mínima é 5.
-- Extra que ainda não foi usada pode ser apagada; a usada só pode ter a quantidade ajustada (mínimo = o que já usou).

-- editar a quantidade de uma extra (antes só criar e apagar)
drop policy if exists ce_editar on cotas_extras;
create policy ce_editar on cotas_extras for update to authenticated
  using ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')))
  with check ((eh_equipe() and pode('auditech.cotas')) or (cliente_id = meu_cliente() and pode('portal.cotas')));

create or replace function cotas_conferir_minimo(c bigint, alvo_setor text, alvo_pc text, ver_pb boolean, ver_cor boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r record; quem text;
begin
  for r in
    select 'o computador ' || s.computador as quem, s.limite_pb, s.limite_cor, s.extra_pb, s.extra_cor, s.usado_pb, s.usado_cor
      from cotas_saldo_computador(c) s where alvo_pc is not null and s.computador = alvo_pc
    union all
    select 'o setor ' || s.setor, s.limite_pb, s.limite_cor, s.extra_pb, s.extra_cor, s.usado_pb, s.usado_cor
      from cotas_saldo(c) s where alvo_setor is not null and s.setor = alvo_setor
  loop
    if ver_pb and r.limite_pb is not null and r.limite_pb + r.extra_pb < r.usado_pb then
      raise exception 'Não dá: % já imprimiu % páginas preto e branco neste mês e a cota com as extras ficaria em %. O mínimo é %.',
        r.quem, r.usado_pb, r.limite_pb + r.extra_pb, r.usado_pb using errcode = 'P0001';
    end if;
    if ver_cor and r.limite_cor is not null and r.limite_cor + r.extra_cor < r.usado_cor then
      raise exception 'Não dá: % já imprimiu % páginas coloridas neste mês e a cota com as extras ficaria em %. O mínimo é %.',
        r.quem, r.usado_cor, r.limite_cor + r.extra_cor, r.usado_cor using errcode = 'P0001';
    end if;
  end loop;
end $$;
revoke execute on function cotas_conferir_minimo(bigint, text, text, boolean, boolean) from public, anon, authenticated;

-- cota do setor ou do computador: confere o que mudou
create or replace function trg_cotas_minimo_cota() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform cotas_conferir_minimo(new.cliente_id,
    case when tg_table_name = 'cotas_setor' then to_jsonb(new) ->> 'setor' end,
    case when tg_table_name = 'cotas_computador' then to_jsonb(new) ->> 'computador' end,
    tg_op = 'INSERT' or new.limite_pb is distinct from old.limite_pb,
    tg_op = 'INSERT' or new.limite_cor is distinct from old.limite_cor);
  return null;
end $$;
drop trigger if exists cotas_minimo on cotas_setor;
create trigger cotas_minimo after insert or update on cotas_setor for each row execute function trg_cotas_minimo_cota();
drop trigger if exists cotas_minimo on cotas_computador;
create trigger cotas_minimo after insert or update on cotas_computador for each row execute function trg_cotas_minimo_cota();

-- extra diminuída ou apagada (só as do mês atual contam no saldo): confere o computador e o setor dela
create or replace function trg_cotas_minimo_extra() returns trigger
language plpgsql security definer set search_path = public as $$
declare de date;
begin
  select cota_inicio_periodo(dia_fechamento) into de from clientes where id = old.cliente_id;
  if old.periodo_de is distinct from de then return null; end if;
  if tg_op = 'UPDATE' and new.pb >= old.pb and new.cor >= old.cor then return null; end if;
  perform cotas_conferir_minimo(old.cliente_id, old.setor, old.computador,
    case when tg_op = 'DELETE' then old.pb > 0 else new.pb < old.pb end,
    case when tg_op = 'DELETE' then old.cor > 0 else new.cor < old.cor end);
  return null;
end $$;
drop trigger if exists cotas_minimo on cotas_extras;
create trigger cotas_minimo after update or delete on cotas_extras for each row execute function trg_cotas_minimo_extra();
