// AssisPrint — Relatórios no padrão das faturas da Assistech:
//   Locação · Impressão por impressora (contratos sem franquia) · Franquia (contratos com franquia) · Geral de todas as empresas (administrador).
// "Imprimir / Salvar PDF" usa a impressão do navegador: só a folha do relatório sai no papel.

// ícones dos tipos (botões da tela Relatórios)
const ICO_REL = {
  locacao: '<path d="M4 7h16v12H4z"/><path d="M8 7V5h8v2M4 12h16"/>',
  impressao: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  franquia: '<circle cx="12" cy="12" r="9"/><path d="M12 3v9l6 4"/>',
  geral: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  auditech: '<path d="M9 4h6l3 3v13H6V4z"/><path d="M9 11h6M9 15h4"/><circle cx="17.5" cy="17.5" r="3"/><path d="M19.6 19.6 22 22"/>',
};
const TIPOS_REL = {
  locacao: { nome: 'Locação', desc: 'total de locação das impressoras' },
  impressao: { nome: 'Impressão', desc: 'páginas e custo por impressora' },
  franquia: { nome: 'Franquia', desc: 'páginas da franquia e excedente' },
  geral: { nome: 'Geral', desc: 'todas as empresas: locação e impressão' },
  auditech: { nome: 'Auditech', desc: 'quem imprimiu, documento e páginas' },
};
// Empresas com franquia não emitem o relatório de impressão por impressora (ele mostra o preço de cada página).
const tiposDoCliente = c => c?.modalidade === 'pagina' ? ['locacao', 'impressao'] : ['locacao', 'franquia'];
const CLI_REL = 'id,nome,cnpj,endereco,contrato,modalidade,franquia_pb,franquia_cor,valor_mensal,valor_franquia_pb,valor_franquia_cor,valor_excedente_pb,valor_excedente_cor,valor_a3_pb,valor_a3_cor,dia_fechamento';
const isoDia = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const numRel = v => v === null || v === undefined ? '—' : fmtNum(v);
const moedaRel = v => 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Último mês de faturamento já fechado para o dia de fechamento informado
function ultimoMesFechado(dia = 1) {
  const h = new Date(), d = new Date(h.getFullYear(), h.getMonth() - (h.getDate() >= dia ? 1 : 2), 1);
  return `${d.getFullYear()}-${d.getMonth()}`;
}

// Contadores inicial e final de cada impressora no período (mesma conta das páginas do consumo)
async function contadoresPeriodo(cId, per) {
  const r = chk(await sb.rpc('consumo_detalhe', { c: cId, de: per.de.toISOString(), ate: per.ate.toISOString() }));
  const dif = (f, i) => Math.max((Number(f) || 0) - (Number(i) || 0), 0), porEq = {};
  for (const x of r) {
    const difA3 = (f, i) => f != null && i != null ? dif(f, i) : 0;
    const s = separar({ total: dif(x.fim_total, x.ini_total), pb: dif(x.fim_pb, x.ini_pb), cor: dif(x.fim_cor, x.ini_cor), a3_pb: difA3(x.fim_a3_pb, x.ini_a3_pb), a3_cor: difA3(x.fim_a3_cor, x.ini_a3_cor) });
    const separa = (Number(x.fim_pb) || 0) + (Number(x.fim_cor) || 0) > 0;   // impressora informa P&B e cor separados
    porEq[x.equipamento_id] = { ...s, ini: x.leitura_inicial, fim: x.leitura_final,
      pbIni: separa ? x.ini_pb : x.ini_total, pbFim: separa ? x.fim_pb : x.fim_total, corIni: x.ini_cor, corFim: x.fim_cor, temCor: (Number(x.fim_cor) || 0) > 0,
      a3pbIni: x.ini_a3_pb, a3pbFim: x.fim_a3_pb, a3corIni: x.ini_a3_cor, a3corFim: x.fim_a3_cor };
  }
  return porEq;
}
const somarCons = (porEq, eqs) => eqs.reduce((t, e) => { const x = porEq[e.id] || {}; t.pb += x.pb || 0; t.cor += x.cor || 0; t.total += x.total || 0; t.a3pb += x.a3pb || 0; t.a3cor += x.a3cor || 0; return t; }, { porEq, pb: 0, cor: 0, total: 0, a3pb: 0, a3cor: 0 });

// Preço da página de cada impressora: o próprio, ou o do contrato sem franquia; null = entra na franquia
const precoPagina = (c, e, tipo) => {
  const proprio = tipo === 'pb' ? e.valor_pagina_pb : e.valor_pagina_cor;
  if (proprio !== null && proprio !== undefined) return Number(proprio);
  return c.modalidade === 'pagina' ? Number((tipo === 'pb' ? c.valor_excedente_pb : c.valor_excedente_cor) || 0) : null;
};
function custosImpressora(c, e, x = {}) {
  const ppb = precoPagina(c, e, 'pb'), pcor = precoPagina(c, e, 'cor');
  // A3 com preço: cobrado à parte e fora do P&B/cor normal
  const pa3pb = precoA3(c, e, 'pb'), pa3cor = precoA3(c, e, 'cor');
  const a3pb = pa3pb !== null ? Math.min(x.a3pb || 0, x.pb || 0) : 0, a3cor = pa3cor !== null ? Math.min(x.a3cor || 0, x.cor || 0) : 0;
  const pbA4 = (x.pb || 0) - a3pb, corA4 = (x.cor || 0) - a3cor;
  const paginas = (ppb !== null ? pbA4 * ppb : 0) + (pcor !== null ? corA4 * pcor : 0) + a3pb * (pa3pb || 0) + a3cor * (pa3cor || 0);
  const fixo = e.ativo !== false ? Number(e.valor_mensal || 0) : 0;
  return { ppb, pcor, pa3pb, pa3cor, a3pb, a3cor, pbA4, corA4, paginas, fixo, total: paginas + fixo };
}

