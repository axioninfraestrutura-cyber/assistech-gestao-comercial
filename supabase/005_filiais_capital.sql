-- Campos informados pela equipe: quantidade de filiais, se a unidade é matriz ou filial e capital social
alter table public.leads
  add column if not exists qtd_filiais int check (qtd_filiais is null or qtd_filiais >= 0),
  add column if not exists tipo_unidade text check (tipo_unidade is null or tipo_unidade in ('Matriz', 'Filial')),
  add column if not exists capital_social numeric(16,2) check (capital_social is null or capital_social >= 0);

-- Pontuação: o capital informado vale mesmo sem CNPJ consultado; filiais e tipo de unidade entram na nota
create or replace function public.calcular_score(l public.leads)
returns table (score int, qualificacao text, motivos text)
language plpgsql immutable set search_path = public as $$
declare s numeric := 0; m text[] := array[]::text[];
  seg text := lower(coalesce(l.segmento,'') || ' ' || coalesce(l.rf_cnae_principal,'') || ' ' || coalesce(l.empresa,''));
  idade numeric; cap numeric := coalesce(l.capital_social, l.rf_capital_social, 0);
  tem_rf boolean := l.rf_consultado_em is not null and l.rf_situacao is not null;
  unidade text := coalesce(l.tipo_unidade, case when l.rf_matriz = false then 'Filial' when l.rf_matriz then 'Matriz' end);
begin
  -- 1) Porte e estrutura
  if tem_rf then
    if l.rf_mei then m := array_append(m, 'MEI (porte mínimo)');
    elsif l.rf_porte ilike 'DEMAIS%' then s := s + 30; m := array_append(m, 'Porte médio/grande');
    elsif l.rf_porte ilike '%PEQUENO%' or l.rf_porte = 'EPP' then s := s + 18; m := array_append(m, 'Empresa de pequeno porte');
    elsif l.rf_porte ilike '%MICRO%' or l.rf_porte = 'ME' then s := s + 8; m := array_append(m, 'Microempresa');
    end if;
    if coalesce(l.rf_natureza_juridica,'') ilike '%anônima%' then s := s + 5; m := array_append(m, 'Sociedade anônima');
    elsif coalesce(l.rf_natureza_juridica,'') ilike '%empresário (individual)%' then s := s - 4; m := array_append(m, 'Empresário individual');
    end if;
    if coalesce(l.rf_qtd_socios,0) >= 2 then s := s + 3; end if;
    -- Tempo de mercado
    if l.rf_data_abertura is not null then
      idade := extract(year from age(current_date, l.rf_data_abertura));
      if idade >= 10 then s := s + 10; m := array_append(m, 'Empresa com ' || idade || ' anos');
      elsif idade >= 5 then s := s + 7;
      elsif idade >= 2 then s := s + 4;
      else s := s + 1; m := array_append(m, 'Empresa recente (< 2 anos)');
      end if;
    end if;
    if coalesce(l.rf_situacao,'') not ilike 'ATIVA%' then s := s - 40; m := array_append(m, 'Situação na Receita: ' || l.rf_situacao); end if;
  else
    -- Sem CNPJ consultado: usa a curadoria da base
    if l.categoria = 'Indústria (PIM)' then s := s + 32; m := array_append(m, 'Indústria do Polo Industrial de Manaus');
    elsif l.categoria = 'Saúde' then s := s + 25; m := array_append(m, 'Base curada de saúde');
    elsif l.categoria = 'CRM' then s := s + 22; m := array_append(m, 'Já estava no CRM');
    end if;
  end if;

  -- Capital social (informado pela equipe ou da Receita)
  if cap >= 1000000 then s := s + 10; m := array_append(m, 'Capital social ≥ R$ 1 mi');
  elsif cap >= 200000 then s := s + 7; m := array_append(m, 'Capital social ≥ R$ 200 mil');
  elsif cap >= 50000 then s := s + 4;
  elsif cap > 0 and cap < 10000 then s := s - 3; m := array_append(m, 'Capital social baixo');
  end if;

  -- Filiais e tipo de unidade
  if coalesce(l.qtd_filiais, 0) >= 10 then s := s + 10; m := array_append(m, 'Rede com ' || l.qtd_filiais || ' filiais');
  elsif coalesce(l.qtd_filiais, 0) >= 3 then s := s + 7; m := array_append(m, l.qtd_filiais || ' filiais');
  elsif coalesce(l.qtd_filiais, 0) >= 1 then s := s + 4; m := array_append(m, l.qtd_filiais || ' filial(is)');
  end if;
  if unidade = 'Filial' then s := s + 2; m := array_append(m, 'É filial: confirmar se a compra é decidida na matriz'); end if;

  -- 3) Aderência do segmento
  if seg ~ '(hospital|cl[ií]nica|laborat|diagn[oó]stic|imagem|sa[uú]de|m[eé]dic|odonto|oncol)' then s := s + 26; m := array_append(m, 'Saúde: alto uso de impressão, TI e etiquetas');
  elsif seg ~ '(ind[uú]stria|fabrica|eletr[oô]nic|componente|pl[aá]stic|metal|qu[ií]mic|farmac|duas rodas|bebida|embalag|transforma)' then s := s + 26; m := array_append(m, 'Indústria: parque grande de TI e impressão');
  elsif seg ~ '(educa|escola|ensino|faculdade|curso)' then s := s + 22; m := array_append(m, 'Educação: laboratórios e impressão');
  elsif seg ~ '(log[ií]stic|transporte|armaz|distribui)' then s := s + 20; m := array_append(m, 'Logística: coletores, etiquetas e notebooks');
  elsif seg ~ '(jur[ií]dic|advoca|contab|administrativ|escrit[oó]rio|engenharia|arquitet|consultor|tecnologia|informa)' then s := s + 20; m := array_append(m, 'Escritório: alto volume de impressão e PCs');
  elsif seg ~ '(constru)' then s := s + 14; m := array_append(m, 'Construção: escritório de obra e projetos');
  elsif seg ~ '(publicidade|gr[aá]fic|editorial|copiadora)' then s := s + 16;
  elsif seg ~ '(com[eé]rcio|varej|atacad|ve[ií]culo)' then s := s + 12;
  elsif seg ~ '(aliment|restaurante|turismo|pessoais|beleza|limpeza|repara|manuten)' then s := s + 5; m := array_append(m, 'Segmento com baixo uso de TI');
  else s := s + 8;
  end if;

  -- 4) Prioridade, contato e andamento
  if l.prioridade = 'A' then s := s + 10; m := array_append(m, 'Prioridade A na base');
  elsif l.prioridade = 'B' then s := s + 5;
  end if;
  if l.email is not null then s := s + 3; end if;
  if l.telefone is not null then s := s + 2; else m := array_append(m, 'Sem telefone'); end if;
  if l.contato_nome is not null then s := s + 3; end if;
  if l.etapa not in ('Prospecção','Novo Lead','Perdido') then s := s + 5; m := array_append(m, 'Já em andamento no funil'); end if;
  if l.etapa = 'Perdido' then s := s - 20; end if;

  score := greatest(0, least(100, round(s)))::int;
  qualificacao := case when score >= 70 then 'A' when score >= 55 then 'B' when score >= 40 then 'C' else 'D' end;
  motivos := array_to_string(m, ' · ');
  return next;
end $$;

select public.recalcular_scores();
