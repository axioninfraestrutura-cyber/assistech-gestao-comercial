// Camada de dados (Supabase)
const sb = window.supabase.createClient(APP_CONFIG.SUPABASE_URL, APP_CONFIG.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
});

const Estado = {
  usuario: null,     // auth user
  perfil: null,      // linha de perfis
  equipe: [],        // perfis aprovados
};

function chk({ data, error, count }) { if (error) throw error; return count !== undefined && count !== null ? { data, count } : data; }

const Dados = {
  async carregarPerfil() {
    const { data, error } = await sb.from('perfis').select('*').eq('id', Estado.usuario.id).maybeSingle();
    if (error) throw error;
    Estado.perfil = data;
    return data;
  },
  async carregarEquipe() {
    Estado.equipe = chk(await sb.from('perfis').select('id,nome,email,papel,aprovado,modulos,telefone,foto_url,created_at').order('nome'));
    return Estado.equipe;
  },
  nomeUsuario(id) { const p = Estado.equipe.find(x => x.id === id); return p ? p.nome : null; },
  nomeResp(l) { return (l.responsavel_id && this.nomeUsuario(l.responsavel_id)) || l.responsavel_nome || null; },
  opcoesResponsavel() { return Estado.equipe.filter(p => p.aprovado).map(p => ({ v: p.id, t: p.nome })); },

  // ---------- Leads ----------
  consultaLeads(f = {}, colunas = '*', opts = {}) {
    let q = sb.from('leads').select(colunas, opts);
    if (f.q) {
      const t = termoBusca(f.q);
      if (t) q = q.or(['empresa','nome_fantasia','cnpj','contato_nome','email','telefone','segmento'].map(c => `${c}.ilike."*${t}*"`).join(','));
    }
    if (f.etapa === 'abertos') q = q.not('etapa', 'in', '("Prospecção","Fechado","Perdido")');
    else if (f.etapa === 'abertosEProsp') q = q.not('etapa', 'in', '("Fechado","Perdido")');
    else if (f.etapa === 'funil') q = q.neq('etapa', 'Prospecção');
    else if (f.etapa) q = q.eq('etapa', f.etapa);
    if (f.categoria) q = q.eq('categoria', f.categoria);
    if (f.prioridade) q = q.eq('prioridade', f.prioridade);
    if (f.qualificacao) q = q.eq('qualificacao', f.qualificacao);
    if (f.score_min !== '' && f.score_min != null && !isNaN(f.score_min)) q = q.gte('score', Number(f.score_min));
    if (f.score_max !== '' && f.score_max != null && !isNaN(f.score_max)) q = q.lte('score', Number(f.score_max));
    if (f.unidade === 'Matriz') q = q.or('tipo_unidade.eq.Matriz,and(tipo_unidade.is.null,rf_matriz.eq.true)');
    else if (f.unidade === 'Filial') q = q.or('tipo_unidade.eq.Filial,and(tipo_unidade.is.null,rf_matriz.eq.false)');
    if (f.filiais === 'com') q = q.gte('qtd_filiais', 1); else if (f.filiais === 'sem') q = q.or('qtd_filiais.is.null,qtd_filiais.eq.0');
    if (f.situacao) q = q.eq('situacao', f.situacao);
    if (f.segmento) q = q.eq('segmento', f.segmento);
    if (f.responsavel === 'me') q = q.eq('responsavel_id', Estado.usuario.id);
    else if (f.responsavel === 'none') q = q.is('responsavel_id', null).is('responsavel_nome', null);
    else if (f.responsavel && f.responsavel.startsWith('nome:')) q = q.eq('responsavel_nome', f.responsavel.slice(5));
    else if (f.responsavel) q = q.eq('responsavel_id', f.responsavel);
    if (f.prazo === 'vencidos') q = q.lt('data_proxima_acao', inicioDoDia().toISOString()).not('etapa', 'in', '("Fechado","Perdido")');
    else if (f.prazo === 'hoje') q = q.gte('data_proxima_acao', inicioDoDia().toISOString()).lte('data_proxima_acao', fimDoDia().toISOString());
    else if (f.prazo === 'semana') { const fim = new Date(); fim.setDate(fim.getDate() + 7); q = q.gte('data_proxima_acao', inicioDoDia().toISOString()).lte('data_proxima_acao', fim.toISOString()); }
    else if (f.prazo === 'sem') q = q.is('data_proxima_acao', null).not('etapa', 'in', '("Prospecção","Fechado","Perdido")');
    // Período: entrou na etapa (etapa_em), incluído (created_at) ou alterado (updated_at) entre pde e pate
    if (['etapa_em', 'created_at', 'updated_at'].includes(f.pcampo)) { if (f.pde) q = q.gte(f.pcampo, f.pde); if (f.pate) q = q.lte(f.pcampo, f.pate); }
    return q;
  },
  async buscarLeads(f = {}, pagina = 0, porPagina = 50) {
    let q = this.consultaLeads(f, '*', { count: 'exact' });
    const ordem = f.ordem || 'updated_at';
    q = q.order(ordem, { ascending: !!f.asc, nullsFirst: false }).order('id', { ascending: true });
    q = q.range(pagina * porPagina, pagina * porPagina + porPagina - 1);
    const { data, error, count } = await q;
    if (error) throw error;
    return { data, count };
  },
  async todosLeads(f = {}) {
    const out = []; let i = 0; const passo = 1000;
    while (true) {
      const { data, error } = await this.consultaLeads(f).order('id').range(i, i + passo - 1);
      if (error) throw error;
      out.push(...data); if (data.length < passo) break; i += passo;
    }
    return out;
  },
  async obterLead(id) {
    const [lead, contatos, atividades, historico] = await Promise.all([
      sb.from('leads').select('*').eq('id', id).single(),
      sb.from('contatos').select('*').eq('lead_id', id).order('principal', { ascending: false }).order('id'),
      sb.from('atividades').select('*').eq('lead_id', id).order('data_hora', { ascending: false }),
      sb.from('historico').select('*').eq('lead_id', id).order('created_at', { ascending: false }).order('id', { ascending: false }),
    ]);
    return { lead: chk(lead), contatos: chk(contatos), atividades: chk(atividades), historico: chk(historico) };
  },
  async salvarLead(id, campos) { return chk(await sb.from('leads').update(campos).eq('id', id).select().single()); },
  async atualizarLeads(ids, campos) {
    for (let i = 0; i < ids.length; i += 200) chk(await sb.from('leads').update(campos).in('id', ids.slice(i, i + 200)));
  },
  async criarLead(campos) {
    const l = chk(await sb.from('leads').insert(campos).select().single());
    await this.registrar(l.id, 'Nota', 'Lead cadastrado manualmente.');
    return l;
  },
  async excluirLead(id) { chk(await sb.from('leads').delete().eq('id', id)); },
  async registrar(lead_id, tipo, descricao) {
    return chk(await sb.from('historico').insert({ lead_id, tipo, descricao }).select().single());
  },
  async excluirHistorico(id) { chk(await sb.from('historico').delete().eq('id', id)); },
  async segmentos() {
    // lista distinta de segmentos (para filtro)
    const out = new Set(); let i = 0;
    while (true) {
      const { data, error } = await sb.from('leads').select('segmento').not('segmento', 'is', null).order('id').range(i, i + 999);
      if (error) throw error; data.forEach(r => out.add(r.segmento)); if (data.length < 1000) break; i += 1000;
    }
    return Array.from(out).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  },

  // ---------- Contatos ----------
  async salvarContato(c) {
    if (c.id) { const { id, ...r } = c; return chk(await sb.from('contatos').update(r).eq('id', id).select().single()); }
    return chk(await sb.from('contatos').insert(c).select().single());
  },
  async excluirContato(id) { chk(await sb.from('contatos').delete().eq('id', id)); },

  // ---------- Atividades / agenda ----------
  async atividadesPeriodo(ini, fim, resp) {
    let q = sb.from('atividades').select('*, leads(id,empresa,telefone,etapa)').gte('data_hora', ini.toISOString()).lte('data_hora', fim.toISOString()).order('data_hora');
    if (resp === 'me') q = q.eq('responsavel_id', Estado.usuario.id); else if (resp) q = q.eq('responsavel_id', resp);
    return chk(await q);
  },
  async atividadesVencidas(resp) {
    let q = sb.from('atividades').select('*, leads(id,empresa,telefone,etapa)').eq('status', 'Agendada').lt('data_hora', new Date().toISOString()).order('data_hora').limit(100);
    if (resp === 'me') q = q.eq('responsavel_id', Estado.usuario.id); else if (resp) q = q.eq('responsavel_id', resp);
    return chk(await q);
  },
  async salvarAtividade(a) {
    const novo = !a.id;
    let r;
    if (a.id) { const { id, leads, ...campos } = a; r = chk(await sb.from('atividades').update(campos).eq('id', id).select().single()); }
    else r = chk(await sb.from('atividades').insert(a).select().single());
    if (novo && r.lead_id) {
      await this.registrar(r.lead_id, 'Atividade', `${r.tipo} agendado(a) para ${fmtDataHora(r.data_hora)}: ${r.titulo}`);
      // A atividade agendada passa a ser a próxima ação do lead quando for a mais próxima
      const { data: l } = await sb.from('leads').select('data_proxima_acao').eq('id', r.lead_id).single();
      if (!l?.data_proxima_acao || new Date(l.data_proxima_acao) < new Date() || new Date(r.data_hora) < new Date(l.data_proxima_acao)) {
        await sb.from('leads').update({ proxima_acao: r.titulo, data_proxima_acao: r.data_hora }).eq('id', r.lead_id);
      }
    }
    return r;
  },
  async concluirAtividade(a, resultado) {
    const r = chk(await sb.from('atividades').update({ status: 'Concluída', resultado }).eq('id', a.id).select().single());
    if (r.lead_id) {
      await this.registrar(r.lead_id, r.tipo, `${r.tipo} concluído(a): ${r.titulo}${resultado ? '\nResultado: ' + resultado : ''}`);
      await sb.from('leads').update({ data_ultimo_contato: new Date().toISOString() }).eq('id', r.lead_id);
    }
    return r;
  },
  async excluirAtividade(id) { chk(await sb.from('atividades').delete().eq('id', id)); },

  // ---------- Dashboard ----------
  // per (opcional): { de, ate } em ISO. Etapas contam quem ENTROU na etapa no período; a qualificação conta os leads incluídos no período.
  async resumo(resp, per) {
    const contar = async (f) => { const { count, error } = await this.consultaLeads({ ...f, responsavel: resp }, 'id', { count: 'exact', head: true }); if (error) throw error; return count; };
    const noPer = campo => per ? { pcampo: campo, pde: per.de, pate: per.ate } : {};
    const porEtapa = {};
    await Promise.all(ETAPAS.map(async e => { porEtapa[e] = await contar({ etapa: e, ...noPer('etapa_em') }); }));
    const [vencidos, hoje, semProx, incluidos, alterados] = await Promise.all([contar({ prazo: 'vencidos' }), contar({ prazo: 'hoje' }), contar({ prazo: 'sem' }),
      per ? contar(noPer('created_at')) : null, per ? contar(noPer('updated_at')) : null]);
    // o servidor devolve no máximo 1000 linhas por vez: soma de 1000 em 1000
    const valores = [];
    for (let i = 0; ; i += 1000) {
      const r = chk(await this.consultaLeads({ etapa: 'abertos', responsavel: resp, ...noPer('etapa_em') }, 'id, valor_estimado').not('valor_estimado', 'is', null).order('id').range(i, i + 999)) || [];
      valores.push(...r); if (r.length < 1000) break;
    }
    const valorAberto = valores.reduce((s, r) => s + Number(r.valor_estimado || 0), 0);
    const porQualif = {};
    await Promise.all(['A', 'B', 'C', 'D'].map(async x => { porQualif[x] = await contar({ qualificacao: x, ...noPer('created_at') }); }));
    return { porEtapa, vencidos, hoje, semProx, valorAberto, porQualif, incluidos, alterados };
  },
  async melhoresLeads(resp, n = 8) {
    return chk(await this.consultaLeads({ etapa: 'abertosEProsp', responsavel: resp }, 'id,empresa,segmento,categoria,etapa,score,qualificacao,score_motivos,telefone').order('score', { ascending: false, nullsFirst: false }).limit(n));
  },
  async porCategoria() { return chk(await sb.from('v_categorias').select('*')); },
  async porResponsavel() { return chk(await sb.from('v_responsaveis').select('*').order('total', { ascending: false })); },
  async ultimasInteracoes(n = 12, per) {
    let q = sb.from('historico').select('*, leads(id,empresa)').not('tipo', 'eq', 'Importação');
    if (per) q = q.gte('created_at', per.de).lte('created_at', per.ate);
    return chk(await q.order('created_at', { ascending: false }).limit(n));
  },

  // ---------- Portais / plataformas ----------
  async portais() { return chk(await sb.from('portais_fornecedor').select('*').order('id')); },
  async salvarPortal(p) {
    if (p.id) { const { id, ...r } = p; return chk(await sb.from('portais_fornecedor').update(r).eq('id', id).select().single()); }
    return chk(await sb.from('portais_fornecedor').insert(p).select().single());
  },
  async excluirPortal(id) { chk(await sb.from('portais_fornecedor').delete().eq('id', id)); },
  async plataformas() { return chk(await sb.from('plataformas_compras').select('*').order('id')); },
  async salvarPlataforma(p) {
    if (p.id) { const { id, ...r } = p; return chk(await sb.from('plataformas_compras').update(r).eq('id', id).select().single()); }
    return chk(await sb.from('plataformas_compras').insert(p).select().single());
  },
  async excluirPlataforma(id) { chk(await sb.from('plataformas_compras').delete().eq('id', id)); },

  // ---------- Equipe ----------
  async salvarPerfil(id, campos) { return chk(await sb.from('perfis').update(campos).eq('id', id).select().single()); },
  // Remove a pessoa por completo (login + perfil), liberando o e-mail para um novo cadastro
  async excluirPerfil(id) {
    const { data, error } = await sb.functions.invoke('equipe', { body: { acao: 'excluir', id } });
    if (error) { let msg = error.message; try { msg = (await error.context.json()).erro || msg; } catch { /* mensagem padrão */ } throw new Error(msg); }
    if (data?.erro) throw new Error(data.erro);
  },
};
