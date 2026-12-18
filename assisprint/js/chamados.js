// AssisPrint — Chamados: abrir (com contato, WhatsApp, impressora, toner por cor e fotos), atender, finalizar,
// filtro por status / tipo / empresa e relatório de chamados (com o total de toners pedidos por empresa).

const CORES_TONER = [['preto', 'Preto'], ['ciano', 'Ciano'], ['magenta', 'Magenta'], ['amarelo', 'Amarelo']];
const MAX_FOTOS = 4;
const numCh = id => 'Nº ' + String(id).padStart(4, '0');
// ícones só no site; no app dos técnicos a leitura fica limpa, sem ícones
const ic = s => window.AP_APP ? '' : s;
// Toners de um chamado: o que foi pedido por cor; pedido antigo sem cor conta 1 "não informado"
function tonersDo(ch) {
  if (ch.tipo !== 'Toner') return null;
  const t = {}; let total = 0;
  for (const [k] of CORES_TONER) { const n = +(ch.toner?.[k] || 0); if (n) { t[k] = n; total += n; } }
  if (!total) { t.nao_informado = 1; total = 1; }
  return { porCor: t, total };
}
const nomeCor = k => (CORES_TONER.find(c => c[0] === k) || [k, 'Cor não informada'])[1];
const pilulasToner = t => t ? Object.entries(t.porCor).map(([k, n]) => `<span class="ch-toner ct-${k}">${n}× ${nomeCor(k)}</span>`).join(' ') : '';
const whatsChamado = n => { const d = String(n || '').replace(/\D/g, ''); return d ? `https://wa.me/55${d}` : ''; };