const Relatorios = {
  estado() { try { return JSON.parse(sessionStorage.getItem('ap_rel') || '{}') || {}; } catch { return {}; } },
  mudar(alt) { sessionStorage.setItem('ap_rel', JSON.stringify({ ...this.estado(), ...alt })); App.navegar(true); },

  async tela() {
    const equipe = ehEquipe(), admin = pode('faturamento.ver'), exporta = ehCliente() || pode('relatorios.exportar'), st = this.estado();
    const clis = chk(await (equipe ? sb.from('clientes').select(CLI_REL).eq('ativo', true).order('nome') : sb.from('clientes').select(CLI_REL).eq('id', Est.eu.cliente_id)));
    if (!clis.length) { vista().innerHTML = '<div class="vazio">Nenhum contrato ativo.</div>'; return; }
    const cli = clis.find(c => c.id === st.cli) || clis[0];
    // Auditech (auditoria de impressões): relatório próprio, com período e filtros de pessoa, setor, computador e impressora
    const podeAud = equipe ? pode('auditech.ver') : pode('portal.auditech');
    const tiposAud = [...(equipe ? ['locacao', 'impressao', 'franquia', ...(admin ? ['geral'] : [])] : tiposDoCliente(cli)), ...(podeAud ? ['auditech'] : [])];
    const botoesTipo = atual => `<div class="rs-tipos" id="rel-tipo">${tiposAud.map(t => {
      const ok = t === 'geral' || t === 'auditech' || tiposDoCliente(cli).includes(t), mot = t === 'impressao' ? 'Só para contratos sem franquia' : t === 'franquia' ? 'Só para contratos com franquia' : '';
      return `<button type="button" data-tipo="${t}" class="${t === atual ? 'ativo' : ''}" ${ok ? '' : `disabled title="${mot}"`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO_REL[t]}</svg>
        <span><b>${TIPOS_REL[t].nome}</b><small>${ok ? TIPOS_REL[t].desc : mot}</small></span></button>`; }).join('')}</div>`;
    if (st.tipo === 'auditech' && podeAud) return Auditech.relatorio({ clis, cli, equipe, exporta, botoesTipo: botoesTipo('auditech'), mudarRel: alt => this.mudar(alt) });
    let tipo = st.tipo || 'locacao';
    if (tipo === 'geral' && !admin) tipo = 'locacao';
    if (tipo !== 'geral' && !tiposDoCliente(cli).includes(tipo)) tipo = 'locacao';
    const modo = st.modo === 'datas' ? 'datas' : 'mes', hoje = new Date();
    const ordem = st.ordem === 'ativo' ? 'ativo' : 'tipo';
    const dia = tipo === 'geral' ? 1 : (cli.dia_fechamento || 1);
    const mesSel = st.mes || ultimoMesFechado(dia), [ano, mes] = lerMes(mesSel);
    const deTxt = st.de || isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ateTxt = st.ate || isoDia(hoje);
    const perDatas = { de: new Date(deTxt + 'T00:00:00'), ate: new Date(ateTxt + 'T23:59:59') };
    if (modo === 'datas' && perDatas.ate < perDatas.de) throw new Error('A data final é antes da data inicial.');
    const periodoDe = c => modo === 'mes' ? periodoMes(ano, mes, c.dia_fechamento || 1) : perDatas;
    const doc = { numero: st.doc || '', venc: st.venc || '' };

    // Botões dos tipos: o cliente só vê os que pode emitir; a equipe vê todos, com os que não servem para a empresa desligados
    const tipos = equipe ? ['locacao', 'impressao', 'franquia', ...(admin ? ['geral'] : [])] : tiposDoCliente(cli);
    const permitido = t => t === 'geral' || tiposDoCliente(cli).includes(t);
    const motivo = t => t === 'impressao' ? 'Só para contratos sem franquia' : t === 'franquia' ? 'Só para contratos com franquia' : '';

    let folha, csv, eqsVis = [], excl = new Set(), res = {}, semValor = 0;
    if (tipo === 'geral') {
      res = await this.geral(clis, periodoDe, modo === 'mes' ? nomeMes(ano, mes) : null, perDatas);
    } else {
      const per = periodoDe(cli);
      const [eqs, porEq, ativosLoc] = await Promise.all([
        sb.from('equipamentos').select('*').eq('cliente_id', cli.id).order('apelido').then(chk),
        contadoresPeriodo(cli.id, per),
        // só a locação precisa dos equipamentos de TI (computadores, notebooks, monitores) que são da Assistech
        tipo === 'locacao' ? sb.from('ativos').select('id,tipo,marca,modelo,serie,patrimonio,vinculo,valor_locacao,situacao').eq('cliente_id', cli.id).eq('vinculo', 'locacao').neq('situacao', 'devolvido').then(chk) : Promise.resolve([]),
      ]);
      eqsVis = eqs.filter(e => e.ativo || porEq[e.id]?.total);
      excl = new Set(((st.excl || {})[cli.id] || []).filter(id => eqsVis.some(e => e.id === id)));
      const incl = eqsVis.filter(e => !excl.has(e.id));
      semValor = tipo === 'locacao' ? incl.filter(e => e.ativo !== false && !Number(e.valor_mensal)).length : 0;
      res = this[tipo](cli, incl, porEq, per, doc, ativosLoc, ordem);
    }
    folha = res.html; csv = res.csv;

    // Estúdio: painel de escolhas em etapas (esquerda) e a folha sobre a mesa, com resumo e zoom (direita).
    // A folha (o modelo do relatório) é a mesma de sempre: só a moldura em volta mudou.
    const perAtual = tipo === 'geral' ? (modo === 'mes' ? null : perDatas) : periodoDe(cli);
    const rotuloPer = perAtual ? `${fmtData(perAtual.de)} a ${fmtData(perAtual.ate)}` : `${nomeMes(ano, mes)} · cada empresa no seu dia`;
    const incluidas = eqsVis.length - excl.size;
    const passo = (n, titulo, extra = '') => `<div class="rs-passo-tit"><span class="rs-n">${n}</span><b>${titulo}</b>${extra}</div>`;
    let n = 0;
    vista().innerHTML = `
      <div class="ap-titulo no-print"><div><h1>Relatórios</h1><p class="muted">${equipe ? 'Monte o relatório em poucos passos: tipo, empresa, período e impressoras. A folha ao lado atualiza na hora.' : 'Monte o relatório em poucos passos: tipo, período e impressoras. A folha ao lado atualiza na hora.'}</p></div></div>
      <div class="rs-estudio">
        <aside class="rs-painel no-print">
          <section class="rs-passo">${passo(++n, 'Relatório')}
            ${botoesTipo(tipo)}
          </section>
          ${equipe && tipo !== 'geral' ? `<section class="rs-passo">${passo(++n, 'Empresa')}
            <select id="rel-cli" class="rs-campo" aria-label="Cliente">${clis.map(c => `<option value="${c.id}" ${c.id === cli.id ? 'selected' : ''}>${esc(c.nome)}${c.modalidade === 'pagina' ? ' · sem franquia' : ' · com franquia'}</option>`).join('')}</select>
          </section>` : ''}
          <section class="rs-passo">${passo(++n, 'Período')}
            <div class="rs-alterna" id="rel-modo">
              <button type="button" data-modo="mes" class="${modo === 'mes' ? 'ativo' : ''}">Mês de faturamento</button>
              <button type="button" data-modo="datas" class="${modo === 'datas' ? 'ativo' : ''}">Escolher datas</button>
            </div>
            ${modo === 'mes' ? `<label class="campo">Mês${seletorMes('rel-mes', mesSel)}</label>
              <p class="rs-dica">${tipo === 'geral' ? 'Cada empresa no seu dia de fechamento.' : `Fecha todo dia ${dia}: <b>${rotuloPer}</b>`}</p>`
              : `<div class="rs-datas"><label class="campo">De<input type="date" id="rel-de" value="${deTxt}" max="${isoDia(hoje)}"></label><label class="campo">Até<input type="date" id="rel-ate" value="${ateTxt}" max="${isoDia(hoje)}"></label></div>
              <button class="btn btn-sm" id="rel-aplicar">Aplicar datas</button>`}
          </section>
          ${tipo !== 'geral' ? `<section class="rs-passo rel-imp">${passo(++n, 'Impressoras', `<span class="rs-cont">${incluidas} de ${eqsVis.length}</span>`)}
            ${eqsVis.length > 8 ? `<input type="search" class="rs-campo rs-busca" id="rel-busca" placeholder="Procurar impressora, ativo ou setor">` : ''}
            <div class="rs-lista">${eqsVis.length ? eqsVis.map(e => `<label class="rs-item ${excl.has(e.id) ? '' : 'ativo'}" data-busca="${esc([e.numero_ativo, nomeEquip(e), e.modelo, e.setor, e.serie].filter(Boolean).join(' ').toLowerCase())}">
              <input type="checkbox" value="${e.id}" ${excl.has(e.id) ? '' : 'checked'}>
              <span><b>${esc(nomeEquip(e))}</b><small>${[e.numero_ativo ? 'Ativo ' + esc(e.numero_ativo) : '', e.setor ? esc(e.setor) : '', e.serie ? 'Série ' + esc(e.serie) : ''].filter(Boolean).join(' · ') || 'Sem ativo nem setor'}</small></span></label>`).join('') : '<p class="rs-dica">Nenhuma impressora neste contrato.</p>'}</div>
            ${excl.size ? `<button type="button" class="btn btn-sm" id="rel-todas">Marcar todas</button>` : ''}
            ${semValor ? `<p class="rs-aviso">${semValor} impressora${semValor > 1 ? 's' : ''} sem valor de locação: entra${semValor > 1 ? 'm' : ''} na nota com R$ 0,00. ${equipe ? 'Informe o valor mensal em ✎ Editar impressora.' : 'Fale com a Assistech para conferir o valor.'}</p>` : ''}
          </section>` : ''}
          ${(equipe && tipo !== 'geral') || tipo === 'locacao' ? `<section class="rs-passo">${passo(++n, 'Detalhes')}
            <div class="rs-datas">
            ${equipe && tipo !== 'geral' ? `<label class="campo">Nº do documento<input id="rel-doc" value="${esc(doc.numero)}" placeholder="opcional"></label>` : ''}
            ${equipe && tipo === 'locacao' ? `<label class="campo">Vencimento<input type="date" id="rel-venc" value="${esc(doc.venc)}"></label>` : ''}
            </div>
            ${tipo === 'locacao' ? `<label class="campo">Ordem dos itens<select id="rel-ordem"><option value="tipo" ${ordem === 'tipo' ? 'selected' : ''}>Por tipo (monitor, desktop, notebook…)</option><option value="ativo" ${ordem === 'ativo' ? 'selected' : ''}>Por nº do ativo</option></select></label>` : ''}
          </section>` : ''}
          ${exporta ? `<div class="rs-acoes"><button class="btn btn-primario" id="rel-imprimir">🖨 Imprimir / Salvar PDF</button><button class="btn" id="rel-csv">⇩ Exportar CSV</button></div>` : ''}
        </aside>
        <section class="rs-mesa">
          <div class="rs-barra no-print">
            <div class="rs-resumo">
              <div><span>${TIPOS_REL[tipo].nome}</span><b>${rotuloPer}</b></div>
              <div><span>${res.rotuloQtd === 'empresas' ? 'Empresas' : res.rotuloQtd === 'itens em locação' ? 'Itens em locação' : 'Impressoras'}</span><b>${fmtNum(res.qtd || 0)}</b></div>
              <div class="rs-total"><span>Total do relatório</span><b>${moedaRel(res.total)}</b></div>
            </div>
            <div class="rs-zoom" id="rel-zoom" title="Tamanho da folha na tela (não muda a impressão)">
              <button type="button" data-z="-" aria-label="Diminuir">−</button><span>100%</span><button type="button" data-z="+" aria-label="Aumentar">+</button><button type="button" data-z="auto" class="rs-ajustar" title="Caber a folha inteira na tela">Ajustar</button>
            </div>
          </div>
          <div class="rs-papel"><div class="rel-folha" id="rel-folha">${folha}</div></div>
        </section>
      </div>`;

    $$('#rel-tipo button').forEach(b => b.onclick = () => this.mudar({ tipo: b.dataset.tipo }));
    $$('#rel-modo button').forEach(b => b.onclick = () => this.mudar({ modo: b.dataset.modo }));
    if ($('#rel-cli')) $('#rel-cli').onchange = ev => this.mudar({ cli: +ev.target.value, mes: null });
    if ($('#rel-mes')) $('#rel-mes').onchange = ev => this.mudar({ mes: ev.target.value });
    if ($('#rel-aplicar')) $('#rel-aplicar').onclick = () => { if (!$('#rel-de').value || !$('#rel-ate').value) return toast('Informe as duas datas'); this.mudar({ de: $('#rel-de').value, ate: $('#rel-ate').value }); };
    if ($('#rel-doc')) $('#rel-doc').onchange = ev => this.mudar({ doc: ev.target.value.trim() });
    if ($('#rel-venc')) $('#rel-venc').onchange = ev => this.mudar({ venc: ev.target.value });
    if ($('#rel-ordem')) $('#rel-ordem').onchange = ev => this.mudar({ ordem: ev.target.value });
    const gravarExcl = ids => this.mudar({ cli: cli.id, excl: { ...(st.excl || {}), [cli.id]: ids } });
    $$('.rel-imp input[type=checkbox]').forEach(cb => cb.onchange = () => {
      const s = new Set(excl); if (cb.checked) s.delete(+cb.value); else s.add(+cb.value);
      if (s.size === eqsVis.length) { cb.checked = true; return toast('Deixe pelo menos uma impressora marcada'); }
      gravarExcl([...s]);
    });
    if ($('#rel-todas')) $('#rel-todas').onclick = () => gravarExcl([]);
    if ($('#rel-busca')) $('#rel-busca').oninput = ev => { const q = ev.target.value.trim().toLowerCase(); $$('.rs-item').forEach(l => l.hidden = !!q && !l.dataset.busca.includes(q)); };
    this.ligarZoom();
    if ($('#rel-imprimir')) $('#rel-imprimir').onclick = () => window.print();
    if ($('#rel-csv')) $('#rel-csv').onclick = () => baixarCSV(csv.nome, csv.linhas);
  },

  // zoom: "ajustar" (padrão) cabe a folha inteira na mesa, sempre com a largura do papel; − e + fixam um tamanho
  ligarZoom() {
    const PASSOS = [50, 60, 75, 90, 100, 115, 130], folhaEl = $('#rel-folha'), papelEl = $('.rs-papel');
    let zoomAtual = PASSOS.includes(this.estado().zoom) ? this.estado().zoom : null;
    const aplicarZoom = () => {
      if (!folhaEl.isConnected) { window.removeEventListener('resize', aplicarZoom); return; }
      const z = zoomAtual ?? Math.max(30, Math.min(125, Math.floor((papelEl.clientWidth - 44) / 920 * 100)));
      folhaEl.style.setProperty('--rs-zoom', z / 100);
      $('#rel-zoom span').textContent = z + '%';
      $('#rel-zoom [data-z="auto"]').classList.toggle('ativo', zoomAtual === null);
    };
    $$('#rel-zoom button').forEach(b => b.onclick = () => {
      const atual = zoomAtual ?? parseInt($('#rel-zoom span').textContent, 10);
      if (b.dataset.z === 'auto') zoomAtual = null;
      else { const prox = b.dataset.z === '+' ? PASSOS.find(p => p > atual) : [...PASSOS].reverse().find(p => p < atual); if (!prox) return; zoomAtual = prox; }
      sessionStorage.setItem('ap_rel', JSON.stringify({ ...this.estado(), zoom: zoomAtual }));
      aplicarZoom();
    });
    window.addEventListener('resize', aplicarZoom);
    aplicarZoom();
  },

  // ---------- partes da folha ----------
  cabecalho(titulo) {
    const E = AP_CONFIG.EMPRESA || {};
    return `<div class="rf-cab">
      <div class="rf-logo"><svg viewBox="0 0 120 80" fill="none" aria-hidden="true"><path d="M30 14 C14 18 4 28 8 38" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M90 66 C106 62 116 52 112 42" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><path d="M52 10 H70 L86 66 H70 L61 30 L50 66 H36 Z" fill="currentColor"/></svg>
        <div><b>ASSISTECH</b><small>OUTSOURCING DE TI</small></div></div>
      <div class="rf-emp">${[E.nome, E.razao, E.endereco, E.cidade, E.telefone].filter(Boolean).map(esc).join('<br>')}</div>
    </div>
    <div class="rf-titulo">${titulo}</div>`;
  },
  blocoCliente(c, total, doc, qtd, extra = '', rotuloQtd = 'impressoras') {
    return `<div class="rf-cliente">
      <div class="rf-cli-esq"><span class="rf-rot">Cliente</span><div><b>${esc(c.nome)}</b><br>${c.cnpj ? `<b>${String(c.cnpj).replace(/\D/g, '').length === 11 ? 'CPF' : 'CNPJ'}:</b> ${esc(fmtCnpj(c.cnpj))}<br>` : ''}${c.endereco ? esc(c.endereco) : ''}</div></div>
      <div class="rf-cli-dir">
        <div><b>Total</b> ${moedaRel(total)}</div>
        ${c.contrato ? `<div><b>Contrato</b> ${esc(c.contrato)}</div>` : ''}
        ${doc.numero ? `<div><b>Nº do documento:</b> ${esc(doc.numero)}</div>` : ''}
        ${qtd !== null ? `<div><b>Quantidade de ${rotuloQtd}:</b> ${qtd}</div>` : ''}${extra}
      </div></div>`;
  },
  rodape(doc, texto) {
    const agora = new Date();
    return `<p class="rf-legal">${texto}</p>
      <div class="rf-gerado"><span>Relatório gerado em: ${fmtData(agora)} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span><span>${esc(AP_CONFIG.EMPRESA?.nome || 'Assistech')}</span></div>
      ${doc.numero ? `<div class="rf-gerado"><span><b>Nº do documento:</b> ${esc(doc.numero)}</span></div>` : ''}`;
  },
  // Bloco de uma impressora com os contadores (modelo "Fatura de Locação" da Assistech)
  blocoImpressora(c, e, x = {}, custos, modoFranquia) {
    const dt = v => v ? fmtDataHora(v) : '—';
    const custo = (pag, preco) => preco === undefined ? '<i>sem preço A3: conta como página normal</i>' : preco === null ? '<i>na franquia</i>' : `${moedaRel(pag * preco)} <i>CPP ${fmtPreco(preco)}</i>`;
    const comA3 = e.a3 || x.a3pb || x.a3cor;
    const linhas = [[comA3 ? 'P&B A4' : 'P&B', x.pbIni, x.pbFim, custos.pbA4 ?? x.pb, custos.ppb]];
    if (x.temCor || e.colorida || x.cor) linhas.push([comA3 ? 'Color. A4' : 'Color.', x.corIni, x.corFim, custos.corA4 ?? x.cor, custos.pcor]);
    if (comA3) {
      linhas.push(['A3 P&B', x.a3pbIni, x.a3pbFim, x.a3pb || 0, custos.pa3pb ?? undefined]);
      if (x.temCor || e.colorida || x.cor) linhas.push(['A3 color.', x.a3corIni, x.a3corFim, x.a3cor || 0, custos.pa3cor ?? undefined]);
    }
    return `<div class="rf-imp">
      <div class="rf-imp-topo"><div class="rf-mod">${esc(e.modelo || nomeEquip(e))}${e.apelido && e.apelido !== e.modelo ? `<small>${esc(e.apelido)}</small>` : ''}</div>
        <div><span class="rf-rot2">Nº de série</span>${esc(e.serie || '—')}</div><div><span class="rf-rot2">Nº do ativo</span>${esc(e.numero_ativo || '—')}</div><div><span class="rf-rot2">Departamento</span>${esc(e.setor || '—')}</div></div>
      <table class="rf-cont"><thead><tr><th></th><th>Inicial</th><th>Final</th><th>Total</th><th>Data inicial</th><th>Data final</th><th class="rf-esq">Custo</th><th class="rf-fixo"><span class="rf-rot2">Custo fixo</span></th></tr></thead>
      <tbody>${linhas.map(([rot, i, f, pag, preco], n) => `<tr><th>${rot}</th><td>${numRel(i)}</td><td>${numRel(f)}</td><td>${fmtNum(pag || 0)}</td><td>${dt(x.ini)}</td><td>${dt(x.fim)}</td><td class="rf-esq">${custo(pag || 0, preco)}</td>
        ${n ? '' : `<td class="rf-fixo" rowspan="${linhas.length}">${moedaRel(custos.fixo)}<span class="rf-rot2">Custo impressões</span>${moedaRel(custos.paginas)}<span class="rf-rot2">Custo total</span>${modoFranquia && (custos.ppb === null || custos.pcor === null) ? moedaRel(custos.total) + '<small>+ franquia</small>' : moedaRel(custos.total)}</td>`}</tr>`).join('')}</tbody></table>
    </div>`;
  },

  // ---------- 1. Locação ----------
  // Inclui as impressoras com valor mensal E os equipamentos de TI da Assistech (locação).
  // ordem: 'tipo' (monitor, desktop, notebook…) ou 'ativo' (pelo nº do ativo).
  locacao(c, eqs, porEq, per, doc, ativos = [], ordem = 'tipo') {
    const ORDEM_TIPO = { monitor: 0, desktop: 1, notebook: 2, all_in_one: 3, tablet: 4, servidor: 5, impressora: 6, outro: 7 };
    const ROTULO = { ...TIPOS_ATIVO, impressora: 'Impressora' };
    const itens = [];
    // agrupa itens iguais (mesmo tipo, modelo e valor) numa linha com a quantidade
    const agrupar = (lista, tipoDe, nomeDe, valorDe, serieDe, ativoDe) => {
      const grupos = [];
      for (const x of lista) {
        const tipo = tipoDe(x), nome = nomeDe(x), valor = valorDe(x);
        const g = grupos.find(g => g.tipo === tipo && g.nome === nome && g.valor === valor);
        if (g) g.itens.push(x); else grupos.push({ tipo, nome, valor, itens: [x] });
      }
      for (const g of grupos) {
        const nums = g.itens.map(ativoDe).filter(Boolean);
        itens.push({ tipo: g.tipo, nome: g.nome, valor: g.valor, qtd: g.itens.length, ativo: nums[0] || '',
          desc: (ROTULO[g.tipo] || 'Equipamento') + ' ' + g.nome + (g.itens.length === 1 && serieDe(g.itens[0]) ? ` Nº ${serieDe(g.itens[0])}` : '') +
            (nums.length ? ` · Ativo${nums.length > 1 ? 's' : ''} ${nums.join(', ')}` : '') });
      }
    };
    // todas as impressoras ativas entram (a nota de locação lista todos os equipamentos); sem valor mensal entram com R$ 0,00
    agrupar(eqs.filter(e => e.ativo !== false),
      () => 'impressora', e => e.modelo || nomeEquip(e), e => Number(e.valor_mensal || 0), e => e.serie, e => e.numero_ativo);
    agrupar(ativos.filter(a => a.vinculo === 'locacao' && a.situacao !== 'devolvido'),
      a => a.tipo, a => nomeAtivo(a), a => Number(a.valor_locacao || 0), a => a.serie, a => a.patrimonio);

    const chaveAtivo = s => { const m = String(s || '').match(/\d+/); return m ? +m[0] : Number.MAX_SAFE_INTEGER; };
    itens.sort((a, b) => ordem === 'ativo'
      ? (chaveAtivo(a.ativo) - chaveAtivo(b.ativo)) || a.desc.localeCompare(b.desc, 'pt-BR')
      : ((ORDEM_TIPO[a.tipo] ?? 9) - (ORDEM_TIPO[b.tipo] ?? 9)) || a.nome.localeCompare(b.nome, 'pt-BR'));
    const bens = itens.reduce((s, i) => s + i.qtd, 0);
    // o valor fixo do contrato entra sempre por último
    if (Number(c.valor_mensal)) itens.push({ desc: 'Valor fixo do contrato', qtd: 1, valor: Number(c.valor_mensal) });

    const total = itens.reduce((s, i) => s + i.qtd * i.valor, 0);
    const html = `${this.cabecalho(`<b>Fatura de Locação de Bens Móveis:</b> ${fmtData(per.de)} a ${fmtData(per.ate)}`)}
      ${this.blocoCliente(c, total, doc, bens, doc.venc ? `<div><b>Vencimento:</b> ${fmtData(new Date(doc.venc + 'T12:00:00'))}</div>` : '', 'itens em locação')}
      <table class="rf-tabela"><thead><tr><th>Item</th><th class="rf-esq">Descrição</th><th>Qtde</th><th>Valor</th><th>SubTotal</th></tr></thead><tbody>
        ${itens.map((i, n) => `<tr><td>${n + 1}</td><td class="rf-esq">${esc(i.desc)}</td><td>${i.qtd}</td><td>${moedaRel(i.valor)}</td><td>${moedaRel(i.qtd * i.valor)}</td></tr>`).join('') ||
          '<tr><td colspan="5" class="rf-vazio">Nenhum item em locação. Informe o valor mensal da impressora (✎ Editar impressora) ou do equipamento de TI (em Meus equipamentos).</td></tr>'}
      </tbody></table>
      <div class="rf-obs"><b>Obs:</b> O período da cobrança refere-se aos dias ${fmtData(per.de)} a ${fmtData(per.ate)}.</div>
      <div class="rf-total-linha">VALOR TOTAL DA LOCAÇÃO: <b>${moedaRel(total)}</b></div>
      <div class="rf-total">Total: <b>${moedaRel(total)}</b></div>
      ${this.rodape(doc, 'Este recibo foi emitido com respaldo na Lei nº 1.008/2006 - Locação de Bens Móveis - Em virtude da não incidência de ISS/QN, conforme Decreto 0043 de 04.03.2009.')}`;
    return { html, total, qtd: bens, rotuloQtd: 'itens em locação', csv: { nome: `locacao-${slug(c.nome)}-${isoDia(per.de)}.csv`,
      linhas: itens.map((i, n) => ({ Item: n + 1, Tipo: ROTULO[i.tipo] || '—', 'Descrição': i.desc, Qtde: i.qtd, Valor: i.valor.toFixed(2), SubTotal: (i.qtd * i.valor).toFixed(2) })) } };
  },

  // ---------- 2. Impressão por impressora (sem franquia) ----------
  impressao(c, eqs, porEq, per, doc) {
    const blocos = eqs.map(e => ({ e, x: porEq[e.id] || {}, k: custosImpressora(c, e, porEq[e.id]) }));
    const totFixo = blocos.reduce((s, b) => s + b.k.fixo, 0), totPag = blocos.reduce((s, b) => s + b.k.paginas, 0), totImp = totFixo + totPag, fixoContrato = Number(c.valor_mensal || 0), total = totImp + fixoContrato;
    const html = `${this.cabecalho(`<b>Fatura de Locação:</b> ${fmtData(per.de)} a ${fmtData(per.ate)}`)}
      ${this.blocoCliente(c, total, doc, eqs.length)}
      ${blocos.map(b => this.blocoImpressora(c, b.e, b.x, b.k, false)).join('') || '<div class="rf-vazio">Nenhuma impressora selecionada.</div>'}
      <div class="rf-total-linha">TOTAL CUSTOS IMPRESSORAS: <b>${moedaRel(totFixo)}</b></div>
      <div class="rf-total-linha">TOTAL CUSTOS DE IMPRESSÕES: <b>${moedaRel(totPag)}</b></div>
      ${fixoContrato ? `<div class="rf-linha"><b>Valor fixo do contrato</b><span>${moedaRel(fixoContrato)}</span></div><div class="rf-total-linha">TOTAL DE CUSTOS FIXOS DO CONTRATO: <b>${moedaRel(fixoContrato)}</b></div>` : ''}
      <div class="rf-total">Total: <b>${moedaRel(total)}</b></div>
      ${this.rodape(doc, TEXTO_ISS)}`;
    return { html, total, qtd: eqs.length, rotuloQtd: 'impressoras', csv: { nome: `impressao-${slug(c.nome)}-${isoDia(per.de)}.csv`, linhas: blocos.map(b => linhaCSVImp(b, per)) } };
  },

  // ---------- 3. Franquia ----------
  franquia(c, eqs, porEq, per, doc) {
    const cons = somarCons(porEq, eqs), fat = calcularFatura(c, cons, eqs);
    const blocos = eqs.map(e => ({ e, x: porEq[e.id] || {}, k: custosImpressora(c, e, porEq[e.id]) }));
    const totFixo = blocos.reduce((s, b) => s + b.k.fixo, 0), totPag = blocos.reduce((s, b) => s + b.k.paginas, 0);
    const temCor = fat.poolCor || c.franquia_cor || Number(c.valor_franquia_cor);
    const linhaFr = (rot, franq, precoFr, precoExc, impressas, exc) => `<tr><th>${rot}</th>
      <td class="rf-esq">até ${fmtNum(franq || 0)} páginas ao custo de ${moedaRel((franq || 0) * Number(precoFr || 0))} + ${fmtPreco(precoExc)} por página excedente</td>
      <td>${fmtNum(impressas)}</td><td>${fmtNum(exc)}</td><td>${moedaRel((franq || 0) * Number(precoFr || 0))}</td><td>${moedaRel(exc * Number(precoExc || 0))}</td>
      <td><b>${moedaRel((franq || 0) * Number(precoFr || 0) + exc * Number(precoExc || 0))}</b></td></tr>`;
    const totFranquia = fat.franquia + fat.excedente;
    const html = `${this.cabecalho(`<b>Fatura de Locação:</b> ${fmtData(per.de)} a ${fmtData(per.ate)}`)}
      ${this.blocoCliente(c, fat.total, doc, eqs.length)}
      ${blocos.map(b => this.blocoImpressora(c, b.e, b.x, b.k, true)).join('') || '<div class="rf-vazio">Nenhuma impressora selecionada.</div>'}
      <div class="rf-total-linha">TOTAL CUSTOS IMPRESSORAS: <b>${moedaRel(totFixo)}</b></div>
      ${totPag ? `<div class="rf-total-linha">TOTAL CUSTOS DE IMPRESSÕES: <b>${moedaRel(totPag)}</b> <small>(páginas com preço próprio)</small></div>` : ''}
      <div class="rf-sub">Franquia do contrato</div>
      <table class="rf-tabela rf-franquia"><thead><tr><th></th><th class="rf-esq">Franquia</th><th>Impressas</th><th>Excedente</th><th>Franquia</th><th>Excedente</th><th>Total</th></tr></thead><tbody>
        ${linhaFr('P&B', c.franquia_pb, c.valor_franquia_pb, c.valor_excedente_pb, fat.poolPb, fat.excPb)}
        ${temCor ? linhaFr('Color.', c.franquia_cor, c.valor_franquia_cor, c.valor_excedente_cor, fat.poolCor, fat.excCor) : ''}
      </tbody></table>
      <div class="rf-total-linha">TOTAL DA FRANQUIA: <b>${moedaRel(totFranquia)}</b></div>
      ${Number(c.valor_mensal) ? `<div class="rf-linha"><b>Valor fixo do contrato</b><span>${moedaRel(c.valor_mensal)}</span></div>` : ''}
      <div class="rf-total">Total: <b>${moedaRel(fat.total)}</b></div>
      ${this.rodape(doc, TEXTO_ISS)}`;
    const linhas = blocos.map(b => linhaCSVImp(b, per));
    linhas.push({ Ativo: '', Impressora: 'FRANQUIA P&B', 'Páginas P&B': fat.poolPb, 'Custo das páginas': (Number(c.franquia_pb || 0) * Number(c.valor_franquia_pb || 0) + fat.excPb * Number(c.valor_excedente_pb || 0)).toFixed(2) });
    if (temCor) linhas.push({ Ativo: '', Impressora: 'FRANQUIA COLORIDA', 'Páginas cor': fat.poolCor, 'Custo das páginas': (Number(c.franquia_cor || 0) * Number(c.valor_franquia_cor || 0) + fat.excCor * Number(c.valor_excedente_cor || 0)).toFixed(2) });
    linhas.push({ Ativo: '', Impressora: 'TOTAL', 'Custo total': fat.total.toFixed(2) });
    return { html, total: fat.total, qtd: eqs.length, rotuloQtd: 'impressoras', csv: { nome: `franquia-${slug(c.nome)}-${isoDia(per.de)}.csv`, linhas } };
  },

  // ---------- 4. Geral: todas as empresas (administrador) ----------
  async geral(clis, periodoDe, rotuloMes, perDatas) {
    const todosEqs = chk(await sb.from('equipamentos').select('id,cliente_id,ativo,valor_mensal,valor_pagina_pb,valor_pagina_cor,a3,valor_pagina_a3_pb,valor_pagina_a3_cor'));
    const linhas = await Promise.all(clis.map(async c => {
      const p = periodoDe(c), eqs = todosEqs.filter(e => e.cliente_id === c.id), cons = await consumo(c.id, p.de, p.ate), fat = calcularFatura(c, cons, eqs);
      return { c, p, n: eqs.filter(e => e.ativo !== false).length, locacao: Number(c.valor_mensal || 0) + fat.fixoImp, pb: cons.pb, cor: cons.cor, impressao: fat.porPagina + fat.excedente + fat.franquia, total: fat.total };
    }));
    const t = linhas.reduce((s, l) => { for (const k of ['n', 'locacao', 'pb', 'cor', 'impressao', 'total']) s[k] += l[k]; return s; }, { n: 0, locacao: 0, pb: 0, cor: 0, impressao: 0, total: 0 });
    const periodo = rotuloMes ? `${rotuloMes} <small>(cada empresa no seu período de faturamento)</small>` : `${fmtData(perDatas.de)} a ${fmtData(perDatas.ate)}`;
    const html = `${this.cabecalho(`<b>Relatório geral de faturamento:</b> ${periodo}`)}
      <div class="rf-resumo">
        <div><span>Empresas</span><b>${linhas.length}</b></div><div><span>Impressoras</span><b>${fmtNum(t.n)}</b></div>
        <div><span>Páginas impressas</span><b>${fmtNum(t.pb + t.cor)}</b><small>${fmtNum(t.pb)} P&B · ${fmtNum(t.cor)} cor</small></div>
        <div><span>Locação</span><b>${moedaRel(t.locacao)}</b></div><div><span>Impressão</span><b>${moedaRel(t.impressao)}</b></div><div class="rf-destaque"><span>Total gerado</span><b>${moedaRel(t.total)}</b></div>
      </div>
      <table class="rf-tabela rf-geral"><thead><tr><th class="rf-esq">Empresa</th><th>Cobrança</th><th>Período</th><th>Impressoras</th><th>Páginas P&B</th><th>Páginas cor</th><th>Locação</th><th>Impressão</th><th>Total</th></tr></thead><tbody>
        ${linhas.map(l => `<tr class="rf-clicavel" data-cli="${l.c.id}" title="Abrir os relatórios desta empresa"><td class="rf-esq"><b>${esc(l.c.nome)}</b></td><td>${l.c.modalidade === 'pagina' ? 'Por página' : 'Franquia'}</td>
          <td>${fmtData(l.p.de)} a ${fmtData(l.p.ate)}</td><td>${l.n}</td><td>${fmtNum(l.pb)}</td><td>${fmtNum(l.cor)}</td><td>${moedaRel(l.locacao)}</td><td>${moedaRel(l.impressao)}</td><td><b>${moedaRel(l.total)}</b></td></tr>`).join('') || '<tr><td colspan="9" class="rf-vazio">Nenhuma empresa ativa.</td></tr>'}
        <tr class="rf-tot"><td class="rf-esq">Total</td><td></td><td></td><td>${fmtNum(t.n)}</td><td>${fmtNum(t.pb)}</td><td>${fmtNum(t.cor)}</td><td>${moedaRel(t.locacao)}</td><td>${moedaRel(t.impressao)}</td><td>${moedaRel(t.total)}</td></tr>
      </tbody></table>
      <p class="rf-legal">Locação = valor mensal das impressoras + valor fixo do contrato. Impressão = franquia + excedente + páginas cobradas por preço próprio.</p>
      ${this.rodape({}, '')}`;
    setTimeout(() => $$('#rel-folha [data-cli]').forEach(tr => tr.onclick = () => {
      const c = clis.find(x => x.id === +tr.dataset.cli); this.mudar({ cli: c.id, tipo: c.modalidade === 'pagina' ? 'impressao' : 'franquia', mes: null });
    }));
    return { html, total: t.total, qtd: linhas.length, rotuloQtd: 'empresas', csv: { nome: `relatorio-geral-${isoDia(perDatas.de)}.csv`, linhas: linhas.map(l => ({ Empresa: l.c.nome, CNPJ: fmtCnpj(l.c.cnpj), 'Cobrança': l.c.modalidade === 'pagina' ? 'Por página' : 'Franquia',
      'Início': fmtData(l.p.de), 'Fim': fmtData(l.p.ate), Impressoras: l.n, 'Páginas P&B': l.pb, 'Páginas cor': l.cor, 'Locação': l.locacao.toFixed(2), 'Impressão': l.impressao.toFixed(2), Total: l.total.toFixed(2) })) } };
  },
};

