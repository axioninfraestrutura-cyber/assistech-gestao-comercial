// AssisPrint Técnicos (app): telas próprias do celular.
// - Os dados ficam guardados em memória: trocar de aba, buscar e voltar de um chamado é instantâneo;
//   a atualização com o servidor acontece por trás, sem tela de "Carregando".
// - Abrir chamado em tela cheia (empresa → impressora → tipo → toner → contato → fotos).
// - Equipamentos com busca por ativo, modelo, série, IP, setor ou empresa.

const saudacao = () => { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };
const juntarUnicos = l => l.filter((x, i) => x && l.findIndex(y => String(y).toLowerCase() === String(x).toLowerCase()) === i);

const AppTec = {
  dados: null,         // { chs, eqs, clis, sups, quando }
  carregando: null,

  // Busca tudo de uma vez (4 consultas em paralelo). Com cache novo (< 20 s) e sem "forcar", não vai ao servidor.
  async carregar(forcar = false) {
    if (!forcar && this.dados && Date.now() - this.dados.quando < 20000) return this.dados;
    if (this.carregando) return this.carregando;
    document.body.classList.add('app-sincronizando');
    this.carregando = Promise.all([
      sb.from('chamados').select('*').order('created_at', { ascending: false }).limit(600).then(chk),
      sb.from('equipamentos').select('*').eq('ativo', true).then(chk),
      sb.rpc('tec_clientes').then(r => chk(r) || []),   // técnico: só as empresas dos chamados dele (nome, endereço e telefone)
      sb.from('suprimentos').select('equipamento_id,nome,cor,percentual,nivel').then(chk),
      Parque.carregar(),   // computadores, notebooks e monitores (com situação do agente)
    ]).then(([chs, eqs, clis, sups, ats]) => (this.dados = { chs, eqs, clis, sups, ats, quando: Date.now() }))
      .finally(() => { this.carregando = null; document.body.classList.remove('app-sincronizando'); });
    return this.carregando;
  },
  mapas() {
    const d = this.dados;
    return { eqMap: Object.fromEntries(d.eqs.map(x => [x.id, x])), cliMap: Object.fromEntries(d.clis.map(x => [x.id, x])), atMap: Object.fromEntries((d.ats || []).map(x => [x.id, x])),
      supPor: d.sups.reduce((m, s) => ((m[s.equipamento_id] ||= []).push(s), m), {}) };
  },
  // Mostra na hora o que já tem; se estava velho (ou mudou algo no servidor), atualiza por trás e redesenha só a lista.
  async comDados(desenhar, forcar) {
    if (this.dados && !forcar) { desenhar(); if (Date.now() - this.dados.quando > 20000) this.carregar(true).then(() => this.redesenhar?.()); return; }
    await this.carregar(true); desenhar();
  },
  estado(chave, padrao) { try { return { ...padrao, ...JSON.parse(sessionStorage.getItem(chave) || '{}') }; } catch { return { ...padrao }; } },
  guardar(chave, v) { sessionStorage.setItem(chave, JSON.stringify(v)); },
  norm: s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(),

  // ============================== Chamados ==============================
  async chamados(forcar) {
    await this.comDados(() => this.telaChamados(), forcar);
  },
  telaChamados() {
    const st = this.estado('app_ch', { aba: 'abertos', busca: '', tipo: '', cli: '', sit: '' });
    const { clis } = this.dados;
    const abas = ehTecnico() ? [['abertos', 'Para atender'], ['Concluído', 'Finalizados'], ['todos', 'Todos']] : [['abertos', 'Abertos'], ['meus', 'Meus'], ['Concluído', 'Finalizados'], ['todos', 'Todos']];
    const filtrosAtivos = !!(st.tipo || st.cli || st.sit);
    vista().innerHTML = `
      <div class="app-cab app-cab-ola"><div><small class="app-ola">${saudacao()}, ${esc((Est.eu?.nome || '').split(' ')[0])}</small><h1>${ehTecnico() ? 'Meus chamados' : 'Chamados'}</h1></div>${ehTecnico() ? '' : '<a class="btn btn-primario" href="#/novo">+ Abrir chamado</a>'}</div>
      <div class="app-resumo" id="app-resumo"></div>
      <input id="app-busca" class="app-busca" type="search" aria-label="Buscar" value="${esc(st.busca)}" placeholder="Buscar nº, empresa, contato ou impressora" autocomplete="off" enterkeyhint="search">
      <div class="app-abas" role="tablist">${abas.map(([v, t]) => `<button role="tab" data-aba="${v}" class="${st.aba === v ? 'ativa' : ''}">${t}<span class="app-qtd" data-qtd="${v}"></span></button>`).join('')}</div>
      <details class="app-filtros"${filtrosAtivos ? ' open' : ''}><summary>Filtros</summary>
        <div class="app-filtros-campos">
          <label class="campo">Situação<select id="app-f-sit">${opcoes(SITUACOES_CH, st.sit)}</select></label>
          <label class="campo">Tipo<select id="app-f-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], st.tipo)}</select></label>
          <label class="campo">Empresa<select id="app-f-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(st.cli || ''))}</select></label>
        </div></details>
      <div class="app-contagem" id="app-contagem"></div>
      <div id="app-toner"></div>
      <div class="app-cartoes" id="app-cartoes"></div>`;
    const salvar = () => this.guardar('app_ch', st);
    $$('[data-aba]').forEach(b => b.onclick = () => { st.aba = b.dataset.aba; salvar(); $$('[data-aba]').forEach(x => x.classList.toggle('ativa', x === b)); this.cartoesChamados(st); window.scrollTo({ top: 0 }); });
    $('#app-f-sit').onchange = ev => { st.sit = ev.target.value; salvar(); this.cartoesChamados(st); };
    $('#app-f-tipo').onchange = ev => { st.tipo = ev.target.value; salvar(); this.cartoesChamados(st); };
    $('#app-f-cli').onchange = ev => { st.cli = ev.target.value; salvar(); this.cartoesChamados(st); };
    const busca = $('#app-busca');
    let quadro = 0;
    busca.oninput = () => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = busca.value; salvar(); this.cartoesChamados(st); }); };
    busca.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); busca.blur(); const um = $$('#app-cartoes .app-card'); if (um.length === 1) location.hash = '#/chamado?id=' + um[0].dataset.ch; } };
    // cliques: um único "ouvinte" para a lista inteira (mais leve que um por cartão)
    $('#app-cartoes').onclick = ev => {
      const b = ev.target.closest('[data-atender], [data-finalizar]'), ach = id => this.dados.chs.find(c => c.id === +id);
      if (b?.dataset.atender) return Chamados.atender(ach(b.dataset.atender));
      if (b?.dataset.finalizar) return Chamados.finalizar(ach(b.dataset.finalizar));
      if (ev.target.closest('a, button')) return;
      const card = ev.target.closest('.app-card'); if (card) location.hash = '#/chamado?id=' + card.dataset.ch;
    };
    this.redesenhar = () => { if (document.getElementById('app-cartoes')) this.cartoesChamados(st); };
    $('#app-resumo').onclick = ev => { const b = ev.target.closest('[data-ir-aba]'); if (b) $(`[data-aba="${b.dataset.irAba}"]`)?.click(); };
    this.cartoesChamados(st, true);
  },
  cartoesChamados(st, primeira = false) {
    const { chs } = this.dados, { eqMap, cliMap, atMap } = this.mapas(), eu = Est.usuario?.id;
    const termo = this.norm(st.busca.trim()), dig = st.busca.replace(/\D/g, ''), numBusca = +(st.busca.replace(/^\s*n[º°o.]*\s*/i, '').replace(/\D/g, '') || 0);
    const porAba = { abertos: c => c.status !== 'Concluído', meus: c => c.atendente_id === eu && c.status !== 'Concluído', 'Concluído': c => c.status === 'Concluído', todos: () => true };
    const filtrar = c => (!st.tipo || c.tipo === st.tipo) && (!st.cli || c.cliente_id === +st.cli);
    const casa = c => { if (!termo) return true; if (numBusca && c.id === numBusca) return true; const e = eqMap[c.equipamento_id] || {}, at = atMap[c.ativo_id];
      return this.norm([numCh(c.id), cliMap[c.cliente_id]?.nome, c.contato_nome, c.solicitante, c.descricao, c.tipo, c.atendente_nome, e.apelido, e.modelo, e.setor, e.numero_ativo && 'ativo ' + e.numero_ativo, e.serie,
        at && [nomeAtivo(at), at.patrimonio && 'ativo ' + at.patrimonio, at.hostname, at.serie, at.setor].join(' ')].join(' ')).includes(termo)
        || (dig.length >= 4 && [c.contato_telefone, c.contato_whatsapp].some(t => String(t || '').replace(/\D/g, '').includes(dig))); };
    // quantidade em cada aba (com os mesmos filtros)
    for (const [aba, fn] of Object.entries(porAba)) { const el = $(`[data-qtd="${aba}"]`); if (el) { const n = chs.filter(c => fn(c) && filtrar(c) && casa(c)).length; el.textContent = aba === 'todos' || !n ? '' : n; } }
    // com busca, procura em todos os chamados
    const sit = situacaoCh(st.sit);
    const lista = chs.filter(c => (termo || sit ? true : porAba[st.aba](c)) && (!sit || sit.f(c)) && filtrar(c) && casa(c)).sort((a, b) => (b.id === numBusca) - (a.id === numBusca));
    $('#app-contagem').textContent = sit && !termo ? `${lista.length} chamado${lista.length === 1 ? '' : 's'} · ${sit.t.toLowerCase()} (em todos os status)` : termo ? `${lista.length} encontrado${lista.length === 1 ? '' : 's'} em todos os chamados` : `${lista.length} chamado${lista.length === 1 ? '' : 's'}`;
    $('#app-toner').innerHTML = st.tipo === 'Toner' ? Chamados.resumoToner(lista, cliMap, eqMap) : '';
    const rotStatus = s => s === 'Concluído' ? 'Finalizado' : s === 'Aberto' ? 'Aguardando' : s;
    const resumo = c => { const t = tonersDo(c); if (!t) return esc(c.tipo);
      return `Toner · ${Object.entries(t.porCor).map(([k, n]) => `${n} ${k === 'nao_informado' ? 'sem cor informada' : nomeCor(k).toLowerCase()}${c.toner?.modelos?.[k] ? ' (' + esc(c.toner.modelos[k]) + ')' : ''}`).join(', ')}`; };
    // resumo do dia (com os mesmos filtros de tipo e empresa)
    const hoje = new Date().toDateString(), vis = chs.filter(filtrar);
    const nAg = vis.filter(c => c.status === 'Aberto').length, nAt = vis.filter(c => c.status === 'Em atendimento').length;
    const nHoje = vis.filter(c => c.status === 'Concluído' && new Date(c.concluido_em || c.updated_at || 0).toDateString() === hoje).length;
    $('#app-resumo').innerHTML = `<button type="button" class="rs-ag" data-ir-aba="abertos"><b>${nAg}</b><span>Aguardando</span></button>
      <button type="button" class="rs-at" data-ir-aba="abertos"><b>${nAt}</b><span>Em atendimento</span></button>
      <button type="button" class="rs-ok" data-ir-aba="Concluído"><b>${nHoje}</b><span>Finalizados hoje</span></button>`;
    const quando = d => { const x = new Date(d), h = x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return (x.toDateString() === hoje ? 'Hoje' : x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })) + ', ' + h; };
    const html = lista.slice(0, 150).map(c => { const e = eqMap[c.equipamento_id], at = atMap[c.ativo_id];
      const equip = at ? juntarUnicos([nomeAtivo(at), at.patrimonio && 'Ativo ' + at.patrimonio, at.setor]) : e ? juntarUnicos([nomeEquip(e), e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor]) : [];
      const contato = c.contato_nome || c.solicitante;
      return `<article class="app-card st-${STATUS_CHAMADO.indexOf(c.status)}${c.id === numBusca ? ' achado' : ''}" data-ch="${c.id}">
        <div class="app-card-topo"><span class="app-num">${numCh(c.id)}</span><span class="app-quando">${quando(c.created_at)}</span><span class="app-st">${rotStatus(c.status)}</span></div>
        <div class="app-empresa">${esc(cliMap[c.cliente_id]?.nome || '')}</div>
        <div class="app-linha-tipo">${c.garantia_vezes && c.status !== 'Concluído' ? '<span class="app-gar">Garantia</span>' : ''}<span class="app-tipo">${resumo(c)}</span>${equip.length ? `<span class="app-equip">${esc(equip.join(' · '))}</span>` : ''}</div>
        ${c.descricao && c.tipo !== 'Toner' ? `<p class="app-desc">${esc(c.descricao)}</p>` : ''}
        ${contato || c.fotos?.length || c.atendente_nome ? `<div class="app-rodape-card">
          ${contato ? `<span>${esc(contato)}</span>` : ''}${c.fotos?.length ? `<span>${c.fotos.length} foto${c.fotos.length > 1 ? 's' : ''}</span>` : ''}
          ${c.atendente_nome ? `<span class="app-tec">${c.status === 'Aberto' ? (c.atendente_id === eu ? '<b>Direcionado para você</b>' : `Direcionado para <b>${esc(c.atendente_nome)}</b>`) : `${c.status === 'Concluído' ? 'Atendido por' : 'Com'} <b>${esc(c.atendente_nome)}</b>`}</span>` : ''}</div>` : ''}
        ${c.status !== 'Concluído' || c.contato_whatsapp ? `<div class="app-botoes">
          ${c.status === 'Aberto' ? `<button class="btn btn-primario" data-atender="${c.id}">${rotAtender(c)}</button>` : c.status === 'Em atendimento' ? `<button class="btn btn-sucesso" data-finalizar="${c.id}">Finalizar</button>` : ''}
          ${c.contato_whatsapp ? `<a class="btn" href="${whatsChamado(c.contato_whatsapp)}" target="_blank" rel="noopener">WhatsApp</a>` : c.contato_telefone ? `<a class="btn" href="tel:${digitosFmt(c.contato_telefone)}">Ligar</a>` : ''}
        </div>` : ''}
      </article>`; }).join('');
    const alvo = $('#app-cartoes');
    alvo.classList.toggle('entrando', primeira);
    alvo.innerHTML = html || `<div class="app-vazio">${termo ? 'Nada encontrado.' : st.aba === 'meus' ? 'Você não tem chamados em atendimento.' : 'Nenhum chamado aqui.'}</div>`;
  },

  // ============================== Equipamentos ==============================
  async equipamentos(forcar) {
    await this.comDados(() => this.telaEquipamentos(), forcar);
  },
  // Duas listas: impressoras e computadores/notebooks/monitores (parque de TI)
  telaEquipamentos() {
    const st = this.estado('app_eq', { grupo: 'imp', busca: '', filtro: '', filtroTi: '' });
    const FILTROS = { imp: [['', 'Todos'], ['problema', 'Com problema'], ['toner', 'Toner baixo']],
      ti: [['', 'Todos'], ['uso', 'Em uso'], ['off', 'Desligados'], ['monitor', 'Monitores']] };
    const desenhar = (primeira) => st.grupo === 'ti' ? this.cartoesAtivos(st, primeira) : this.cartoesEquip(st, primeira);
    vista().innerHTML = `
      <div class="app-cab"><h1>Equipamentos</h1></div>
      <div class="app-grupos" role="tablist">${[['imp', 'Impressoras'], ['ti', 'Computadores']].map(([v, t]) => `<button role="tab" data-grupo="${v}" class="${st.grupo === v ? 'ativa' : ''}">${t}<span>${v === 'imp' ? this.dados.eqs.length : (this.dados.ats || []).filter(a => a.situacao !== 'devolvido').length}</span></button>`).join('')}</div>
      <input id="app-busca" class="app-busca" type="search" aria-label="Buscar" value="${esc(st.busca)}" autocomplete="off" enterkeyhint="search">
      <div class="app-abas" id="app-filtros"></div>
      <div class="app-contagem" id="app-contagem"></div>
      <div class="app-cartoes" id="app-cartoes"></div>`;
    const salvar = () => this.guardar('app_eq', st);
    const filtros = () => {
      const k = st.grupo === 'ti' ? 'filtroTi' : 'filtro';
      $('#app-busca').placeholder = st.grupo === 'ti' ? 'Buscar ativo, computador, usuário, série ou empresa' : 'Buscar ativo, modelo, série, IP, setor ou empresa';
      $('#app-filtros').innerHTML = FILTROS[st.grupo].map(([v, t]) => `<button data-filtro="${v}" class="${st[k] === v ? 'ativa' : ''}">${t}</button>`).join('');
      $$('#app-filtros [data-filtro]').forEach(b => b.onclick = () => { st[k] = b.dataset.filtro; salvar(); $$('#app-filtros [data-filtro]').forEach(x => x.classList.toggle('ativa', x === b)); desenhar(); });
    };
    $$('[data-grupo]').forEach(b => b.onclick = () => { st.grupo = b.dataset.grupo; salvar(); $$('[data-grupo]').forEach(x => x.classList.toggle('ativa', x === b)); filtros(); desenhar(true); window.scrollTo({ top: 0 }); });
    filtros();
    const busca = $('#app-busca'); let quadro = 0;
    busca.oninput = () => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = busca.value; salvar(); desenhar(); }); };
    busca.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); busca.blur(); } };
    $('#app-cartoes').onclick = ev => {
      if (ev.target.closest('a, button')) return;
      const card = ev.target.closest('.app-card'); if (!card) return;
      location.hash = card.dataset.at ? '#/ativo?id=' + card.dataset.at : '#/equip?id=' + card.dataset.eq;
    };
    this.redesenhar = () => { if (document.getElementById('app-cartoes')) desenhar(); };
    desenhar(true);
  },
  // computadores, notebooks e monitores de todas as empresas
  cartoesAtivos(st, primeira = false) {
    const { cliMap } = this.mapas(), termo = this.norm(st.busca.trim());
    const abertos = new Set(this.dados.chs.filter(c => c.status !== 'Concluído' && c.ativo_id).map(c => c.ativo_id));
    const curto = u => (u || '').split('\\').pop();
    const passa = a => {
      if (a.situacao === 'devolvido') return false;
      const s = Parque.agora(a).k;
      if (st.filtroTi === 'uso' && s !== 'uso') return false;
      if (st.filtroTi === 'off' && s !== 'off') return false;
      if (st.filtroTi === 'monitor' ? a.tipo !== 'monitor' : false) return false;
      return !termo || this.norm([a.patrimonio, a.patrimonio && 'ativo ' + a.patrimonio, nomeAtivo(a), TIPOS_ATIVO[a.tipo], a.hostname, a.serie, a.usuario_logado, a.responsavel, a.setor, cliMap[a.cliente_id]?.nome].join(' ')).includes(termo);
    };
    const lista = (this.dados.ats || []).filter(passa)
      .sort((a, b) => (cliMap[a.cliente_id]?.nome || '').localeCompare(cliMap[b.cliente_id]?.nome || '') || (a.tipo === 'monitor') - (b.tipo === 'monitor')
        || String(a.patrimonio || '~').localeCompare(String(b.patrimonio || '~'), 'pt-BR', { numeric: true }));
    $('#app-contagem').textContent = `${lista.length} equipamento${lista.length === 1 ? '' : 's'}`;
    const alvo = $('#app-cartoes');
    alvo.classList.toggle('entrando', primeira);
    alvo.innerHTML = lista.slice(0, 200).map(a => { const s = Parque.agora(a), pai = a._pai;
      return `<article class="app-card app-eq app-at eqf-${{ uso: 'ok', on: 'ok', livre: 'ok', off: 'off' }[s.k] || 'neutro'}" data-at="${a.id}">
        <div class="app-card-topo"><span class="app-num">${a.patrimonio ? 'Ativo ' + esc(a.patrimonio) : 'Sem nº de ativo'}</span><span class="pq-st pq-st-${s.k}"><i></i>${esc(s.t)}</span></div>
        <div class="app-empresa app-at-nome">${Parque.ico(a.tipo)}<span>${esc(nomeAtivo(a))}</span></div>
        <div class="app-tipo">${esc(cliMap[a.cliente_id]?.nome || '')}</div>
        <div class="app-info">${esc([TIPOS_ATIVO[a.tipo], a.tipo === 'monitor' && pai ? 'em ' + (pai.hostname || nomeAtivo(pai)) : a.hostname, curto(a.usuario_logado || a.responsavel), a.setor].filter(Boolean).join(' · '))}</div>
        ${Parque.config(a) ? `<div class="app-info">${esc(Parque.config(a))}</div>` : ''}
        <div class="app-info">${a.vinculo === 'locacao' ? 'Assistech (locação)' : a.vinculo === 'cliente' ? '<b class="app-prop-cli">Próprio do cliente</b>' : '<b class="app-prop-at">Propriedade a confirmar</b>'}${a.ultimo_contato ? ' · visto ' + relativo(a.ultimo_contato) : ''}${abertos.has(a.id) ? ' · <b>chamado em aberto</b>' : ''}</div>
        ${ehTecnico() ? '' : `<div class="app-botoes"><a class="btn" href="#/novo?cli=${a.cliente_id}&at=${a.id}">Abrir chamado</a></div>`}
      </article>`; }).join('') || `<div class="app-vazio">${termo ? 'Nada encontrado.' : 'Nenhum computador cadastrado.'}</div>`;
  },
  cartoesEquip(st, primeira = false) {
    const { eqs } = this.dados, { cliMap, supPor } = this.mapas(), termo = this.norm(st.busca.trim());
    const abertos = new Set(this.dados.chs.filter(c => c.status !== 'Concluído').map(c => c.equipamento_id));
    const lista = eqs.filter(e => (!st.filtro || (st.filtro === 'problema' ? statusReal(e) !== 'ok' : (supPor[e.id] || []).some(s => s.percentual !== null && s.percentual < 10)))
        && (!termo || this.norm([e.numero_ativo && 'ativo ' + e.numero_ativo, e.numero_ativo, cliMap[e.cliente_id]?.nome, e.apelido, e.modelo, e.serie, e.ip, e.setor].join(' ')).includes(termo)))
      .sort((a, b) => (cliMap[a.cliente_id]?.nome || '').localeCompare(cliMap[b.cliente_id]?.nome || '') || String(a.numero_ativo || '').localeCompare(String(b.numero_ativo || ''), 'pt-BR', { numeric: true }));
    $('#app-contagem').textContent = `${lista.length} impressora${lista.length === 1 ? '' : 's'}`;
    const alvo = $('#app-cartoes');
    alvo.classList.toggle('entrando', primeira);
    alvo.innerHTML = lista.slice(0, 200).map(e => `<article class="app-card app-eq eqf-${{ ok: 'ok', erro: 'off', offline: 'off', semcom: 'off', desconhecido: 'neutro' }[statusReal(e)] || 'alerta'}" data-eq="${e.id}">
        <div class="app-card-topo"><span class="app-num">${e.numero_ativo ? 'Ativo ' + esc(e.numero_ativo) : 'Sem nº de ativo'}</span>${seloStatus(e)}</div>
        <div class="app-empresa">${esc(nomeEquip(e))}</div>
        <div class="app-tipo">${esc(cliMap[e.cliente_id]?.nome || '')}</div>
        <div class="app-info">${esc(juntarUnicos([nomeEquip(e), e.setor, e.serie && 'Série ' + e.serie, e.ip]).slice(1).join(' · ') || '—')}</div>
        ${(supPor[e.id] || []).some(s => s.cor) ? `<div class="app-eq-toner">${tonersCompactos(supPor[e.id])}</div>` : ''}
        <div class="app-info">${e.contador_total != null ? fmtNum(e.contador_total) + ' páginas' : 'Sem leitura'}${e.ultima_leitura_em ? ' · lido ' + relativo(e.ultima_leitura_em) : ''}${abertos.has(e.id) ? ' · <b>chamado em aberto</b>' : ''}</div>
        ${ehTecnico() ? '' : `<div class="app-botoes"><a class="btn" href="#/novo?cli=${e.cliente_id}&eq=${e.id}">Abrir chamado</a></div>`}
      </article>`).join('') || '<div class="app-vazio">Nenhuma impressora encontrada.</div>';
  },

  // ============================== Abrir chamado (tela cheia) ==============================
  async novo(p) {
    if (ehTecnico()) { location.hash = '#/chamados'; return; }   // quem abre e direciona é o responsável pelos técnicos
    if (!this.dados) await this.carregar(true);
    this.redesenhar = null;
    const { clis, eqs, chs } = this.dados;
    const st = { cli: +p.get('cli') || '', eq: +p.get('eq') || '', at: +p.get('at') || '', tipo: p.get('tipo') || (p.get('at') ? 'Manutenção' : 'Toner') };
    if (st.at && !st.cli) st.cli = (this.dados.ats || []).find(a => a.id === st.at)?.cliente_id || '';
    if (st.eq && !st.cli) st.cli = eqs.find(e => e.id === st.eq)?.cliente_id || '';
    const DESC = { Toner: 'Pedir toner', Defeito: 'Impressora com problema', 'Papel atolado': 'Papel preso', 'Manutenção': 'Computador, notebook, monitor', Suporte: 'Configuração, rede', Outro: 'Outro assunto' };
    vista().innerHTML = `
      <div class="app-novo">
        <div class="app-voltar"><button class="btn-link" id="nv-voltar">‹ Voltar</button></div>
        <h1>Abrir chamado</h1>
        <section class="app-bloco">
          <h3><b class="app-n">1</b>Empresa</h3>
          <select id="nv-cli" aria-label="Empresa">${opcoes(clis.map(c => ({ v: c.id, t: c.nome })), st.cli, 'Escolha a empresa')}</select>
        </section>
        <section class="app-bloco">
          <h3><b class="app-n">2</b>Tipo de chamado</h3>
          <div class="app-tipos" id="nv-tipos">${TIPOS_CHAMADO.map(t => `<button type="button" data-tipo="${t}" class="${t === st.tipo ? 'ativa' : ''}"><b>${t}</b><small>${DESC[t] || ''}</small></button>`).join('')}</div>
        </section>
        <section class="app-bloco">
          <h3><b class="app-n">3</b><span id="nv-eq-tit">Impressora</span></h3>
          <div id="nv-eq-sel"></div>
          <div id="nv-eq-escolher">
            <input type="search" id="nv-eq-busca" autocomplete="off" enterkeyhint="search">
            <div class="app-eqs" id="nv-eq-lista"></div>
          </div>
        </section>
        <section class="app-bloco">
          <h3><b class="app-n">4</b><span id="nv-desc-tit">Detalhes</span></h3>
          <div class="campo" id="nv-toner"><span>Quantidade de toner</span>
            <div class="app-qtds">${CORES_TONER.map(([k, n]) => `<div class="app-qtd ct-${k}" data-cor="${k}"><span>${n}</span>
              <div class="app-passo"><button type="button" data-menos="${k}" aria-label="Menos ${n}">−</button><output id="nv-q-${k}">${k === 'preto' ? 1 : 0}</output><button type="button" data-mais="${k}" aria-label="Mais ${n}">+</button></div>${ModeloToner.campo(k, 'nv')}</div>`).join('')}</div></div>
          <label class="campo"><span id="nv-desc-rot">Observação (opcional)</span><textarea id="nv-desc" rows="3"></textarea></label>
        </section>
        <section class="app-bloco">
          <h3><b class="app-n">5</b>Contato no cliente</h3>
          <label class="campo">Nome<input id="nv-nome" autocomplete="off" placeholder="Quem pediu"></label>
          <div class="app-2col">
            <label class="campo">Telefone<input id="nv-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 3611-2063"></label>
            <label class="campo">WhatsApp<input id="nv-whats" data-fmt="telefone" inputmode="tel" placeholder="(92) 9 8577-5000"></label>
          </div>
          <label class="app-check"><input type="checkbox" id="nv-mesmo"> WhatsApp é o mesmo número do telefone</label>
        </section>
        <section class="app-bloco">
          <h3>Fotos <small class="muted">(opcional, até ${MAX_FOTOS})</small></h3>
          <div id="nv-fotos"></div>
        </section>
        <div class="app-rodape-fixo"><button class="btn btn-primario" id="nv-enviar">Abrir chamado</button></div>
      </div>`;
    ligarFormatos($('#vista'));
    const fotos = seletorFotos($('#nv-fotos'), { marca: 'Novo chamado' });
    const precisaImpressora = t => ['Toner', 'Defeito', 'Papel atolado'].includes(t);
    const ti = () => ehChamadoTI(st.tipo), cliId = () => +$('#nv-cli').value;
    const curto = u => (u || '').split('\\').pop();
    // equipamentos da empresa para o tipo escolhido: impressoras ou computadores/notebooks/monitores
    const itens = () => ti()
      ? (this.dados.ats || []).filter(a => a.cliente_id === cliId() && a.situacao !== 'devolvido')
        .sort((a, b) => (a.tipo === 'monitor') - (b.tipo === 'monitor') || String(a.patrimonio || '~').localeCompare(String(b.patrimonio || '~'), 'pt-BR', { numeric: true }))
      : eqs.filter(e => e.cliente_id === cliId()).sort((a, b) => String(a.numero_ativo || '~').localeCompare(String(b.numero_ativo || '~'), 'pt-BR', { numeric: true }));
    const textoBusca = x => ti() ? [x.patrimonio, x.patrimonio && 'ativo ' + x.patrimonio, nomeAtivo(x), TIPOS_ATIVO[x.tipo], x.hostname, x.serie, x.usuario_logado, x.responsavel, x.setor].join(' ')
      : [x.numero_ativo, x.numero_ativo && 'ativo ' + x.numero_ativo, nomeEquip(x), x.apelido, x.modelo, x.serie, x.ip, x.setor].join(' ');
    const itemHtml = (x, escolhido) => {
      const num = ti() ? x.patrimonio : x.numero_ativo;
      const nome = ti() ? nomeAtivo(x) : nomeEquip(x);
      const sub = ti() ? [TIPOS_ATIVO[x.tipo], x.tipo === 'monitor' && x._pai ? 'em ' + (x._pai.hostname || nomeAtivo(x._pai)) : x.hostname, curto(x.usuario_logado || x.responsavel), x.setor]
        : [x.setor, x.ip, x.serie && 'Série ' + x.serie];
      return `<button type="button" class="app-eqi${escolhido ? ' escolhido' : ''}" data-id="${x.id}"><span class="app-eqi-num">${num ? esc(num) : '<i>sem nº</i>'}</span>
        <span class="app-eqi-txt"><b>${esc(nome)}</b><small>${esc(sub.filter(Boolean).join(' · ') || '—')}</small></span></button>`;
    };
    let verTodos = false;
    const selId = () => ti() ? st.at : st.eq;
    const desenharEqs = () => {
      const l = itens(), id = selId(), x = l.find(i => i.id === id);
      $('#nv-eq-tit').textContent = ti() ? 'Computador, notebook ou monitor' : 'Impressora';
      $('#nv-eq-busca').placeholder = ti() ? 'Nº do ativo, computador ou usuário' : 'Nº do ativo, modelo, setor ou IP';
      $('#nv-eq-sel').innerHTML = x ? `<div class="app-eq-escolhido">${itemHtml(x, true)}<button type="button" class="btn btn-sm" id="nv-eq-trocar">Trocar</button></div>` : '';
      $('#nv-eq-escolher').style.display = x ? 'none' : '';
      if (x) { $('#nv-eq-trocar').onclick = () => { if (ti()) st.at = ''; else st.eq = ''; desenharEqs(); atualizar(); $('#nv-eq-busca').focus(); }; return; }
      const lista = $('#nv-eq-lista');
      if (!cliId()) { lista.innerHTML = '<div class="app-eqs-dica">Escolha a empresa primeiro.</div>'; return; }
      if (!l.length) { lista.innerHTML = `<div class="app-eqs-dica">${ti() ? 'Esta empresa não tem computadores cadastrados. Diga qual é o equipamento nos detalhes.' : 'Esta empresa não tem impressoras cadastradas.'}</div>`; return; }
      const t = this.norm($('#nv-eq-busca').value.trim());
      if (!t && l.length > 5 && !verTodos) { lista.innerHTML = `<div class="app-eqs-dica">Digite para achar entre os <b>${l.length}</b> equipamentos. <button type="button" class="btn-link" data-ver-todos>Ver todos</button></div>`; return; }
      const achados = l.filter(i => !t || this.norm(textoBusca(i)).includes(t)), mostrar = t ? achados.slice(0, 8) : achados;
      lista.innerHTML = mostrar.map(i => itemHtml(i)).join('')
        + (achados.length > mostrar.length ? `<div class="app-eqs-dica">E mais ${achados.length - mostrar.length}. Continue digitando.</div>` : '')
        + (!achados.length ? '<div class="app-eqs-dica">Nada encontrado. Confira o nº do ativo na etiqueta.</div>' : '');
    };
    $('#nv-eq-lista').onclick = ev => {
      if (ev.target.closest('[data-ver-todos]')) { verTodos = true; desenharEqs(); return; }
      const b = ev.target.closest('[data-id]'); if (!b) return;
      if (ti()) st.at = +b.dataset.id; else st.eq = +b.dataset.id;
      $('#nv-eq-busca').value = ''; desenharEqs(); atualizar();
    };
    $('#nv-eq-busca').oninput = desenharEqs;
    const preencherEqs = () => {
      const l = itens(); if (!ti() && !l.some(e => e.id === st.eq)) st.eq = l.length === 1 ? l[0].id : '';
      if (ti() && !l.some(a => a.id === st.at)) st.at = l.filter(a => a.tipo !== 'monitor').length === 1 && l.length === 1 ? l[0].id : '';
      verTodos = false; $('#nv-eq-busca').value = '';
      // contato: sugere o último contato que essa empresa usou
      const ult = chs.find(c => c.cliente_id === cliId() && (c.contato_nome || c.contato_telefone || c.contato_whatsapp));
      if (ult && !$('#nv-nome').value && !$('#nv-tel').value && !$('#nv-whats').value) {
        $('#nv-nome').value = ult.contato_nome || ''; $('#nv-tel').value = ult.contato_telefone || ''; $('#nv-whats').value = ult.contato_whatsapp || '';
      }
      desenharEqs(); atualizar();
    };
    const atualizar = () => {
      const eq = ti() ? null : eqs.find(e => e.id === st.eq);
      $('#nv-toner').style.display = st.tipo === 'Toner' ? '' : 'none';
      $('#nv-desc-tit').textContent = st.tipo === 'Toner' ? 'Quantidade' : 'O que está acontecendo';
      $('#nv-desc-rot').textContent = st.tipo === 'Toner' ? 'Observação (opcional)' : 'Descreva o problema';
      $('#nv-desc').placeholder = ti() ? 'Ex.: o notebook não liga / a tela do monitor está piscando.' : st.tipo === 'Toner' ? 'Ex.: deixar com a recepção.' : 'Ex.: papel atolando na bandeja 2, erro no visor…';
      $$('.app-qtd').forEach(l => { l.style.display = l.dataset.cor === 'preto' || !eq || eq.colorida !== false ? '' : 'none'; });
      if (st.tipo === 'Toner') ModeloToner.carregar(eq?.id, 'nv');
    };
    $('#nv-cli').onchange = () => { st.eq = ''; st.at = ''; preencherEqs(); };
    $('#nv-tipos').onclick = ev => { const b = ev.target.closest('[data-tipo]'); if (!b) return; const antes = ti(); st.tipo = b.dataset.tipo; $$('#nv-tipos button').forEach(x => x.classList.toggle('ativa', x === b)); if (antes !== ti()) preencherEqs(); else atualizar(); };
    $('#nv-toner').onclick = ev => {
      const b = ev.target.closest('[data-mais], [data-menos]'); if (!b) return;
      const k = b.dataset.mais || b.dataset.menos, o = $('#nv-q-' + k);
      o.value = o.textContent = Math.max(0, Math.min(20, (+o.textContent || 0) + (b.dataset.mais ? 1 : -1)));
    };
    ModeloToner.ligar($('#nv-toner'));
    $('#nv-mesmo').onchange = ev => { $('#nv-whats').disabled = ev.target.checked; if (ev.target.checked) $('#nv-whats').value = $('#nv-tel').value; };
    $('#nv-tel').addEventListener('input', () => { if ($('#nv-mesmo').checked) $('#nv-whats').value = $('#nv-tel').value; });
    $('#nv-voltar').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/chamados'; };
    preencherEqs();

    $('#nv-enviar').onclick = async ev => {
      const bt = ev.currentTarget;
      try {
        const ehTi = ti(), cli = cliId(), eqId = ehTi ? null : st.eq || null, atId = ehTi ? st.at || null : null;
        const aoEquip = () => $('#nv-eq-busca').closest('.app-bloco').scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (!cli) { $('#nv-cli').focus(); throw new Error('Escolha a empresa.'); }
        if (!eqId && precisaImpressora(st.tipo)) { aoEquip(); throw new Error('Escolha a impressora.'); }
        if (ehTi && !atId && itens().length) { aoEquip(); throw new Error('Escolha o computador, notebook ou monitor.'); }
        let toner = null;
        if (st.tipo === 'Toner') {
          toner = {}; for (const [k] of CORES_TONER) { const n = +$('#nv-q-' + k).textContent || 0; if (n && $(`.app-qtd[data-cor="${k}"]`).style.display !== 'none') toner[k] = n; }
          if (!Object.keys(toner).length) throw new Error('Informe a quantidade de pelo menos um toner.');
          ModeloToner.ler('nv', toner);
        }
        let descricao = $('#nv-desc').value.trim();
        if (!descricao && st.tipo !== 'Toner') { $('#nv-desc').focus(); throw new Error('Descreva o problema.'); }
        if (!descricao) descricao = 'Pedido de toner: ' + Object.entries(toner).filter(([k, n]) => k !== 'modelos' && +n > 0).map(([k, n]) => `${n} ${nomeCor(k).toLowerCase()}`).join(', ');
        validarFormatos($('#vista'));
        const nome = $('#nv-nome').value.trim(), tel = $('#nv-tel').value.trim(), whats = $('#nv-mesmo').checked ? tel : $('#nv-whats').value.trim();
        if (!nome) { $('#nv-nome').focus(); throw new Error('Informe o nome do contato no cliente.'); }
        if (!tel && !whats) { $('#nv-tel').focus(); throw new Error('Informe um telefone ou WhatsApp do contato.'); }
        bt.disabled = true; bt.textContent = 'Enviando…';
        const caminhos = await fotos.enviar(String(cli));
        const ch = chk(await sb.from('chamados').insert({ cliente_id: cli, equipamento_id: eqId, ativo_id: atId, tipo: st.tipo, descricao, toner,
          solicitante: [nome, tel || whats].filter(Boolean).join(' · '), contato_nome: nome, contato_telefone: tel || null, contato_whatsapp: whats || null,
          fotos: caminhos, aberto_por: Est.usuario.id, status: 'Aberto' }).select('id').single());
        toast(`Chamado ${numCh(ch.id)} aberto`);
        this.carregar(true);
        location.replace('#/chamado?id=' + ch.id);
      } catch (e) { erro(e); bt.disabled = false; bt.textContent = 'Abrir chamado'; }
    };
  },
};

