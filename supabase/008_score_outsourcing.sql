-- Pontuação pensada para outsourcing de impressão (por página) e locação de computadores.
-- 5 pilares, 100 pontos no máximo:
--   1. Volume de impressão do setor (até 30): logística com NF/CT-e/etiquetas, saúde, indústria, escritórios
--   2. Porte e capacidade de pagamento (até 25): porte na Receita, capital social, S.A.
--   3. Multiunidade (até 15): filiais = mais equipamentos e contrato corporativo
--   4. Risco do contrato de 24-36 meses (até 10, com descontos): idade, situação, recuperação judicial, MEI
--   5. Acesso e momento (até 20): prioridade, contatos, decisor, etapa do funil
-- Motivos negativos começam com "⚠"; a sugestão de oferta começa com "Oferta:".
create or replace function public.calcular_score(l public.leads)
returns table (score int, qualificacao text, motivos text)
language plpgsql immutable set search_path = public as $$
declare
  m text[] := array[]::text[];
  p_setor numeric := 0; p_porte numeric := 0; p_rede numeric := 0; p_risco numeric := 0; p_acesso numeric := 0;
  cnae text := lower(coalesce(l.rf_cnae_principal, '') || ' ' || coalesce(l.segmento, ''));
  seg text := lower(coalesce(l.segmento, '') || ' ' || coalesce(l.rf_cnae_principal, '') || ' ' || coalesce(l.empresa, '') || ' ' || coalesce(l.nome_fantasia, ''));
  cap numeric := coalesce(l.capital_social, l.rf_capital_social, 0);
  tem_rf boolean := l.rf_consultado_em is not null and l.rf_situacao is not null;
  filial boolean := coalesce(l.tipo_unidade = 'Filial', l.rf_matriz = false, false);
  fil int := coalesce(l.qtd_filiais, 0);
  idade numeric; oferta text;
