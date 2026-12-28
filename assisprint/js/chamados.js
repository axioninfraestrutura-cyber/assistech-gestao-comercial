// AssisPrint — Chamados: abrir (com contato, WhatsApp, impressora, toner por cor e fotos), atender, finalizar,
// filtro por status / tipo / empresa e relatório de chamados (com o total de toners pedidos por empresa).

const CORES_TONER = [['preto', 'Preto'], ['ciano', 'Ciano'], ['magenta', 'Magenta'], ['amarelo', 'Amarelo']];
const MAX_FOTOS = 4;
const numCh = id => 'Nº ' + String(id).padStart(4, '0');
// ícones só no site; no app dos técnicos a leitura fica limpa, sem ícones
const ic = s => window.AP_APP ? '' : s;
// Ações no chamado: o técnico de campo atende e finaliza os dele; a equipe interna, conforme as permissões do perfil
const podeCh = acao => ehTecnico() ? ['atender', 'finalizar'].includes(acao) : pode('chamados.' + acao);
// Toners de um chamado: o que foi pedido por cor; pedido antigo sem cor conta 1 "não informado"
function tonersDo(ch) {
  if (ch.tipo !== 'Toner') return null;
  const t = {}; let total = 0;
  for (const [k] of CORES_TONER) { const n = +(ch.toner?.[k] || 0); if (n) { t[k] = n; total += n; } }
  if (!total) { t.nao_informado = 1; total = 1; }
  return { porCor: t, total };
}
// Modelo do toner no pedido: vem do suprimento que a impressora informa (agente); se não vier, a pessoa digita
const ModeloToner = {
  NAO_TONER: /cilindro|drum|imag|fotocondutor|photo ?conductor|\bopc\b|tambor|res[ií]duo|waste|fus[oe]r|transfer|kit|manuten/i,
  // "Black Cartridge HP CF258A" -> CF258A; "TK-1175" -> TK-1175; sem código no nome: vazio
  doNome(nome) {
    const s = String(nome || '').trim(), cods = s.match(/\b(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9][A-Z0-9-]{3,15}\b/gi);
    return cods ? cods[cods.length - 1].toUpperCase().slice(0, 40) : '';
  },
  campo(k, p) {
    return `<input class="tm-modelo" id="${p}-m-${k}" data-cor="${k}" maxlength="40" placeholder="Modelo do toner" autocomplete="off"><small class="tm-det" id="${p}-md-${k}"></small>`;
  },
  // preenche os campos com o que a impressora informou (sem apagar o que a pessoa digitou)
  async carregar(eqId, p) {
    const alvo = this._alvo = `${p}:${eqId || ''}`;
    let sups = [];
    if (eqId) { try { sups = chk(await sb.from('suprimentos').select('nome,cor').eq('equipamento_id', eqId)) || []; } catch { sups = []; } }
    if (this._alvo !== alvo) return;
    for (const [k] of CORES_TONER) {
      const i = document.getElementById(`${p}-m-${k}`), d = document.getElementById(`${p}-md-${k}`); if (!i) continue;
      const s = sups.find(x => x.cor === k && !this.NAO_TONER.test(x.nome || ''));
      const mod = s ? this.doNome(s.nome) : '';
      if (!i.dataset.editado) i.value = mod;
      i.dataset.auto = mod ? '1' : '';
      d.textContent = !eqId ? '' : mod ? `Detectado na impressora: ${s.nome}` : s ? `A impressora informa só “${s.nome}”: digite o modelo` : 'Não detectado: digite o modelo, se souber';
      d.classList.toggle('tm-ok', !!mod);
    }
  },
  ligar(caixa) { caixa.addEventListener('input', ev => { if (ev.target.classList.contains('tm-modelo')) ev.target.dataset.editado = '1'; }); },
  // junta os modelos das cores pedidas no json do toner: { preto: 2, modelos: { preto: 'CF258A' } }
  ler(p, toner) {
    const m = {};
    for (const k of Object.keys(toner || {})) { const v = (document.getElementById(`${p}-m-${k}`)?.value || '').trim(); if (v) m[k] = v.slice(0, 40); }
    if (Object.keys(m).length) toner.modelos = m;
    return toner;
  },
  texto(ch) { const m = ch.toner?.modelos || {}; return CORES_TONER.filter(([k]) => m[k]).map(([k, n]) => `${n}: ${m[k]}`).join(' · '); },
};

const nomeCor = k => (CORES_TONER.find(c => c[0] === k) || [k, 'Cor não informada'])[1];
const pilulasToner = t => t ? Object.entries(t.porCor).map(([k, n]) => `<span class="ch-toner ct-${k}">${n}× ${nomeCor(k)}</span>`).join(' ') : '';
const whatsChamado = n => { const d = String(n || '').replace(/\D/g, ''); return d ? `https://wa.me/55${d}` : ''; };
// Equipamento do chamado: impressora ou computador/notebook/monitor (equipe vê todos; o cliente só os dele, pelas regras do banco)
const carregarAtivosCh = () => sb.from('ativos').select(ATIVO_COLS_CH).then(r => r.data || []);
const txtEquipCh = (e, at) => at ? rotuloAtivo(at) : e ? [e.numero_ativo && 'Ativo ' + e.numero_ativo, nomeEquip(e)].filter(Boolean).join(' · ') : '';
function celEquipCh(c, e, at) {
  if (at) return `${window.AP_APP ? `<b>${esc(nomeAtivo(at))}</b>` : `<a class="link" href="#/ativo?id=${at.id}">${esc(nomeAtivo(at))}</a>`}<div class="sub">${esc([at.patrimonio && 'Ativo ' + at.patrimonio, TIPOS_ATIVO[at.tipo], at.hostname, at.setor].filter(Boolean).join(' · '))}</div>`;
  if (e) return `<a class="link" href="#/equip?id=${e.id}">${esc(nomeEquip(e))}</a>${e.numero_ativo || e.setor ? `<div class="sub">${esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor].filter(Boolean).join(' · '))}</div>` : ''}`;
  return '—';
}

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

// Situações especiais dos chamados (filtro "Situação"): procuram em todos os status
const SITUACOES_CH = [
  { v: '', t: 'Todas as situações' },
  { v: 'reaberto', t: 'Reabertos pela garantia', f: c => c.garantia_vezes > 0 && c.status !== 'Concluído' },
  { v: 'ja_reaberto', t: 'Já reabertos alguma vez', f: c => c.garantia_vezes > 0 },
  { v: 'em_garantia', t: 'Finalizados em garantia (30 dias)', f: c => c.status === 'Concluído' && c.concluido_em && Date.now() - new Date(c.concluido_em) < 30 * 864e5 },
  { v: 'direcionado', t: 'Direcionados, aguardando início', f: c => c.status === 'Aberto' && !!c.atendente_id },
  { v: 'sem_tecnico', t: 'Sem técnico definido', f: c => c.status === 'Aberto' && !c.atendente_id },
  { v: 'atrasado', t: 'Abertos há mais de 48 horas', f: c => c.status !== 'Concluído' && Date.now() - new Date(c.created_at) > 48 * 36e5 },
  { v: 'com_fotos', t: 'Com fotos', f: c => (c.fotos || []).length > 0 },
];
const situacaoCh = v => SITUACOES_CH.find(s => s.v === v && s.f);

// chamado direcionado para mim e ainda aguardando: o botão diz "Começar atendimento"
const rotAtender = c => c.atendente_id && c.atendente_id === Est.usuario?.id ? 'Começar atendimento' : 'Atender';