// Reduz a foto (celular tira fotos de 4-12 MB) para JPEG de até 1600 px antes de enviar
function reduzirFoto(arq) {
  return new Promise((ok, falha) => {
    const img = new Image(), url = URL.createObjectURL(arq);
    img.onload = () => {
      const esc = Math.min(1, 1600 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.round(img.width * esc); cv.height = Math.round(img.height * esc);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
      cv.toBlob(b => b ? ok(b) : falha(new Error('Não consegui ler a foto ' + arq.name)), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error(`"${arq.name}" não é uma imagem válida.`)); };
    img.src = url;
  });
}

const Chamados = {
  filtros() { try { return { status: 'abertos', tipo: '', cli: '', ...JSON.parse(sessionStorage.getItem('ap_ch_f') || '{}') }; } catch { return { status: 'abertos', tipo: '', cli: '' }; } },
  mudar(alt) { sessionStorage.setItem('ap_ch_f', JSON.stringify({ ...this.filtros(), ...alt, foco: 'busca' in alt })); App.navegar(true); },

  // ---------- lista ----------
  async lista() {
    const f = this.filtros(), equipe = ehEquipe();
    let q = sb.from('chamados').select('*').order('created_at', { ascending: false }).limit(500);
    if (f.status === 'abertos') q = q.neq('status', 'Concluído');
    else if (f.status === 'meus') q = q.eq('atendente_id', Est.usuario.id).neq('status', 'Concluído');
    else if (f.status !== 'todos') q = q.eq('status', f.status);
    if (f.tipo) q = q.eq('tipo', f.tipo);
    if (equipe && f.cli) q = q.eq('cliente_id', +f.cli);
    // pesquisa: nº do chamado, empresa, contato, telefone, impressora, ativo, série ou descrição (procura em todos os status)
    const termo = (f.busca || '').trim(), numBusca = +(termo.replace(/^n[º°o.]*\s*/i, '').replace(/\D/g, '') || 0);
    if (termo) q = sb.from('chamados').select('*').order('created_at', { ascending: false }).limit(1000);
    const [chs, eqs, clis] = await Promise.all([q.then(chk), sb.from('equipamentos').select('id,apelido,modelo,cliente_id,setor,numero_ativo,serie,colorida').then(chk),
      equipe ? sb.from('clientes').select('id,nome').order('nome').then(chk) : Promise.resolve([])]);
    const eqMap = Object.fromEntries(eqs.map(x => [x.id, x])), cliMap = Object.fromEntries(clis.map(x => [x.id, x]));
    if (termo) {
      const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), alvo = norm(termo), dig = termo.replace(/\D/g, '');
      const casa = c => { const e = eqMap[c.equipamento_id] || {};
        if (numBusca && c.id === numBusca) return true;
        const txt = norm([numCh(c.id), cliMap[c.cliente_id]?.nome, c.contato_nome, c.solicitante, c.descricao, c.tipo, c.atendente_nome, e.apelido, e.modelo, e.setor, e.numero_ativo && 'ativo ' + e.numero_ativo, e.serie].join(' | '));
        return txt.includes(alvo) || (dig.length >= 4 && [c.contato_telefone, c.contato_whatsapp].some(t => String(t || '').replace(/\D/g, '').includes(dig))); };
      const achados = chs.filter(casa).sort((a, b) => (b.id === numBusca) - (a.id === numBusca));
      chs.length = 0; chs.push(...achados);
    }
    const toner = f.tipo === 'Toner' ? this.resumoToner(chs, cliMap, eqMap) : '';
    if (window.AP_APP) return this.listaApp({ f, chs, eqMap, cliMap, clis, termo, numBusca, toner });
    const statusOps = [{ v: 'abertos', t: 'Em aberto (todos)' }, { v: 'Aberto', t: 'Aguardando atendimento' }, { v: 'Em atendimento', t: 'Em atendimento' }, { v: 'Concluído', t: 'Finalizados' }, { v: 'todos', t: 'Todos' }];
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Chamados</h1><p class="muted">${equipe ? 'Pedidos de toner, defeitos e suporte abertos pelos clientes ou pela equipe.' : 'Peça toner, informe um defeito ou tire uma dúvida com a Assistech.'}</p></div>
        <div class="ap-acoes"><button class="btn" id="ch-rel">📄 Relatório de chamados</button><button class="btn btn-primario" id="ch-novo">+ Abrir chamado</button></div></div>
      <div class="card card-pad ch-filtros">
        <div class="ch-busca"><span class="ch-lupa">🔍</span><input id="ch-busca" type="search" value="${esc(termo)}" placeholder="Pesquisar: nº do chamado (ex.: 2 ou 0002), empresa, contato, telefone, impressora, ativo ou série…" autocomplete="off">
          ${termo ? '<button class="btn btn-sm" id="ch-limpar">Limpar pesquisa</button><span class="muted small">procurando em todos os chamados</span>' : ''}</div>
        <label class="campo">Status<select id="ch-f-status">${opcoes(statusOps, f.status)}</select></label>
        <label class="campo">Tipo<select id="ch-f-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], f.tipo)}</select></label>
        ${equipe ? `<label class="campo">Empresa<select id="ch-f-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(f.cli || ''))}</select></label>` : ''}
        <button class="btn btn-sm ch-so-toner ${f.tipo === 'Toner' ? 'ativo' : ''}" id="ch-toner">🖨 Só solicitações de toner</button>
        <span class="muted small" style="margin-left:auto">${chs.length} chamado(s)${termo ? ' encontrado(s)' : ''}</span>
      </div>
      ${toner}
      <div class="card">${chs.length ? `<div class="tabela-wrap"><table class="tabela-compacta ch-tabela"><thead><tr><th>Nº</th><th>Aberto</th>${equipe ? '<th>Cliente</th>' : ''}<th>Tipo</th><th>Impressora</th><th>Descrição</th><th>Status</th><th></th></tr></thead><tbody>
        ${chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return `<tr data-ch="${c.id}" class="ch-linha-click${c.id === numBusca ? ' ch-achado' : ''}" title="Clique para abrir o histórico do chamado">
          <td><a class="link ch-num" href="#/chamado?id=${c.id}"><b>${numCh(c.id)}</b></a></td>
          <td>${fmtDataHora(c.created_at)}<div class="sub">${esc(c.contato_nome || c.solicitante || '')}</div>
            ${c.contato_telefone ? `<div class="sub">☎ ${esc(c.contato_telefone)}</div>` : ''}${c.contato_whatsapp ? `<div class="sub"><a class="link" target="_blank" rel="noopener" href="${whatsChamado(c.contato_whatsapp)}">WhatsApp ${esc(c.contato_whatsapp)}</a></div>` : ''}</td>
          ${equipe ? `<td><a class="link" href="#/cliente?id=${c.cliente_id}&aba=chamados">${esc(cliMap[c.cliente_id]?.nome || '')}</a></td>` : ''}
          <td>${esc(c.tipo)}${t ? `<div class="sub"><b>${t.total} toner${t.total > 1 ? 's' : ''}</b></div>` : ''}</td>
          <td>${e ? `<a class="link" href="#/equip?id=${e.id}">${esc(nomeEquip(e))}</a>${e.numero_ativo || e.setor ? `<div class="sub">${esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor].filter(Boolean).join(' · '))}</div>` : ''}` : '—'}</td>
          <td class="ap-desc">${t ? `<div class="ch-toners">${pilulasToner(t)}</div>` : ''}${esc(c.descricao || '')}
            ${c.fotos?.length ? `<div><button class="btn-link" data-fotos="${c.id}">📷 ${c.fotos.length} foto${c.fotos.length > 1 ? 's' : ''}</button></div>` : ''}
            ${c.resposta ? `<div class="ap-resposta"><b>Assistech:</b> ${esc(c.resposta)}</div>` : ''}</td>
          <td><span class="ap-ch st-${STATUS_CHAMADO.indexOf(c.status)}">${c.status === 'Concluído' ? 'Finalizado' : esc(c.status)}</span>
            ${c.atendente_nome && c.status !== 'Aberto' ? `<div class="sub ch-quem">${c.status === 'Concluído' ? 'Atendido por' : '👤 Atendendo:'} <b>${esc(c.atendente_nome)}</b></div>` : ''}
            ${c.status === 'Concluído' && c.concluido_em ? `<div class="sub">em ${fmtDataHora(c.concluido_em)}</div>` : ''}</td>
          <td class="ch-acoes">${equipe ? (c.status === 'Aberto' ? `<button class="btn btn-sm btn-primario" data-atender="${c.id}">Atender</button>`
              : c.status === 'Em atendimento' ? `<button class="btn btn-sm btn-sucesso" data-finalizar="${c.id}">✔ Finalizar</button>` : '')
            + `<button class="btn btn-sm" data-editar="${c.id}" title="Editar chamado">✎</button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : `<div class="vazio">${termo ? `Nenhum chamado encontrado para "<b>${esc(termo)}</b>".` : `Nenhum chamado ${f.status === 'abertos' ? 'em aberto' : 'com esses filtros'}.`}</div>`}</div>`;

    $('#ch-f-status').onchange = ev => this.mudar({ status: ev.target.value });
    $('#ch-f-tipo').onchange = ev => this.mudar({ tipo: ev.target.value });
    if ($('#ch-f-cli')) $('#ch-f-cli').onchange = ev => this.mudar({ cli: ev.target.value });
    $('#ch-toner').onclick = () => this.mudar({ tipo: f.tipo === 'Toner' ? '' : 'Toner' });
    $('#ch-rel').onclick = () => { location.hash = '#/chamados-relatorio'; };
    $('#ch-novo').onclick = () => { if (equipe) Equipe.modalChamadoEquipe(clis); else this.abrir({ cliente_id: Est.eu.cliente_id }, eqs.filter(e => e.cliente_id === Est.eu.cliente_id)); };
    const achar = id => chs.find(c => c.id === +id);
    $$('[data-atender]').forEach(b => b.onclick = () => this.atender(achar(b.dataset.atender)));
    $$('[data-finalizar]').forEach(b => b.onclick = () => this.finalizar(achar(b.dataset.finalizar)));
    $$('[data-editar]').forEach(b => b.onclick = () => this.editar(achar(b.dataset.editar)));
    $$('[data-fotos]').forEach(b => b.onclick = () => this.verFotos(achar(b.dataset.fotos)));
    // clicar na linha abre o histórico do chamado (menos em links e botões)
    $$('tr[data-ch]').forEach(tr => tr.onclick = ev => { if (!ev.target.closest('a, button')) location.hash = '#/chamado?id=' + tr.dataset.ch; });
    const busca = $('#ch-busca'), buscar = () => this.mudar({ busca: busca.value.trim() });
    busca.onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); if (termo && termo === busca.value.trim() && chs.length === 1) location.hash = '#/chamado?id=' + chs[0].id; else buscar(); }
      if (ev.key === 'Escape') { busca.value = ''; buscar(); }
    };
    busca.oninput = debounce(buscar, 500);
    if ($('#ch-limpar')) $('#ch-limpar').onclick = () => this.mudar({ busca: '' });
    if (f.foco) { busca.focus(); busca.setSelectionRange(busca.value.length, busca.value.length); }
  },

  // ---------- lista do app dos técnicos: cartões, abas e leitura limpa ----------
  listaApp({ f, chs, eqMap, cliMap, clis, termo, numBusca, toner }) {
    const abas = [['abertos', 'Abertos'], ['meus', 'Meus'], ['Concluído', 'Finalizados'], ['todos', 'Todos']];
    const rotStatus = s => s === 'Concluído' ? 'Finalizado' : s === 'Aberto' ? 'Aguardando' : s;
    const resumo = c => { const t = tonersDo(c); if (!t) return esc(c.tipo);
      return `Toner · ${Object.entries(t.porCor).map(([k, n]) => `${n} ${k === 'nao_informado' ? 'sem cor informada' : nomeCor(k).toLowerCase()}`).join(', ')}`; };
    const quando = d => { const x = new Date(d), hoje = new Date(); const h = x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return x.toDateString() === hoje.toDateString() ? 'Hoje, ' + h : x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ', ' + h; };
    const maisFiltros = !!(f.tipo || f.cli);
    vista().innerHTML = `
      <div class="app-cab"><h1>Chamados</h1><button class="btn btn-primario" id="ch-novo">Abrir chamado</button></div>
      <input id="ch-busca" class="app-busca" type="search" value="${esc(termo)}" placeholder="Buscar nº, empresa, contato ou impressora" autocomplete="off" enterkeyhint="search">
      ${termo ? `<div class="app-aviso">Resultado da busca em todos os chamados · <button class="btn-link" id="ch-limpar">limpar</button></div>`
        : `<div class="app-abas" role="tablist">${abas.map(([v, t]) => `<button role="tab" data-aba="${v}" class="${f.status === v ? 'ativa' : ''}">${t}</button>`).join('')}</div>`}
      <details class="app-filtros"${maisFiltros ? ' open' : ''}><summary>Filtros${maisFiltros ? ' (ativos)' : ''}</summary>
        <div class="app-filtros-campos">
          <label class="campo">Tipo<select id="ch-f-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], f.tipo)}</select></label>
          <label class="campo">Empresa<select id="ch-f-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(f.cli || ''))}</select></label>
        </div></details>
      ${toner}
      <div class="app-contagem">${chs.length} chamado${chs.length === 1 ? '' : 's'}</div>
      <div class="app-cartoes">${chs.map(c => { const e = eqMap[c.equipamento_id];
        return `<article class="app-card st-${STATUS_CHAMADO.indexOf(c.status)}${c.id === numBusca ? ' achado' : ''}" data-ch="${c.id}">
          <div class="app-card-topo"><span class="app-num">${numCh(c.id)}</span><span class="app-st">${rotStatus(c.status)}</span></div>
          <div class="app-empresa">${esc(cliMap[c.cliente_id]?.nome || '')}</div>
          <div class="app-tipo">${resumo(c)}</div>
          ${e ? `<div class="app-info">${esc([nomeEquip(e), e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor].filter(Boolean).join(' · '))}</div>` : ''}
          ${c.descricao && c.tipo !== 'Toner' ? `<p class="app-desc">${esc(c.descricao)}</p>` : ''}
          <div class="app-info">${quando(c.created_at)}${c.contato_nome || c.solicitante ? ' · ' + esc(c.contato_nome || c.solicitante) : ''}${c.fotos?.length ? ` · ${c.fotos.length} foto${c.fotos.length > 1 ? 's' : ''}` : ''}</div>
          ${c.atendente_nome && c.status !== 'Aberto' ? `<div class="app-info">${c.status === 'Concluído' ? 'Atendido por' : 'Com'} <b>${esc(c.atendente_nome)}</b></div>` : ''}
          ${c.status !== 'Concluído' || c.contato_whatsapp ? `<div class="app-botoes">
            ${c.status === 'Aberto' ? `<button class="btn btn-primario" data-atender="${c.id}">Atender</button>` : c.status === 'Em atendimento' ? `<button class="btn btn-sucesso" data-finalizar="${c.id}">Finalizar</button>` : ''}
            ${c.contato_whatsapp ? `<a class="btn" href="${whatsChamado(c.contato_whatsapp)}" target="_blank" rel="noopener">WhatsApp</a>` : c.contato_telefone ? `<a class="btn" href="tel:${digitosFmt(c.contato_telefone)}">Ligar</a>` : ''}
          </div>` : ''}
        </article>`; }).join('') || `<div class="app-vazio">${termo ? `Nada encontrado para "${esc(termo)}".` : f.status === 'meus' ? 'Você não tem chamados em atendimento.' : 'Nenhum chamado aqui.'}</div>`}</div>`;
    const achar = id => chs.find(c => c.id === +id);
    $$('[data-aba]').forEach(b => b.onclick = () => this.mudar({ status: b.dataset.aba }));
    $('#ch-f-tipo').onchange = ev => this.mudar({ tipo: ev.target.value });
    $('#ch-f-cli').onchange = ev => this.mudar({ cli: ev.target.value });
    $('#ch-novo').onclick = () => Equipe.modalChamadoEquipe(clis);
    $$('[data-atender]').forEach(b => b.onclick = () => this.atender(achar(b.dataset.atender)));
    $$('[data-finalizar]').forEach(b => b.onclick = () => this.finalizar(achar(b.dataset.finalizar)));
    $$('.app-card').forEach(a => a.onclick = ev => { if (!ev.target.closest('a, button')) location.hash = '#/chamado?id=' + a.dataset.ch; });
    const busca = $('#ch-busca'), buscar = () => this.mudar({ busca: busca.value.trim() });
    busca.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); busca.blur(); if (termo && termo === busca.value.trim() && chs.length === 1) location.hash = '#/chamado?id=' + chs[0].id; else buscar(); } };
    busca.oninput = debounce(buscar, 700);
    if ($('#ch-limpar')) $('#ch-limpar').onclick = () => this.mudar({ busca: '' });
    if (f.foco) { busca.focus(); busca.setSelectionRange(busca.value.length, busca.value.length); }
  },

  // Quadro do filtro de toner: total de toners, por cor e as empresas que pediram
  resumoToner(chs, cliMap, eqMap) {
    const porCor = {}, porEmp = {}; let total = 0;
    for (const c of chs) {
      const t = tonersDo(c); if (!t) continue; total += t.total;
      for (const [k, n] of Object.entries(t.porCor)) porCor[k] = (porCor[k] || 0) + n;
      const nome = cliMap[c.cliente_id]?.nome || 'Minha empresa', p = (porEmp[nome] ||= { total: 0, chamados: [] });
      p.total += t.total; p.chamados.push(`${numCh(c.id)}${eqMap[c.equipamento_id] ? ' · ' + nomeEquip(eqMap[c.equipamento_id]) : ''}`);
    }
    if (!total) return '';
    return `<div class="card card-pad ch-resumo-toner">
      <div class="ch-total-toner"><strong>${total}</strong><span>toner${total > 1 ? 's' : ''} solicitado${total > 1 ? 's' : ''}</span></div>
      <div class="ch-cores">${Object.entries(porCor).map(([k, n]) => `<span class="ch-toner ct-${k}">${n}× ${nomeCor(k)}</span>`).join('')}</div>
      <div class="ch-empresas">${Object.entries(porEmp).sort((a, b) => b[1].total - a[1].total).map(([nome, p]) =>
        `<div><b>${esc(nome)}</b> — ${p.total} toner${p.total > 1 ? 's' : ''}<div class="sub">${p.chamados.map(esc).join(' · ')}</div></div>`).join('')}</div>
    </div>`;
  },

  // ---------- abrir chamado ----------
  abrir(base, equips) {
    let fotos;   // seletor de fotos (galeria ou câmera com marca)
    abrirModal('Abrir chamado', `<div class="grid-form">
        <label class="campo">Tipo<select id="ch-tipo">${opcoes(TIPOS_CHAMADO, base.tipo || 'Toner')}</select></label>
        <label class="campo">Impressora <span id="ch-eq-obr">*</span><select id="ch-eq">${opcoes([{ v: '', t: 'Escolha a impressora' }, ...equips.map(e => ({ v: e.id, t: (e.numero_ativo ? 'Ativo ' + e.numero_ativo + ' · ' : '') + nomeEquip(e) + (e.setor ? ' — ' + e.setor : '') }))], base.equipamento_id || (equips.length === 1 ? equips[0].id : ''))}</select></label>
        <div class="campo full" id="ch-toner-box"><span>Quais toners? (quantidade de cada cor)</span><div class="ch-qtds">${CORES_TONER.map(([k, n]) =>
          `<label class="ch-qtd ct-${k}" data-cor="${k}"><span>${n}</span><input type="number" min="0" max="20" value="${k === 'preto' ? 1 : 0}" id="ch-q-${k}"></label>`).join('')}</div></div>
        <label class="campo full"><span id="ch-desc-rot">O que está acontecendo? *</span><textarea id="ch-desc" rows="3" placeholder="Ex.: toner preto acabando, papel atolando na bandeja 2…"></textarea></label>
        <h4 class="full ap-sub">Contato</h4>
        <label class="campo full">Nome de quem está pedindo *<input id="ch-nome" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.nome || '' : '')}" placeholder="Nome completo"></label>
        <label class="campo">Telefone de contato<input id="ch-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 3611-2063" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.telefone || '' : '')}"></label>
        <label class="campo">WhatsApp<input id="ch-whats" data-fmt="telefone" inputmode="tel" placeholder="(92) 98577-5000"></label>
        <label class="opcao-radio full"><input type="checkbox" id="ch-mesmo"> O WhatsApp é o mesmo número do telefone</label>
        <div class="campo full"><span>Fotos (opcional, até ${MAX_FOTOS})</span><div id="ch-seletor"></div>
          <small class="muted">Tire uma foto do defeito, da mensagem no visor ou da etiqueta do toner.</small></div>
      </div>`, {
      salvar: 'Abrir chamado',
      onSalvar: async () => {
        validarFormatos($('#modal'));
        const tipo = $('#ch-tipo').value, eqId = +$('#ch-eq').value || null, toner = tipo === 'Toner' ? lerToner() : null;
        let descricao = $('#ch-desc').value.trim();
        if (!eqId && precisaImpressora(tipo)) { $('#ch-eq').focus(); throw new Error('Escolha a impressora do chamado.'); }
        if (toner && !Object.keys(toner).length) throw new Error('Informe a quantidade de pelo menos um toner.');
        if (!descricao && tipo !== 'Toner') { $('#ch-desc').focus(); throw new Error('Descreva o problema.'); }
        if (!descricao) descricao = 'Pedido de toner: ' + Object.entries(toner).map(([k, n]) => `${n} ${nomeCor(k).toLowerCase()}`).join(', ');
        const nome = $('#ch-nome').value.trim(); if (!nome) { $('#ch-nome').focus(); throw new Error('Informe o nome de quem está pedindo.'); }
        const tel = $('#ch-tel').value.trim(), whats = $('#ch-mesmo').checked ? tel : $('#ch-whats').value.trim();
        if (!tel && !whats) { $('#ch-tel').focus(); throw new Error('Informe um telefone ou WhatsApp para a Assistech falar com você.'); }
        const caminhos = await fotos.enviar(`${base.cliente_id}`);
        const ch = chk(await sb.from('chamados').insert({ cliente_id: base.cliente_id, equipamento_id: eqId, tipo, descricao, toner,
          solicitante: [nome, tel || whats].filter(Boolean).join(' · '), contato_nome: nome, contato_telefone: tel || null, contato_whatsapp: whats || null,
          fotos: caminhos, aberto_por: Est.usuario.id, status: 'Aberto' }).select('id').single());
        toast(`Chamado ${numCh(ch.id)} aberto. A Assistech já foi avisada.`); App.navegar(true);
      }
    });
    const precisaImpressora = t => ['Toner', 'Defeito', 'Papel atolado'].includes(t);
    const lerToner = () => { const t = {}; for (const [k] of CORES_TONER) { const n = Math.max(0, Math.min(20, parseInt($('#ch-q-' + k).value, 10) || 0)); if (n && $(`[data-cor="${k}"]`).style.display !== 'none') t[k] = n; } return t; };
    const atualizar = () => {
      const tipo = $('#ch-tipo').value, eq = equips.find(e => e.id === +$('#ch-eq').value);
      $('#ch-toner-box').style.display = tipo === 'Toner' ? '' : 'none';
      $('#ch-eq-obr').style.display = precisaImpressora(tipo) ? '' : 'none';
      $('#ch-desc-rot').textContent = tipo === 'Toner' ? 'Observação (opcional)' : 'O que está acontecendo? *';
      // impressora preto e branco: só toner preto
      $$('.ch-qtd').forEach(l => { l.style.display = l.dataset.cor === 'preto' || !eq || eq.colorida !== false ? '' : 'none'; });
    };
    $('#ch-mesmo').onchange = ev => { $('#ch-whats').disabled = ev.target.checked; if (ev.target.checked) { $('#ch-whats').value = $('#ch-tel').value; } };
    $('#ch-tel').addEventListener('input', () => { if ($('#ch-mesmo').checked) $('#ch-whats').value = $('#ch-tel').value; });
    $('#ch-tipo').onchange = atualizar; $('#ch-eq').onchange = atualizar;
    fotos = seletorFotos($('#ch-seletor'), { marca: 'Novo chamado' });
    atualizar();
  },

  // ---------- atender / finalizar / editar (equipe) ----------
  async atender(ch) {
    try {
      chk(await sb.from('chamados').update({ status: 'Em atendimento', atendente_id: Est.usuario.id, atendente_nome: Est.eu.nome, atendimento_em: new Date().toISOString() }).eq('id', ch.id));
      toast(`Você está atendendo o chamado ${numCh(ch.id)}`); App.navegar(true);
    } catch (e) { erro(e); }
  },
  finalizar(ch) {
    abrirModal(`Finalizar chamado ${numCh(ch.id)}`, `<p style="margin:0 0 4px"><b>${esc(ch.tipo)}</b> · ${esc(ch.descricao || '')}</p>
      <p class="small muted" style="margin:0 0 12px">${ch.atendente_nome ? 'Atendido por ' + esc(ch.atendente_nome) + ' · ' : ''}aberto ${relativo(ch.created_at)}</p>
      <label class="campo">O que foi feito (o cliente vê esta resposta)<textarea id="fi-resp" rows="3" placeholder="Ex.: toner preto entregue e instalado.">${esc(ch.resposta || '')}</textarea></label>`, {
      salvar: ic('✔ ') + 'Finalizar chamado',
      onSalvar: async () => {
        chk(await sb.from('chamados').update({ status: 'Concluído', concluido_em: new Date().toISOString(), concluido_por: Est.eu.nome,
          atendente_id: ch.atendente_id || Est.usuario.id, atendente_nome: ch.atendente_nome || Est.eu.nome, resposta: $('#fi-resp').value.trim() || null }).eq('id', ch.id));
        toast(`Chamado ${numCh(ch.id)} finalizado`); App.navegar(true);
      }
    });
  },
  editar(ch) {
    abrirModal(`Chamado ${numCh(ch.id)} · ${ch.tipo}`, `<p style="margin:0 0 4px">${esc(ch.descricao || '')}</p>
      <p class="small muted" style="margin:0 0 6px">${esc(ch.contato_nome || ch.solicitante || '')}${ch.contato_telefone ? ' · ' + ic('☎ ') + esc(ch.contato_telefone) : ''}${ch.contato_whatsapp ? ` · <a class="link" target="_blank" rel="noopener" href="${whatsChamado(ch.contato_whatsapp)}">WhatsApp ${esc(ch.contato_whatsapp)}</a>` : ''} · aberto ${relativo(ch.created_at)}</p>
      ${ch.atendente_nome ? `<p class="small" style="margin:0 0 12px">${ic("👤 ")}${ch.status === 'Concluído' ? 'Atendido' : 'Atendendo'}: <b>${esc(ch.atendente_nome)}</b>${ch.concluido_por ? ` · finalizado por ${esc(ch.concluido_por)}` : ''}</p>` : ''}
      ${ch.fotos?.length ? '<div class="ch-fotos" id="ed-fotos"><span class="muted small">Carregando fotos…</span></div>' : ''}
      <div class="grid-form">
        <label class="campo">Status<select id="at-status">${opcoes(STATUS_CHAMADO.map(s => ({ v: s, t: s === 'Concluído' ? 'Finalizado' : s })), ch.status)}</select></label>
        <label class="campo">Tipo<select id="at-tipo">${opcoes(TIPOS_CHAMADO, ch.tipo)}</select></label>
        <label class="campo full">Resposta para o cliente<textarea id="at-resp" rows="3" placeholder="Ex.: toner enviado hoje pelo técnico.">${esc(ch.resposta || '')}</textarea></label></div>`, {
      extraRodape: '<button class="btn btn-perigo" id="at-excluir" style="margin-right:auto">Excluir</button>',
      onSalvar: async () => {
        const status = $('#at-status').value, mudou = status !== ch.status, alt = { status, tipo: $('#at-tipo').value, resposta: $('#at-resp').value.trim() || null };
        if (status === 'Aberto') Object.assign(alt, { atendente_id: null, atendente_nome: null, atendimento_em: null, concluido_em: null, concluido_por: null });
        if (status !== 'Aberto' && !ch.atendente_nome) Object.assign(alt, { atendente_id: Est.usuario.id, atendente_nome: Est.eu.nome, atendimento_em: new Date().toISOString() });
        if (status === 'Concluído' && mudou) Object.assign(alt, { concluido_em: new Date().toISOString(), concluido_por: Est.eu.nome });
        if (status === 'Em atendimento') Object.assign(alt, { concluido_em: null, concluido_por: null });
        chk(await sb.from('chamados').update(alt).eq('id', ch.id));
        toast('Chamado atualizado'); App.navegar(true);
      }
    });
    if (ch.fotos?.length) this.carregarFotos(ch, $('#ed-fotos'));
    $('#at-excluir').onclick = async () => {
      if (!await confirmar(`Excluir o chamado ${numCh(ch.id)}?`)) return;
      try {
        const evFotos = (await sb.from('chamado_eventos').select('fotos').eq('chamado_id', ch.id)).data?.flatMap(e => e.fotos || []) || [];
        const todas = [...new Set([...(ch.fotos || []), ...evFotos])]; if (todas.length) await sb.storage.from('chamados').remove(todas);
        chk(await sb.from('chamados').delete().eq('id', ch.id)); fecharModal(); toast('Chamado excluído'); if (location.hash.startsWith('#/chamado?')) location.hash = '#/chamados'; else App.navegar(true);
      } catch (e) { erro(e); }
    };
  },
  async carregarFotos(ch, alvo) {
    const r = await sb.storage.from('chamados').createSignedUrls(ch.fotos, 3600);
    if (r.error) { alvo.innerHTML = `<span class="texto-perigo small">Não consegui abrir as fotos: ${esc(r.error.message)}</span>`; return; }
    alvo.innerHTML = r.data.filter(x => x.signedUrl).map(x => `<a class="ch-foto" href="${x.signedUrl}" target="_blank" rel="noopener" title="Abrir em tamanho real"><img src="${x.signedUrl}" alt="Foto do chamado"></a>`).join('');
  },
  verFotos(ch) {
    abrirModal(`Fotos do chamado ${numCh(ch.id)}`, '<div class="ch-fotos ch-fotos-grandes" id="vf-fotos"><span class="muted small">Carregando…</span></div><p class="small muted">Clique na foto para abrir em tamanho real.</p>');
    this.carregarFotos(ch, $('#vf-fotos'));
  },

  // ---------- relatório de chamados (folha para imprimir) ----------
  async relatorio() {
    const equipe = ehEquipe(), hoje = new Date();
    let st; try { st = JSON.parse(sessionStorage.getItem('ap_ch_rel') || '{}') || {}; } catch { st = {}; }
    const de = st.de || isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate = st.ate || isoDia(hoje), tipo = st.tipo ?? 'Toner', cliF = equipe ? (st.cli || '') : '';
    const mudar = alt => { sessionStorage.setItem('ap_ch_rel', JSON.stringify({ ...st, ...alt })); App.navegar(true); };
    let q = sb.from('chamados').select('*').gte('created_at', new Date(de + 'T00:00:00').toISOString()).lte('created_at', new Date(ate + 'T23:59:59').toISOString()).order('created_at');
    if (tipo) q = q.eq('tipo', tipo);
    if (cliF) q = q.eq('cliente_id', +cliF);
    const [chs, eqs, clis] = await Promise.all([q.then(chk), sb.from('equipamentos').select('id,apelido,modelo,setor,numero_ativo,cliente_id').then(chk),
      sb.from('clientes').select('id,nome').order('nome').then(chk)]);
    const eqMap = Object.fromEntries(eqs.map(x => [x.id, x])), cliMap = Object.fromEntries(clis.map(x => [x.id, x]));
    const porStatus = s => chs.filter(c => c.status === s).length;
    // toners: total, por cor, por modelo de impressora e por empresa
    const porCor = {}, porModelo = {}, porEmp = {}; let totToner = 0;
    for (const c of chs) {
      const t = tonersDo(c); if (!t) continue; totToner += t.total;
      const emp = cliMap[c.cliente_id]?.nome || '—', mod = eqMap[c.equipamento_id]?.modelo || 'Impressora não informada';
      const pe = (porEmp[emp] ||= { chamados: 0, total: 0 }); pe.chamados++; pe.total += t.total;
      for (const [k, n] of Object.entries(t.porCor)) { porCor[k] = (porCor[k] || 0) + n; pe[k] = (pe[k] || 0) + n; const pm = (porModelo[mod] ||= {}); pm[k] = (pm[k] || 0) + n; }
    }
    const coresUsadas = CORES_TONER.map(c => c[0]).filter(k => porCor[k]).concat(porCor.nao_informado ? ['nao_informado'] : []);
    const titulo = tipo === 'Toner' ? 'Relatório de solicitações de toner' : tipo ? `Relatório de chamados: ${tipo}` : 'Relatório de chamados';
    const folha = `${Relatorios.cabecalho(`<b>${titulo}:</b> ${fmtData(new Date(de + 'T12:00:00'))} a ${fmtData(new Date(ate + 'T12:00:00'))}`)}
      <div class="rf-resumo">
        <div><span>Chamados</span><b>${chs.length}</b></div>
        <div><span>Aguardando</span><b>${porStatus('Aberto')}</b></div><div><span>Em atendimento</span><b>${porStatus('Em atendimento')}</b></div><div><span>Finalizados</span><b>${porStatus('Concluído')}</b></div>
        ${totToner ? `<div class="rf-destaque"><span>Toners solicitados</span><b>${totToner}</b><small>${coresUsadas.map(k => `${porCor[k]} ${nomeCor(k).toLowerCase()}`).join(' · ')}</small></div>` : `<div><span>Empresas</span><b>${new Set(chs.map(c => c.cliente_id)).size}</b></div>`}
        <div><span>Empresa${cliF ? '' : 's'}</span><b>${cliF ? esc(cliMap[cliF]?.nome || '') : new Set(chs.map(c => c.cliente_id)).size}</b></div>
      </div>
      ${totToner ? `<div class="rf-sub">Toners por modelo de impressora</div>
        <table class="rf-tabela rf-geral"><thead><tr><th class="rf-esq">Modelo</th>${coresUsadas.map(k => `<th>${nomeCor(k)}</th>`).join('')}<th>Total</th></tr></thead><tbody>
          ${Object.entries(porModelo).map(([m, p]) => `<tr><td class="rf-esq">${esc(m)}</td>${coresUsadas.map(k => `<td>${p[k] || ''}</td>`).join('')}<td><b>${Object.values(p).reduce((a, b) => a + b, 0)}</b></td></tr>`).join('')}</tbody></table>
        <div class="rf-sub">Empresas que solicitaram toner</div>
        <table class="rf-tabela rf-geral"><thead><tr><th class="rf-esq">Empresa</th><th>Chamados</th>${coresUsadas.map(k => `<th>${nomeCor(k)}</th>`).join('')}<th>Total de toners</th></tr></thead><tbody>
          ${Object.entries(porEmp).sort((a, b) => b[1].total - a[1].total).map(([emp, p]) => `<tr><td class="rf-esq"><b>${esc(emp)}</b></td><td>${p.chamados}</td>${coresUsadas.map(k => `<td>${p[k] || ''}</td>`).join('')}<td><b>${p.total}</b></td></tr>`).join('')}
          <tr class="rf-tot"><td class="rf-esq">Total</td><td>${Object.values(porEmp).reduce((s, p) => s + p.chamados, 0)}</td>${coresUsadas.map(k => `<td>${porCor[k]}</td>`).join('')}<td>${totToner}</td></tr></tbody></table>` : ''}
      <div class="rf-sub">Relação dos chamados</div>
      <table class="rf-tabela rf-geral"><thead><tr><th>Nº</th><th>Aberto em</th><th class="rf-esq">Empresa</th><th class="rf-esq">Impressora</th><th>Tipo</th><th class="rf-esq">${tipo === 'Toner' ? 'Toner' : 'Descrição'}</th><th>Status</th><th class="rf-esq">Atendente</th></tr></thead><tbody>
        ${chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return `<tr><td><b>${numCh(c.id)}</b></td><td>${fmtDataHora(c.created_at)}</td><td class="rf-esq">${esc(cliMap[c.cliente_id]?.nome || '')}</td>
          <td class="rf-esq">${e ? esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, nomeEquip(e)].filter(Boolean).join(' · ')) : '—'}</td><td>${esc(c.tipo)}</td>
          <td class="rf-esq">${t ? Object.entries(t.porCor).map(([k, n]) => `${n}× ${nomeCor(k)}`).join(', ') : esc(c.descricao || '')}</td>
          <td>${c.status === 'Concluído' ? 'Finalizado' + (c.concluido_em ? ' ' + fmtData(c.concluido_em) : '') : esc(c.status)}</td><td class="rf-esq">${esc(c.atendente_nome || '—')}</td></tr>`; }).join('') || '<tr><td colspan="8" class="rf-vazio">Nenhum chamado no período.</td></tr>'}
      </tbody></table>
      ${Relatorios.rodape({}, '')}`;
    vista().innerHTML = `
      <div class="ap-titulo no-print"><div><h1>Relatório de chamados</h1><p class="muted">Escolha o período e o tipo. Para o total de toners, deixe em "Solicitação de toner".</p></div>
        <div class="ap-acoes"><a class="btn" href="#/chamados">← Chamados</a><button class="btn" id="cr-csv">${ic("⇩ ")}Exportar CSV</button><button class="btn btn-primario" id="cr-imprimir">${ic("🖨 ")}Imprimir / Salvar PDF</button></div></div>
      <div class="card card-pad ch-filtros no-print">
        <label class="campo">De<input type="date" id="cr-de" value="${de}" max="${isoDia(hoje)}"></label>
        <label class="campo">Até<input type="date" id="cr-ate" value="${ate}" max="${isoDia(hoje)}"></label>
        <label class="campo">Tipo<select id="cr-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], tipo)}</select></label>
        ${equipe ? `<label class="campo">Empresa<select id="cr-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(cliF))}</select></label>` : ''}
        <span class="ap-atalhos">${[['Este mês', 0], ['Mês passado', 1], ['90 dias', 90]].map(([t, n]) => `<button class="btn btn-sm" data-per="${n}">${t}</button>`).join('')}</span>
      </div>
      <div class="rel-folha" id="rel-folha">${folha}</div>`;
    $('#cr-de').onchange = ev => ev.target.value && mudar({ de: ev.target.value });
    $('#cr-ate').onchange = ev => ev.target.value && mudar({ ate: ev.target.value });
    $('#cr-tipo').onchange = ev => mudar({ tipo: ev.target.value });
    if ($('#cr-cli')) $('#cr-cli').onchange = ev => mudar({ cli: ev.target.value });
    $$('[data-per]').forEach(b => b.onclick = () => {
      const n = +b.dataset.per;
      if (n === 0) mudar({ de: isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: isoDia(hoje) });
      else if (n === 1) mudar({ de: isoDia(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)), ate: isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 0)) });
      else mudar({ de: isoDia(new Date(Date.now() - 89 * 864e5)), ate: isoDia(hoje) });
    });
    $('#cr-imprimir').onclick = () => window.print();
    $('#cr-csv').onclick = () => baixarCSV(`chamados-${de}-a-${ate}.csv`, chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return {
      'Nº': numCh(c.id), 'Aberto em': fmtDataHora(c.created_at), Empresa: cliMap[c.cliente_id]?.nome || '', Impressora: e ? nomeEquip(e) : '', Ativo: e?.numero_ativo || '', Tipo: c.tipo,
      ...Object.fromEntries(CORES_TONER.map(([k, n]) => ['Toner ' + n.toLowerCase(), t?.porCor[k] || ''])), 'Total de toners': t?.total || '',
      'Descrição': c.descricao || '', Contato: c.contato_nome || c.solicitante || '', Telefone: c.contato_telefone || '', WhatsApp: c.contato_whatsapp || '',
      Status: c.status === 'Concluído' ? 'Finalizado' : c.status, Atendente: c.atendente_nome || '', 'Finalizado em': c.concluido_em ? fmtDataHora(c.concluido_em) : '' }; }));
  },
};

// ============================== Fotos: galeria ou câmera ==============================
// Seletor de fotos com miniaturas. Fotos da câmera recebem a marca (data, hora, logo Assistech e nº do chamado).
// enviar(pasta) reduz, sobe para o armazenamento privado e devolve os caminhos.
function seletorFotos(el, { marca = '', max = MAX_FOTOS } = {}) {
  const fotos = [];   // { blob, url, camera }
  el.innerHTML = `<div class="ch-fotos"></div>
    <div class="ch-botoes-foto"><label class="btn">${ic("🖼 ")}Escolher da galeria<input type="file" accept="image/*" multiple hidden></label>
    <button type="button" class="btn btn-primario">${ic("📷 ")}Tirar foto com a câmera</button></div>`;
  const [rotGaleria, btCamera] = el.querySelectorAll('.ch-botoes-foto > *'), entrada = rotGaleria.querySelector('input');
  const desenhar = () => {
    el.querySelector('.ch-fotos').innerHTML = fotos.map((f, i) => `<div class="ch-foto"><img src="${f.url}" alt="">${f.camera ? '<span class="ch-foto-cam" title="Foto da câmera com marca">📷</span>' : ''}<button type="button" data-tirar="${i}" title="Tirar foto">✕</button></div>`).join('');
    el.querySelectorAll('[data-tirar]').forEach(b => b.onclick = () => { URL.revokeObjectURL(fotos[+b.dataset.tirar].url); fotos.splice(+b.dataset.tirar, 1); desenhar(); });
    el.querySelector('.ch-botoes-foto').style.display = fotos.length >= max ? 'none' : '';
  };
  const cabe = () => { if (fotos.length >= max) { toast(`No máximo ${max} fotos de cada vez`, 'erro'); return false; } return true; };
  entrada.onchange = async ev => {
    for (const arq of ev.target.files) {
      if (!arq.type.startsWith('image/')) { toast(`"${arq.name}" não é uma foto`, 'erro'); continue; }
      if (!cabe()) break;
      try { const blob = await reduzirFoto(arq); fotos.push({ blob, url: URL.createObjectURL(blob) }); } catch (e) { erro(e); }
    }
    ev.target.value = ''; desenhar();
  };
  btCamera.onclick = async () => {
    if (!cabe()) return;
    try { const blob = await Camera.tirar(typeof marca === 'function' ? marca() : marca); if (blob) { fotos.push({ blob, url: URL.createObjectURL(blob), camera: true }); desenhar(); } }
    catch (e) { erro(e); }
  };
  desenhar();
  return {
    get quantidade() { return fotos.length; },
    async enviar(pasta) {
      const caminhos = [];
      for (const f of fotos) {
        const caminho = `${pasta}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const r = await sb.storage.from('chamados').upload(caminho, f.blob, { contentType: 'image/jpeg' });
        if (r.error) throw new Error('Não consegui enviar a foto: ' + r.error.message);
        caminhos.push(caminho);
      }
      return caminhos;
    },
    limpar() { fotos.splice(0).forEach(f => URL.revokeObjectURL(f.url)); desenhar(); },
  };
}

