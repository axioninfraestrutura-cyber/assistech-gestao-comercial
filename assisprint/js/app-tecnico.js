// AssisPrint Técnicos (app): telas próprias do celular.
// - Os dados ficam guardados em memória: trocar de aba, buscar e voltar de um chamado é instantâneo;
//   a atualização com o servidor acontece por trás, sem tela de "Carregando".
// - Abrir chamado em tela cheia (empresa → impressora → tipo → toner → contato → fotos).
// - Equipamentos com busca por ativo, modelo, série, IP, setor ou empresa.

const AppTec = {
  dados: null,          // { chs, eqs, clis, sups, quando }
  carregando: null,

  // Busca tudo de uma vez (4 consultas em paralelo). Com cache novo (< 20 s) e sem "forcar", não vai ao servidor.
  async carregar(forcar = false) {
    if (!forcar && this.dados && Date.now() - this.dados.quando < 20000) return this.dados;
    if (this.carregando) return this.carregando;
    document.body.classList.add('app-sincronizando');
    this.carregando = Promise.all([
      sb.from('chamados').select('*').order('created_at', { ascending: false }).limit(600).then(chk),
      sb.from('equipamentos').select('*').eq('ativo', true).then(chk),
      sb.from('clientes').select('id,nome').order('nome').then(chk),
      sb.from('suprimentos').select('equipamento_id,nome,cor,percentual,nivel').then(chk),
      carregarAtivosCh(),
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
    const st = this.estado('app_ch', { aba: 'abertos', busca: '', tipo: '', cli: '' });
    const { clis } = this.dados;
    const abas = [['abertos', 'Abertos'], ['meus', 'Meus'], ['Concluído', 'Finalizados'], ['todos', 'Todos']];
    const filtrosAtivos = !!(st.tipo || st.cli);
    vista().innerHTML = `
      <div class="app-cab"><h1>Chamados</h1><a class="btn btn-primario" href="#/novo">Abrir chamado</a></div>
      <input id="app-busca" class="app-busca" type="search" value="${esc(st.busca)}" placeholder="Buscar nº, empresa, contato ou impressora" autocomplete="off" enterkeyhint="search">
      <div class="app-abas" role="tablist">${abas.map(([v, t]) => `<button role="tab" data-aba="${v}" class="${st.aba === v ? 'ativa' : ''}">${t}<span class="app-qtd" data-qtd="${v}"></span></button>`).join('')}</div>
      <details class="app-filtros"${filtrosAtivos ? ' open' : ''}><summary>Filtros</summary>
        <div class="app-filtros-campos">
          <label class="campo">Tipo<select id="app-f-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], st.tipo)}</select></label>
          <label class="campo">Empresa<select id="app-f-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(st.cli || ''))}</select></label>
        </div></details>
      <div class="app-contagem" id="app-contagem"></div>
      <div id="app-toner"></div>
      <div class="app-cartoes" id="app-cartoes"></div>`;
    const salvar = () => this.guardar('app_ch', st);
    $$('[data-aba]').forEach(b => b.onclick = () => { st.aba = b.dataset.aba; salvar(); $$('[data-aba]').forEach(x => x.classList.toggle('ativa', x === b)); this.cartoesChamados(st); window.scrollTo({ top: 0 }); });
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
    const lista = chs.filter(c => (termo ? true : porAba[st.aba](c)) && filtrar(c) && casa(c)).sort((a, b) => (b.id === numBusca) - (a.id === numBusca));
    $('#app-contagem').textContent = termo ? `${lista.length} encontrado${lista.length === 1 ? '' : 's'} em todos os chamados` : `${lista.length} chamado${lista.length === 1 ? '' : 's'}`;
    $('#app-toner').innerHTML = st.tipo === 'Toner' ? Chamados.resumoToner(lista, cliMap, eqMap) : '';
    const rotStatus = s => s === 'Concluído' ? 'Finalizado' : s === 'Aberto' ? 'Aguardando' : s;
    const resumo = c => { const t = tonersDo(c); if (!t) return esc(c.tipo);
      return `Toner · ${Object.entries(t.porCor).map(([k, n]) => `${n} ${k === 'nao_informado' ? 'sem cor informada' : nomeCor(k).toLowerCase()}`).join(', ')}`; };
    const hoje = new Date().toDateString();
    const quando = d => { const x = new Date(d), h = x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return (x.toDateString() === hoje ? 'Hoje' : x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })) + ', ' + h; };
    const html = lista.slice(0, 150).map(c => { const e = eqMap[c.equipamento_id], at = atMap[c.ativo_id];
      return `<article class="app-card st-${STATUS_CHAMADO.indexOf(c.status)}${c.id === numBusca ? ' achado' : ''}" data-ch="${c.id}">
        <div class="app-card-topo"><span class="app-num">${numCh(c.id)}</span><span class="app-st">${rotStatus(c.status)}</span></div>
        <div class="app-empresa">${esc(cliMap[c.cliente_id]?.nome || '')}</div>
        <div class="app-tipo">${resumo(c)}</div>
        ${at ? `<div class="app-info">${esc([nomeAtivo(at), at.patrimonio && 'Ativo ' + at.patrimonio, at.setor].filter(Boolean).join(' · '))}</div>`
          : e ? `<div class="app-info">${esc([nomeEquip(e), e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor].filter(Boolean).join(' · '))}</div>` : ''}
        ${c.descricao && c.tipo !== 'Toner' ? `<p class="app-desc">${esc(c.descricao)}</p>` : ''}
        <div class="app-info">${quando(c.created_at)}${c.contato_nome || c.solicitante ? ' · ' + esc(c.contato_nome || c.solicitante) : ''}${c.fotos?.length ? ` · ${c.fotos.length} foto${c.fotos.length > 1 ? 's' : ''}` : ''}</div>
        ${c.atendente_nome && c.status !== 'Aberto' ? `<div class="app-info">${c.status === 'Concluído' ? 'Atendido por' : 'Com'} <b>${esc(c.atendente_nome)}</b></div>` : ''}
        ${c.status !== 'Concluído' || c.contato_whatsapp ? `<div class="app-botoes">
          ${c.status === 'Aberto' ? `<button class="btn btn-primario" data-atender="${c.id}">Atender</button>` : c.status === 'Em atendimento' ? `<button class="btn btn-sucesso" data-finalizar="${c.id}">Finalizar</button>` : ''}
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
  telaEquipamentos() {
    const st = this.estado('app_eq', { busca: '', filtro: '' });
    vista().innerHTML = `
      <div class="app-cab"><h1>Equipamentos</h1></div>
      <input id="app-busca" class="app-busca" type="search" value="${esc(st.busca)}" placeholder="Buscar ativo, modelo, série, IP, setor ou empresa" autocomplete="off" enterkeyhint="search">
      <div class="app-abas">${[['', 'Todos'], ['problema', 'Com problema'], ['toner', 'Toner baixo']].map(([v, t]) => `<button data-filtro="${v}" class="${st.filtro === v ? 'ativa' : ''}">${t}</button>`).join('')}</div>
      <div class="app-contagem" id="app-contagem"></div>
      <div class="app-cartoes" id="app-cartoes"></div>`;
    const salvar = () => this.guardar('app_eq', st);
    $$('[data-filtro]').forEach(b => b.onclick = () => { st.filtro = b.dataset.filtro; salvar(); $$('[data-filtro]').forEach(x => x.classList.toggle('ativa', x === b)); this.cartoesEquip(st); });
    const busca = $('#app-busca'); let quadro = 0;
    busca.oninput = () => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = busca.value; salvar(); this.cartoesEquip(st); }); };
    busca.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); busca.blur(); } };
    $('#app-cartoes').onclick = ev => {
      if (ev.target.closest('a, button')) return;
      const card = ev.target.closest('.app-card'); if (card) location.hash = '#/equip?id=' + card.dataset.eq;
    };
    this.redesenhar = () => { if (document.getElementById('app-cartoes')) this.cartoesEquip(st); };
    this.cartoesEquip(st, true);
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
    alvo.innerHTML = lista.slice(0, 200).map(e => `<article class="app-card app-eq" data-eq="${e.id}">
        <div class="app-card-topo"><span class="app-num">${e.numero_ativo ? 'Ativo ' + esc(e.numero_ativo) : 'Sem nº de ativo'}</span>${seloStatus(e)}</div>
        <div class="app-empresa">${esc(nomeEquip(e))}</div>
        <div class="app-tipo">${esc(cliMap[e.cliente_id]?.nome || '')}</div>
        <div class="app-info">${esc([e.setor, e.serie && 'Série ' + e.serie, e.ip].filter(Boolean).join(' · ') || '—')}</div>
        ${(supPor[e.id] || []).some(s => s.cor) ? `<div class="app-eq-toner">${tonersCompactos(supPor[e.id])}</div>` : ''}
        <div class="app-info">${e.contador_total != null ? fmtNum(e.contador_total) + ' páginas' : 'Sem leitura'}${e.ultima_leitura_em ? ' · lido ' + relativo(e.ultima_leitura_em) : ''}${abertos.has(e.id) ? ' · <b>chamado em aberto</b>' : ''}</div>
        <div class="app-botoes"><a class="btn" href="#/novo?cli=${e.cliente_id}&eq=${e.id}">Abrir chamado</a></div>
      </article>`).join('') || '<div class="app-vazio">Nenhuma impressora encontrada.</div>';
  },

  // ============================== Abrir chamado (tela cheia) ==============================
  async novo(p) {
    if (!this.dados) await this.carregar(true);
    this.redesenhar = null;
    const { clis, eqs, chs } = this.dados;
    const st = { cli: +p.get('cli') || '', eq: +p.get('eq') || '', at: +p.get('at') || '', tipo: p.get('tipo') || (p.get('at') ? 'Manutenção' : 'Toner') };
    if (st.at && !st.cli) st.cli = (this.dados.ats || []).find(a => a.id === st.at)?.cliente_id || '';
    if (st.eq && !st.cli) st.cli = eqs.find(e => e.id === st.eq)?.cliente_id || '';
    vista().innerHTML = `
      <div class="app-novo">
        <div class="app-voltar"><button class="btn-link" id="nv-voltar">‹ Voltar</button></div>
        <h1>Abrir chamado</h1>
        <section class="app-bloco">
          <label class="campo">Empresa<select id="nv-cli">${opcoes(clis.map(c => ({ v: c.id, t: c.nome })), st.cli, 'Escolha a empresa')}</select></label>
          <label class="campo" id="nv-eq-campo">Impressora<select id="nv-eq"></select></label>
          <div class="campo" id="nv-at-campo" style="display:none"><span>Computador, notebook ou monitor</span>
            <input type="search" id="nv-at-busca" placeholder="Nº do ativo, nome do computador ou usuário" autocomplete="off">
            <select id="nv-at"></select></div>
        </section>
        <section class="app-bloco">
          <div class="campo"><span>Tipo de chamado</span><div class="app-opcoes" id="nv-tipos">${TIPOS_CHAMADO.map(t => `<button type="button" data-tipo="${t}" class="${t === st.tipo ? 'ativa' : ''}">${t === 'Toner' ? 'Toner' : t}</button>`).join('')}</div></div>
          <div class="campo" id="nv-toner"><span>Quantidade de toner</span>
            <div class="app-qtds">${CORES_TONER.map(([k, n]) => `<div class="app-qtd ct-${k}" data-cor="${k}"><span>${n}</span>
              <div class="app-passo"><button type="button" data-menos="${k}" aria-label="Menos ${n}">−</button><output id="nv-q-${k}">${k === 'preto' ? 1 : 0}</output><button type="button" data-mais="${k}" aria-label="Mais ${n}">+</button></div></div>`).join('')}</div></div>
          <label class="campo"><span id="nv-desc-rot">Observação (opcional)</span><textarea id="nv-desc" rows="3" placeholder="Ex.: toner acabando, papel atolando na bandeja 2, erro no visor…"></textarea></label>
        </section>
        <section class="app-bloco">
          <h3>Contato no cliente</h3>
          <label class="campo">Nome<input id="nv-nome" autocomplete="off" placeholder="Quem pediu"></label>
          <label class="campo">Telefone<input id="nv-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 3611-2063"></label>
          <label class="campo">WhatsApp<input id="nv-whats" data-fmt="telefone" inputmode="tel" placeholder="(92) 98577-5000"></label>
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
    const eqsDo = () => eqs.filter(e => e.cliente_id === +$('#nv-cli').value)
      .sort((a, b) => String(a.numero_ativo || '').localeCompare(String(b.numero_ativo || ''), 'pt-BR', { numeric: true }));
    const preencherEqs = () => {
      const l = eqsDo();
      $('#nv-eq').innerHTML = opcoes([{ v: '', t: l.length ? 'Escolha a impressora' : 'Empresa sem impressoras' }, ...l.map(e => ({ v: e.id, t: (e.numero_ativo ? 'Ativo ' + e.numero_ativo + ' · ' : '') + nomeEquip(e) + (e.setor ? ' · ' + e.setor : '') }))], st.eq || (l.length === 1 ? l[0].id : ''));
      // contato: sugere o último contato que essa empresa usou
      const ult = chs.find(c => c.cliente_id === +$('#nv-cli').value && (c.contato_nome || c.contato_telefone || c.contato_whatsapp));
      if (ult && !$('#nv-nome').value && !$('#nv-tel').value && !$('#nv-whats').value) {
        $('#nv-nome').value = ult.contato_nome || ''; $('#nv-tel').value = ult.contato_telefone || ''; $('#nv-whats').value = ult.contato_whatsapp || '';
      }
      atualizar();
    };
    // computador / notebook / monitor da empresa (chamado de manutenção), filtrado pela busca
    const preencherAts = () => {
      const n = s => this.norm(s), t = n($('#nv-at-busca').value.trim()), atual = +$('#nv-at').value || st.at || '';
      const l = (this.dados.ats || []).filter(a => a.cliente_id === +$('#nv-cli').value && a.situacao !== 'devolvido')
        .filter(a => !t || n([a.patrimonio, a.patrimonio && 'ativo ' + a.patrimonio, nomeAtivo(a), a.hostname, a.serie, a.usuario_logado, a.responsavel, a.setor].join(' ')).includes(t))
        .sort((a, b) => (a.tipo === 'monitor') - (b.tipo === 'monitor') || String(a.patrimonio || '~').localeCompare(String(b.patrimonio || '~'), 'pt-BR', { numeric: true }));
      $('#nv-at').innerHTML = opcoes([{ v: '', t: l.length ? `Escolha (${l.length})` : t ? 'Nada encontrado' : 'Empresa sem computadores cadastrados' },
        ...l.map(a => ({ v: a.id, t: [rotuloAtivo(a), a.hostname, a.setor].filter(Boolean).join(' · ') }))], l.some(a => a.id === atual) ? atual : (l.length === 1 ? l[0].id : ''));
    };
    const atualizar = () => {
      const eq = eqs.find(e => e.id === +$('#nv-eq').value), ti = ehChamadoTI(st.tipo);
      $('#nv-eq-campo').style.display = ti ? 'none' : '';
      $('#nv-at-campo').style.display = ti ? '' : 'none';
      if (ti) preencherAts();
      $('#nv-toner').style.display = st.tipo === 'Toner' ? '' : 'none';
      $('#nv-desc-rot').textContent = st.tipo === 'Toner' ? 'Observação (opcional)' : 'O que está acontecendo?';
      $$('.app-qtd').forEach(l => { l.style.display = l.dataset.cor === 'preto' || !eq || eq.colorida !== false ? '' : 'none'; });
    };
    $('#nv-cli').onchange = () => { st.eq = ''; preencherEqs(); };
    $('#nv-eq').onchange = atualizar;
    $('#nv-at-busca').oninput = preencherAts;
    $('#nv-tipos').onclick = ev => { const b = ev.target.closest('[data-tipo]'); if (!b) return; st.tipo = b.dataset.tipo; $$('#nv-tipos button').forEach(x => x.classList.toggle('ativa', x === b)); atualizar(); };
    $('#nv-toner').onclick = ev => {
      const b = ev.target.closest('[data-mais], [data-menos]'); if (!b) return;
      const k = b.dataset.mais || b.dataset.menos, o = $('#nv-q-' + k);
      o.value = o.textContent = Math.max(0, Math.min(20, (+o.textContent || 0) + (b.dataset.mais ? 1 : -1)));
    };
    $('#nv-mesmo').onchange = ev => { $('#nv-whats').disabled = ev.target.checked; if (ev.target.checked) $('#nv-whats').value = $('#nv-tel').value; };
    $('#nv-tel').addEventListener('input', () => { if ($('#nv-mesmo').checked) $('#nv-whats').value = $('#nv-tel').value; });
    $('#nv-voltar').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/chamados'; };
    preencherEqs();

    $('#nv-enviar').onclick = async ev => {
      const bt = ev.currentTarget;
      try {
        const ti = ehChamadoTI(st.tipo), cli = +$('#nv-cli').value, eqId = ti ? null : +$('#nv-eq').value || null, atId = ti ? +$('#nv-at').value || null : null;
        if (!cli) { $('#nv-cli').focus(); throw new Error('Escolha a empresa.'); }
        if (!eqId && precisaImpressora(st.tipo)) { $('#nv-eq').focus(); throw new Error('Escolha a impressora.'); }
        if (ti && !atId && $('#nv-at').options.length > 1) { $('#nv-at').focus(); throw new Error('Escolha o computador, notebook ou monitor.'); }
        let toner = null;
        if (st.tipo === 'Toner') {
          toner = {}; for (const [k] of CORES_TONER) { const n = +$('#nv-q-' + k).textContent || 0; if (n && $(`.app-qtd[data-cor="${k}"]`).style.display !== 'none') toner[k] = n; }
          if (!Object.keys(toner).length) throw new Error('Informe a quantidade de pelo menos um toner.');
        }
        let descricao = $('#nv-desc').value.trim();
        if (!descricao && st.tipo !== 'Toner') { $('#nv-desc').focus(); throw new Error('Descreva o problema.'); }
        if (!descricao) descricao = 'Pedido de toner: ' + Object.entries(toner).map(([k, n]) => `${n} ${nomeCor(k).toLowerCase()}`).join(', ');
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
          <div class="app-card-topo"><span class="av-tipo av-${a.tipo}">${a.tipo === 'novo' ? 'Novo chamado' : a.tipo === 'transferido' ? 'Transferência' : 'Atualização'}</span><span class="app-info">${quando(a.created_at)}</span></div>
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
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Est.usuario) Avisos.carregar().catch(() => {}); });
}