const Chamados = {
  filtros() { try { return { status: 'abertos', tipo: '', cli: '', sit: '', ...JSON.parse(sessionStorage.getItem('ap_ch_f') || '{}') }; } catch { return { status: 'abertos', tipo: '', cli: '' }; } },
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
    const sit = situacaoCh(f.sit);
    if (termo || sit) { q = sb.from('chamados').select('*').order('created_at', { ascending: false }).limit(1000); if (!termo && f.tipo) q = q.eq('tipo', f.tipo); if (!termo && equipe && f.cli) q = q.eq('cliente_id', +f.cli); }
    const [chs, eqs, clis, ats] = await Promise.all([q.then(chk), sb.from('equipamentos').select('id,apelido,modelo,cliente_id,setor,numero_ativo,serie,colorida').then(chk),
      equipe ? sb.rpc('tec_clientes').then(r => chk(r) || []) : Promise.resolve([]), carregarAtivosCh()]);
    const eqMap = Object.fromEntries(eqs.map(x => [x.id, x])), cliMap = Object.fromEntries(clis.map(x => [x.id, x])), atMap = Object.fromEntries(ats.map(x => [x.id, x]));
    if (termo) {
      const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), alvo = norm(termo), dig = termo.replace(/\D/g, '');
      const casa = c => { const e = eqMap[c.equipamento_id] || {}, at = atMap[c.ativo_id];
        if (numBusca && c.id === numBusca) return true;
        const txt = norm([numCh(c.id), cliMap[c.cliente_id]?.nome, c.contato_nome, c.solicitante, c.descricao, c.tipo, c.atendente_nome, e.apelido, e.modelo, e.setor, e.numero_ativo && 'ativo ' + e.numero_ativo, e.serie,
          at && [nomeAtivo(at), at.patrimonio && 'ativo ' + at.patrimonio, at.hostname, at.serie, at.setor].join(' ')].join(' | '));
        return txt.includes(alvo) || (dig.length >= 4 && [c.contato_telefone, c.contato_whatsapp].some(t => String(t || '').replace(/\D/g, '').includes(dig))); };
      const achados = chs.filter(casa).sort((a, b) => (b.id === numBusca) - (a.id === numBusca));
      chs.length = 0; chs.push(...achados);
    }
    if (sit) { const ok = chs.filter(sit.f); chs.length = 0; chs.push(...ok); }
    const toner = f.tipo === 'Toner' ? this.resumoToner(chs, cliMap, eqMap) : '';
    const statusOps = [{ v: 'abertos', t: 'Em aberto (todos)' }, { v: 'Aberto', t: 'Aguardando atendimento' }, { v: 'Em atendimento', t: 'Em atendimento' }, { v: 'Concluído', t: 'Finalizados' }, { v: 'todos', t: 'Todos' }];
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Chamados</h1><p class="muted">${equipe ? 'Pedidos de toner, defeitos e suporte abertos pelos clientes ou pela equipe.' : 'Peça toner, informe um defeito ou tire uma dúvida com a Assistech.'}</p></div>
        <div class="ap-acoes">${!ehTecnico() && pode(ehCliente() ? 'portal.relatorios' : 'relatorios.ver') ? '<button class="btn" id="ch-rel">Relatório de chamados</button>' : ''}${podeAbrirChamado() ? '<button class="btn btn-primario" id="ch-novo">+ Abrir chamado</button>' : ''}</div></div>
      <div class="card card-pad ch-filtros">
        <div class="ch-busca">${campoBusca({ id: 'ch-busca', valor: termo, placeholder: 'Buscar por nº do chamado, empresa, contato, telefone ou impressora' })}
          ${termo ? '<span class="ch-busca-info">Pesquisando em todos os chamados</span>' : '<span class="ch-busca-info">Dica: digite só o número, ex.: 4 ou 0004</span>'}</div>
        <label class="campo">Status<select id="ch-f-status"${sit ? ' disabled title="Com uma situação escolhida, a lista procura em todos os status"' : ''}>${opcoes(statusOps, f.status)}</select></label>
        <label class="campo">Situação<select id="ch-f-sit">${opcoes(SITUACOES_CH, f.sit || '')}</select></label>
        <label class="campo">Tipo<select id="ch-f-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], f.tipo)}</select></label>
        ${equipe ? `<label class="campo">Empresa<select id="ch-f-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(f.cli || ''))}</select></label>` : ''}
        <button class="btn btn-sm ch-so-toner ${f.tipo === 'Toner' ? 'ativo' : ''}" id="ch-toner">Só pedidos de toner</button>
        <span class="muted small" style="margin-left:auto">${chs.length} chamado(s)${termo ? ' encontrado(s)' : ''}</span>
      </div>
      ${toner}
      <div class="card">${chs.length ? `<div class="tabela-wrap"><table class="tabela-compacta ch-tabela"><thead><tr><th>Nº</th><th>Aberto</th>${equipe ? '<th>Cliente</th>' : ''}<th>Tipo</th><th>Equipamento</th><th>Descrição</th><th>Status</th><th></th></tr></thead><tbody>
        ${chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return `<tr data-ch="${c.id}" class="ch-linha-click${c.id === numBusca ? ' ch-achado' : ''}" title="Clique para abrir o histórico do chamado">
          <td><a class="link ch-num" href="#/chamado?id=${c.id}"><b>${numCh(c.id)}</b></a></td>
          <td>${fmtDataHora(c.created_at)}<div class="sub">${esc(c.contato_nome || c.solicitante || '')}</div>
            ${c.contato_telefone ? `<div class="sub">☎ ${esc(c.contato_telefone)}</div>` : ''}${c.contato_whatsapp ? `<div class="sub"><a class="link" target="_blank" rel="noopener" href="${whatsChamado(c.contato_whatsapp)}">WhatsApp ${esc(c.contato_whatsapp)}</a></div>` : ''}</td>
          ${equipe ? `<td><a class="link" href="#/cliente?id=${c.cliente_id}&aba=chamados">${esc(cliMap[c.cliente_id]?.nome || '')}</a></td>` : ''}
          <td>${esc(c.tipo)}${t ? `<div class="sub"><b>${t.total} toner${t.total > 1 ? 's' : ''}</b></div>` : ''}</td>
          <td>${celEquipCh(c, e, atMap[c.ativo_id])}</td>
          <td class="ap-desc">${t ? `<div class="ch-toners">${pilulasToner(t)}</div>` : ''}${esc(c.descricao || '')}
            ${c.fotos?.length ? `<div><button class="btn-link" data-fotos="${c.id}">📷 ${c.fotos.length} foto${c.fotos.length > 1 ? 's' : ''}</button></div>` : ''}
            ${c.resposta ? `<div class="ap-resposta"><b>Assistech:</b> ${esc(c.resposta)}</div>` : ''}</td>
          <td><span class="ap-ch st-${STATUS_CHAMADO.indexOf(c.status)}">${c.status === 'Concluído' ? 'Finalizado' : esc(c.status)}</span>
            ${c.atendente_nome && c.status === 'Aberto' ? `<div class="sub ch-quem">Direcionado para <b>${esc(c.atendente_nome)}</b></div>` : ''}${c.atendente_nome && c.status !== 'Aberto' ? `<div class="sub ch-quem">${c.status === 'Concluído' ? 'Atendido por' : '👤 Atendendo:'} <b>${esc(c.atendente_nome)}</b></div>` : ''}
            ${c.status === 'Concluído' && c.concluido_em ? `<div class="sub">em ${fmtDataHora(c.concluido_em)}</div>` : ''}${Garantia.valida(c) ? `<div class="sub ch-gar-sub">🛡 Garantia até ${fmtData(Garantia.fim(c))}</div>` : c.status !== 'Concluído' && c.garantia_vezes ? '<div class="sub ch-gar-sub">🛡 Reaberto pela garantia</div>' : ''}</td>
          <td class="ch-acoes">${equipe ? (c.status === 'Aberto' && podeCh('atender') ? `<button class="btn btn-sm btn-primario" data-atender="${c.id}">${rotAtender(c)}</button>`
              : c.status === 'Em atendimento' && podeCh('finalizar') ? `<button class="btn btn-sm btn-sucesso" data-finalizar="${c.id}">✔ Finalizar</button>` : '')
            + (!podeAlgum('chamados.editar', 'chamados.excluir') ? '' : `<button class="btn btn-sm" data-editar="${c.id}" title="Editar chamado">✎</button>`) : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : `<div class="vazio">${termo ? `Nenhum chamado encontrado para "<b>${esc(termo)}</b>".` : `Nenhum chamado ${f.status === 'abertos' ? 'em aberto' : 'com esses filtros'}.`}</div>`}</div>`;

    $('#ch-f-status').onchange = ev => this.mudar({ status: ev.target.value });
    $('#ch-f-tipo').onchange = ev => this.mudar({ tipo: ev.target.value });
    $('#ch-f-sit').onchange = ev => this.mudar({ sit: ev.target.value });
    if ($('#ch-f-cli')) $('#ch-f-cli').onchange = ev => this.mudar({ cli: ev.target.value });
    $('#ch-toner').onclick = () => this.mudar({ tipo: f.tipo === 'Toner' ? '' : 'Toner' });
    if ($('#ch-rel')) $('#ch-rel').onclick = () => { location.hash = '#/chamados-relatorio'; };
    if ($('#ch-novo')) $('#ch-novo').onclick = () => { if (equipe) Equipe.modalChamadoEquipe(clis); else this.abrir({ cliente_id: Est.eu.cliente_id }, eqs.filter(e => e.cliente_id === Est.eu.cliente_id)); };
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
    const DESC_TIPO = { Toner: 'Pedir toner novo', Defeito: 'A impressora não funciona bem', 'Papel atolado': 'Papel preso ou enroscando', 'Manutenção': 'Computador, notebook ou monitor', Suporte: 'Configuração, rede, dúvidas', Outro: 'Qualquer outro assunto' };
    let ativos = null;   // computadores, notebooks e monitores do cliente (carregados ao abrir)
    const tipo0 = base.tipo || 'Toner';
    // impressoras agrupadas por setor
    const setores = [...new Set(equips.map(e => (e.setor || '').trim()))].sort((x, y) => (x === '') - (y === '') || x.localeCompare(y, 'pt-BR'));
    const rotEq = e => (e.numero_ativo ? 'Ativo ' + e.numero_ativo + ' · ' : '') + nomeEquip(e);
    const opEq = e => `<option value="${e.id}"${(base.equipamento_id || (equips.length === 1 ? equips[0].id : '')) === e.id ? ' selected' : ''}>${esc(rotEq(e))}</option>`;
    const listaEq = setores.length > 1
      ? setores.map(s => `<optgroup label="${esc(s || 'Sem setor')}">${equips.filter(e => (e.setor || '').trim() === s).map(opEq).join('')}</optgroup>`).join('')
      : equips.map(e => opEq({ ...e, apelido: e.apelido })).join('');
    abrirModal('Abrir chamado', `<div class="nc">
        <section class="nc-sec">
          <div class="nc-cab"><span class="nc-num">1</span><div><h4>Tipo de solicitação</h4><p>Escolha o que você precisa.</p></div></div>
          <input type="hidden" id="ch-tipo" value="${esc(tipo0)}">
          <div class="nc-tipos" role="radiogroup">${TIPOS_CHAMADO.map(t => `<button type="button" role="radio" class="nc-tipo${t === tipo0 ? ' ativo' : ''}" data-tipo="${t}" aria-checked="${t === tipo0}">
            <b>${t === 'Toner' ? 'Toner' : t}</b><small>${DESC_TIPO[t] || ''}</small></button>`).join('')}</div>
        </section>
        <section class="nc-sec">
          <div class="nc-cab"><span class="nc-num">2</span><div><h4><span id="ch-eq-tit">Impressora</span> <span class="nc-obr" id="ch-eq-obr">obrigatório</span></h4><p id="ch-eq-sub">Se tiver dúvida, veja o nº do ativo na etiqueta da impressora.</p></div></div>
          <div id="ch-eq-bloco"><select id="ch-eq" class="nc-select"><option value="">Selecione a impressora</option>${listaEq}</select>
          <div class="nc-eq-info" id="ch-eq-info"></div></div>
          <div id="ch-at-bloco" style="display:none"><input type="hidden" id="ch-at" value="${esc(base.ativo_id || '')}">
            <div id="ch-at-sel"></div>
            <div id="ch-at-escolher">${campoBusca({ id: 'ch-at-busca', placeholder: 'Nº do ativo, nome do computador, usuário, série ou modelo' })}
              <div class="nc-ats" id="ch-at-lista"><div class="muted small">Carregando equipamentos…</div></div></div></div>
        </section>
        <section class="nc-sec">
          <div class="nc-cab"><span class="nc-num">3</span><div><h4 id="ch-det-tit">Detalhes</h4><p id="ch-det-sub"></p></div></div>
          <div id="ch-toner-box"><div class="nc-qtds">${CORES_TONER.map(([k, n]) =>
            `<div class="nc-qtd ch-qtd" data-cor="${k}"><span class="nc-cor"><i class="cor-${k}"></i>${n}</span>
              <div class="nc-passo"><button type="button" data-menos="${k}" aria-label="Menos ${n}">−</button><input type="number" min="0" max="20" value="${k === 'preto' ? 1 : 0}" id="ch-q-${k}" inputmode="numeric"><button type="button" data-mais="${k}" aria-label="Mais ${n}">+</button></div>${ModeloToner.campo(k, 'ch')}</div>`).join('')}</div></div>
          <label class="nc-campo"><span id="ch-desc-rot">Descreva o problema</span><textarea id="ch-desc" rows="3" placeholder="Ex.: aparece a mensagem “Sem papel” mesmo com a bandeja cheia."></textarea></label>
        </section>
        <section class="nc-sec">
          <div class="nc-cab"><span class="nc-num">4</span><div><h4>Contato</h4><p>Com quem a Assistech deve falar sobre este chamado.</p></div></div>
          <div class="nc-grade">
            <label class="nc-campo nc-full">Nome<input id="ch-nome" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.prefs?.contato_nome || Est.eu.nome || '' : '')}" placeholder="Nome completo" autocomplete="name"></label>
            <label class="nc-campo">Telefone<input id="ch-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 3611-2063" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.prefs?.contato_tel || Est.eu.telefone || '' : '')}"></label>
            <label class="nc-campo">WhatsApp<input id="ch-whats" data-fmt="telefone" inputmode="tel" placeholder="(92) 9 8577-5000" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.prefs?.contato_whats || '' : '')}"></label>
          </div>
          <label class="nc-chave"><input type="checkbox" id="ch-mesmo"><span class="nc-chave-trilho"></span>O WhatsApp é o mesmo número do telefone</label>
        </section>
        <section class="nc-sec">
          <div class="nc-cab"><span class="nc-num">5</span><div><h4>Fotos <span class="nc-opc">opcional</span></h4><p>Ajudam a resolver mais rápido: defeito, mensagem no visor ou etiqueta do toner.</p></div></div>
          <div id="ch-seletor"></div>
        </section>
      </div>`, {
      salvar: 'Abrir chamado',
      extraRodape: '<div class="nc-resumo" id="ch-resumo"></div>',
      onSalvar: async () => {
        validarFormatos($('#modal'));
        const tipo = $('#ch-tipo').value, ti = ehChamadoTI(tipo), toner = tipo === 'Toner' ? ModeloToner.ler('ch', lerToner()) : null;
        const eqId = ti ? null : +$('#ch-eq').value || null, atId = ti ? +$('#ch-at').value || null : null;
        let descricao = $('#ch-desc').value.trim();
        if (!eqId && precisaImpressora(tipo)) { $('#ch-eq').focus(); throw new Error('Escolha a impressora do chamado.'); }
        if (ti && !atId && ativos?.length) { $('#ch-at-busca')?.focus(); throw new Error('Escolha o computador, notebook ou monitor do chamado.'); }
        if (toner && !Object.keys(toner).length) throw new Error('Informe a quantidade de pelo menos um toner.');
        if (!descricao && tipo !== 'Toner') { $('#ch-desc').focus(); throw new Error('Descreva o problema.'); }
        if (!descricao) descricao = 'Pedido de toner: ' + Object.entries(toner).filter(([k, n]) => k !== 'modelos' && +n > 0).map(([k, n]) => `${n} ${nomeCor(k).toLowerCase()}`).join(', ');
        const nome = $('#ch-nome').value.trim(); if (!nome) { $('#ch-nome').focus(); throw new Error('Informe o nome de quem está pedindo.'); }
        const tel = $('#ch-tel').value.trim(), whats = $('#ch-mesmo').checked ? tel : $('#ch-whats').value.trim();
        if (!tel && !whats) { $('#ch-tel').focus(); throw new Error('Informe um telefone ou WhatsApp para a Assistech falar com você.'); }
        const caminhos = await fotos.enviar(`${base.cliente_id}`);
        const ch = chk(await sb.from('chamados').insert({ cliente_id: base.cliente_id, equipamento_id: eqId, ativo_id: atId, tipo, descricao, toner,
          solicitante: [nome, tel || whats].filter(Boolean).join(' · '), contato_nome: nome, contato_telefone: tel || null, contato_whatsapp: whats || null,
          fotos: caminhos, aberto_por: Est.usuario.id, status: 'Aberto' }).select('id').single());
        toast(`Chamado ${numCh(ch.id)} aberto. A Assistech já foi avisada.`); App.navegar(true);
      }
    });
    $('#modal').classList.add('modal-chamado');
    const precisaImpressora = t => ['Toner', 'Defeito', 'Papel atolado'].includes(t);
    const visivel = k => $(`.nc-qtd[data-cor="${k}"]`).style.display !== 'none';
    const lerToner = () => { const t = {}; for (const [k] of CORES_TONER) { const n = Math.max(0, Math.min(20, parseInt($('#ch-q-' + k).value, 10) || 0)); if (n && visivel(k)) t[k] = n; } return t; };
    ModeloToner.ligar($('#ch-toner-box'));
    const atSel = () => ativos?.find(a => a.id === +$('#ch-at').value);
    const resumo = () => {
      const tipo = $('#ch-tipo').value, eq = equips.find(e => e.id === +$('#ch-eq').value), at = atSel();
      const partes = [tipo === 'Toner' ? 'Toner' : tipo];
      if (tipo === 'Toner') { const t = lerToner(); const txt = Object.entries(t).map(([k, n]) => `${n} ${nomeCor(k).toLowerCase()}`).join(', '); if (txt) partes.push(txt); }
      if (ehChamadoTI(tipo)) { if (at) partes.push(rotuloAtivo(at)); } else if (eq) partes.push(rotEq(eq));
      $('#ch-resumo').innerHTML = `<small>Resumo</small><span>${esc(partes.join(' · '))}</span>`;
    };
    // ---- escolha do computador / notebook / monitor (chamado de manutenção)
    const detAt = a => [TIPOS_ATIVO[a.tipo], a.hostname, (a.usuario_logado || '').split('\\').pop() || a.responsavel, a.setor].filter(Boolean).join(' · ');
    const itemAt = (a, sel) => `<button type="button" class="nc-at${sel ? ' ativo' : ''}" data-at="${a.id}"><span class="nc-at-num">${a.patrimonio ? esc(a.patrimonio) : '<i>sem nº</i>'}</span>
      <span class="nc-at-txt"><b>${esc(nomeAtivo(a))}</b><small>${esc(detAt(a))}${a.vinculo === 'cliente' ? ' · próprio do cliente' : ''}</small></span></button>`;
    const desenharAts = () => {
      const lista = $('#ch-at-lista'); if (!lista || !ativos) return;
      const at = atSel();
      $('#ch-at-sel').innerHTML = at ? `<div class="nc-at-escolhido">${itemAt(at, true)}<button type="button" class="btn btn-sm" id="ch-at-trocar">Trocar</button></div>` : '';
      $('#ch-at-escolher').style.display = at ? 'none' : '';
      if (at) { $('#ch-at-trocar').onclick = () => { $('#ch-at').value = ''; desenharAts(); resumo(); $('#ch-at-busca').focus(); }; return; }
      if (!ativos.length) { lista.innerHTML = '<div class="muted small">Nenhum computador, notebook ou monitor cadastrado para esta empresa. Diga no texto abaixo qual é o equipamento.</div>'; return; }
      const n = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(), t = n($('#ch-at-busca').value.trim());
      // poucos equipamentos: mostra todos; muitos: a lista só aparece ao pesquisar (ou em "Ver todos", numa caixa com rolagem)
      const POUCOS = 5, MAX = 8, total = ativos.length;
      if (!t && total > POUCOS && !verTodos) {
        lista.innerHTML = `<div class="nc-ats-dica">Digite acima para encontrar entre os <b>${total}</b> equipamentos da empresa. <button type="button" class="btn-link" data-ver-todos>Ver todos</button></div>`;
        return;
      }
      const achados = ativos.filter(a => !t || n([a.patrimonio, a.patrimonio && 'ativo ' + a.patrimonio, nomeAtivo(a), a.hostname, a.serie, a.usuario_logado, a.responsavel, a.setor, TIPOS_ATIVO[a.tipo]].join(' ')).includes(t));
      const mostrar = t ? achados.slice(0, MAX) : achados;
      lista.classList.toggle('nc-ats-todos', !t && total > POUCOS);
      lista.innerHTML = mostrar.map(a => itemAt(a)).join('')
        + (achados.length > mostrar.length ? `<div class="muted small nc-ats-mais">E mais ${achados.length - mostrar.length}. Continue digitando para achar mais rápido.</div>` : '')
        + (!achados.length ? '<div class="muted small">Nada encontrado. Confira o nº do ativo na etiqueta do equipamento.</div>' : '');
    };
    let verTodos = false;
    $('#ch-at-lista').onclick = ev => {
      if (ev.target.closest('[data-ver-todos]')) { verTodos = true; desenharAts(); return; }
      const b = ev.target.closest('[data-at]'); if (!b) return; $('#ch-at').value = b.dataset.at; desenharAts(); resumo(); };
    $('#ch-at-busca').oninput = desenharAts;
    sb.from('ativos').select(ATIVO_COLS_CH).eq('cliente_id', base.cliente_id).neq('situacao', 'devolvido').then(r => {
      ativos = (r.data || []).sort((a, b) => (a.tipo === 'monitor') - (b.tipo === 'monitor') || String(a.patrimonio || '~').localeCompare(String(b.patrimonio || '~'), 'pt-BR', { numeric: true }));
      desenharAts(); resumo();
    });
    const atualizar = () => {
      const tipo = $('#ch-tipo').value, eq = equips.find(e => e.id === +$('#ch-eq').value), ti = ehChamadoTI(tipo);
      $('#ch-toner-box').style.display = tipo === 'Toner' ? '' : 'none';
      $('#ch-eq-bloco').style.display = ti ? 'none' : '';
      $('#ch-at-bloco').style.display = ti ? '' : 'none';
      $('#ch-eq-tit').textContent = ti ? 'Equipamento' : 'Impressora';
      $('#ch-eq-sub').textContent = ti ? 'Procure pelo nº do ativo (etiqueta), nome do computador ou usuário.' : 'Se tiver dúvida, veja o nº do ativo na etiqueta da impressora.';
      $('#ch-eq-obr').style.display = precisaImpressora(tipo) || ti ? '' : 'none';
      $('#ch-det-tit').textContent = tipo === 'Toner' ? 'Quantidade de toner' : 'O que está acontecendo';
      $('#ch-det-sub').textContent = tipo === 'Toner' ? 'Informe quantos cartuchos de cada cor.' : 'Quanto mais detalhes, mais rápido o atendimento.';
      $('#ch-desc-rot').textContent = tipo === 'Toner' ? 'Observação (opcional)' : 'Descreva o problema';
      $('#ch-desc').placeholder = tipo === 'Toner' ? 'Ex.: deixar na recepção com a Maria.' : ti ? 'Ex.: o notebook não liga / a tela do monitor está piscando.' : 'Ex.: aparece a mensagem “Sem papel” mesmo com a bandeja cheia.';
      // impressora preto e branco: só toner preto
      $$('.nc-qtd').forEach(l => { l.style.display = l.dataset.cor === 'preto' || !eq || eq.colorida !== false ? '' : 'none'; });
      if (tipo === 'Toner') ModeloToner.carregar(eq?.id, 'ch');
      $('#ch-eq-info').innerHTML = eq ? `<span>${esc(eq.modelo || '')}</span>${eq.setor ? `<span>Setor: <b>${esc(eq.setor)}</b></span>` : ''}${eq.serie ? `<span>Série ${esc(eq.serie)}</span>` : ''}${seloStatus(eq)}` : '';
      resumo();
    };
    $('#modal').querySelector('.nc-tipos').onclick = ev => {
      const b = ev.target.closest('[data-tipo]'); if (!b) return;
      $('#ch-tipo').value = b.dataset.tipo;
      $$('.nc-tipo').forEach(x => { x.classList.toggle('ativo', x === b); x.setAttribute('aria-checked', x === b); });
      atualizar();
    };
    $('#ch-toner-box').onclick = ev => {
      const b = ev.target.closest('[data-mais], [data-menos]'); if (!b) return;
      const i = $('#ch-q-' + (b.dataset.mais || b.dataset.menos));
      i.value = Math.max(0, Math.min(20, (parseInt(i.value, 10) || 0) + (b.dataset.mais ? 1 : -1))); resumo();
    };
    $('#ch-toner-box').oninput = resumo;
    $('#ch-mesmo').onchange = ev => { $('#ch-whats').disabled = ev.target.checked; if (ev.target.checked) { $('#ch-whats').value = $('#ch-tel').value; } };
    $('#ch-tel').addEventListener('input', () => { if ($('#ch-mesmo').checked) $('#ch-whats').value = $('#ch-tel').value; });
    $('#ch-eq').onchange = atualizar;
    fotos = seletorFotos($('#ch-seletor'), { marca: 'Novo chamado' });
    atualizar();
    setTimeout(() => (precisaImpressora(tipo0) && !$('#ch-eq').value ? $('#ch-eq') : $('#ch-nome').value ? $('#ch-desc') : $('#ch-nome')).focus(), 60);
  },

  // ---------- atender / finalizar / editar (equipe) ----------
  async atender(ch) {
    try {
      chk(await sb.from('chamados').update({ status: 'Em atendimento', atendente_id: Est.usuario.id, atendente_nome: Est.eu.nome, atendimento_em: new Date().toISOString() }).eq('id', ch.id));
      toast(`Atendimento do chamado ${numCh(ch.id)} iniciado`); App.navegar(true);
    } catch (e) { erro(e); }
  },
  // Direciona o chamado para um técnico (interno ou terceirizado). O terceirizado recebe junto o serviço e o valor
  // combinados (tabela de serviços do acesso dele). A pessoa recebe uma notificação (sino e barra do celular).
  async transferir(ch) {
    try {
      const [us, servs] = await Promise.all([
        sb.from('usuarios').select('user_id,nome,papel').eq('ativo', true).in('papel', Object.values(Est.perfis).filter(p => p.tipo !== 'cliente').map(p => p.chave).concat(Object.keys(Est.perfis).length ? [] : ['admin', 'tecnico', 'terceirizado'])).order('nome').then(chk),
        sb.from('tecnico_servicos').select('id,user_id,descricao,valor').eq('ativo', true).order('descricao').then(chk)]);
      if (!us.length) return toast('Não há técnico cadastrado para receber o chamado.', 'erro');
      const papelTxt = { admin: 'administrador', tecnico: 'técnico', terceirizado: 'terceirizado' };
      const m = abrirModal(`Direcionar chamado ${numCh(ch.id)}`, `
        <p class="muted" style="margin:0 0 12px">${ch.atendente_nome ? 'Hoje com <b>' + esc(ch.atendente_nome) + '</b>. ' : ''}Escolha quem vai atender: a pessoa recebe uma notificação e o chamado fica <b>aguardando</b> até ela tocar em <b>Começar atendimento</b>.</p>
        <div class="tr-lista">${us.map(u => `<label class="tr-op"><input type="radio" name="tr-u" value="${u.user_id}"${u.user_id === ch.atendente_id ? ' checked' : ''}>
          <span><b>${esc(u.nome)}</b>${u.user_id === Est.usuario.id ? ' (eu)' : ''}<small class="muted"> · ${esc(nomePapel(u.papel))}</small></span></label>`).join('')}</div>
        <div id="tr-serv" class="tr-serv hidden"></div>
        <label class="campo" style="margin-top:14px">Recado para o técnico (opcional)<textarea id="tr-obs" rows="3" placeholder="Ex.: cliente pediu visita à tarde."></textarea></label>`, {
        salvar: 'Direcionar',
        onSalvar: async m => {
          const id = $('input[name="tr-u"]:checked', m)?.value; if (!id) throw new Error('Escolha o técnico.');
          const u = us.find(x => x.user_id === id), obs = $('#tr-obs', m).value.trim();
          const continua = u.user_id === ch.atendente_id && ch.status === 'Em atendimento';   // mesma pessoa já atendendo: segue em atendimento
          const campos = { atendente_id: u.user_id, atendente_nome: u.nome, status: continua ? 'Em atendimento' : 'Aberto', atendimento_em: continua ? ch.atendimento_em : null,
            servico_id: null, servico_desc: null, servico_valor: null };
          if (u.papel === 'terceirizado') {
            const sid = $('#tr-servico', m)?.value;
            if (!sid) throw new Error('Escolha o serviço do terceirizado (cadastre os serviços em Acessos › clique no terceirizado › Serviços e valores).');
            const s = servs.find(x => String(x.id) === sid);
            Object.assign(campos, { servico_id: s.id, servico_desc: s.descricao, servico_valor: s.valor });
          }
          chk(await sb.from('chamados').update(campos).eq('id', ch.id));
          if (obs) chk(await sb.from('chamado_eventos').insert({ chamado_id: ch.id, tipo: 'nota', texto: 'Recado ao direcionar: ' + obs, fotos: [], autor_id: Est.usuario.id }));
          toast(`Chamado ${numCh(ch.id)} direcionado para ${u.nome}`); App.navegar(true);
        },
      });
      const caixa = $('#tr-serv', m);
      const mostrarServicos = () => {
        const id = $('input[name="tr-u"]:checked', m)?.value, u = us.find(x => x.user_id === id);
        if (u?.papel !== 'terceirizado') { caixa.classList.add('hidden'); caixa.innerHTML = ''; return; }
        const lista = servs.filter(s => s.user_id === u.user_id);
        caixa.classList.remove('hidden');
        caixa.innerHTML = lista.length
          ? `<label class="campo">Serviço de ${esc(u.nome)}<select id="tr-servico">${opcoes([{ v: '', t: 'Escolha o serviço…' }, ...lista.map(s => ({ v: String(s.id), t: `${s.descricao} — ${fmtMoeda(s.valor)}` }))], String(ch.servico_id || ''))}</select></label>
             <p class="small muted" style="margin:6px 0 0">O valor entra no fechamento de fornecedores do dia 21 quando o chamado for finalizado.</p>`
          : `<p class="small" style="margin:0">${esc(u.nome)} ainda não tem serviços cadastrados. Cadastre em <b>Acessos › clique no terceirizado › Serviços e valores</b>.</p>`;
      };
      $$('input[name="tr-u"]', m).forEach(r => r.onchange = mostrarServicos);
      mostrarServicos();
    } catch (e) { erro(e); }
  },
  // Finalizar: o técnico gera o relatório de atendimento com fotos, vídeo, contador (automático) e assinatura do cliente
  // (ou a justificativa de por que não assinou). O administrador pode dispensar o relatório (ex.: atendimento remoto).
  async finalizar(ch) {
    if (Garantia.bloqueado(ch)) return toast(`Chamado reaberto pela garantia: para finalizar falta ${Garantia.falta(ch).join(' e ')}.`, 'erro');
    const admin = pode('chamados.dispensar_relatorio');   // pode dispensar o relatório
    let eq = null, at = null;
    try {
      if (ch.equipamento_id) eq = chk(await sb.from('equipamentos').select('id,apelido,modelo,serie,numero_ativo,ip,contador_total,contador_pb,contador_cor,colorida,ultima_leitura_em').eq('id', ch.equipamento_id).maybeSingle());
      if (ch.ativo_id) at = chk(await sb.from('ativos').select(ATIVO_COLS_CH).eq('id', ch.ativo_id).maybeSingle());
    } catch (e) { return erro(e); }
    const temContador = eq && eq.contador_total != null;
    let video = null, assinatura = null;   // Blob do vídeo e PNG da assinatura
    const m = abrirModal(`Finalizar chamado ${numCh(ch.id)}`, `
      <p style="margin:0 0 4px"><b>${esc(ch.tipo)}</b> · ${esc(ch.descricao || '')}</p>
      <p class="small muted" style="margin:0 0 12px">${ch.atendente_nome ? 'Atendido por ' + esc(ch.atendente_nome) + ' · ' : ''}aberto ${relativo(ch.created_at)}${ch.servico_desc ? ' · Serviço: <b>' + esc(ch.servico_desc) + '</b>' : ''}</p>
      <label class="campo">O que foi feito (o cliente vê esta resposta) <span class="fi-obr">obrigatório</span><textarea id="fi-resp" rows="3" placeholder="Ex.: troca do fusor e limpeza geral; impressão de teste ok.">${esc(ch.resposta || '')}</textarea></label>
      ${admin ? `<label class="fi-dispensa"><input type="checkbox" id="fi-dispensar"> Finalizar sem relatório de atendimento (ex.: resolvido por telefone ou acesso remoto)</label>` : ''}
      <div id="fi-relatorio">
        <h4 class="fi-tit">Equipamento</h4>
        <div class="fi-equip">${eq ? `<div><small>Impressora</small><b>${esc(nomeEquip(eq))}</b></div>
            <div><small>Nº de série</small><b>${esc(eq.serie || '—')}</b></div>
            <div><small>Ativo</small><b>${esc(eq.numero_ativo || '—')}</b></div>
            <div><small>IP</small><b>${esc(eq.ip || '—')}</b></div>
            <div><small>Contador ${temContador ? '(automático)' : '<span class="fi-obr">obrigatório</span>'}</small>${temContador ? `<b>${fmtNum(eq.contador_total)}</b><span class="sub">${eq.ultima_leitura_em ? 'lido ' + relativo(eq.ultima_leitura_em) : ''}</span>`
              : '<input id="fi-contador" type="number" min="0" inputmode="numeric" placeholder="Digite o contador">'}</div>`
          : at ? `<div><small>Equipamento</small><b>${esc(nomeAtivo(at))}</b></div><div><small>Série</small><b>${esc(at.serie || '—')}</b></div><div><small>Ativo</small><b>${esc(at.patrimonio || '—')}</b></div>`
          : '<div class="muted small">Chamado sem equipamento vinculado.</div>'}</div>
        <h4 class="fi-tit">Fotos do atendimento <span class="fi-obr">obrigatório</span></h4>
        <div id="fi-fotos"></div>
        <h4 class="fi-tit">Vídeo de comprovação <span class="fi-obr">obrigatório</span></h4>
        <div class="fi-video"><label class="btn">Gravar ou escolher vídeo<input type="file" id="fi-video" accept="video/*" capture="environment" hidden></label>
          <span id="fi-video-info" class="small muted">Até 50 MB (cerca de 1 minuto). Mostre o equipamento funcionando.</span></div>
        <h4 class="fi-tit">Assinatura do responsável <span class="fi-obr">obrigatório</span></h4>
        <label class="campo">Nome de quem acompanhou o atendimento <span class="fi-obr">obrigatório</span><input id="fi-assinante" value="${esc(ch.contato_nome || ch.solicitante || '')}" placeholder="Nome do responsável no cliente"></label>
        <div class="fi-assinatura"><div id="fi-ass-prev" class="fi-ass-prev">Ainda sem assinatura</div>
          <button type="button" class="btn btn-primario" id="fi-assinar">Colher assinatura</button></div>
        <label class="fi-dispensa"><input type="checkbox" id="fi-sem-ass"> O responsável não pode assinar</label>
        <label class="campo hidden" id="fi-just-c">Justificativa (por que não houve assinatura) <span class="fi-obr">obrigatório</span><textarea id="fi-just" rows="2" placeholder="Ex.: responsável ausente; atendimento acompanhado pela recepção."></textarea></label>
      </div>`, { salvar: ic('✔ ') + 'Finalizar e gerar relatório', onSalvar: async mm => {
        const resposta = $('#fi-resp', mm).value.trim();
        const dispensar = admin && $('#fi-dispensar', mm).checked;
        // todos os campos são obrigatórios: mostra o primeiro que falta
        const falta = (sel, msg) => { const el = $(sel, mm); if (el) { el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } throw new Error(msg); };
        if (resposta.length < 10) falta('#fi-resp', 'Descreva o que foi feito (pelo menos 10 letras).');
        const campos = { status: 'Concluído', concluido_em: new Date().toISOString(), concluido_por: Est.eu.nome,
          atendente_id: ch.atendente_id || Est.usuario.id, atendente_nome: ch.atendente_nome || Est.eu.nome, resposta: resposta || null };
        if (!dispensar) {
          const semAss = $('#fi-sem-ass', mm).checked, just = $('#fi-just', mm).value.trim(), assinante = $('#fi-assinante', mm).value.trim();
          const contador = temContador ? eq.contador_total : (+$('#fi-contador', mm)?.value || null);
          if (!fotos.quantidade) falta('#fi-fotos', 'Anexe ao menos uma foto do atendimento.');
          if (!video) falta('.fi-video', 'Grave ou escolha o vídeo de comprovação.');
          if (eq && !contador) falta('#fi-contador', 'Informe o contador da impressora.');
          if (assinante.length < 3) falta('#fi-assinante', 'Informe o nome do responsável.');
          if (!semAss && !assinatura) falta('#fi-assinar', 'Colha a assinatura do responsável ou marque que ele não pode assinar.');
          if (semAss && just.length < 5) falta('#fi-just', 'Escreva a justificativa da falta de assinatura.');
          const pasta = `${ch.cliente_id}/${ch.id}`, nomeArq = ext => `${pasta}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
          toast('Enviando fotos e vídeo… aguarde');
          const caminhosFotos = await fotos.enviar(pasta);
          const extV = (video.type.split('/')[1] || 'mp4').replace('quicktime', 'mov').replace('x-matroska', 'mkv');
          const caminhoVideo = nomeArq(extV);
          toast(`Enviando o vídeo (${(video.size / 1048576).toFixed(1)} MB)…`);
          let r = await sb.storage.from('chamados').upload(caminhoVideo, video, { contentType: video.type || 'video/mp4' });
          if (r.error) throw new Error('Não consegui enviar o vídeo: ' + r.error.message);
          let caminhoAss = null;
          if (!semAss) {
            caminhoAss = nomeArq('png');
            r = await sb.storage.from('chamados').upload(caminhoAss, assinatura, { contentType: 'image/png' });
            if (r.error) throw new Error('Não consegui enviar a assinatura: ' + r.error.message);
          }
          campos.encerramento = { contador, contador_pb: eq?.contador_pb ?? null, contador_cor: eq?.contador_cor ?? null, contador_auto: !!temContador,
            serie: eq?.serie || at?.serie || null, modelo: eq ? nomeEquip(eq) : at ? nomeAtivo(at) : null, numero_ativo: eq?.numero_ativo || at?.patrimonio || null, ip: eq?.ip || null,
            fotos: caminhosFotos, videos: [caminhoVideo], assinatura: caminhoAss, assinante, justificativa: semAss ? just : null,
            tecnico: ch.atendente_nome || Est.eu.nome, em: new Date().toISOString() };
        }
        chk(await sb.from('chamados').update(campos).eq('id', ch.id));
        toast(`Chamado ${numCh(ch.id)} finalizado`);
        if (campos.encerramento) location.hash = '#/chamado-relatorio?id=' + ch.id; else App.navegar(true);
      } });
    m.classList.add('modal-fin');
    const fotos = seletorFotos($('#fi-fotos', m), { marca: `Chamado ${numCh(ch.id)}`, max: 6 });
    if ($('#fi-dispensar', m)) $('#fi-dispensar', m).onchange = ev => $('#fi-relatorio', m).classList.toggle('hidden', ev.target.checked);
    $('#fi-sem-ass', m).onchange = ev => { $('#fi-just-c', m).classList.toggle('hidden', !ev.target.checked); $('.fi-assinatura', m).classList.toggle('hidden', ev.target.checked); };
    $('#fi-video', m).onchange = async ev => {
      const arq = ev.target.files[0], info = $('#fi-video-info', m); if (!arq) return;
      // no celular o vídeo da câmera às vezes vem sem tipo: aceita pelo nome do arquivo
      const tipo = arq.type || ({ mp4: 'video/mp4', '3gp': 'video/3gpp', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska' }[(arq.name.split('.').pop() || '').toLowerCase()] || 'video/mp4');
      if (!tipo.startsWith('video/')) { toast('Escolha um arquivo de vídeo', 'erro'); ev.target.value = ''; return; }
      if (arq.size > 50 * 1024 * 1024) { toast('O vídeo passou de 50 MB. Grave um vídeo mais curto (até 1 minuto).', 'erro'); ev.target.value = ''; return; }
      // lê o vídeo agora (o Android entrega um link temporário que pode deixar de valer até a hora de enviar)
      video = null; info.innerHTML = '<b>Preparando o vídeo…</b>';
      try {
        const dados = await arq.arrayBuffer();
        if (!dados.byteLength) throw new Error('vazio');
        video = new Blob([dados], { type: tipo });
        info.innerHTML = `<b>Vídeo pronto</b> · ${(dados.byteLength / 1048576).toFixed(1)} MB`;
      } catch (e) {
        ev.target.value = '';
        info.innerHTML = '<b class="fi-erro">Não consegui ler este vídeo.</b> Grave de novo ou escolha outro da galeria.';
        toast('Não consegui ler o vídeo. Grave de novo ou escolha outro da galeria.', 'erro');
      }
    };
    $('#fi-assinar', m).onclick = async () => {
      const b = await Assinatura.colher($('#fi-assinante', m).value.trim());
      if (!b) return;
      assinatura = b;
      $('#fi-ass-prev', m).innerHTML = `<img src="${URL.createObjectURL(b)}" alt="Assinatura">`;
      $('#fi-assinar', m).textContent = 'Assinar de novo';
    };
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
      extraRodape: pode('chamados.excluir') ? '<button class="btn btn-perigo" id="at-excluir" style="margin-right:auto">Excluir</button>' : '',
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
    if ($('#at-excluir')) $('#at-excluir').onclick = async () => {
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
    alvo.innerHTML = r.data.filter(x => x.signedUrl).map(x => `<a class="ch-foto" href="${x.signedUrl}" target="_blank" rel="noopener" title="Ver foto"><img src="${x.signedUrl}" alt="Foto do chamado"></a>`).join('');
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
    const [chs, eqs, clis, ats] = await Promise.all([q.then(chk), sb.from('equipamentos').select('id,apelido,modelo,setor,numero_ativo,cliente_id').then(chk),
      sb.from('clientes').select('id,nome').order('nome').then(chk), carregarAtivosCh()]);
    const eqMap = Object.fromEntries(eqs.map(x => [x.id, x])), cliMap = Object.fromEntries(clis.map(x => [x.id, x])), atMap = Object.fromEntries(ats.map(x => [x.id, x]));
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
      <table class="rf-tabela rf-geral"><thead><tr><th>Nº</th><th>Aberto em</th><th class="rf-esq">Empresa</th><th class="rf-esq">Equipamento</th><th>Tipo</th><th class="rf-esq">${tipo === 'Toner' ? 'Toner' : 'Descrição'}</th><th>Status</th><th class="rf-esq">Atendente</th></tr></thead><tbody>
        ${chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return `<tr><td><b>${numCh(c.id)}</b></td><td>${fmtDataHora(c.created_at)}</td><td class="rf-esq">${esc(cliMap[c.cliente_id]?.nome || '')}</td>
          <td class="rf-esq">${esc(txtEquipCh(e, atMap[c.ativo_id]) || '—')}</td><td>${esc(c.tipo)}</td>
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
      'Nº': numCh(c.id), 'Aberto em': fmtDataHora(c.created_at), Empresa: cliMap[c.cliente_id]?.nome || '', Equipamento: atMap[c.ativo_id] ? nomeAtivo(atMap[c.ativo_id]) : e ? nomeEquip(e) : '', Ativo: atMap[c.ativo_id]?.patrimonio || e?.numero_ativo || '', Tipo: c.tipo,
      ...Object.fromEntries(CORES_TONER.map(([k, n]) => ['Toner ' + n.toLowerCase(), t?.porCor[k] || ''])), 'Total de toners': t?.total || '', 'Modelos do toner': ModeloToner.texto(c),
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
    <div class="ch-drop"><div class="ch-drop-txt"><b>Adicionar fotos</b><span>Até ${max} fotos${window.AP_APP ? '' : ' · arraste para cá ou escolha'}</span></div>
    <div class="ch-botoes-foto"><label class="btn">Galeria<input type="file" accept="image/*" multiple hidden></label>
    <button type="button" class="btn">Câmera</button></div></div>`;
  const [rotGaleria, btCamera] = el.querySelectorAll('.ch-botoes-foto > *'), entrada = rotGaleria.querySelector('input');
  // arrastar fotos do computador
  const zona = el.querySelector('.ch-drop');
  zona.ondragover = ev => { ev.preventDefault(); zona.classList.add('arrastando'); };
  zona.ondragleave = () => zona.classList.remove('arrastando');
  zona.ondrop = ev => { ev.preventDefault(); zona.classList.remove('arrastando'); entrada.onchange({ target: { files: ev.dataTransfer.files, set value(v) {} } }); };
  const desenhar = () => {
    el.querySelector('.ch-fotos').innerHTML = fotos.map((f, i) => `<div class="ch-foto"><img src="${f.url}" alt="">${f.camera ? '<span class="ch-foto-cam" title="Foto da câmera com marca de data e hora">Câmera</span>' : ''}<button type="button" data-tirar="${i}" title="Tirar foto">✕</button></div>`).join('');
    el.querySelectorAll('[data-tirar]').forEach(b => b.onclick = () => { URL.revokeObjectURL(fotos[+b.dataset.tirar].url); fotos.splice(+b.dataset.tirar, 1); desenhar(); });
    el.querySelector('.ch-drop').style.display = fotos.length >= max ? 'none' : '';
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

// ============================== Assinatura digital (tela cheia no celular do técnico) ==============================
const Assinatura = {
  // recorta a assinatura no tamanho do traço (tira o branco em volta); devolve PNG (Blob) ou data URL
  async aparar(arq, como = 'blob') {
    try {
      const img = await createImageBitmap(arq), c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        // traço = pixel escuro e azulado (ignora o branco e o texto cinza de data no rodapé)
        if (data[i + 3] > 60 && data[i] < 90 && data[i + 2] - data[i] > 25) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) return null;
      const m = Math.round(Math.max(c.width, c.height) * 0.02) + 6, w = x1 - x0 + 1 + m * 2, h = y1 - y0 + 1 + m * 2;
      const o = document.createElement('canvas'); o.width = w; o.height = h; const og = o.getContext('2d');
      og.fillStyle = '#fff'; og.fillRect(0, 0, w, h); og.drawImage(c, x0 - m, y0 - m, w, h, 0, 0, w, h);
      if (como === 'url') return o.toDataURL('image/png');
      return await new Promise(r => o.toBlob(r, 'image/png'));
    } catch (e) { return null; }
  },
  colher(nome = '') {
    return new Promise(resolve => {
      const fundo = document.createElement('div'); fundo.className = 'ass-fundo';
      fundo.innerHTML = `<div class="ass-caixa"><div class="ass-topo"><b>Assinatura do responsável</b><span>${esc(nome || 'Assine dentro do quadro')}</span></div>
        <div class="ass-area"><canvas></canvas><div class="ass-linha"></div><div class="ass-dica">Assine aqui com o dedo</div></div>
        <div class="ass-barra"><button type="button" class="btn" data-a="cancelar">Cancelar</button><button type="button" class="btn" data-a="limpar">Limpar</button>
        <button type="button" class="btn btn-primario" data-a="ok">Confirmar assinatura</button></div></div>`;
      document.body.appendChild(fundo);
      const cv = fundo.querySelector('canvas'), g = cv.getContext('2d'), area = fundo.querySelector('.ass-area');
      let riscou = false, desenhando = false, ult = null;
      const ajustar = () => {
        const r = area.getBoundingClientRect(), d = window.devicePixelRatio || 1;
        const copia = riscou ? cv.toDataURL() : null;
        cv.width = r.width * d; cv.height = r.height * d; cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px';
        g.setTransform(d, 0, 0, d, 0, 0); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#14125a'; g.lineWidth = 2.6;
        if (copia) { const i = new Image(); i.onload = () => g.drawImage(i, 0, 0, r.width, r.height); i.src = copia; }
      };
      const ponto = ev => { const r = cv.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
      cv.onpointerdown = ev => { ev.preventDefault(); cv.setPointerCapture(ev.pointerId); desenhando = true; ult = ponto(ev);
        g.beginPath(); g.arc(ult.x, ult.y, 1.2, 0, Math.PI * 2); g.fillStyle = '#14125a'; g.fill(); };
      cv.onpointermove = ev => { if (!desenhando) return; const p = ponto(ev);
        g.beginPath(); g.moveTo(ult.x, ult.y); g.lineTo(p.x, p.y); g.stroke(); ult = p;
        if (!riscou) { riscou = true; fundo.querySelector('.ass-dica').style.display = 'none'; } };
      cv.onpointerup = cv.onpointercancel = () => { desenhando = false; };
      const fechar = v => { window.removeEventListener('resize', ajustar); fundo.remove(); resolve(v); };
      fundo.querySelector('[data-a="cancelar"]').onclick = () => fechar(null);
      fundo.querySelector('[data-a="limpar"]').onclick = () => { riscou = false; g.clearRect(0, 0, cv.width, cv.height); fundo.querySelector('.ass-dica').style.display = ''; };
      fundo.querySelector('[data-a="ok"]').onclick = () => {
        if (!riscou) return toast('Assine dentro do quadro', 'erro');
        // fundo branco + data e hora no rodapé da imagem
        const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
        const o = out.getContext('2d'); o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height); o.drawImage(cv, 0, 0);
        const d = window.devicePixelRatio || 1; o.fillStyle = '#6b6b80'; o.font = `${12 * d}px Arial, sans-serif`;
        o.fillText(`${nome ? nome + ' · ' : ''}${new Date().toLocaleString('pt-BR')}`, 10 * d, out.height - 10 * d);
        out.toBlob(async b => fechar((await Assinatura.aparar(b)) || b), 'image/png');
      };
      window.addEventListener('resize', ajustar);
      requestAnimationFrame(ajustar);
    });
  },
};

// ============================== Relatório de atendimento (gerado ao finalizar; imprimível) ==============================
Chamados.relatorioAtendimento = async function (id) {
  if (!id) { location.hash = '#/chamados'; return; }
  const ch = chk(await sb.from('chamados').select('*').eq('id', id).maybeSingle());
  if (!ch) { vista().innerHTML = `<div class="vazio">Chamado ${numCh(id)} não encontrado.</div>`; return; }
  const enc = ch.encerramento;
  if (!enc) { vista().innerHTML = `<div class="vazio">O chamado ${numCh(id)} não tem relatório de atendimento. <a class="link" href="#/chamado?id=${id}">Voltar ao chamado</a></div>`; return; }
  const [clis, eq, at] = await Promise.all([
    ehEquipe() ? sb.rpc('tec_clientes').then(r => r.data || []) : Promise.resolve([]),
    ch.equipamento_id ? sb.from('equipamentos').select('numero_ativo,serie,ip').eq('id', ch.equipamento_id).maybeSingle().then(r => r.data) : null,
    ch.ativo_id ? sb.from('ativos').select('patrimonio,serie,hostname,ip_local').eq('id', ch.ativo_id).maybeSingle().then(r => r.data) : null]);
  const cli = clis.find(c => c.id === ch.cliente_id);
  const empresa = cli?.nome || Est.empresa || '';
  const ativoNum = enc.numero_ativo || eq?.numero_ativo || at?.patrimonio || '';
  const arqs = [...(enc.fotos || []), ...(enc.videos || []), ...(enc.assinatura ? [enc.assinatura] : [])];
  const r = arqs.length ? await sb.storage.from('chamados').createSignedUrls(arqs, 3600) : { data: [] };
  const url = Object.fromEntries((r.data || []).map(x => [x.path, x.signedUrl]));
  const E = AP_CONFIG.EMPRESA || {}, agora = new Date(), v = s => s ? esc(s) : '—';
  const linha = (rot, val) => `<tr><th class="rf-esq">${rot}</th><td class="rf-esq">${val}</td></tr>`;
  vista().innerHTML = `
    <div class="ap-titulo nao-imprimir"><div><a class="link small" href="#/chamado?id=${ch.id}">← Chamado ${numCh(ch.id)}</a><h1>Relatório de atendimento</h1></div>
      <div class="ap-acoes"><button class="btn btn-primario" id="ra-imprimir">Imprimir / salvar PDF</button></div></div>
    <div class="rel-folha ra-folha">
      <div class="rf-cab">
        <div class="rf-logo"><svg viewBox="0 0 120 80" fill="none" aria-hidden="true"><path d="M30 14 C14 18 4 28 8 38" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M90 66 C106 62 116 52 112 42" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M52 10 H70 L86 66 H70 L61 30 L50 66 H36 Z" fill="currentColor"/></svg>
          <div><b>ASSISTECH</b><small>OUTSOURCING DE TI</small></div></div>
        <div class="rf-emp">${[E.nome, E.razao, E.endereco, E.cidade, E.telefone].filter(Boolean).map(esc).join('<br>')}</div>
      </div>
      <div class="rf-titulo"><b>Relatório de atendimento técnico</b> · Chamado ${numCh(ch.id)}</div>
      <div class="rf-cliente">
        <div class="rf-cli-esq"><span class="rf-rot">Cliente</span><div><b>${esc(empresa)}</b>${cli?.endereco ? '<br>' + esc(cli.endereco) : ''}
          <br><b>Contato:</b> ${v(ch.contato_nome || ch.solicitante || enc.assinante)}${ch.contato_telefone || ch.contato_whatsapp ? ' · ' + esc(ch.contato_telefone || ch.contato_whatsapp) : ''}</div></div>
        <div class="rf-cli-dir"><div><span class="rf-rot2">Tipo</span>${esc(ch.tipo)}</div>
          <div><span class="rf-rot2">Aberto em</span>${fmtDataHora(ch.created_at)}</div>
          <div><span class="rf-rot2">Finalizado em</span>${fmtDataHora(ch.concluido_em || enc.em)}</div></div>
      </div>
      <div class="rf-sub">Equipamento</div>
      <table class="rf-tabela ra-tab"><thead><tr><th class="rf-esq">Modelo</th><th class="rf-esq">Nº de série</th><th class="rf-esq">Nº do ativo</th><th class="rf-esq">IP</th><th>Contador</th></tr></thead>
        <tbody><tr><td class="rf-esq"><b>${v(enc.modelo)}</b></td><td class="rf-esq">${v(enc.serie || eq?.serie || at?.serie)}</td><td class="rf-esq"><b>${v(ativoNum)}</b></td>
          <td class="rf-esq">${v(enc.ip || eq?.ip || at?.ip_local)}</td><td>${enc.contador != null ? fmtNum(enc.contador) + (enc.contador_auto ? '<br><small>leitura automática</small>' : '<br><small>informado pelo técnico</small>') : '—'}</td></tr></tbody></table>
      <div class="rf-sub">Atendimento</div>
      <table class="rf-tabela ra-tab ra-atend"><tbody>
        ${linha('Técnico', v(enc.tecnico || ch.atendente_nome))}
        ${ch.servico_desc ? linha('Serviço', esc(ch.servico_desc)) : ''}
        ${linha('Problema relatado', v(ch.descricao))}
        ${linha('O que foi feito', v(ch.resposta))}
      </tbody></table>
      ${(enc.fotos || []).length ? `<div class="rf-sub">Fotos do atendimento (${enc.fotos.length})</div>
        <div class="ra-fotos">${enc.fotos.map(p => url[p] ? `<a href="${url[p]}" target="_blank" rel="noopener"><img src="${url[p]}" alt="Foto do atendimento"></a>` : '').join('')}</div>` : ''}
      ${(enc.videos || []).length ? `<div class="nao-imprimir"><div class="rf-sub">Vídeo de comprovação</div>${enc.videos.map(p => url[p] ? `<video class="ra-video" src="${url[p]}" controls playsinline preload="metadata"></video>` : '').join('')}</div>
        <p class="so-imprimir rf-obs"><i>Vídeo de comprovação anexado ao chamado ${numCh(ch.id)} no AssisPrint.</i></p>` : ''}
      <div class="ra-assinaturas">
        <div class="ra-ass">${enc.assinatura && url[enc.assinatura] ? `<div class="ra-ass-img"><img src="${url[enc.assinatura]}" alt="Assinatura"></div>`
            : `<div class="ra-ass-img ra-sem-ass"><b>Sem assinatura.</b> ${esc(enc.justificativa || '')}</div>`}
          <div class="ra-ass-linha"><b>${v(enc.assinante)}</b><small>Responsável pelo cliente · ${esc(empresa)}</small></div></div>
        <div class="ra-ass"><div class="ra-ass-img"></div>
          <div class="ra-ass-linha"><b>${v(enc.tecnico || ch.atendente_nome)}</b><small>Técnico · ${esc(E.nome || 'Assistech')}</small></div></div>
      </div>
      <div class="rf-gerado"><span>Atendimento registrado em: ${fmtDataHora(enc.em)} · relatório gerado em ${fmtData(agora)} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span><span>${esc(E.nome || 'Assistech')}</span></div>
    </div>`;
  // assinatura: corta o espaço vazio em volta (as antigas foram salvas com a tela inteira)
  const assImg = $('.ra-ass-img img');
  if (assImg && enc.assinatura) sb.storage.from('chamados').download(enc.assinatura).then(async r => { if (r.data) { const u = await Assinatura.aparar(r.data, 'url'); if (u) assImg.src = u; } }).catch(() => {});
  $('#ra-imprimir').onclick = () => {
    const nat = window.AssisPrintNativo;
    if (nat?.imprimir) return nat.imprimir('Relatorio chamado ' + String(ch.id).padStart(4, '0'));   // app: impressão do Android (imprimir ou salvar PDF)
    if (window.AP_APP) return toast('Atualize o aplicativo para imprimir ou salvar o PDF do relatório.', 'erro');
    window.print();
  };
};

// ============================== Histórico do chamado ==============================
// ---------- Garantia: 30 dias após a finalização o cliente pode reabrir o chamado ----------
const GARANTIA_DIAS = 30;
const Garantia = {
  fim: ch => ch.concluido_em ? new Date(new Date(ch.concluido_em).getTime() + GARANTIA_DIAS * 864e5) : null,
  valida: ch => ch.status === 'Concluído' && !!ch.concluido_em && Garantia.fim(ch) > new Date(),
  // pode reabrir: cliente e equipe (não o técnico) dentro do prazo; o administrador também depois do prazo
  podeReabrir: ch => ch.status === 'Concluído' && !ehTecnico() && pode(ehCliente() ? 'portal.chamados_reabrir' : 'chamados.reabrir') && (Garantia.valida(ch) || ehAdmin()),
  // reaberto pela garantia: o técnico só finaliza depois que o cliente confirma e o responsável libera
  falta: ch => ch.status !== 'Concluído' && ch.garantia_vezes > 0 ? [!ch.cliente_ok_em && 'o cliente confirmar que foi resolvido', !ch.liberado_em && 'o responsável liberar'].filter(Boolean) : [],
  bloqueado: ch => !ehAdmin() && Garantia.falta(ch).length > 0,
  confirmacoes(ch) {
    const passo = (ok, rot, quem, quando, botao) => `<div class="gr-passo${ok ? ' ok' : ''}"><span class="gr-marca">${ok ? '✔' : '⏳'}</span><div><b>${rot}</b>
      <span>${ok ? `${esc(quem || '')} · ${fmtDataHora(quando)}` : 'Aguardando'}</span></div>${!ok && botao ? botao : ''}</div>`;
    const btCli = ehCliente() ? '<button class="btn btn-sucesso" id="cd-confirmar">Confirmo que foi resolvido</button>' : '';
    const btLib = !ehCliente() && !ehTecnico() && pode('chamados.liberar') ? '<button class="btn btn-primario" id="cd-liberar">Liberar técnico para finalizar</button>' : '';
    return `<div class="gr-confirma"><p class="small muted">Para finalizar este chamado reaberto, o técnico precisa de duas confirmações:</p>
      ${passo(ch.cliente_ok_em, 'Cliente confirmou que foi resolvido', ch.cliente_ok_por, ch.cliente_ok_em, btCli)}
      ${passo(ch.liberado_em, 'Responsável liberou o técnico', ch.liberado_por, ch.liberado_em, btLib)}</div>`;
  },
  async confirmar(ch, rpc, msg) {
    try { chk(await sb.rpc(rpc, { p_chamado: ch.id })); toast(msg); if (window.AP_APP && AppTec.dados) AppTec.carregar(true); App.navegar(true); } catch (e) { erro(e); }
  },
  faixa(ch) {
    if (ch.status !== 'Concluído') return ch.garantia_vezes ? `<div class="ch-garantia reaberto"><span class="gr-ico">🛡</span><div><b>Reaberto pela garantia</b>
      <span>em ${fmtDataHora(ch.garantia_em)}${ch.garantia_vezes > 1 ? ` · ${ch.garantia_vezes}ª vez` : ''}${ch.atendente_nome ? ` · volta para <b>${esc(ch.atendente_nome)}</b>` : ''}</span>${this.confirmacoes(ch)}</div></div>` : '';
    if (!ch.concluido_em) return '';
    const fim = this.fim(ch), dias = Math.ceil((fim - new Date()) / 864e5), ok = dias > 0;
    return `<div class="ch-garantia${ok ? '' : ' vencida'}"><span class="gr-ico">🛡</span><div>
        <b>${ok ? `Garantia de ${GARANTIA_DIAS} dias · válida até ${fmtData(fim)}` : `Garantia encerrada em ${fmtData(fim)}`}</b>
        <span>${ok ? `Falta${dias === 1 ? '' : 'm'} ${dias} dia${dias === 1 ? '' : 's'}. Se o problema voltar, reabra o chamado e o técnico volta para verificar.` : `O prazo de ${GARANTIA_DIAS} dias após a finalização terminou.`}</span></div>
      ${this.podeReabrir(ch) ? '<button class="btn btn-primario" id="cd-garantia">Reabrir pela garantia</button>' : ''}</div>`;
  },
  reabrir(ch) {
    abrirModal(`Reabrir chamado ${numCh(ch.id)} pela garantia`, `
      <p class="muted" style="margin:0 0 12px">O chamado volta para a fila${ch.atendente_nome ? ` de <b>${esc(ch.atendente_nome)}</b>, que fez o atendimento,` : ''} e a Assistech é avisada na hora.
        ${this.valida(ch) ? `Garantia válida até <b>${fmtData(this.fim(ch))}</b>.` : '<b>A garantia já venceu</b>: só o administrador pode reabrir.'}</p>
      <label class="campo">O que voltou a acontecer?<textarea id="gr-motivo" rows="4" placeholder="Ex.: a impressora voltou a atolar papel na bandeja 2."></textarea></label>`, {
      salvar: 'Reabrir chamado',
      onSalvar: async m => {
        const motivo = $('#gr-motivo', m).value.trim();
        if (motivo.length < 5) { $('#gr-motivo', m).focus(); throw new Error('Conte o que voltou a acontecer.'); }
        chk(await sb.rpc('reabrir_garantia', { p_chamado: ch.id, p_motivo: motivo }));
        toast(`Chamado ${numCh(ch.id)} reaberto pela garantia`);
        if (window.AP_APP && AppTec.dados) AppTec.carregar(true);
        App.navegar(true);
      },
    });
    setTimeout(() => $('#gr-motivo')?.focus(), 60);
  },
};

const ICONE_EVENTO = { abertura: '📝', nota: '💬', status: '🔄', atendente: '👤', garantia: '🛡', confirmacao: '✅', entrega: '🚚' };
Chamados.detalhe = async function (id) {
  if (!id) { location.hash = '#/chamados'; return; }
  const equipe = ehEquipe();
  const [ch, eventos] = await Promise.all([sb.from('chamados').select('*').eq('id', id).maybeSingle().then(chk),
    sb.from('chamado_eventos').select('*').eq('chamado_id', id).order('created_at').order('id').then(chk)]);
  if (!ch) { vista().innerHTML = `<div class="vazio">Chamado ${numCh(id)} não encontrado. <a class="link" href="#/chamados">Voltar aos chamados</a></div>`; return; }
  const ac = window.AP_APP && AppTec.dados, eqC = ac && ac.eqs.find(x => x.id === ch.equipamento_id), cliC = ac && ac.clis.find(x => x.id === ch.cliente_id);
  const [e, cli, at] = await Promise.all([(ch.equipamento_id ? sb.from('equipamentos').select('id,apelido,modelo,fabricante,setor,numero_ativo,serie,ip,contador_total,contador_pb,contador_cor,colorida,ultima_leitura_em').eq('id', ch.equipamento_id).maybeSingle().then(chk) : null),
    cliC || (equipe ? sb.rpc('tec_clientes').then(r => chk(r).find(c => c.id === ch.cliente_id) || null) : null),
    ch.ativo_id ? sb.from('ativos').select(ATIVO_COLS_CH).eq('id', ch.ativo_id).maybeSingle().then(chk) : null]);
  const t = tonersDo(ch), item = (rot, v) => v ? `<div><dt>${rot}</dt><dd>${v}</dd></div>` : '';
  const todasFotos = [...new Set(eventos.flatMap(ev => ev.fotos || []).concat(ch.fotos || []))];
  vista().innerHTML = `
    <div class="ap-titulo"><div><a class="link small" href="#/chamados">← Chamados</a>
        <h1>Chamado ${numCh(ch.id)} <span class="ap-ch st-${STATUS_CHAMADO.indexOf(ch.status)}">${ch.status === 'Concluído' ? 'Finalizado' : esc(ch.status)}</span></h1>
        <p class="muted">${esc(ch.tipo)}${cli ? ' · ' + esc(cli.nome) : ''} · aberto em ${fmtDataHora(ch.created_at)}</p></div>
      <div class="ap-acoes">${equipe ? (ch.status === 'Aberto' && podeCh('atender') ? `<button class="btn btn-primario" id="cd-atender">${rotAtender(ch)}</button>`
        : ch.status === 'Em atendimento' && podeCh('finalizar') ? `<button class="btn btn-sucesso" id="cd-finalizar"${Garantia.bloqueado(ch) ? ` disabled title="Falta ${Garantia.falta(ch).join(' e ')}"` : ''}>` + ic('✔ ') + 'Finalizar</button>' : '') + (ch.encerramento ? `<a class="btn" href="#/chamado-relatorio?id=${ch.id}">Relatório de atendimento</a>` : '') + (ehTecnico() ? '' : (ch.status !== 'Concluído' && podeCh('direcionar') ? '<button class="btn" id="cd-transferir">Direcionar</button>' : '') + (podeAlgum('chamados.editar', 'chamados.excluir') ? '<button class="btn" id="cd-editar">' + ic('✎ ') + 'Editar</button>' : '')) : (ch.encerramento ? `<a class="btn" href="#/chamado-relatorio?id=${ch.id}">Relatório de atendimento</a>` : '')}</div></div>
    ${Garantia.faixa(ch)}
    ${ch.tipo === 'Toner' ? '<div id="cd-entrega"></div>' : ''}
    <div class="ch-detalhe">
      <div class="card card-pad"><h3>Informações</h3><dl class="ch-dl">
        ${item('Número', `<b>${numCh(ch.id)}</b>`)}${cli ? item('Empresa', `<a class="link" href="#/cliente?id=${cli.id}&aba=chamados">${esc(cli.nome)}</a>`) : ''}
        ${item('Tipo', esc(ch.tipo))}${t ? item('Toner', pilulasToner(t) + (ModeloToner.texto(ch) ? `<div class="sub">Modelo: ${esc(ModeloToner.texto(ch))}</div>` : '')) : ''}
        ${at ? item('Equipamento', celEquipCh(ch, null, at) + (at.vinculo === 'cliente' ? '<div class="sub">Próprio do cliente</div>' : '')) : item('Impressora', e ?`<a class="link" href="#/equip?id=${e.id}">${esc(nomeEquip(e))}</a><div class="sub">${esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor, e.serie && 'Série ' + e.serie].filter(Boolean).join(' · '))}</div>` : 'Geral / não informada')}
          ${e ? item('Nº de série', esc(e.serie || '—')) + item('IP', esc(e.ip || '')) + item('Contador', e.contador_total != null ? `<b>${fmtNum(e.contador_total)}</b>${e.contador_cor ? `<div class="sub">P&B ${fmtNum(e.contador_pb || 0)} · Cor ${fmtNum(e.contador_cor)}</div>` : ''}${e.ultima_leitura_em ? `<div class="sub">lido ${relativo(e.ultima_leitura_em)}</div>` : ''}` : '') : ''}
        ${ch.servico_desc ? item('Serviço', esc(ch.servico_desc) + (podeAlgum('fornecedores.ver', 'chamados.direcionar') && ch.servico_valor != null ? ` · <b>${fmtMoeda(ch.servico_valor)}</b>` : '')) : ''}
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
    const mini = p => url[p] ? `<a class="ch-foto" href="${url[p]}" target="_blank" rel="noopener" title="Ver foto"><img src="${url[p]}" alt="Foto do chamado" loading="lazy"></a>` : '';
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
  if ($('#cd-garantia')) $('#cd-garantia').onclick = () => Garantia.reabrir(ch);
  if ($('#cd-confirmar')) $('#cd-confirmar').onclick = () => Garantia.confirmar(ch, 'confirmar_resolvido', 'Obrigado! A Assistech foi avisada que o problema foi resolvido');
  if ($('#cd-liberar')) $('#cd-liberar').onclick = () => Garantia.confirmar(ch, 'liberar_finalizacao', 'Técnico liberado para finalizar');
  if ($('#cd-atender')) $('#cd-atender').onclick = () => Chamados.atender(ch);
  if ($('#cd-finalizar')) $('#cd-finalizar').onclick = () => Chamados.finalizar(ch);
  if ($('#cd-transferir')) $('#cd-transferir').onclick = () => Chamados.transferir(ch);
  if ($('#cd-entrega') && typeof Logistica !== 'undefined') Logistica.noChamado(ch, $('#cd-entrega'));
  if ($('#cd-editar')) $('#cd-editar').onclick = () => Chamados.editar(ch);
};

// ---------- Visualizador de fotos: abre por cima da tela (sem mostrar o link do arquivo), com X, setas e baixar ----------
const VerFoto = {
  abrir(lista, i = 0) {
    this.fechar(true);
    const fundo = document.createElement('div');
    fundo.className = 'vf-fundo'; fundo.setAttribute('role', 'dialog'); fundo.setAttribute('aria-modal', 'true'); fundo.setAttribute('aria-label', 'Foto do chamado');
    fundo.innerHTML = `
      <div class="vf-topo"><span class="vf-cont"></span>
        <div class="vf-acoes"><button type="button" class="vf-bt vf-baixar" title="Baixar foto">Baixar</button>
        <button type="button" class="vf-bt vf-x" title="Fechar (Esc)" aria-label="Fechar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></div>
      <div class="vf-palco"><img class="vf-img" alt="Foto do chamado"></div>
      ${lista.length > 1 ? `<button type="button" class="vf-nav vf-ant" aria-label="Foto anterior"><svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button>
        <button type="button" class="vf-nav vf-prox" aria-label="Próxima foto"><svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>` : ''}`;
    document.body.appendChild(fundo);
    document.body.classList.add('vf-aberto');
    const img = fundo.querySelector('.vf-img');
    const mostrar = n => {
      i = (n + lista.length) % lista.length;
      img.classList.add('carregando'); img.onload = () => img.classList.remove('carregando'); img.src = lista[i];
      fundo.querySelector('.vf-cont').textContent = lista.length > 1 ? `Foto ${i + 1} de ${lista.length}` : 'Foto';
    };
    this.tecla = ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this.fechar(); }
      else if (ev.key === 'ArrowLeft' && lista.length > 1) mostrar(i - 1);
      else if (ev.key === 'ArrowRight' && lista.length > 1) mostrar(i + 1);
    };
    document.addEventListener('keydown', this.tecla, true);
    fundo.onclick = ev => {
      if (ev.target.closest('.vf-x') || ev.target === fundo || ev.target.classList.contains('vf-palco')) return this.fechar();
      if (ev.target.closest('.vf-ant')) return mostrar(i - 1);
      if (ev.target.closest('.vf-prox')) return mostrar(i + 1);
      if (ev.target.closest('.vf-baixar')) return this.baixar(lista[i], i);
    };
    // deslizar o dedo para trocar de foto (celular)
    let x0 = null;
    fundo.addEventListener('touchstart', ev => { x0 = ev.touches[0].clientX; }, { passive: true });
    fundo.addEventListener('touchend', ev => { if (x0 === null || lista.length < 2) return; const dx = ev.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) mostrar(i + (dx < 0 ? 1 : -1)); x0 = null; });
    // botão voltar do celular/navegador fecha a foto
    history.pushState({ vfFoto: 1 }, ''); this.voltar = () => this.fechar(true);
    window.addEventListener('popstate', this.voltar);
    this.fundo = fundo; mostrar(i);
    fundo.querySelector('.vf-x').focus();
  },
  fechar(peloVoltar = false) {
    if (!this.fundo) return;
    this.fundo.remove(); this.fundo = null; document.body.classList.remove('vf-aberto');
    document.removeEventListener('keydown', this.tecla, true);
    window.removeEventListener('popstate', this.voltar);
    if (!peloVoltar && history.state?.vfFoto) history.back();
  },
  async baixar(url, i) {
    try {
      const blob = await (await fetch(url)).blob(), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `foto-chamado-${i + 1}.jpg`; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) { erro(new Error('Não consegui baixar a foto.')); }
  },
};
// qualquer miniatura de foto (lista, histórico, editar) abre no visualizador, com as outras fotos do mesmo grupo
document.addEventListener('click', ev => {
  const a = ev.target.closest('a.ch-foto'); if (!a || ev.ctrlKey || ev.metaKey) return;
  ev.preventDefault();
  const grupo = a.parentElement ? [...a.parentElement.querySelectorAll(':scope > a.ch-foto')] : [a];
  VerFoto.abrir(grupo.map(x => x.getAttribute('href')), Math.max(0, grupo.indexOf(a)));
}, true);