// No app, "Abrir chamado" (da tela da impressora e de outros lugares) vai para a tela cheia
if (window.AP_APP) {
  Telas.modalChamado = base => { location.hash = '#/novo' + (base?.cliente_id ? `?cli=${base.cliente_id}${base.equipamento_id ? '&eq=' + base.equipamento_id : ''}` : ''); };
  Equipe.modalChamadoEquipe = () => { location.hash = '#/novo'; };
}

// ---------- Janelas em tela cheia: botão "Voltar" no topo e o botão voltar do Android fecha a tela ----------
if (window.AP_APP) {
  const fundo = document.getElementById('modal-fundo');
  let empilhada = false;
  new MutationObserver(() => {
    const aberta = !fundo.classList.contains('hidden');
    if (aberta) {
      const x = fundo.querySelector('.modal-topo [data-fechar]'); if (x && x.textContent !== '‹ Voltar') x.textContent = '‹ Voltar';
      if (!empilhada) { history.pushState({ apTela: 1 }, ''); empilhada = true; }
    } else if (empilhada) { empilhada = false; if (history.state?.apTela) history.back(); }
  }).observe(fundo, { attributes: true, attributeFilter: ['class'], childList: true, subtree: false });
  window.addEventListener('popstate', () => { if (empilhada && !fundo.classList.contains('hidden') && !history.state?.apTela) { empilhada = false; fecharModal(); } });
  // confirmação: o voltar do Android cancela
  new MutationObserver(() => {
    const c = document.querySelector('.conf-fundo');
    if (c && !c.dataset.pilha) { c.dataset.pilha = 1; history.pushState({ apConf: 1 }, '');
      const voltar = () => c.isConnected && c.querySelector('[data-conf="0"]').click();
      window.addEventListener('popstate', voltar, { once: true });
      const obs = new MutationObserver(() => { if (!c.isConnected) { obs.disconnect(); window.removeEventListener('popstate', voltar); if (history.state?.apConf) history.back(); } });
      obs.observe(document.body, { childList: true });
    }
  }).observe(document.body, { childList: true });
}

