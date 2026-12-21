/* AssisPrint — Análises: painel gerencial com gráficos (faturamento, páginas, parque e status).
   Usa os mesmos dados do sistema (consumo_mensal_eq, calcularFatura, equipamentos, ativos). Depende do Chart.js. */
const Analises = {
  _charts: [],
  _destruir() { this._charts.forEach(c => { try { c.destroy(); } catch { /* ignora */ } }); this._charts = []; },
  _escuro() { return document.documentElement.dataset.tema === 'escuro'; },
  _paleta() {
    const e = this._escuro();
    return {
      roxo: '#4A1FE0', ciano: '#00AEEF', verde: '#1FA971', amarelo: '#E0A400', vermelho: '#E5484D',
      laranja: '#F2810C', cinza: e ? '#7D7BA3' : '#9A98B8', grafite: e ? '#B9B7D6' : '#4A4870',
      texto: e ? '#C9C7E0' : '#3A3960', grade: e ? 'rgba(255,255,255,.07)' : 'rgba(28,27,51,.07)',
      fundo: e ? '#23233F' : '#FFFFFF', traco: e ? 'rgba(255,255,255,.14)' : 'rgba(28,27,51,.12)',
    };
  },
  _alpha(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; },
  _rotuloMes(iso) { const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') + '/' + String(d.getFullYear()).slice(2); },
  _novo(id, cfg) { const el = $('#' + id); if (!el) return; const ch = new Chart(el.getContext('2d'), cfg); this._charts.push(ch); return ch; },
  _base() {
    const p = this._paleta();
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily || 'system-ui';
    Chart.defaults.color = p.texto;
    Chart.defaults.font.size = 12;
    return {
      responsive: true, maintainAspectRatio: false,
      interaction: { intersect: false, mode: 'index' },
      plugins: {
        legend: { position: 'top', align: 'end', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8, padding: 14, color: p.texto } },
        tooltip: { backgroundColor: p.fundo, titleColor: p.grafite, bodyColor: p.texto, borderColor: p.traco, borderWidth: 1, padding: 12, cornerRadius: 10, usePointStyle: true, boxPadding: 5, titleFont: { weight: '600' } },
      },
    };
  },

  async tela() {
    const vazioAviso = m => { vista().innerHTML = `<div class="ap-titulo"><h1>Análises</h1></div><div class="card vazio">${m}</div>`; };
    if (typeof Chart === 'undefined') return vazioAviso('Não foi possível carregar a biblioteca de gráficos. Verifique a conexão e recarregue a página.');

    const st = { meses: 12, cli: '', ...JSON.parse(sessionStorage.getItem('ap_analises') || '{}') };
    const meses = st.meses === 6 ? 6 : 12;
    const p = this._paleta();

    const [clisAll, eqs, ativos] = await Promise.all([
      sb.from('clientes').select(CLI_COLS).eq('ativo', true).order('nome').then(chk),
      sb.from('equipamentos').select('id,cliente_id,apelido,modelo,status,status_texto,ultima_leitura_em,ativo,valor_mensal,valor_pagina_pb,valor_pagina_cor').eq('ativo', true).then(chk),
      sb.from('ativos').select('id,cliente_id,tipo,vinculo,situacao,origem,ultimo_contato').neq('situacao', 'devolvido').then(chk),
    ]);
    if (!clisAll.length) return vazioAviso('Cadastre clientes e equipamentos para ver as análises.');

    const clis = st.cli ? clisAll.filter(c => c.id === +st.cli) : clisAll;
    const cliIds = new Set(clis.map(c => c.id));
    const nomeCli = Object.fromEntries(clisAll.map(c => [c.id, c.nome]));
    const eqsF = eqs.filter(e => cliIds.has(e.cliente_id));
    const ativosF = ativos.filter(a => cliIds.has(a.cliente_id));

    // ----- Série mensal: páginas (P&B/cor) e faturamento estimado por contrato -----
    const serie = await Promise.all(clis.map(async c => ({ c, rows: chk(await sb.rpc('consumo_mensal_eq', { c: c.id, meses })) })));
    const mesesSet = new Set();
    serie.forEach(s => s.rows.forEach(r => mesesSet.add(r.mes)));
    const mesesArr = [...mesesSet].sort();
    const idx = Object.fromEntries(mesesArr.map((m, i) => [m, i]));
    const n = mesesArr.length;
    const pagPb = Array(n).fill(0), pagCor = Array(n).fill(0), fatMensal = Array(n).fill(0), fatFixo = Array(n).fill(0);
    const porCliente = [];
    serie.forEach(({ c, rows }) => {
      const eqsC = eqsF.filter(e => e.cliente_id === c.id);
      const byMes = {};
      rows.forEach(r => { const s = separar(r); (byMes[r.mes] ||= { porEq: {}, pb: 0, cor: 0, total: 0 }); const b = byMes[r.mes]; b.porEq[r.equipamento_id] = { pb: s.pb, cor: s.cor }; b.pb += s.pb; b.cor += s.cor; b.total += s.total; });
      mesesArr.forEach(m => {
        const b = byMes[m] || { porEq: {}, pb: 0, cor: 0, total: 0 }; const i = idx[m];
        const f = calcularFatura(c, b, eqsC);
        pagPb[i] += b.pb; pagCor[i] += b.cor; fatMensal[i] += f.total; fatFixo[i] += f.fixo;
      });
      const ult = byMes[mesesArr[n - 1]] || { porEq: {}, pb: 0, cor: 0, total: 0 };
      porCliente.push({ nome: c.nome, fat: calcularFatura(c, ult, eqsC).total, pag: ult.total });
    });
    const labels = mesesArr.map(m => this._rotuloMes(m));
    const fatMes = fatMensal[n - 1] || 0, pagMes = (pagPb[n - 1] || 0) + (pagCor[n - 1] || 0);
    const fat12 = fatMensal.reduce((a, b) => a + b, 0), pag12 = pagPb.reduce((a, b) => a + b, 0) + pagCor.reduce((a, b) => a + b, 0);

    // ----- Parque: contagem por tipo e por propriedade -----
    const TIPOS = [['impressora', 'Impressora'], ...Object.entries(TIPOS_ATIVO)];
    const prop = a => a.vinculo === 'locacao' ? 'as' : a.vinculo === 'cliente' ? 'cli' : 'conf';
    const torre = TIPOS.map(() => ({ as: 0, cli: 0, conf: 0 }));
    const tIdx = Object.fromEntries(TIPOS.map(([k], i) => [k, i]));
    eqsF.forEach(() => torre[0].as++); // impressoras = frota Assistech
    ativosF.forEach(a => { const i = tIdx[a.tipo] ?? tIdx.outro; torre[i][prop(a)]++; });
    const vis = TIPOS.map(([, nome], i) => ({ nome, i })).filter(({ i }) => torre[i].as + torre[i].cli + torre[i].conf > 0);
    const torreLabels = vis.map(v => v.nome);
    const totalEquip = eqsF.length + ativosF.length;

    // ----- Equipamentos por cliente (impressoras / computadores / monitores / outros) -----
    const ehComp = t => ['desktop', 'notebook', 'all_in_one', 'servidor'].includes(t);
    const porCliEquip = clis.map(c => {
      const imp = eqsF.filter(e => e.cliente_id === c.id).length;
      const at = ativosF.filter(a => a.cliente_id === c.id);
      return { nome: c.nome, imp, comp: at.filter(a => ehComp(a.tipo)).length, mon: at.filter(a => a.tipo === 'monitor').length, out: at.filter(a => a.tipo === 'tablet' || a.tipo === 'outro').length, tot: imp + at.length };
    }).filter(x => x.tot).sort((a, b) => b.tot - a.tot).slice(0, 10);

    // ----- Status das impressoras -----
    const stImp = {};
    eqsF.forEach(e => { const k = statusReal(e); stImp[k] = (stImp[k] || 0) + 1; });
    const corImp = { ok: p.verde, aviso: p.amarelo, erro: p.vermelho, offline: p.cinza, semcom: p.laranja, desconhecido: p.traco };
    const impKeys = Object.keys(stImp);

    // ----- Situação dos computadores -----
    const comps = ativosF.filter(a => a.tipo !== 'monitor');
    let cOnline = 0, cSem = 0, cManual = 0;
    comps.forEach(a => {
      if (a.origem !== 'agente') cManual++;
      else if (a.ultimo_contato && Date.now() - new Date(a.ultimo_contato) <= 3 * 864e5) cOnline++;
      else cSem++;
    });

    // ----- Layout -----
    const selCli = `<select id="an-cli" class="cl-campo">${['<option value="">Todos os clientes</option>', ...clisAll.map(c => `<option value="${c.id}"${st.cli == c.id ? ' selected' : ''}>${esc(c.nome)}</option>`)].join('')}</select>`;
    const kpi = (cls, rot, valor, sub) => `<div class="card kpi ${cls}"><small>${rot}</small><strong>${valor}</strong><div class="kpi-sub"><span class="muted">${sub}</span></div></div>`;
    const card = (tit, sub, id, alto) => `<div class="card card-pad an-card"><div class="an-cab"><h3>${tit}</h3>${sub ? `<span class="muted small">${sub}</span>` : ''}</div><div class="an-graf${alto ? '' : ' an-graf-sm'}"><canvas id="${id}"></canvas></div></div>`;

    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Análises</h1><p class="muted">Leitura gerencial do parque de equipamentos e do faturamento ao longo do tempo.</p></div>
        <div class="ap-acoes"><button class="btn" id="an-csv">Exportar dados</button></div></div>
      <div class="cl-barra an-barra">
        <div class="an-periodo" role="group" aria-label="Período"><button data-meses="6" class="${meses === 6 ? 'ativo' : ''}">6 meses</button><button data-meses="12" class="${meses === 12 ? 'ativo' : ''}">12 meses</button></div>
        ${selCli}
      </div>
      <div class="kpis ap-kpis an-kpis">
        ${kpi('', 'Faturamento do mês', fmtMoeda(fatMes), `${fmtMoeda(fat12)} nos últimos ${meses} meses`)}
        ${kpi('ciano', 'Páginas no mês', fmtNum(pagMes), `${fmtNum(pag12)} no período`)}
        ${kpi('verde', 'Equipamentos', fmtNum(totalEquip), `${eqsF.length} impressoras · ${ativosF.length} de TI`)}
        ${kpi('amarelo', 'Ticket médio / cliente', fmtMoeda(clis.length ? fatMes / clis.length : 0), `${clis.length} cliente${clis.length === 1 ? '' : 's'} no recorte`)}
      </div>
      ${card('Faturamento mensal', `estimado pelos contratos · últimos ${meses} meses`, 'an-fat', true)}
      <div class="grid-2 an-grid">
        ${card('Páginas impressas', 'P&B x coloridas por mês', 'an-pag')}
        ${card('Parque por tipo de equipamento', 'por propriedade', 'an-torre')}
      </div>
      <div class="grid-2 an-grid">
        ${card('Equipamentos por cliente', 'top 10 por quantidade', 'an-porcli')}
        ${card('Faturamento por cliente', 'mês atual · top 10', 'an-fatcli')}
      </div>
      <div class="grid-2 an-grid">
        ${card('Status das impressoras', 'situação atual', 'an-stimp')}
        ${card('Situação dos computadores', 'comunicação com o agente', 'an-stcomp')}
      </div>`;

    $('#an-cli').onchange = ev => { sessionStorage.setItem('ap_analises', JSON.stringify({ ...st, cli: ev.target.value })); App.navegar(true); };
    $$('.an-periodo button').forEach(b => b.onclick = () => { sessionStorage.setItem('ap_analises', JSON.stringify({ ...st, meses: +b.dataset.meses })); App.navegar(true); });
    $('#an-csv').onclick = () => baixarCSV(`analises-${mesesArr[0]}-a-${mesesArr[n - 1]}.csv`, mesesArr.map((m, i) => ({ Mês: m, 'Páginas P&B': pagPb[i], 'Páginas coloridas': pagCor[i], 'Páginas total': pagPb[i] + pagCor[i], 'Faturamento estimado': (fatMensal[i]).toFixed(2).replace('.', ',') })));

    this._destruir();
    const base = this._base();
    const moedaEixo = v => 'R$ ' + Number(v).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
    const numEixo = v => Number(v).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

    // Faturamento mensal (linha com área)
    this._novo('an-fat', {
      type: 'line',
      data: { labels, datasets: [{ label: 'Faturamento', data: fatMensal, borderColor: p.roxo, backgroundColor: this._alpha(p.roxo, this._escuro() ? .18 : .1), borderWidth: 2.5, fill: true, tension: .35, pointRadius: 3, pointHoverRadius: 5, pointBackgroundColor: p.roxo },
        { label: 'Parte fixa (contratos)', data: fatFixo, borderColor: p.cinza, borderWidth: 1.5, borderDash: [5, 4], fill: false, tension: .35, pointRadius: 0, pointHoverRadius: 4 }] },
      options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label}: ${fmtMoeda(c.parsed.y)}` } } },
        scales: { x: { grid: { display: false }, ticks: { color: p.texto } }, y: { beginAtZero: true, grid: { color: p.grade }, ticks: { color: p.texto, callback: moedaEixo } } } },
    });

    // Páginas P&B x cor (linha)
    this._novo('an-pag', {
      type: 'line',
      data: { labels, datasets: [{ label: 'P&B', data: pagPb, borderColor: p.grafite, backgroundColor: this._alpha('#4A4870', .08), borderWidth: 2.2, fill: true, tension: .35, pointRadius: 2.5, pointHoverRadius: 5 },
        { label: 'Coloridas', data: pagCor, borderColor: p.ciano, backgroundColor: this._alpha(p.ciano, .1), borderWidth: 2.2, fill: true, tension: .35, pointRadius: 2.5, pointHoverRadius: 5 }] },
      options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label}: ${fmtNum(c.parsed.y)} pág.` } } },
        scales: { x: { grid: { display: false }, ticks: { color: p.texto } }, y: { beginAtZero: true, grid: { color: p.grade }, ticks: { color: p.texto, callback: numEixo } } } },
    });

    // Parque por tipo (torre empilhada)
    this._novo('an-torre', {
      type: 'bar',
      data: { labels: torreLabels, datasets: [
        { label: 'Da Assistech (locação)', data: vis.map(v => torre[v.i].as), backgroundColor: p.roxo, borderRadius: 4, barPercentage: .7, categoryPercentage: .7 },
        { label: 'Do cliente', data: vis.map(v => torre[v.i].cli), backgroundColor: p.ciano, borderRadius: 4, barPercentage: .7, categoryPercentage: .7 },
        { label: 'A confirmar', data: vis.map(v => torre[v.i].conf), backgroundColor: p.cinza, borderRadius: 4, barPercentage: .7, categoryPercentage: .7 }] },
      options: { ...base, plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label}: ${fmtNum(c.parsed.y)}` } } },
        scales: { x: { stacked: true, grid: { display: false }, ticks: { color: p.texto } }, y: { stacked: true, beginAtZero: true, grid: { color: p.grade }, ticks: { color: p.texto, precision: 0 } } } },
    });

    // Equipamentos por cliente (barra horizontal empilhada)
    this._novo('an-porcli', {
      type: 'bar',
      data: { labels: porCliEquip.map(x => x.nome), datasets: [
        { label: 'Impressoras', data: porCliEquip.map(x => x.imp), backgroundColor: p.roxo, borderRadius: 4 },
        { label: 'Computadores', data: porCliEquip.map(x => x.comp), backgroundColor: p.ciano, borderRadius: 4 },
        { label: 'Monitores', data: porCliEquip.map(x => x.mon), backgroundColor: p.verde, borderRadius: 4 },
        { label: 'Outros', data: porCliEquip.map(x => x.out), backgroundColor: p.cinza, borderRadius: 4 }] },
      options: { ...base, indexAxis: 'y', plugins: { ...base.plugins, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label}: ${fmtNum(c.parsed.x)}` } } },
        scales: { x: { stacked: true, beginAtZero: true, grid: { color: p.grade }, ticks: { color: p.texto, precision: 0 } }, y: { stacked: true, grid: { display: false }, ticks: { color: p.texto } } } },
    });

    // Faturamento por cliente (barra horizontal)
    const fc = [...porCliente].filter(x => x.fat).sort((a, b) => b.fat - a.fat).slice(0, 10);
    this._novo('an-fatcli', {
      type: 'bar',
      data: { labels: fc.map(x => x.nome), datasets: [{ label: 'Faturamento do mês', data: fc.map(x => x.fat), backgroundColor: this._alpha(p.roxo, .85), borderRadius: 5, barPercentage: .78 }] },
      options: { ...base, indexAxis: 'y', plugins: { ...base.plugins, legend: { display: false }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => fmtMoeda(c.parsed.x) } } },
        scales: { x: { beginAtZero: true, grid: { color: p.grade }, ticks: { color: p.texto, callback: moedaEixo } }, y: { grid: { display: false }, ticks: { color: p.texto } } } },
    });

    // Status das impressoras (rosca)
    this._novo('an-stimp', {
      type: 'doughnut',
      data: { labels: impKeys.map(k => STATUS_TXT[k] || k), datasets: [{ data: impKeys.map(k => stImp[k]), backgroundColor: impKeys.map(k => corImp[k] || p.cinza), borderColor: p.fundo, borderWidth: 2, hoverOffset: 6 }] },
      options: { ...base, cutout: '62%', plugins: { ...base.plugins, legend: { ...base.plugins.legend, position: 'right', align: 'center' }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.label}: ${fmtNum(c.parsed)}` } } } },
    });

    // Situação dos computadores (rosca)
    this._novo('an-stcomp', {
      type: 'doughnut',
      data: { labels: ['Comunicando', 'Sem comunicação', 'Cadastro manual'], datasets: [{ data: [cOnline, cSem, cManual], backgroundColor: [p.verde, p.vermelho, p.cinza], borderColor: p.fundo, borderWidth: 2, hoverOffset: 6 }] },
      options: { ...base, cutout: '62%', plugins: { ...base.plugins, legend: { ...base.plugins.legend, position: 'right', align: 'center' }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.label}: ${fmtNum(c.parsed)}` } } } },
    });
  },
};