// Marca no canto superior direito: logo Assistech (versão branca), data e hora da foto e o número do chamado
let _logoMarca = null;
// caminho do logo a partir deste arquivo (js/chamados.js → /assets), funciona no site e no app
const URL_LOGO_MARCA = new URL('../../assets/logo-branco.png', document.currentScript?.src || location.href).href;
function logoMarca() {
  return _logoMarca ||= new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = URL_LOGO_MARCA; });
}
function carimbar(cv, texto, logo) {
  const g = cv.getContext('2d'), W = cv.width, u = Math.max(0.55, Math.min(W, cv.height) / 900);
  const agora = new Date(), data = agora.toLocaleDateString('pt-BR'), hora = agora.toLocaleTimeString('pt-BR');
  const linhas = [`${data}  ${hora}`, texto].filter(Boolean);
  const fonte = `600 ${Math.round(22 * u)}px Montserrat, 'Segoe UI', Arial, sans-serif`;
  g.font = fonte;
  const largTexto = Math.max(...linhas.map(l => g.measureText(l).width));
  const logoH = 40 * u, logoW = logo ? logo.width * logoH / logo.height : 0;
  const pad = 14 * u, w = Math.max(largTexto, logoW) + pad * 2, h = pad * 2 + (logo ? logoH + 10 * u : 0) + linhas.length * 30 * u;
  const x = W - w - 16 * u, y = 16 * u;
  g.save();
  g.fillStyle = 'rgba(20, 18, 90, .70)'; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 12 * u); else g.rect(x, y, w, h); g.fill();
  g.strokeStyle = 'rgba(0, 174, 239, .9)'; g.lineWidth = 2 * u; g.stroke();
  let yy = y + pad;
  if (logo) { g.drawImage(logo, x + w - pad - logoW, yy, logoW, logoH); yy += logoH + 10 * u; }
  g.fillStyle = '#fff'; g.textBaseline = 'top'; g.textAlign = 'right'; g.font = fonte;
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 3 * u;
  linhas.forEach((l, i) => g.fillText(l, x + w - pad, yy + i * 30 * u));
  g.restore();
}