// ============================== Notificações (sino) ==============================
// Chegam na hora pelo tempo real; no APK também vão para a barra de notificação do Android
// (com o app fechado, o próprio celular consulta a cada ~15 min usando um código do aparelho, sem senha).
const Avisos = {
  lista: [], canal: null,
  nativo: () => window.AssisPrintNativo,
  async iniciar() {
    const uid = Est.usuario?.id; if (!uid) return;
    if (this.canal) sb.removeChannel(this.canal);
    this.canal = sb.channel('avisos-' + uid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificacoes', filter: `user_id=eq.${uid}` }, ({ new: n }) => this.chegou(n))
      .subscribe();
    try { await this.carregar(); } catch (e) { console.warn('notificações', e); }
    this.registrarAparelho(uid).catch(e => console.warn('aparelho', e));
  },
  async carregar() {
    this.lista = chk(await sb.from('notificacoes').select('*').order('created_at', { ascending: false }).limit(80));
    this.selo();
    // o que chegou com o app fechado já foi mostrado pelo celular: não repete
    const novas = this.lista.filter(n => !n.lida && !n.enviada);
    if (novas.length) { novas.slice(0, 5).reverse().forEach(n => this.barra(n)); }
  },
  naoLidas() { return this.lista.filter(n => !n.lida).length; },
  selo() {
    const n = this.naoLidas(), b = document.getElementById('ap-sino-qtd');
    if (b) b.textContent = n > 99 ? '99+' : n || '';
    document.getElementById('ap-sino')?.classList.toggle('tem', n > 0);
    if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  },
  // mostra na barra de notificação (APK) ou pela notificação do navegador (app instalado pelo link)
  barra(n) {
    const nat = this.nativo();
    if (nat?.notificar) nat.notificar(String(n.id), n.titulo, n.texto || '', String(n.chamado_id || ''));
    else if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker)
      navigator.serviceWorker.ready.then(r => r.showNotification(n.titulo, { body: n.texto || '', tag: 'ch' + n.chamado_id, renotify: true,
        icon: 'icones/icone-192.png', data: { url: location.href.split('#')[0] + '#/chamado?id=' + n.chamado_id } })).catch(() => {});
    else return;
    sb.from('notificacoes').update({ enviada: true }).eq('id', n.id).then(() => {});
  },
  chegou(n) {
    if (this.lista.some(x => x.id === n.id)) return;
    this.lista.unshift(n); this.selo(); this.barra(n);
    if (!document.hidden) toast(n.titulo);
    if (AppTec.dados) AppTec.carregar(true).then(() => AppTec.redesenhar?.());
    if (location.hash.startsWith('#/avisos')) this.tela();
  },
  async marcar(ids) {
    ids = ids.filter(id => this.lista.find(x => x.id === id && !x.lida)); if (!ids.length) return;
    this.lista.forEach(x => { if (ids.includes(x.id)) x.lida = true; }); this.selo();
    await sb.from('notificacoes').update({ lida: true }).in('id', ids);
  },
  lerChamado(id) {
    this.marcar(this.lista.filter(x => x.chamado_id === id && !x.lida).map(x => x.id));
    this.nativo()?.limpar?.(String(id));
  },
  tela() {
    AppTec.redesenhar = null;
    const n = this.naoLidas(), podePedir = !this.nativo() && 'Notification' in window && Notification.permission === 'default';
    const quando = d => { const x = new Date(d); return x.toDateString() === new Date().toDateString() ? 'Hoje, ' + x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : relativo(d); };
    vista().innerHTML = `
      <div class="app-cab"><h1>Notificações</h1>${n ? '<button class="btn" id="av-todas">Marcar como lidas</button>' : ''}</div>
      ${podePedir ? '<button class="btn btn-primario app-largo" id="av-permitir">Receber avisos na barra de notificação</button>' : ''}
      <div class="app-cartoes" id="av-lista">${this.lista.map(a => `
        <article class="app-card av-item${a.lida ? '' : ' nao-lida'}" data-av="${a.id}" data-ch="${a.chamado_id || ''}">
          <div class="app-card-topo"><span class="av-tipo av-${a.tipo}">${a.tipo === 'novo' ? 'Novo chamado' : a.tipo === 'transferido' ? 'Direcionado a você' : a.tipo === 'garantia' ? 'Garantia' : 'Atualização'}</span><span class="app-info">${quando(a.created_at)}</span></div>
          <div class="app-empresa">${esc(a.titulo)}</div>
          ${a.texto ? `<div class="app-info">${esc(a.texto)}</div>` : ''}
        </article>`).join('') || '<div class="app-vazio">Nenhuma notificação por enquanto. Você será avisado quando um chamado for transferido para você ou receber uma atualização.</div>'}</div>`;
    if ($('#av-todas')) $('#av-todas').onclick = () => { this.marcar(this.lista.map(x => x.id)); this.nativo()?.limparTudo?.(); this.tela(); };
    if ($('#av-permitir')) $('#av-permitir').onclick = async () => { await Notification.requestPermission(); this.tela(); };
    $('#av-lista').onclick = ev => {
      const c = ev.target.closest('.av-item'); if (!c) return;
      this.marcar([+c.dataset.av]);
      if (c.dataset.ch) location.hash = '#/chamado?id=' + c.dataset.ch;
    };
  },
  // APK: o celular recebe um código próprio (não é a senha) para buscar avisos com o app fechado
  async registrarAparelho(uid) {
    const nat = this.nativo(); if (!nat?.registrar) return;
    let salvo = null; try { salvo = JSON.parse(localStorage.getItem('ap_aparelho') || 'null'); } catch {}
    if (salvo?.uid !== uid) {
      if (salvo?.token) await sb.rpc('remover_dispositivo', { p_token: salvo.token });
      const token = chk(await sb.rpc('registrar_dispositivo'));
      salvo = { uid, token }; localStorage.setItem('ap_aparelho', JSON.stringify(salvo));
    }
    nat.registrar(salvo.token, AP_CONFIG.SUPABASE_URL, AP_CONFIG.SUPABASE_KEY);
  },
  async sair() {
    if (this.canal) { sb.removeChannel(this.canal); this.canal = null; }
    this.lista = []; this.selo();
    if (typeof Gps !== 'undefined') Gps.desligar();
    let salvo = null; try { salvo = JSON.parse(localStorage.getItem('ap_aparelho') || 'null'); } catch {}
    localStorage.removeItem('ap_aparelho');
    this.nativo()?.sair?.();
    if (salvo?.token) await sb.rpc('remover_dispositivo', { p_token: salvo.token });
  },
};

