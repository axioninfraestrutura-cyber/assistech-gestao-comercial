/* AssisPrint — Gráficos (Chart.js) usados pelo Painel do admin (visão geral) e do cliente (só os dados dele).
   Kit de gráficos: paleta, destruição e receitas de linha, barras e rosca. Não é uma tela própria. */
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
  _compacto(v) { return Number(v).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }); },
  _disp() { return typeof Chart !== 'undefined'; },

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

  _novo(id, cfg) { if (!cfg) return; const el = $('#' + id); if (!el) return; const ch = new Chart(el.getContext('2d'), cfg); this._charts.push(ch); return ch; },

  // Linha (várias séries). fmt: 'moeda' | 'num'. Cada série: {label, data, cor, area?, tracejado?}
  cfgLinha(labels, series, fmt = 'num') {
    const p = this._paleta(), base = this._base();
    const fmtV = fmt === 'moeda' ? (v => fmtMoeda(v)) : (v => fmtNum(v) + ' pág.');
    const fmtEixo = fmt === 'moeda' ? (v => 'R$ ' + this._compacto(v)) : (v => this._compacto(v));
    return {
      type: 'line',
      data: { labels, datasets: series.map(s => { const cor = p[s.cor] || s.cor; return { label: s.label, data: s.data, borderColor: cor, backgroundColor: this._alpha(cor, this._escuro() ? .18 : .1), borderWidth: s.tracejado ? 1.5 : 2.4, borderDash: s.tracejado ? [5, 4] : [], fill: !!s.area, tension: .35, pointRadius: s.tracejado ? 0 : 2.6, pointHoverRadius: 5, pointBackgroundColor: cor }; }) },
      options: { ...base, plugins: { ...base.plugins, legend: { ...base.plugins.legend, display: series.length > 1 }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label}: ${fmtV(c.parsed.y)}` } } },
        scales: { x: { grid: { display: false }, ticks: { color: p.texto } }, y: { beginAtZero: true, grid: { color: p.grade }, ticks: { color: p.texto, callback: fmtEixo } } } },
    };
  },

  // Barras empilhadas. opts: {horizontal, fmt, stacked}. Cada dataset: {label, data, cor}
  cfgBarras(labels, datasets, opts = {}) {
    const { horizontal = false, fmt = 'num', stacked = true } = opts;
    const p = this._paleta(), base = this._base();
    const fmtV = fmt === 'moeda' ? (v => fmtMoeda(v)) : (v => fmtNum(v));
    const fmtEixo = fmt === 'moeda' ? (v => 'R$ ' + this._compacto(v)) : (v => this._compacto(v));
    const ds = datasets.map(d => ({ label: d.label, data: d.data, backgroundColor: p[d.cor] || d.cor, borderRadius: 4, barPercentage: .78, categoryPercentage: stacked ? .8 : .9 }));
    const eixoVal = { beginAtZero: true, stacked, grid: { color: p.grade }, ticks: { color: p.texto, callback: fmt === 'moeda' ? fmtEixo : undefined, precision: 0 } };
    const eixoCat = { stacked, grid: { display: false }, ticks: { color: p.texto } };
    return {
      type: 'bar', data: { labels, datasets: ds },
      options: { ...base, indexAxis: horizontal ? 'y' : 'x',
        plugins: { ...base.plugins, legend: { ...base.plugins.legend, display: datasets.length > 1 }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.dataset.label}: ${fmtV(horizontal ? c.parsed.x : c.parsed.y)}` } } },
        scales: horizontal ? { x: eixoVal, y: eixoCat } : { x: eixoCat, y: eixoVal } },
    };
  },

  // Rosca. cores: array de chaves da paleta ou hex, na ordem dos dados.
  cfgRosca(labels, data, cores) {
    const p = this._paleta(), base = this._base();
    return {
      type: 'doughnut',
      data: { labels, datasets: [{ data, backgroundColor: cores.map(c => p[c] || c), borderColor: p.fundo, borderWidth: 2, hoverOffset: 6 }] },
      options: { ...base, cutout: '62%', plugins: { ...base.plugins, legend: { ...base.plugins.legend, position: 'right', align: 'center' }, tooltip: { ...base.plugins.tooltip, callbacks: { label: c => `${c.label}: ${fmtNum(c.parsed)}` } } } },
    };
  },
};
