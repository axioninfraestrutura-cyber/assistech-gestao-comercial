-- Chamado direcionado a um técnico/terceirizado fica "Aguardando" (status Aberto) até ele tocar em
-- "Começar atendimento". O histórico passa a dizer "Direcionado para X" e "X começou o atendimento",
-- e o redirecionamento não gera um segundo aviso de "reaberto".
create or replace function public.chamado_registrar()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if tg_op = 'INSERT' then
    insert into chamado_eventos (chamado_id, tipo, texto, fotos) values (new.id, 'abertura', new.descricao, new.fotos);
  else
    if new.atendente_id is distinct from old.atendente_id and new.atendente_nome is not null then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'atendente',
        case when new.status = 'Aberto' then
               case when old.atendente_nome is null then 'Direcionado para ' || new.atendente_nome
                    else 'Direcionado de ' || old.atendente_nome || ' para ' || new.atendente_nome end
             when old.atendente_nome is null then new.atendente_nome || ' assumiu o atendimento'
             else 'Transferido de ' || old.atendente_nome || ' para ' || new.atendente_nome end);
    end if;
    if new.status is distinct from old.status
       and not (new.status = 'Aberto' and new.atendente_id is not null and new.atendente_id is distinct from old.atendente_id) then
      insert into chamado_eventos (chamado_id, tipo, texto) values (new.id, 'status',
        case new.status when 'Concluído' then 'Chamado finalizado' || coalesce(': ' || new.resposta, '')
                        when 'Em atendimento' then coalesce(new.atendente_nome || ' começou o atendimento', 'Chamado em atendimento')
                        else case when new.atendente_nome is not null then 'Voltou para aguardando ' || new.atendente_nome else 'Chamado reaberto' end end);
    end if;
  end if;
  return new;
end $function$;
