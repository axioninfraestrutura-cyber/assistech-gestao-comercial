-- Filiais do cliente: cada uma com CNPJ, endereço e contato próprio (ou o da matriz).
create table if not exists public.filiais (
  id bigserial primary key,
  cliente_id bigint not null references public.clientes(id) on delete cascade,
  nome text not null,
  cnpj text,
  cep text, logradouro text, numero text, complemento text, bairro text, cidade text, uf text,
  endereco text,
  contato_proprio boolean not null default false,
  contato text, telefone text, email text,
  observacoes text,
  created_at timestamptz not null default now()
);
create index if not exists filiais_cliente_idx on public.filiais (cliente_id);
alter table public.filiais enable row level security;
drop policy if exists fil_equipe on public.filiais;
create policy fil_equipe on public.filiais for all using (eh_equipe()) with check (eh_equipe());
drop policy if exists fil_cliente on public.filiais;
create policy fil_cliente on public.filiais for select using (cliente_id = meu_cliente());
grant select, insert, update, delete on public.filiais to authenticated;
grant usage on sequence public.filiais_id_seq to authenticated;

-- Impressora: de qual filial é, de quem é (Assistech ou cliente) e se ainda falta confirmar (encontrada pelo agente)
alter table public.equipamentos
  add column if not exists filial_id bigint references public.filiais(id) on delete set null,
  add column if not exists propriedade text check (propriedade in ('assistech', 'cliente')),
  add column if not exists confirmar boolean not null default false;

-- Equipamento de TI: de qual filial é
alter table public.ativos add column if not exists filial_id bigint references public.filiais(id) on delete set null;

-- Faixa de IP extra -> filial (ex.: {"192.168.20.1-254": 7}); impressoras novas nessa faixa já entram na filial
alter table public.agente_tokens add column if not exists faixas_filial jsonb not null default '{}'::jsonb;
grant select (faixas_filial) on public.agente_tokens to authenticated;

drop function if exists public.configurar_agente(bigint, boolean, text[]);
create or replace function public.configurar_agente(t bigint, principal boolean, extras text[], filiais jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path to 'public' as $$
declare f text; k text; cli bigint;
begin
  if not eh_admin() then raise exception 'Somente administradores configuram o agente'; end if;
  foreach f in array coalesce(extras, '{}') loop
    if f !~ '^\d{1,3}\.\d{1,3}\.\d{1,3}\.(\d{1,3}(-\d{1,3})?|0/24)$' then
      raise exception 'Faixa de IP inválida: %. Use 192.168.1.1-254, 192.168.1.0/24 ou um IP.', f;
    end if;
  end loop;
  select cliente_id into cli from agente_tokens where id = t;
  for k in select jsonb_object_keys(coalesce(filiais, '{}'::jsonb)) loop
    if not (k = any(coalesce(extras, '{}'))) or not exists (select 1 from public.filiais x where x.id = (filiais->>k)::bigint and x.cliente_id = cli) then
      raise exception 'Filial inválida para a faixa %', k;
    end if;
  end loop;
  update agente_tokens set usar_principal = principal, faixas = coalesce(extras, '{}'), faixas_filial = coalesce(filiais, '{}'::jsonb), config_em = now() where id = t;
end $$;
grant execute on function public.configurar_agente(bigint, boolean, text[], jsonb) to authenticated;