const TEXTO_ISS = 'A atividade de locação de bens móveis não está sujeita a tributação de ISS, por não ter previsão de incidência na lei complementar nº 116/2003 e, portanto, não está obrigada à emissão de nota fiscal de serviços.';
const slug = t => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40);
const linhaCSVImp = ({ e, x, k }) => ({ Ativo: e.numero_ativo || '', Impressora: e.modelo || nomeEquip(e), 'Série': e.serie || '', Departamento: e.setor || '',
  'P&B inicial': x.pbIni ?? '', 'P&B final': x.pbFim ?? '', 'Páginas P&B': x.pb || 0, 'Cor inicial': x.corIni ?? '', 'Cor final': x.corFim ?? '', 'Páginas cor': x.cor || 0,
  'A3 P&B inicial': x.a3pbIni ?? '', 'A3 P&B final': x.a3pbFim ?? '', 'Páginas A3 P&B': x.a3pb || 0, 'A3 cor inicial': x.a3corIni ?? '', 'A3 cor final': x.a3corFim ?? '', 'Páginas A3 cor': x.a3cor || 0,
  'Data inicial': x.ini ? fmtDataHora(x.ini) : '', 'Data final': x.fim ? fmtDataHora(x.fim) : '',
  'Custo das páginas': k.paginas.toFixed(2), 'Custo fixo': k.fixo.toFixed(2), 'Custo total': k.total.toFixed(2) });
// CNPJ/CPF com pontuação (aceita como foi digitado: só números ou já formatado)
function fmtCnpj(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return String(v || '');
}