if (window.AP_APP) {
  const tempoRealOrig = App.tempoReal.bind(App);
  App.tempoReal = function () { tempoRealOrig(); Avisos.iniciar(); };
  const detalheOrig = Chamados.detalhe.bind(Chamados);
  Chamados.detalhe = async id => { await detalheOrig(id); Avisos.lerChamado(id); };
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') Avisos.sair(); });
  // volta ao app (tela desbloqueada): confere se chegou algo enquanto o tempo real estava parado
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Est.usuario) { Avisos.carregar().catch(() => {}); Avisos.registrarAparelho(Est.usuario.id).catch(() => {}); } });
}

// ============================== Entregas (motorista) ==============================
// As rotas montadas pela Logística aparecem aqui com as entregas na ordem.
// Começar entrega: refaz a ordem a partir de onde o motorista está, avisa os clientes e liga a localização.
// Cada entrega: abrir no mapa (Google Maps/Waze) e finalizar com uma foto e a assinatura de quem recebeu.
const temEntregas = () => pode('entregas.fazer');
const soEntregas = () => temEntregas() && !ehAdmin() && !pode('chamados.atender');
const Entregas = {
  rotas: null,
  async tela() {
    const rotas = this.rotas = chk(await sb.rpc('minhas_entregas')) || [];
    const andando = rotas.find(r => r.status === 'em_andamento');
    if (andando) Gps.ligar('rota');
    vista().innerHTML = `
      <div class="app-cab app-cab-ola"><div><small class="app-ola">${saudacao()}, ${esc((Est.eu?.nome || '').split(' ')[0])}</small><h1>Entregas</h1></div></div>
      ${Gps.avisoAtualizar()}
      ${rotas.length ? rotas.map(r => this.cartaoRota(r)).join('') : `<div class="card vazio">Nenhuma entrega para você agora.<br><span class="small muted">Quando a Logística montar uma rota, ela aparece aqui.</span></div>`}`;
    $$('[data-comecar]').forEach(b => b.onclick = () => this.comecar(rotas.find(r => r.id === +b.dataset.comecar), b));
    $$('[data-finalizar]').forEach(b => b.onclick = () => this.finalizar(+b.dataset.finalizar));
    $$('[data-mapa-rota]').forEach(b => b.onclick = () => this.mapaRota(rotas.find(r => r.id === +b.dataset.mapaRota)));
  },
  cartaoRota(r) {
    const pend = r.paradas.filter(p => p.status === 'pendente'), prox = pend[0];
    const qt = p => { const t = tonersDo({ tipo: 'Toner', toner: p.toner }); return t ? pilulasToner(t) : ''; };
    return `<section class="card en-rota">
      <div class="en-rota-topo"><div><b>${r.status === 'em_andamento' ? '🚚 Rota em andamento' : 'Rota de entrega'}</b>
        <small>${pend.length} de ${r.paradas.length} entrega(s) faltando${r.distancia_m ? ' · ' + Mapa.km(r.distancia_m) + ' · ' + Mapa.tempo(r.duracao_s) : ''}</small></div>
        <button type="button" class="btn btn-sm" data-mapa-rota="${r.id}">Ver no mapa</button></div>
      ${r.status === 'planejada' ? `<button type="button" class="btn btn-primario en-comecar" data-comecar="${r.id}">Começar entrega</button>
        <p class="small muted">Ao começar, a ordem é refeita a partir de onde você está e os clientes são avisados que o toner saiu para entrega.</p>` : ''}
      <ol class="en-paradas">${r.paradas.map(p => `<li class="en-parada ${p.status === 'entregue' ? 'ok' : ''} ${r.status === 'em_andamento' && prox && p.id === prox.id ? 'proxima' : ''}">
        <span class="en-num">${p.status === 'entregue' ? '✔' : p.ordem}</span>
        <div class="en-info"><b>${esc(p.destino || p.empresa || '')}</b>${p.prioridade ? ' <span class="lg-estrela">★ prioridade</span>' : ''}
          <small>${esc(p.endereco || 'Sem endereço')}</small>
          <small>Pedido ${numCh(p.chamado_id)} · ${qt(p)}${p.impressora ? ' · ' + esc(p.impressora) : ''}${p.setor ? ' · ' + esc(p.setor) : ''}</small>
          ${p.contato ? `<small>Contato: ${esc(p.contato)}${p.telefone ? ` · <a class="link" href="tel:${esc(String(p.telefone).replace(/[^\d+]/g, ''))}">${esc(p.telefone)}</a>` : ''}</small>` : ''}
          ${p.status === 'entregue' ? `<small>Entregue a <b>${esc(p.recebedor || '')}</b> ${fmtDataHora(p.entregue_em)} · <a class="link" href="#/entrega-comprovante?id=${p.id}">comprovante</a></small>`
            : r.status === 'em_andamento' ? `<div class="en-botoes">${p.lat ? `<a class="btn" href="${Mapa.navegar(p)}" target="_blank" rel="noopener">Abrir no mapa</a>` : ''}
              <button type="button" class="btn btn-sucesso" data-finalizar="${p.id}">Finalizar entrega</button></div>` : ''}</div></li>`).join('')}</ol>
    </section>`;
  },
  async comecar(r, b) {
    if (!r) return;
    b.disabled = true; b.textContent = 'Pegando a sua localização…';
    try {
      Gps.ligar('rota');
      const aqui = await Gps.agora(), pend = r.paradas.filter(p => p.status === 'pendente' && p.lat);
      let args = { p_rota: r.id };
      if (aqui && pend.length) {
        b.textContent = 'Calculando a melhor rota…';
        try {
          const pl = await Mapa.planejar(pend, aqui, r.modo === 'prioridade' ? 'prioridade' : 'rapida');
          const ordem = pl.ordem.map(i => pend[i].id), resto = r.paradas.filter(p => !ordem.includes(p.id) && p.status === 'pendente').map(p => p.id);
          args = { ...args, p_ordem: [...ordem, ...resto], p_geometria: pl.geometria, p_distancia: pl.distancia, p_duracao: pl.duracao };
        } catch { /* sem o serviço de rotas: mantém a ordem da Logística */ }
      }
      chk(await sb.rpc('entrega_iniciar', args));
      if (aqui) sb.rpc('loc_enviar_logado', { p_lat: aqui.lat, p_lng: aqui.lng }).then(() => {}, () => {});
      toast(aqui ? 'Entrega começada. Os clientes já podem ver você no mapa.' : 'Entrega começada. Ligue a localização do celular para os clientes acompanharem.');
      this.tela();
    } catch (e) { erro(e); b.disabled = false; b.textContent = 'Começar entrega'; }
  },
  async mapaRota(r) {
    if (!r) return;
    abrirModal('Rota no mapa', '<div class="lg-mapa en-mapa" id="en-mapa"></div>');
    try {
      const L = await Mapa.carregar(), m = await Mapa.criar($('#en-mapa'));
      if (r.geometria?.length) Mapa.caminho(r.geometria).addTo(m);
      const pts = r.paradas.filter(p => p.lat);
      pts.forEach(p => L.marker([p.lat, p.lng], { icon: Mapa.icone(p.status === 'entregue' ? '✔' : String(p.ordem), p.status === 'entregue' ? '#059669' : p.prioridade ? '#d97706' : '#2B1FB0') }).bindTooltip(`${p.ordem}. ${esc(p.destino || '')}`).addTo(m));
      const aqui = await Gps.agora(8000);
      if (aqui) L.marker([aqui.lat, aqui.lng], { icon: Mapa.pessoa({ nome: Est.eu?.nome, foto: Est.eu?.foto_url, tipo: Est.eu?.papel === 'motorista' ? 'motorista' : 'tecnico' }), zIndexOffset: 1000 }).bindTooltip('Você').addTo(m);
      Mapa.enquadrar(m, [...pts.map(p => [p.lat, p.lng]), ...(aqui ? [[aqui.lat, aqui.lng]] : [])]);
    } catch (e) { $('#en-mapa').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
  },
  finalizar(id) {
    const r = (this.rotas || []).find(x => x.paradas.some(p => p.id === id)), p = r?.paradas.find(x => x.id === id);
    if (!p) return;
    let foto = null, assinatura = null;
    const m = abrirModal(`Finalizar entrega · ${numCh(p.chamado_id)}`, `
      <p class="small"><b>${esc(p.destino || p.empresa || '')}</b><br><span class="muted">${esc(p.endereco || '')}</span></p>
      <label class="campo">Foto da entrega<div class="en-foto" id="en-foto"><button type="button" class="btn" id="en-tirar">📷 Tirar foto</button>
        <label class="btn">Galeria<input type="file" accept="image/*" hidden id="en-galeria"></label></div><div id="en-foto-prev" class="en-prev"></div></label>
      <label class="campo">Nome de quem recebeu<input id="en-quem" maxlength="80" autocomplete="off" placeholder="Nome completo"></label>
      <div class="campo"><span>Assinatura de quem recebeu</span><button type="button" class="btn" id="en-assinar">✍ Colher assinatura</button><div id="en-ass-prev" class="en-prev"></div></div>
      <label class="campo">Observação (opcional)<textarea id="en-obs" rows="2" maxlength="300"></textarea></label>`, {
      salvar: 'Finalizar entrega',
      onSalvar: async () => {
        const quem = $('#en-quem', m).value.trim();
        if (!foto) throw new Error('Tire a foto da entrega.');
        if (quem.length < 3) { $('#en-quem', m).focus(); throw new Error('Informe o nome de quem recebeu.'); }
        if (!assinatura) throw new Error('Colha a assinatura de quem recebeu.');
        const pasta = `${p.cliente_id}/${p.chamado_id}`, sufixo = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        toast('Enviando a foto e a assinatura…');
        const cf = `${pasta}/entrega-foto-${sufixo}.jpg`, ca = `${pasta}/entrega-assinatura-${sufixo}.png`;
        let up = await sb.storage.from('chamados').upload(cf, foto, { contentType: 'image/jpeg' });
        if (up.error) throw new Error('Não consegui enviar a foto: ' + up.error.message);
        up = await sb.storage.from('chamados').upload(ca, assinatura, { contentType: 'image/png' });
        if (up.error) throw new Error('Não consegui enviar a assinatura: ' + up.error.message);
        const res = chk(await sb.rpc('entrega_concluir', { p_parada: p.id, p_foto: cf, p_assinatura: ca, p_recebedor: quem, p_observacao: $('#en-obs', m).value.trim() || null }));
        toast(res?.faltam ? `Entrega finalizada. Faltam ${res.faltam}.` : 'Entrega finalizada. Rota concluída!');
        if (!res?.faltam) Gps.ligar('trabalho');
        setTimeout(() => this.tela(), 50);
      },
    });
    const mostrarFoto = b => { foto = b; $('#en-foto-prev', m).innerHTML = `<img src="${URL.createObjectURL(b)}" alt="Foto da entrega">`; $('#en-tirar', m).textContent = '📷 Tirar de novo'; };
    $('#en-tirar', m).onclick = async () => { try { const b = await Camera.tirar(`Entrega ${numCh(p.chamado_id)}`); if (b) mostrarFoto(b); } catch (e) { erro(e); } };
    $('#en-galeria', m).onchange = async ev => { const a = ev.target.files[0]; ev.target.value = ''; if (!a) return; try { mostrarFoto(await reduzirFoto(a)); } catch (e) { erro(e); } };
    $('#en-assinar', m).onclick = async () => {
      const b = await Assinatura.colher($('#en-quem', m).value.trim()); if (!b) return;
      assinatura = b; $('#en-ass-prev', m).innerHTML = `<img src="${URL.createObjectURL(b)}" alt="Assinatura">`; $('#en-assinar', m).textContent = '✍ Assinar de novo';
    };
  },
};

// ============================== Casca do app ==============================
// Barra lateral (toque no logo): perfil, atalhos, modo escuro, termo de uso, sair e versão.
// Menu fixo embaixo (Chamados, Equipamentos, Notificações) e o termo de uso aceito no primeiro acesso.
const TERMO_VERSAO = '2026-12-gps';
const ICO = {
  chamados: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H8l-4 4z"/><path d="M8 9h8M8 12h5"/></svg>',
  equip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/></svg>',
  sino: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  mais: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  lua: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
  girar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
  sair: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5V3h4M16 17l5-5-5-5M21 12H9"/></svg>',
  fechar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  caminhao: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h11v10H3zM14 9h4l3 3v4h-7"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg>',
};

const Casca = {
  aberta: false,
  versaoApk: () => (navigator.userAgent.match(/AssisPrintApp\/([\d.]+)/) || [])[1] || '',
  // data da última atualização das telas (vem do ?v= do arquivo)
  versaoWeb() {
    const s = document.querySelector('script[src*="app-tecnico.js"]')?.getAttribute('src') || '', m = s.match(/v=(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/);
    return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` às ${m[4]}:${m[5] || '00'}` : ''}` : '';
  },
  iniciais: n => String(n || '?').trim().split(/\s+/).filter(Boolean).filter((p, i, l) => i === 0 || i === l.length - 1).map(p => p[0]).join('').toUpperCase(),
  papel: () => Est.eu ? nomePapel(Est.eu.papel) : '',
  // foto do perfil (a mesma do AssisPrint) ou as iniciais do nome
  rosto(eu) { return eu?.foto_url ? `<img src="${esc(eu.foto_url)}" alt="" onerror="this.replaceWith(document.createTextNode('${esc(this.iniciais(eu.nome))}'))">` : esc(this.iniciais(eu?.nome)); },
  // trocar a foto do perfil pelo app: reduz para 400px (quadrada) e salva no perfil
  async trocarFoto(arquivo) {
    if (!arquivo || !/^image\//.test(arquivo.type)) return toast('Escolha uma foto (JPG ou PNG).', 'erro');
    const box = document.querySelector('.gv-avatar'); box?.classList.add('enviando');
    try {
      const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Não consegui abrir esta foto.')); i.src = URL.createObjectURL(arquivo); });
      const lado = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = 400;
      c.getContext('2d').drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, 400, 400);
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
      const caminho = `${Est.usuario.id}/foto-${Date.now()}.jpg`;
      chk(await sb.storage.from('avatares').upload(caminho, blob, { contentType: 'image/jpeg', upsert: true }));
      const antiga = Est.eu.foto_url, url = sb.storage.from('avatares').getPublicUrl(caminho).data.publicUrl;
      const r = chk(await sb.rpc('atualizar_meu_perfil', { p: { foto_url: url } }));
      Est.eu = { ...Est.eu, ...(r || {}), foto_url: url };
      const velho = antiga && antiga.split('/avatares/')[1]; if (velho) sb.storage.from('avatares').remove([decodeURIComponent(velho.split('?')[0])]).catch(() => {});
      toast('Foto atualizada. Ela aparece no mapa da Logística.'); this.montar();
    } catch (e) { erro(e); box?.classList.remove('enviando'); }
  },

  montar() {
    const eu = Est.eu; if (!eu) return;
    const app = document.getElementById('app');
    // topo: logo abre a barra lateral; à direita, as iniciais (também abrem)
    const marca = app.querySelector('.ap-marca');
    marca.setAttribute('role', 'button'); marca.setAttribute('aria-label', 'Abrir menu');
    if (!marca.querySelector('.ap-marca-menu')) marca.insertAdjacentHTML('afterbegin', `<i class="ap-marca-menu">${ICO.menu}</i>`);
    marca.onclick = ev => { ev.preventDefault(); this.abrir(); };
    let av = document.getElementById('ap-avatar');
    if (!av) { app.querySelector('.ap-usuario').insertAdjacentHTML('beforeend', '<button class="ap-avatar" id="ap-avatar" aria-label="Perfil"></button>'); av = document.getElementById('ap-avatar'); }
    av.innerHTML = this.rosto(eu); av.onclick = () => this.abrir();
    // menu de baixo
    const menu = document.getElementById('ap-menu');
    if (menu.parentElement !== app) app.appendChild(menu);
    menu.className = 'ap-menu ap-nav';
    menu.innerHTML = (soEntregas() ? [['entregas', 'Entregas', ICO.caminhao], ['avisos', 'Notificações', ICO.sino]]
      : [['chamados', ehTecnico() ? 'Meus chamados' : 'Chamados', ICO.chamados], ...(ehTecnico() ? [] : [['novo', 'Abrir', ICO.mais]]),
      ...(temEntregas() && !ehAdmin() ? [['entregas', 'Entregas', ICO.caminhao]] : []), ['equipamentos', 'Equipamentos', ICO.equip]])
      .map(([r, t, i]) => `<a href="#/${r}" data-rota="${r}"${r === 'novo' ? ' class="ap-nav-novo"' : ''}>${i}<span>${t}</span>${r === 'avisos' ? '<b class="ap-nav-selo"></b>' : ''}</a>`).join('');
    Avisos.selo();
    this.desenhar();
    this.marcarTela();
    // técnicos e motoristas: localização ligada enquanto estão logados (a Logística vê no mapa; na rota, os clientes também)
    if (ehTecnico() && typeof Gps !== 'undefined') Gps.ligar(Gps.modo || 'trabalho');
    if (!this.ligado) {
      this.ligado = true;
      window.addEventListener('hashchange', () => this.marcarTela());
      window.addEventListener('popstate', () => { if (this.aberta && !history.state?.apGaveta) this.fechar(true); });
    }
    // app antigo (sem localização): aviso no meio da tela com o botão de atualizar, uma vez por abertura do app
    if (typeof Gps !== 'undefined' && Gps.appAntigo() && !sessionStorage.getItem('ap_atualizar_visto')) setTimeout(() => this.atualizar(), 300);
    // termo de uso: aceite no primeiro acesso (por pessoa, neste aparelho)
    if (localStorage.getItem('ap_termo_' + eu.user_id) !== TERMO_VERSAO) setTimeout(() => this.termo(true), 500);
  },
  atualizar() {
    if (document.getElementById('ap-atualizar')) return;
    const link = 'https://github.com/axioninfraestrutura-cyber/assistech-gestao-comercial/releases/latest/download/AssisPrint-Tecnicos.apk';
    document.body.insertAdjacentHTML('beforeend', `<div id="ap-atualizar" class="ap-atualizar" role="dialog" aria-label="Atualizar o aplicativo"><div class="ap-atualizar-caixa">
      <div class="ap-atualizar-ico">⬇</div><h2>Atualize o aplicativo</h2>
      <p>Esta versão do AssisPrint Técnicos está desatualizada e não manda a sua localização. A Logística e o cliente não conseguem ver você no mapa.</p>
      <ol><li>Toque em <b>Atualizar agora</b> e baixe o aplicativo.</li><li>Abra o arquivo baixado e toque em <b>Instalar</b> (por cima do app atual).</li><li>Abra o app e toque em <b>Permitir</b> quando ele pedir a localização.</li></ol>
      <a class="btn btn-primario" id="ap-atualizar-ir" href="${link}">Atualizar agora</a>
      <button type="button" class="btn" id="ap-atualizar-depois">Depois</button></div></div>`);
    const fechar = () => { sessionStorage.setItem('ap_atualizar_visto', '1'); document.getElementById('ap-atualizar')?.remove(); };
    document.getElementById('ap-atualizar-depois').onclick = fechar;
    document.getElementById('ap-atualizar-ir').addEventListener('click', () => setTimeout(fechar, 500));
  },
  marcarTela() { document.body.dataset.tela = (location.hash.replace(/^#\/?/, '').split('?')[0]) || 'chamados'; },

  desenhar() {
    const eu = Est.eu, d = AppTec.dados, meu = Est.usuario?.id, mes = new Date().toISOString().slice(0, 7);
    const comigo = d ? d.chs.filter(c => c.atendente_id === meu && c.status === 'Em atendimento').length : null;
    const feitos = d ? d.chs.filter(c => c.atendente_id === meu && c.status === 'Concluído' && String(c.concluido_em || c.updated_at || '').slice(0, 7) === mes).length : null;
    const apk = this.versaoApk(), web = this.versaoWeb(), escuro = document.documentElement.dataset.tema === 'escuro';
    const logo = (document.querySelector('.ap-marca img')?.getAttribute('src') || '../../assets/simbolo-branco.png').replace('simbolo-branco', 'logo-branco');
    let g = document.getElementById('ap-gaveta');
    if (!g) { document.body.insertAdjacentHTML('beforeend', '<div id="ap-gaveta" class="ap-gaveta" aria-hidden="true"><div class="gv-fundo" data-gv-fechar></div><aside class="gv-painel" role="dialog" aria-label="Menu"></aside></div>'); g = document.getElementById('ap-gaveta'); }
    g.querySelector('.gv-painel').innerHTML = `
      <div class="gv-topo">
        <img src="${esc(logo)}" alt="Assistech" class="gv-logo">
        <button class="gv-x" data-gv-fechar aria-label="Fechar menu">${ICO.fechar}</button>
        <div class="gv-perfil">
          <label class="gv-avatar" title="Trocar a foto do perfil">${this.rosto(eu)}<i class="gv-cam" aria-hidden="true">📷</i><input type="file" id="gv-foto" accept="image/*" hidden></label>
          <div class="gv-quem"><strong>${esc(eu.nome)}</strong><small>${esc(this.papel())}</small><small class="gv-email">${esc(eu.email || Est.usuario?.email || '')}</small></div>
        </div>
        ${d ? `<div class="gv-numeros"><div><b>${comigo}</b><span>em atendimento</span></div><div><b>${feitos}</b><span>finalizados no mês</span></div></div>` : ''}
      </div>
      <nav class="gv-links">
        ${temEntregas() && !ehAdmin() ? `<a href="#/entregas" data-gv-ir>${ICO.caminhao}<span>Entregas</span></a>` : ''}
        ${soEntregas() ? '' : `        <a href="#/chamados" data-gv-ir>${ICO.chamados}<span>${ehTecnico() ? 'Meus chamados' : 'Chamados'}</span></a>
        ${ehTecnico() ? '' : `<a href="#/novo" data-gv-ir>${ICO.mais}<span>Abrir chamado</span></a>`}
        <a href="#/equipamentos" data-gv-ir>${ICO.equip}<span>Equipamentos</span></a>
`}
        <a href="#/avisos" data-gv-ir>${ICO.sino}<span>Notificações</span><b class="ap-nav-selo"></b></a>
        <hr>
        <button type="button" id="gv-tema" role="switch" aria-checked="${escuro}">${ICO.lua}<span>Modo escuro</span><i class="gv-chave"></i></button>
        <button type="button" id="gv-sincronizar">${ICO.girar}<span>Atualizar dados agora</span></button>
        <button type="button" id="gv-termo">${ICO.doc}<span>Termo de uso</span></button>
      </nav>
      <div class="gv-rodape">
        <button type="button" class="btn gv-sair" id="gv-sair">${ICO.sair}<span>Sair da conta</span></button>
        <div class="gv-versao">
          <b>AssisPrint Técnicos</b>
          <span>${apk ? 'Versão ' + esc(apk) : 'Versão web'}${web ? ' · atualizado em ' + esc(web) : ''}</span>
          <span>© ${new Date().getFullYear()} Assistech Outsourcing de TI</span>
        </div>
      </div>`;
    Avisos.selo();
    $$('[data-gv-fechar]', g).forEach(b => b.onclick = () => this.fechar());
    $$('[data-gv-ir]', g).forEach(a => a.onclick = ev => { ev.preventDefault(); const h = a.getAttribute('href'); this.fechar(); setTimeout(() => { location.hash = h; }, 60); });
    $('#gv-tema').onclick = () => { Tema.aplicar(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro'); $('#gv-tema').setAttribute('aria-checked', document.documentElement.dataset.tema === 'escuro'); };
    $('#gv-sincronizar').onclick = async ev => { const b = ev.currentTarget; b.disabled = true; try { await AppTec.carregar(true); AppTec.redesenhar?.(); this.desenhar(); toast('Dados atualizados'); } catch (e) { erro(e); b.disabled = false; } };
    $('#gv-foto').onchange = ev => this.trocarFoto(ev.target.files[0]);
    $('#gv-termo').onclick = () => { this.fechar(); setTimeout(() => this.termo(), 60); };
    $('#gv-sair').onclick = async () => { if (!await confirmar('Sair da sua conta neste aparelho?', { titulo: 'Sair', botao: 'Sair' })) return; this.fechar(); document.getElementById('ap-sair').click(); };
    // arrastar para a esquerda fecha
    const p = g.querySelector('.gv-painel'); let x0 = null;
    p.ontouchstart = ev => { x0 = ev.touches[0].clientX; };
    p.ontouchmove = ev => { if (x0 == null) return; const dx = Math.min(0, ev.touches[0].clientX - x0); p.style.transform = `translateX(${dx}px)`; p.style.transition = 'none'; };
    p.ontouchend = ev => { if (x0 == null) return; const dx = ev.changedTouches[0].clientX - x0; x0 = null; p.style.transform = ''; p.style.transition = ''; if (dx < -70) this.fechar(); };
  },
  abrir() {
    if (this.aberta) return;
    this.desenhar();
    const g = document.getElementById('ap-gaveta');
    g.classList.add('aberta'); g.setAttribute('aria-hidden', 'false'); document.body.classList.add('gv-travar');
    this.aberta = true; history.pushState({ apGaveta: 1 }, '');
  },
  fechar(peloVoltar = false) {
    if (!this.aberta) return;
    const g = document.getElementById('ap-gaveta');
    g.classList.remove('aberta'); g.setAttribute('aria-hidden', 'true'); document.body.classList.remove('gv-travar');
    this.aberta = false; if (!peloVoltar && history.state?.apGaveta) history.back();
  },

  // ---------- Termo de uso ----------
  termo(aceitar = false) {
    const uid = Est.eu?.user_id;
    const html = `<article class="termo">
      <p class="termo-sub">Aplicativo <b>AssisPrint Técnicos</b> · Assistech Outsourcing de TI<br>Versão do termo: dezembro de 2026 (com localização)</p>
      ${aceitar ? '<div class="termo-aviso">Antes de continuar, leia e aceite as regras de uso do aplicativo.</div>' : ''}
      <h4>1. Para que serve o aplicativo</h4>
      <p>O AssisPrint Técnicos é a ferramenta de trabalho da equipe técnica da Assistech para receber, atender, registrar e finalizar chamados dos clientes, consultar impressoras, computadores e demais equipamentos, e receber avisos sobre os atendimentos.</p>
      <h4>2. Acesso pessoal</h4>
      <p>O login é pessoal e intransferível. Não compartilhe sua senha nem deixe o aplicativo aberto em aparelho de outra pessoa. Tudo o que é feito com o seu acesso fica registrado no seu nome (atendimentos, andamentos, fotos e finalizações).</p>
      <h4>3. Uso permitido</h4>
      <p>Use o aplicativo apenas para os atendimentos da Assistech. Registre informações verdadeiras: horário, o que foi feito, peças e suprimentos trocados. Não é permitido usar os dados do aplicativo para outros fins, copiá-los ou repassá-los a terceiros.</p>
      <h4>4. Dados dos clientes e sigilo</h4>
      <p>Nomes, endereços, telefones, equipamentos e chamados dos clientes são confidenciais e tratados conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018). Acesse somente o necessário para o atendimento e não divulgue essas informações, nem depois de encerrado o seu vínculo com a Assistech.</p>
      <h4>5. Fotos e registros</h4>
      <p>As fotos anexadas aos chamados servem para comprovar o atendimento e ficam visíveis para a Assistech e para o cliente. Fotografe apenas o equipamento e o serviço. Evite pessoas, documentos, telas com informações do cliente ou qualquer conteúdo sigiloso.</p>
      <h4>6. Permissões do aparelho</h4>
      <p>O aplicativo usa a internet, a câmera e a galeria (para fotos dos chamados) e as notificações (para avisar sobre chamados novos ou atualizados). Para receber avisos com o aplicativo fechado, o aparelho recebe um código próprio, que não é a sua senha e é apagado quando você sai da conta.</p>
      <h4>6.1 Localização</h4>
      <p>Enquanto você está logado, o aplicativo usa a localização do celular (com o aviso "Localização ligada" na barra do Android) para que a Assistech saiba onde estão os técnicos e motoristas e organize os atendimentos e as entregas. Durante uma rota de entrega, o cliente que vai receber acompanha no mapa onde o motorista está. Guardamos só a última posição de cada pessoa. A localização desliga quando você sai da conta.</p>
      <h4>7. Atualizações</h4>
      <p>O aplicativo é atualizado pela Assistech para corrigir problemas e trazer melhorias. Algumas atualizações acontecem sozinhas; outras pedem a instalação de uma nova versão. Mantenha sempre a versão mais recente.</p>
      <h4>8. Responsabilidades</h4>
      <p>Você é responsável pelo uso do seu acesso e pelas informações que registra. O mau uso, o compartilhamento de dados de clientes ou o descumprimento deste termo podem levar ao bloqueio do acesso, sem prejuízo das demais medidas cabíveis.</p>
      <h4>9. Fim do acesso</h4>
      <p>O acesso pode ser suspenso ou encerrado pela Assistech a qualquer momento, por exemplo ao término do contrato ou da prestação de serviço. Ao sair da conta, os dados guardados no aparelho são apagados.</p>
      <h4>10. Dúvidas</h4>
      <p>Em caso de dúvida sobre este termo, sobre os seus dados ou para relatar um problema de segurança (como perda do celular), fale com o administrador do sistema na Assistech.</p>
      ${!aceitar && uid && localStorage.getItem('ap_termo_' + uid) === TERMO_VERSAO ? '<p class="termo-ok">✓ Você aceitou este termo neste aparelho.</p>' : ''}
    </article>`;
    abrirModal('Termo de uso', html, aceitar ? { salvar: 'Li e aceito', onSalvar: () => { localStorage.setItem('ap_termo_' + uid, TERMO_VERSAO); toast('Termo de uso aceito'); } } : {});
    $('#modal').classList.add('modal-termo');
  },
};

if (window.AP_APP) {
  const tempoRealCasca = App.tempoReal.bind(App);
  App.tempoReal = function () { tempoRealCasca(); Casca.montar(); };
  // o selo de notificações também aparece no menu de baixo e na barra lateral
  const seloOrig = Avisos.selo.bind(Avisos);
  Avisos.selo = function () { seloOrig(); const n = this.naoLidas(); $$('.ap-nav-selo').forEach(b => { b.textContent = n > 99 ? '99+' : n || ''; }); };
}