// Câmera dentro do navegador (celular ou computador). Sem acesso à câmera, abre a câmera nativa do celular.
const Camera = {
  tirar(marca) { logoMarca();
    if (!navigator.mediaDevices?.getUserMedia) return this.nativa(marca);
    return new Promise(resolve => {
      const fundo = document.createElement('div'); fundo.className = 'cam-fundo';
      fundo.innerHTML = `<div class="cam-caixa"><video playsinline autoplay muted></video><div class="cam-msg">Abrindo a câmera…</div>
        <div class="cam-barra"><button type="button" class="btn" data-a="cancelar">Cancelar</button>
        <button type="button" class="cam-disparo" data-a="foto" title="Tirar foto" disabled></button>
        <button type="button" class="btn" data-a="virar" title="Trocar câmera">${ic("⟲ ")}Virar</button></div></div>`;
      document.body.appendChild(fundo);
      const video = fundo.querySelector('video'), msg = fundo.querySelector('.cam-msg');
      let stream = null, frente = false;
      const parar = () => stream?.getTracks().forEach(t => t.stop());
      const fechar = v => { parar(); fundo.remove(); resolve(v); };
      const abrir = async () => {
        parar();
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: frente ? 'user' : 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
          video.srcObject = stream; await video.play(); msg.textContent = ''; fundo.querySelector('[data-a="foto"]').disabled = false;
        } catch (e) {
          fechar(null);
          if (e.name === 'NotAllowedError') toast('A câmera foi bloqueada. Libere o acesso à câmera no navegador ou escolha a foto da galeria.', 'erro');
          else this.nativa(marca).then(b => b && toast('Foto pronta'));   // sem câmera no navegador: tenta a do aparelho
        }
      };
      fundo.querySelector('[data-a="cancelar"]').onclick = () => fechar(null);
      fundo.querySelector('[data-a="virar"]').onclick = () => { frente = !frente; abrir(); };
      fundo.querySelector('[data-a="foto"]').onclick = async () => { const logo = await logoMarca();
        const esc = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight)), cv = document.createElement('canvas');
        cv.width = Math.round(video.videoWidth * esc); cv.height = Math.round(video.videoHeight * esc);
        cv.getContext("2d").drawImage(video, 0, 0, cv.width, cv.height); carimbar(cv, marca, logo);
        cv.toBlob(b => fechar(b), 'image/jpeg', 0.86);
      };
      abrir();
    });
  },
  // câmera do próprio celular (input com capture); a marca é aplicada depois
  nativa(marca) {
    return new Promise(resolve => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
      inp.onchange = async () => { const logo = await logoMarca();
        const arq = inp.files[0]; if (!arq) return resolve(null);
        const img = new Image(), url = URL.createObjectURL(arq);
        img.onload = () => {
          const esc = Math.min(1, 1600 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
          cv.width = Math.round(img.width * esc); cv.height = Math.round(img.height * esc);
          cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); carimbar(cv, marca, logo);
          cv.toBlob(b => resolve(b), 'image/jpeg', 0.86);
        };
        img.onerror = () => resolve(null);
        img.src = url;
      };
      inp.click();
    });
  },
};

