-- AssisPrint 042: aviso de documento recusado na tela de quem imprimiu, pelo agente do próprio computador (agente 1.20+)
-- Antes o servidor de impressão mandava a mensagem direto ao outro computador (msg.exe), e o Windows dele quase sempre
-- recusa (precisa de uma liberação do TI). Agora, quando essa entrega falha, o vigia manda a recusa ao AssisPrint na hora;
-- o banco guarda aqui e dá um sinal "recusa" (só com o nome do computador) no canal de avisos da empresa. O agente daquele
-- computador, que fica ouvindo o canal, busca o texto pela função coleta (com o token dele) e mostra na tela.

create table if not exists cota_avisos (
  id bigserial primary key,
  cliente_id bigint not null references clientes(id) on delete cascade,
  computador text not null,
  texto text not null,
  criado_em timestamptz not null default now(),
  entregue_em timestamptz
);
create index if not exists cota_avisos_pendentes on cota_avisos (cliente_id, computador) where entregue_em is null;
-- só a função coleta (chave de serviço) lê e grava
alter table cota_avisos enable row level security;
revoke all on cota_avisos from anon, authenticated;

create or replace function trg_aviso_recusa() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text;
begin
  select canal_aviso into k from clientes where id = new.cliente_id;
  if k is not null then perform realtime.send(jsonb_build_object('pc', new.computador), 'recusa', 'ap-' || k, false); end if;
  return null;
exception when others then return null;   -- o sinal nunca impede a gravação
end $$;
revoke execute on function trg_aviso_recusa() from public, anon, authenticated;
drop trigger if exists aviso_recusa on cota_avisos;
create trigger aviso_recusa after insert on cota_avisos for each row execute function trg_aviso_recusa();