begin
  -- 1. Volume de impressão do setor
  if cnae ~ '(manuten[cç][aã]o de computadores|suprimentos de inform|com[eé]rcio.*inform[aá]tica|aluguel de m[aá]quinas e equipamentos para escrit|outsourcing)' then
    p_setor := 4; m := array_append(m, '⚠ Possível concorrente ou revenda de informática');
  elsif seg ~ '(transporte rodovi[aá]rio de carga|armaz[eé]n|dep[oó]sitos? de mercad|carga e descarga|agenciamento de carga|despach|aduaneir|log[ií]stic|navega[cç][aã]o|terminais|terminal|atacadist|distribuidor|transportadora|cargas)' then
    p_setor := 30; m := array_append(m, 'Logística/atacado: DANFE, CT-e, MDF-e, romaneios e etiquetas todo dia');
    oferta := 'Oferta: outsourcing laser de alto volume + impressoras térmicas de etiqueta + coletores/notebooks';
  elsif seg ~ '(hospital|cl[ií]nica|laborat[oó]rio|diagn[oó]stic|imagem|sa[uú]de|m[eé]dic|odonto|oncol|hemo|fisioterap|maternidade|radiolog)' then
    p_setor := 28; m := array_append(m, 'Saúde: laudos, receitas, prontuários, pulseiras e etiquetas');
    oferta := 'Oferta: outsourcing para laudos/recepção + impressoras de pulseira e etiqueta + locação de PCs';
  elsif l.categoria = 'Indústria (PIM)' or cnae ~ '(^| )fabrica[cç][aã]o|ind[uú]stria de transforma|montagem' then
    if cnae ~ '(padaria|confeitaria|sob medida|sob encomenda)' then
      p_setor := 8;
    else
      p_setor := 27; m := array_append(m, 'Indústria: NFs, ordens de produção, etiquetas, almoxarifado e muitos PCs');
      oferta := 'Oferta: outsourcing por página na fábrica e escritório + locação de PCs/notebooks';
    end if;
  elsif seg ~ '(educa|escola|ensino|faculdade|universidade|col[eé]gio|\mcursos?\M|treinamento)' then
    p_setor := 22; m := array_append(m, 'Educação: secretaria, provas e laboratórios de informática');
    oferta := 'Oferta: locação de PCs para laboratórios + multifuncionais para secretaria';
  elsif seg ~ '(jur[ií]dic|advoca|contab|cart[oó]rio|despachante|prepara[cç][aã]o de documentos|apoio administrativo|seguro|banco|financeir|cr[eé]dito|imobili|engenharia|arquitet|consultor|auditor|call center|teleatendimento|recursos humanos|sele[cç][aã]o)' then
    p_setor := 22; m := array_append(m, 'Escritório: contratos, relatórios e muitas estações de trabalho');
    oferta := 'Oferta: multifuncionais por página + locação de notebooks';
  elsif seg ~ '(administra[cç][aã]o p[uú]blica|prefeitura|secretaria de estado|governo|tribunal|minist[eé]rio)' then
    p_setor := 18; m := array_append(m, 'Órgão público: grande volume, compra por licitação');
  elsif seg ~ '(supermercado|hipermercado|magazine|lojas de departamento|concession[aá]ri|com[eé]rcio a varejo de autom[oó]veis)' then
    p_setor := 16; m := array_append(m, 'Comércio de grande porte: NF, contratos e retaguarda');
  elsif seg ~ '(constru|obras|incorpora)' then
    p_setor := 14; m := array_append(m, 'Construção: projetos, medições e escritório de obra');
  elsif seg ~ '(fotoc[oó]pia|gr[aá]fic|editorial|impress)' then
    p_setor := 12; m := array_append(m, 'Gráfica/copiadora: usa equipamentos de produção');
  elsif seg ~ '(cabeleireir|est[eé]tica|beleza|restaurante|lanchonete|ambulante|alimentos preparados|t[aá]xi|fotografia|produ[cç][aã]o musical|padaria|animais|dom[eé]stic|vestu[aá]rio|armarinho|cosm[eé]tic)' then
    p_setor := 2; m := array_append(m, '⚠ Setor com pouca impressão e poucos PCs');
  elsif seg ~ '(com[eé]rcio|varej)' then
    p_setor := 9;
  else
    p_setor := 8;
  end if;

  -- 2. Porte e capacidade de pagamento
  if tem_rf then
    if l.rf_mei then m := array_append(m, '⚠ MEI: porte mínimo para contrato');
    elsif l.rf_porte ilike 'DEMAIS%' then p_porte := 15; m := array_append(m, 'Porte médio/grande na Receita');
    elsif l.rf_porte ilike '%PEQUENO%' or l.rf_porte = 'EPP' then p_porte := 9; m := array_append(m, 'Empresa de pequeno porte');
    elsif l.rf_porte ilike '%MICRO%' or l.rf_porte = 'ME' then p_porte := 4; m := array_append(m, 'Microempresa');
    end if;
    if coalesce(l.rf_natureza_juridica, '') ilike '%anônima%' then p_porte := p_porte + 2; m := array_append(m, 'Sociedade anônima'); end if;
  elsif l.categoria = 'Indústria (PIM)' then p_porte := 14; m := array_append(m, 'Indústria do PIM (porte presumido)');
  elsif l.categoria = 'Saúde' then p_porte := 9;
  elsif l.categoria = 'CRM' then p_porte := 8;
  else p_porte := 3;
  end if;
  if cap >= 10000000 then p_porte := p_porte + 10; m := array_append(m, 'Capital social ≥ R$ 10 mi');
  elsif cap >= 1000000 then p_porte := p_porte + 8; m := array_append(m, 'Capital social ≥ R$ 1 mi');
  elsif cap >= 200000 then p_porte := p_porte + 5; m := array_append(m, 'Capital social ≥ R$ 200 mil');
  elsif cap >= 50000 then p_porte := p_porte + 2;
  elsif cap > 0 and cap < 10000 then p_porte := p_porte - 2; m := array_append(m, '⚠ Capital social baixo');
  end if;
  p_porte := least(25, p_porte);

  -- 3. Multiunidade
  if fil >= 10 then p_rede := 15; m := array_append(m, 'Rede com ' || fil || ' filiais: contrato corporativo');
  elsif fil >= 3 then p_rede := 11; m := array_append(m, fil || ' filiais: padronizar o parque em todas');
  elsif fil >= 1 then p_rede := 6; m := array_append(m, fil || ' filial(is) além da matriz');
  end if;
  if filial then p_rede := p_rede + 4; m := array_append(m, 'Unidade filial: confirmar se a compra é decidida na matriz'); end if;
  p_rede := least(15, p_rede);
  if fil >= 3 and oferta is not null then oferta := oferta || ' + contrato único multiunidades'; end if;

  -- 4. Risco do contrato
  if tem_rf then
    if l.rf_data_abertura is not null then
      idade := extract(year from age(current_date, l.rf_data_abertura));
      if idade >= 10 then p_risco := 10; m := array_append(m, idade || ' anos de mercado');
      elsif idade >= 5 then p_risco := 7;
      elsif idade >= 3 then p_risco := 4;
      else m := array_append(m, '⚠ Empresa com menos de 3 anos: pedir análise de crédito');
      end if;
    end if;
    if l.rf_mei then p_risco := p_risco - 8; end if;
    if coalesce(l.rf_situacao, '') not ilike 'ATIVA%' then p_risco := p_risco - 45; m := array_append(m, '⚠ Situação na Receita: ' || l.rf_situacao); end if;
  else
    p_risco := 5;
  end if;
  if seg ~ 'recupera[cç][aã]o judicial' then p_risco := p_risco - 20; m := array_append(m, '⚠ Em recuperação judicial: risco de crédito para locação'); end if;

  -- 5. Acesso e momento
  if l.prioridade = 'A' then p_acesso := p_acesso + 6; m := array_append(m, 'Prioridade A na base');
  elsif l.prioridade = 'B' then p_acesso := p_acesso + 3;
  end if;
  if coalesce(l.telefone, l.whatsapp) is not null then p_acesso := p_acesso + 2; else m := array_append(m, '⚠ Sem telefone'); end if;
  if l.email is not null then p_acesso := p_acesso + 2; end if;
  if l.contato_nome is not null then p_acesso := p_acesso + 2; end if;
  if coalesce(l.contato_cargo, '') ~* '\m(ti|tecnologia|infra|compras|suprimento|administrativ|financeir|diretor|gerente|propriet|s[oó]cio|ceo|coordenador|facilities)' then
    p_acesso := p_acesso + 3; m := array_append(m, 'Contato é decisor (' || l.contato_cargo || ')');
  end if;
  if l.etapa not in ('Prospecção', 'Novo Lead', 'Perdido') then p_acesso := p_acesso + 5; m := array_append(m, 'Já em andamento no funil'); end if;
  if l.etapa = 'Perdido' then p_acesso := p_acesso - 20; end if;

  if oferta is not null and p_risco > -20 then m := array_append(m, oferta); end if;

  score := greatest(0, least(100, round(p_setor + p_porte + p_rede + p_risco + p_acesso)))::int;
  qualificacao := case when score >= 70 then 'A' when score >= 55 then 'B' when score >= 40 then 'C' else 'D' end;
  motivos := array_to_string(m, ' · ');
  return next;
end $$;

select public.recalcular_scores();