// ============================== Histórico do chamado ==============================
const ICONE_EVENTO = { abertura: '📝', nota: '💬', status: '🔄', atendente: '👤' };
Chamados.detalhe = async function (id) {
  if (!id) { location.hash = '#/chamados'; return; }
  const equipe = ehEquipe();
  const [ch, eventos] = await Promise.all([sb.from('chamados').select('*').eq('id', id).maybeSingle().then(chk),
    sb.from('chamado_eventos').select('*').eq('chamado_id', id).order('created_at').order('id').then(chk)]);
  if (!ch) { vista().innerHTML = `<div class="vazio">Chamado ${numCh(id)} não encontrado. <a class="link" href="#/chamados">Voltar aos chamados</a></div>`; return; }
  const [e, cli] = await Promise.all([ch.equipamento_id ? sb.from('equipamentos').select('id,apelido,modelo,setor,numero_ativo,serie').eq('id', ch.equipamento_id).maybeSingle().then(chk) : null,
    equipe ? sb.from('clientes').select('id,nome').eq('id', ch.cliente_id).maybeSingle().then(chk) : null]);
  const t = tonersDo(ch), item = (rot, v) => v ? `<div><dt>${rot}</dt><dd>${v}</dd></div>` : '';
  const todasFotos = [...new Set(eventos.flatMap(ev => ev.fotos || []).concat(ch.fotos || []))];
  vista().innerHTML = `
    <div class="ap-titulo"><div><a class="link small" href="#/chamados">← Chamados</a>
        <h1>Chamado ${numCh(ch.id)} <span class="ap-ch st-${STATUS_CHAMADO.indexOf(ch.status)}">${ch.status === 'Concluído' ? 'Finalizado' : esc(ch.status)}</span></h1>
        <p class="muted">${esc(ch.tipo)}${cli ? ' · ' + esc(cli.nome) : ''} · aberto em ${fmtDataHora(ch.created_at)}</p></div>
      <div class="ap-acoes">${equipe ? (ch.status === 'Aberto' ? '<button class="btn btn-primario" id="cd-atender">Atender</button>'
        : ch.status === 'Em atendimento' ? '<button class="btn btn-sucesso" id="cd-finalizar">' + ic('✔ ') + 'Finalizar</button>' : '') + '<button class="btn" id="cd-editar">' + ic('✎ ') + 'Editar</button>' : ''}</div></div>
    <div class="ch-detalhe">
      <div class="card card-pad"><h3>Informações</h3><dl class="ch-dl">
        ${item('Número', `<b>${numCh(ch.id)}</b>`)}${cli ? item('Empresa', `<a class="link" href="#/cliente?id=${cli.id}&aba=chamados">${esc(cli.nome)}</a>`) : ''}
        ${item('Tipo', esc(ch.tipo))}${t ? item('Toner', pilulasToner(t)) : ''}
        ${item('Impressora', e ? `<a class="link" href="#/equip?id=${e.id}">${esc(nomeEquip(e))}</a><div class="sub">${esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor, e.serie && 'Série ' + e.serie].filter(Boolean).join(' · '))}</div>` : 'Geral / não informada')}
        ${item('Contato', esc(ch.contato_nome || ch.solicitante || '—'))}${item('Telefone', esc(ch.contato_telefone || ''))}
        ${item('WhatsApp', ch.contato_whatsapp ? `<a class="link" target="_blank" rel="noopener" href="${whatsChamado(ch.contato_whatsapp)}">${esc(ch.contato_whatsapp)}</a>` : '')}
        ${item('Aberto em', fmtDataHora(ch.created_at))}${item(ch.status === 'Concluído' ? 'Atendido por' : 'Atendendo', ch.atendente_nome ? ic('👤 ') + esc(ch.atendente_nome) : '')}
        ${item('Finalizado em', ch.concluido_em ? fmtDataHora(ch.concluido_em) + (ch.concluido_por ? ' por ' + esc(ch.concluido_por) : '') : '')}
      </dl>${ch.resposta ? `<div class="ap-resposta"><b>Resposta da Assistech:</b> ${esc(ch.resposta)}</div>` : ''}
      ${todasFotos.length ? `<h3 style="margin-top:16px">Fotos (${todasFotos.length})</h3><div class="ch-fotos" id="cd-galeria"></div>` : ''}</div>
      <div class="card card-pad"><h3>Histórico</h3>
        <ol class="ch-linha">${eventos.map(ev => `<li class="ev-${ev.tipo}"><span class="ch-ico">${window.AP_APP ? '' : ICONE_EVENTO[ev.tipo] || '•'}</span><div>
          <div class="ch-ev-topo"><b>${esc(ev.autor_nome || (ev.tipo === 'abertura' ? 'Cliente' : 'Sistema'))}</b>${ev.autor_papel ? ` <span class="muted small">${ev.autor_papel === 'cliente' ? 'cliente' : 'Assistech'}</span>` : ''}<span class="muted small">${fmtDataHora(ev.created_at)}</span></div>
          ${ev.tipo === 'abertura' ? '<div class="small muted">Abriu o chamado</div>' : ''}${ev.texto ? `<div class="ch-ev-texto">${esc(ev.texto)}</div>` : ''}
          ${ev.fotos?.length ? `<div class="ch-fotos" data-fotos-ev="${ev.id}"></div>` : ''}</div></li>`).join('') || '<li class="muted">Sem registros ainda.</li>'}</ol>
        <div class="ch-novo-ev">
          <label class="campo">${equipe ? 'Registrar andamento (o cliente também vê)' : 'Enviar uma informação para a Assistech'}<textarea id="cd-texto" rows="3" placeholder="${equipe ? 'Ex.: técnico a caminho; peça trocada; toner instalado…' : 'Ex.: a impressora voltou a apresentar o erro…'}"></textarea></label>
          <div id="cd-seletor"></div>
          <div style="text-align:right;margin-top:8px"><button class="btn btn-primario" id="cd-registrar">Adicionar ao histórico</button></div>
        </div></div>
    </div>`;
  // fotos com link temporário (armazenamento privado)
  if (todasFotos.length) {
    const r = await sb.storage.from('chamados').createSignedUrls(todasFotos, 3600);
    const url = Object.fromEntries((r.data || []).map(x => [x.path, x.signedUrl]));
    const mini = p => url[p] ? `<a class="ch-foto" href="${url[p]}" target="_blank" rel="noopener" title="Abrir em tamanho real"><img src="${url[p]}" alt="Foto do chamado" loading="lazy"></a>` : '';
    $('#cd-galeria').innerHTML = todasFotos.map(mini).join('');
    eventos.forEach(ev => { const alvo = $(`[data-fotos-ev="${ev.id}"]`); if (alvo) alvo.innerHTML = ev.fotos.map(mini).join(''); });
  }
  const fotos = seletorFotos($('#cd-seletor'), { marca: `Chamado ${numCh(ch.id)}` });
  $('#cd-registrar').onclick = async ev => {
    const texto = $('#cd-texto').value.trim();
    if (!texto && !fotos.quantidade) return toast('Escreva o andamento ou anexe uma foto', 'erro');
    ev.target.disabled = true;
    try {
      const caminhos = await fotos.enviar(`${ch.cliente_id}/${ch.id}`);
      chk(await sb.from('chamado_eventos').insert({ chamado_id: ch.id, tipo: 'nota', texto: texto || null, fotos: caminhos, autor_id: Est.usuario.id }));
      toast('Registrado no histórico'); App.navegar(true);
    } catch (e) { erro(e); ev.target.disabled = false; }
  };
  if ($('#cd-atender')) $('#cd-atender').onclick = () => Chamados.atender(ch);
  if ($('#cd-finalizar')) $('#cd-finalizar').onclick = () => Chamados.finalizar(ch);
  if ($('#cd-editar')) $('#cd-editar').onclick = () => Chamados.editar(ch);
};
