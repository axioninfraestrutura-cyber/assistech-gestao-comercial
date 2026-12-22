// AssisPrint — Meus equipamentos (parque de TI do cliente): computadores, notebooks, monitores e outros, em locação,
// divididos por setor. A maioria chega pelo agente instalado em cada computador; a equipe também cadastra à mão.
const Parque = (() => {
  const TIPOS = TIPOS_ATIVO;
  const SITU = { em_uso: 'Em uso', reserva: 'Reserva', manutencao: 'Em manutenção', devolvido: 'Devolvido' };
  // de quem é: da Assistech (locação), do próprio cliente ou ainda a confirmar (o agente encontrou e ninguém classificou)
  const ehLocacao = a => a.vinculo === 'locacao';
  const tagProp = a => a.vinculo === 'locacao' ? '<span class="pq-tag pq-tag-as">Assistech · locação</span>'
    : a.vinculo === 'cliente' ? '<span class="pq-tag pq-tag-cli">Próprio do cliente</span>' : '<span class="pq-tag pq-tag-at">Propriedade a confirmar</span>';
  const numAtivo = a => a.patrimonio ? 'Ativo ' + a.patrimonio : '';
  // locação vence só no que é da Assistech; garantia vale para todos
  const vence = a => { const d = [ehLocacao(a) ? diasAte(a.locacao_fim) : null, diasAte(a.garantia_fim)].filter(x => x !== null); return d.length ? Math.min(...d) : null; };
  const ICONE = {
    desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    notebook: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2.5 18.5h19"/>',
    all_in_one: '<rect x="3" y="3.5" width="18" height="13" rx="2"/><path d="M3 13h18M9 20.5h6M12 16.5v4"/>',
    monitor: '<rect x="2.5" y="4" width="19" height="12.5" rx="1.5"/><path d="M9 20.5h6M12 16.5v4"/>',
    servidor: '<rect x="4" y="3.5" width="16" height="7" rx="1.5"/><rect x="4" y="13.5" width="16" height="7" rx="1.5"/><path d="M8 7h.01M8 17h.01"/>',
    tablet: '<rect x="5" y="2.5" width="14" height="19" rx="2"/><path d="M11 18.5h2"/>',
    outro: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12h6"/>',
  };
  const ico = (t, cls = '') => `<svg class="pq-ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONE[t] || ICONE.outro}</svg>`;
  const ehPc = a => a.tipo !== 'monitor' && a.tipo !== 'outro' && a.tipo !== 'tablet';
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const semSetor = 'Sem setor definido', setorDe = a => (a.setor || '').trim() || semSetor;
  const nomeSetor = s => s !== s.toUpperCase() && s !== s.toLowerCase() ? s : s.toLowerCase().replace(/[\p{L}\d]+/gu, (w, i) =>
    ['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no'].includes(w) && i > 0 ? w : w.length === 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));
  const usuarioCurto = u => (u || '').split('\\').pop();
  const gb = v => v == null ? '—' : (Number(v) >= 1000 ? (Number(v) / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' TB' : Math.round(Number(v)).toLocaleString('pt-BR') + ' GB');
  const ramTxt = v => v == null ? '' : Math.round(Number(v)) + ' GB';
  const cpuCurto = c => (c || '').replace(/\(R\)|\(TM\)|CPU|Processor|\d+(th|rd|nd|st) Gen/gi, '').replace(/\s*@.*$/, '').replace(/Intel\s+Core\s+/i, 'Core ').replace(/AMD\s+Ryzen/i, 'Ryzen').replace(/\s+/g, ' ').trim();
  const duracao = seg => { seg = Math.max(0, Math.round(seg || 0)); const d = Math.floor(seg / 86400), h = Math.floor(seg % 86400 / 3600), m = Math.floor(seg % 3600 / 60);
    return d ? `${d} dia${d > 1 ? 's' : ''} ${h} h` : h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`; };
  const horas = min => { min = Math.round(min || 0); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ' ' + String(min % 60).padStart(2, '0') : ''}`; };
  const diasAte = d => d ? Math.ceil((new Date(d + 'T23:59:59') - Date.now()) / 864e5) : null;

  // situação agora, pelo agente: em uso / bloqueado / ligado sem uso / desligado
  function agora(a) {
    if (a.origem !== 'agente' || !a.ultimo_contato) return { k: 'manual', t: 'Cadastro manual', d: 'sem agente' };
    if (a.tipo === 'monitor') {
      const pai = a._pai;
      if (!a.pai_id) return { k: 'off', t: 'Desconectado', d: 'não está ligado a nenhum computador' };
      return pai ? { ...agora(pai), d: '' } : { k: 'on', t: 'Conectado', d: '' };
    }
    const min = (Date.now() - new Date(a.ultimo_contato)) / 6e4;
    if (min > 35) return { k: 'off', t: 'Desligado', d: 'visto ' + relativo(a.ultimo_contato) };
    if (!a.usuario_logado) return { k: 'livre', t: 'Ligado', d: 'ninguém conectado' };
    if (a.sessao_estado === 'bloqueado') return { k: 'livre', t: 'Tela bloqueada', d: usuarioCurto(a.usuario_logado) };
    if (a.sessao_estado === 'desconectado') return { k: 'livre', t: 'Ligado', d: 'sessão desconectada' };
    if ((a.ocioso_seg ?? 0) < 600) return { k: 'uso', t: 'Em uso agora', d: usuarioCurto(a.usuario_logado) };
    return { k: 'livre', t: 'Ligado, sem uso', d: 'há ' + duracao(a.ocioso_seg) };
  }
  const selo = a => { const s = agora(a); return `<span class="pq-st pq-st-${s.k}"><i></i>${esc(s.t)}</span>`; };
  const config = a => a.tipo === 'monitor'
    ? [a.specs?.polegadas ? String(a.specs.polegadas).replace('.', ',') + '"' : '', a.specs?.resolucao, a.specs?.conexao].filter(Boolean).join(' · ')
    : [cpuCurto(a.cpu), ramTxt(a.ram_gb) && ramTxt(a.ram_gb) + ' RAM', a.disco_gb && gb(a.disco_gb)].filter(Boolean).join(' · ');

  async function carregar(clienteId) {
    let q = sb.from('ativos').select('id,cliente_id,filial_id,tipo,origem,pai_id,marca,modelo,serie,patrimonio,hostname,setor,responsavel,situacao,vinculo,valor_locacao,locacao_inicio,locacao_fim,garantia_fim,so,cpu,ram_gb,disco_gb,ip_local,ip_publico,mac,usuario_logado,sessao_estado,ocioso_seg,ultima_atividade,ligado_desde,ultimo_contato,specs->polegadas,specs->resolucao,specs->conexao,navegador->ultimo_uso,localizacao->cidade').neq('situacao', 'devolvido').order('id');
    if (clienteId) q = q.eq('cliente_id', clienteId);
    const lista = chk(await q).map(a => ({ ...a, specs: { polegadas: a.polegadas, resolucao: a.resolucao, conexao: a.conexao }, nav_uso: a.ultimo_uso }));
    const porId = Object.fromEntries(lista.map(a => [a.id, a]));
    lista.forEach(a => { if (a.pai_id) a._pai = porId[a.pai_id]; if (a.tipo !== 'monitor') a._monitores = lista.filter(m => m.pai_id === a.id); });
    return lista;
  }

  // ---------------------------------------------------------------- lista
  async function tela({ clienteId = null, alvo = vista(), titulo = true } = {}) {
    const equipe = ehEquipe(), todos = equipe && !clienteId;
    const [ativos, clientes] = await Promise.all([carregar(clienteId), todos ? sb.from('clientes').select('id,nome').order('nome').then(chk) : null]);
    const nomeCli = Object.fromEntries((clientes || []).map(c => [c.id, c.nome]));
    const hub = titulo !== false && !window.AP_APP && (todos || !equipe);
    alvo.innerHTML = `
      ${hub ? abasEquip('parque') : ''}
      ${titulo ? `<div class="ap-titulo"><div><h1>${hub ? 'Computadores e TI' : todos ? 'Parque de TI' : equipe ? 'Equipamentos de TI' : 'Meus equipamentos'}</h1>
        <p class="muted">${todos ? 'Computadores, notebooks e monitores de todos os clientes' : 'Computadores, notebooks, monitores e outros equipamentos, por setor'}</p></div>
        <div class="ap-acoes"><button class="btn" id="pq-csv">⇩ Exportar planilha</button>${equipe ? '<button class="btn btn-primario" id="pq-novo">+ Cadastrar equipamento</button>' : ''}</div></div>`
      : `<div class="ap-acoes pq-acoes-aba"><button class="btn btn-sm" id="pq-csv">⇩ Exportar planilha</button>${equipe ? '<button class="btn btn-sm btn-primario" id="pq-novo">+ Cadastrar equipamento</button>' : ''}</div>`}
      ${ativos.length ? `<div class="card cl-barra pq-barra">
        ${campoBusca({ id: 'pq-busca', placeholder: 'Buscar por nº do ativo, nome, usuário, marca, modelo, série ou IP' })}
        ${todos ? '<label class="cl-campo"><span>Cliente</span><select id="pq-cli"></select></label>' : ''}
        <label class="cl-campo"><span>Setor</span><select id="pq-setor"></select></label>
        <label class="cl-campo"><span>Tipo</span><select id="pq-tipo"></select></label>
        <label class="cl-campo"><span>Marca</span><select id="pq-marca"></select></label>
        <label class="cl-campo"><span>Ordenar por</span><select id="pq-ordem">${opcoes([{ v: 'setor', t: 'Setor' }, { v: 'nome', t: 'Nome' }, { v: 'uso', t: 'Último uso' }, { v: 'patrimonio', t: 'Nº do ativo' }, { v: 'serie', t: 'Número de série' }], 'setor')}</select></label>
        <div class="cl-campo"><span>Exibir</span><div class="cl-vis" role="group" aria-label="Forma de exibir">
          <button type="button" data-vis="lista"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>Lista</button>
          <button type="button" data-vis="cartoes"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>Cartões</button></div></div>
        <div class="cl-chips" id="pq-chips"></div>
      </div>` : ''}
      <div id="pq-lista">${ativos.length ? '' : `<div class="card vazio pq-vazio">${ico('notebook', 'grande')}<b>Nenhum equipamento ainda.</b>
        <span>${equipe ? 'Instale o agente nos computadores do cliente (aba Agente coletor) ou cadastre à mão.' : 'Assim que a Assistech instalar o agente nos computadores, eles aparecem aqui sozinhos.'}</span></div>`}</div>`;
    if (equipe && $('#pq-novo', alvo)) $('#pq-novo', alvo).onclick = () => editar(null, clienteId);
    if ($('#pq-csv', alvo)) $('#pq-csv', alvo).onclick = () => exportar(ativos, nomeCli);
    if (!ativos.length) return;

    const chaveSt = 'ap_pq_' + (clienteId || 'todos');
    const st = { busca: '', cli: '', setor: '', tipo: '', marca: '', filtro: '', ordem: 'setor', vis: 'lista', fechados: [], ...JSON.parse(sessionStorage.getItem(chaveSt) || '{}') };
    const guardar = () => sessionStorage.setItem(chaveSt, JSON.stringify(st));
    const FILTROS = [['', 'Todos'], ['uso', 'Em uso agora'], ['ligado', 'Ligados'], ['off', 'Desligados'], ['manual', 'Sem agente'],
      ['locacao', 'Da Assistech'], ['cliente', 'Do cliente'], ['confirmar', 'A confirmar'], ['vencendo', 'Vencendo']];
    const passa = (a, f = st.filtro) => { const s = agora(a).k;
      return !f || (f === 'uso' ? s === 'uso' : f === 'ligado' ? ['uso', 'livre', 'on'].includes(s) : f === 'off' ? s === 'off' : f === 'manual' ? a.origem === 'manual'
        : f === 'locacao' ? a.vinculo === 'locacao' : f === 'cliente' ? a.vinculo === 'cliente' : f === 'confirmar' ? !a.vinculo
        : f === 'vencendo' ? (d => d !== null && d <= 30)(vence(a))
        : f === 'pcs' ? ehPc(a) : f === 'monitor' ? a.tipo === 'monitor' : f === 'semcom' ? a.origem === 'agente' && a.tipo !== 'monitor' && Date.now() - new Date(a.ultimo_contato) > 3 * 864e5 : true); };
    const setores = [...new Set(ativos.map(setorDe))].sort((a, b) => (a === semSetor) - (b === semSetor) || a.localeCompare(b, 'pt-BR'));
    const marcas = [...new Set(ativos.map(a => a.marca).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const tipos = Object.keys(TIPOS).filter(t => ativos.some(a => a.tipo === t));
    const conta = f => ativos.filter(f).length;
    $('#pq-setor').innerHTML = opcoes([{ v: '', t: `Todos os setores (${setores.length})` }, ...setores.map(s => ({ v: s, t: `${nomeSetor(s)} (${conta(a => setorDe(a) === s)})` }))], st.setor);
    $('#pq-tipo').innerHTML = opcoes([{ v: '', t: 'Todos os tipos' }, ...tipos.map(t => ({ v: t, t: `${TIPOS[t]} (${conta(a => a.tipo === t)})` }))], st.tipo);
    $('#pq-marca').innerHTML = opcoes([{ v: '', t: 'Todas as marcas' }, ...marcas.map(m => ({ v: m, t: `${m} (${conta(a => a.marca === m)})` }))], st.marca);
    if (todos) $('#pq-cli').innerHTML = opcoes([{ v: '', t: 'Todos os clientes' }, ...clientes.filter(c => ativos.some(a => a.cliente_id === c.id)).map(c => ({ v: String(c.id), t: c.nome }))], st.cli);
    $('#pq-busca').value = st.busca; $('#pq-ordem').value = st.ordem;

    const sub = a => [a.hostname && a.hostname !== nomeAtivo(a) ? a.hostname : '', todos ? nomeCli[a.cliente_id] : ''].filter(Boolean).map(esc).join(' · ');
    const celAtivo = a => a.patrimonio ? `<span class="pq-num">${esc(a.patrimonio)}</span>` : '<span class="muted">—</span>';
    const propCurta = a => a.vinculo === 'locacao' ? '' : a.vinculo === 'cliente' ? '<div class="pq-prop pq-prop-cli">do cliente</div>' : '<div class="pq-prop pq-prop-at">a confirmar</div>';
    const usuarioCel = a => a.tipo === 'monitor' ? (a._pai ? `<span class="muted">em</span> ${esc(a._pai.hostname || nomeAtivo(a._pai))}` : '<span class="muted">—</span>')
      : a.usuario_logado ? `${esc(usuarioCurto(a.usuario_logado))}${a.responsavel && norm(a.responsavel) !== norm(usuarioCurto(a.usuario_logado)) ? `<div class="small muted">resp. ${esc(a.responsavel)}</div>` : ''}`
      : a.responsavel ? esc(a.responsavel) : '<span class="muted">—</span>';
    const linha = a => { const s = agora(a);
      return `<tr data-at="${a.id}"><td>${celAtivo(a)}</td><td><div class="pq-nome">${ico(a.tipo)}<div><b>${esc(nomeAtivo(a))}</b><div class="small muted">${sub(a) || esc(TIPOS[a.tipo])}</div></div></div></td>
        <td>${esc(TIPOS[a.tipo])}${propCurta(a)}</td>
        <td class="pq-mono">${esc(a.serie || '—')}</td>
        <td>${usuarioCel(a)}</td>
        <td>${selo(a)}${s.d ? `<div class="cl-sit-txt">${esc(s.d)}</div>` : ''}</td>
        <td class="pq-cfg">${esc(config(a) || '—')}${a._monitores?.length ? `<div class="small muted">+ ${a._monitores.length} monitor${a._monitores.length > 1 ? 'es' : ''}</div>` : ''}</td></tr>`; };
    const cartao = a => { const s = agora(a);
      return `<a class="card pq-cartao pq-c-${s.k}" href="#/ativo?id=${a.id}">
        <div class="pq-c-topo">${ico(a.tipo, 'medio')}<div class="pq-c-tit"><strong>${esc(nomeAtivo(a))}</strong><span>${sub(a) || esc(TIPOS[a.tipo])}</span></div></div>
        <div class="pq-c-st">${selo(a)}<span class="muted small">${esc(s.d)}</span>${ehLocacao(a) ? '' : tagProp(a)}</div>
        <dl class="pq-c-dados"><dt>Nº do ativo</dt><dd>${a.patrimonio ? `<b>${esc(a.patrimonio)}</b>` : '—'}</dd><dt>Série</dt><dd class="pq-mono">${esc(a.serie || '—')}</dd>
          <dt>${a.tipo === 'monitor' ? 'Ligado em' : 'Usuário'}</dt><dd>${a.tipo === 'monitor' ? esc(a._pai?.hostname || '—') : esc(usuarioCurto(a.usuario_logado) || a.responsavel || '—')}</dd>
          <dt>${a.tipo === 'monitor' ? 'Tela' : 'Configuração'}</dt><dd>${esc(config(a) || '—')}</dd></dl></a>`; };

    const desenhar = () => {
      const termo = norm(st.busca.trim());
      const base = ativos.filter(a => (!st.cli || String(a.cliente_id) === st.cli) && (!st.setor || setorDe(a) === st.setor) && (!st.tipo || a.tipo === st.tipo) && (!st.marca || a.marca === st.marca)
        && (!termo || norm([nomeAtivo(a), a.hostname, a.serie, a.patrimonio && 'ativo ' + a.patrimonio, a.patrimonio && 'patrimonio ' + a.patrimonio, a.usuario_logado, a.responsavel, a.ip_local, a.mac, a.setor, a.cpu, a.so, TIPOS[a.tipo], nomeCli[a.cliente_id]].join(' ')).includes(termo)));
      const chips = FILTROS.filter(([v]) => !['pcs', 'monitor', 'semcom'].includes(v));
      if (['pcs', 'monitor', 'semcom'].includes(st.filtro)) chips.push([st.filtro, { pcs: 'Computadores', monitor: 'Monitores', semcom: 'Sem comunicação' }[st.filtro]]);
      $('#pq-chips').innerHTML = chips.map(([v, t]) => { const n = base.filter(a => passa(a, v)).length;
        return `<button type="button" data-f="${v}" class="${st.filtro === v ? 'ativo' : ''} pqf-${v || 'todos'}"${v && !n && st.filtro !== v ? ' disabled' : ''}>${v ? '<i class="cl-dot"></i>' : ''}${t}<span>${n}</span></button>`; }).join('');
      $$('.pq-barra .cl-vis button').forEach(b => b.classList.toggle('ativo', b.dataset.vis === st.vis));
      const ultimoUso = a => new Date(a.ultima_atividade || a.ultimo_contato || 0).getTime();
      const lista = base.filter(a => passa(a)).sort((a, b) => st.ordem === 'uso' ? ultimoUso(b) - ultimoUso(a)
        : st.ordem === 'patrimonio' ? String(a.patrimonio || '~').localeCompare(String(b.patrimonio || '~'), 'pt-BR', { numeric: true })
        : st.ordem === 'serie' ? String(a.serie || '~').localeCompare(String(b.serie || '~'))
        : (ehPc(b) - ehPc(a)) || nomeAtivo(a).localeCompare(nomeAtivo(b), 'pt-BR', { numeric: true }) || String(a.hostname).localeCompare(String(b.hostname)));
      const el = $('#pq-lista');
      if (!lista.length) { el.innerHTML = '<div class="card vazio">Nenhum equipamento com esses filtros. <button class="btn-link" id="pq-limpar">Limpar filtros</button></div>';
        $('#pq-limpar').onclick = () => { Object.assign(st, { busca: '', cli: '', setor: '', tipo: '', marca: '', filtro: '' }); ['#pq-busca', '#pq-setor', '#pq-tipo', '#pq-marca', '#pq-cli'].forEach(s => $(s) && ($(s).value = '')); guardar(); desenhar(); }; return; }
      const agrupar = st.ordem === 'setor' && setores.length > 1 && !st.setor;
      const grupos = agrupar ? setores.map(s => [s, lista.filter(a => setorDe(a) === s)]).filter(([, l]) => l.length) : [[null, lista]];
      const resumo = l => { const p = l.filter(ehPc).length, m = l.filter(a => a.tipo === 'monitor').length, u = l.filter(a => agora(a).k === 'uso').length, o = l.length - p - m;
        return `${p ? `<span class="cl-r">${p} computador${p > 1 ? 'es' : ''}</span>` : ''}${m ? `<span class="cl-r">${m} monitor${m > 1 ? 'es' : ''}</span>` : ''}${o ? `<span class="cl-r">${o} outro${o > 1 ? 's' : ''}</span>` : ''}${u ? `<span class="cl-r pq-r-uso">${u} em uso agora</span>` : ''}`; };
      const corpo = l => st.vis === 'lista'
        ? `<div class="card cl-tabela-card"><table class="tabela pq-tabela"><thead><tr><th title="Número do ativo (etiqueta)">Ativo</th><th>Equipamento</th><th>Tipo</th><th>Nº de série</th><th>Usuário</th><th>Situação</th><th>Configuração</th></tr></thead><tbody>${l.map(linha).join('')}</tbody></table></div>`
        : `<div class="pq-grade">${l.map(cartao).join('')}</div>`;
      el.innerHTML = grupos.map(([s, l]) => s === null ? corpo(l) : `
        <details class="cl-grupo" data-setor="${esc(s)}"${st.fechados.includes(s) ? '' : ' open'}>
          <summary><svg class="cl-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg><span class="cl-grupo-nome">${esc(nomeSetor(s))}</span><span class="cl-grupo-resumo">${resumo(l)}</span></summary>${corpo(l)}</details>`).join('');
      if (!agrupar) el.insertAdjacentHTML('afterbegin', `<div class="cl-resumo-unico">${st.setor ? '<b>' + esc(nomeSetor(st.setor)) + '</b>' : ''}${resumo(lista)}</div>`);
      $$('.cl-grupo', el).forEach(d => d.ontoggle = () => { const s = d.dataset.setor; st.fechados = st.fechados.filter(x => x !== s); if (!d.open) st.fechados.push(s); guardar(); });
      $$('tr[data-at]', el).forEach(tr => tr.onclick = () => { location.hash = '#/ativo?id=' + tr.dataset.at; });
    };
    let quadro = 0;
    $('#pq-busca').oninput = ev => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = ev.target.value; guardar(); desenhar(); }); };
    [['#pq-setor', 'setor'], ['#pq-tipo', 'tipo'], ['#pq-marca', 'marca'], ['#pq-ordem', 'ordem'], ['#pq-cli', 'cli']].forEach(([s, k]) => { if ($(s)) $(s).onchange = ev => { st[k] = ev.target.value; guardar(); desenhar(); }; });
    $('#pq-chips').onclick = ev => { const b = ev.target.closest('[data-f]'); if (!b) return; st.filtro = b.dataset.f; guardar(); desenhar(); };
    $$('.pq-barra .cl-vis button').forEach(b => b.onclick = () => { st.vis = b.dataset.vis; guardar(); desenhar(); });
    desenhar();
  }

  function exportar(ativos, nomeCli) {
    const cab = ['Cliente', 'Setor', 'Tipo', 'Marca', 'Modelo', 'Nº de série', 'Nº do ativo', 'Nome do computador', 'Usuário', 'Responsável', 'Situação', 'Propriedade', 'Processador', 'Memória (GB)', 'Disco (GB)', 'Sistema', 'IP', 'MAC', 'Ligado em', 'Último contato', 'Fim da locação', 'Fim da garantia'];
    const linhas = ativos.map(a => [nomeCli[a.cliente_id] || '', a.setor, TIPOS[a.tipo], a.marca, a.modelo, a.serie, a.patrimonio, a.hostname, usuarioCurto(a.usuario_logado), a.responsavel, SITU[a.situacao], propriedadeTxt(a),
      a.cpu, a.ram_gb, a.disco_gb, a.so, a.ip_local, a.mac, a._pai?.hostname || '', a.ultimo_contato ? fmtDataHora(a.ultimo_contato) : '', ehLocacao(a) && a.locacao_fim ? fmtData(a.locacao_fim) : '', a.garantia_fim ? fmtData(a.garantia_fim) : '']);
    const csv = [cab, ...linhas].map(l => l.map(v => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\r\n');
    salvarArquivo(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `equipamentos-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  // ---------------------------------------------------------------- detalhe
  async function detalhe(id, aba) {
    const a = chk(await sb.from('ativos').select('*').eq('id', id).maybeSingle());
    if (!a) { vista().innerHTML = '<div class="vazio">Equipamento não encontrado.</div>'; return; }
    const desde = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const [filhos, pai, usos, hist, cli, chs] = await Promise.all([
      a.tipo !== 'monitor' ? sb.from('ativos').select('id,marca,modelo,serie,specs,ultimo_contato,setor').eq('pai_id', id).then(chk) : [],
      a.pai_id ? sb.from('ativos').select('id,marca,modelo,hostname,usuario_logado,sessao_estado,ocioso_seg,ultimo_contato,origem,tipo,setor').eq('id', a.pai_id).maybeSingle().then(chk) : null,
      ehPc(a) && a.origem === 'agente' ? sb.from('ativo_uso').select('*').eq('ativo_id', id).gte('dia', desde).order('dia').then(chk) : [],
      sb.from('ativo_historico').select('*').eq('ativo_id', id).order('em', { ascending: false }).limit(60).then(chk),
      ehEquipe() ? sb.from('clientes').select('id,nome').eq('id', a.cliente_id).maybeSingle().then(chk) : null,
      sb.from('chamados').select('id,tipo,status,descricao,created_at,atendente_nome').eq('ativo_id', id).order('created_at', { ascending: false }).limit(30).then(chk),
    ]);
    a._pai = pai;
    const s = agora(a), sp = a.specs || {}, e = a.estado || {};
    const abas = ehPc(a) && a.origem === 'agente'
      ? [['resumo', 'Resumo'], ['hardware', 'Hardware'], ['seguranca', 'Sistema e segurança'], ['programas', `Programas (${(sp.programas || []).length})`], ['uso', 'Uso e histórico']]
      : [['resumo', 'Resumo'], ['uso', 'Histórico']];
    if (!abas.some(([k]) => k === aba)) aba = 'resumo';
    const voltar = window.AP_APP ? '#/equipamentos' : ehEquipe() ? (cli ? `#/cliente?id=${cli.id}&aba=equipamentos` : '#/parque') : '#/parque';
    vista().innerHTML = `
      <a class="voltar" href="${voltar}">← ${ehEquipe() ? esc(cli?.nome || 'Parque de TI') : 'Meus equipamentos'}</a>
      <div class="ap-titulo pq-cab"><div class="pq-cab-id">${ico(a.tipo, 'grande')}<div><h1>${esc(nomeAtivo(a))}</h1>
        <p class="muted">${a.patrimonio ? `<span class="pq-num pq-num-cab">Ativo ${esc(a.patrimonio)}</span> ` : ''}${[TIPOS[a.tipo], a.hostname, nomeSetor(setorDe(a))].filter(Boolean).map(esc).join(' · ')}</p>
        <div class="pq-cab-st">${selo(a)}<span class="muted small">${esc(s.d)}</span>${tagProp(a)}${a.situacao !== 'em_uso' ? `<span class="pq-tag pq-tag-at">${esc(SITU[a.situacao])}</span>` : ''}${chs.some(c => c.status !== 'Concluído') ? `<span class="pq-tag pq-tag-ch">Chamado aberto</span>` : ''}</div></div></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="pq-chamado">Abrir chamado</button>${ehEquipe() ? '<button class="btn" id="pq-editar">✎ Editar</button>' : ''}<button class="btn" id="pq-atualizar" title="Recarregar os dados">↻ Atualizar</button></div></div>
      ${ehEquipe() && !a.vinculo ? `<div class="card pq-confirmar"><div><b>De quem é este ${esc((TIPOS[a.tipo] || 'equipamento').toLowerCase())}?</b>
        <span>O agente encontrou e ainda ninguém confirmou. Diga se é da Assistech (locação, com valor mensal) ou do próprio cliente, e de qual filial é.</span></div>
        <div class="pq-confirmar-bts"><button class="btn btn-primario" id="pq-confirmar">Confirmar</button></div></div>` : ''}
      ${ehPc(a) && a.origem === 'agente' ? kpisPc(a, usos) : ''}
      <div class="ap-abas">${abas.map(([k, t]) => `<a href="#/ativo?id=${id}&aba=${k}" class="${aba === k ? 'ativo' : ''}">${t}</a>`).join('')}</div>
      <div id="pq-aba"></div>`;
    const el = $('#pq-aba');
    if (aba === 'resumo') el.innerHTML = abaResumo(a, filhos, pai);
    else if (aba === 'hardware') el.innerHTML = abaHardware(a);
    else if (aba === 'seguranca') el.innerHTML = abaSeguranca(a);
    else if (aba === 'programas') abaProgramas(el, sp.programas || []);
    else el.innerHTML = abaUso(a, usos, hist);
    if (aba === 'resumo') el.insertAdjacentHTML('beforeend', cartaoChamados(chs));
    if ($('#pq-editar')) $('#pq-editar').onclick = () => editar(a, a.cliente_id);
    if ($('#pq-confirmar')) $('#pq-confirmar').onclick = () => editar(a, a.cliente_id, true);
    $('#pq-chamado').onclick = () => window.AP_APP ? (location.hash = '#/novo?at=' + a.id) : Chamados.abrir({ cliente_id: a.cliente_id, tipo: 'Manutenção', ativo_id: a.id }, []);
    $$('[data-prop]').forEach(b => b.onclick = async () => {
      try { chk(await sb.from('ativos').update({ vinculo: b.dataset.prop }).eq('id', a.id)); toast(b.dataset.prop === 'locacao' ? 'Marcado como da Assistech (locação)' : 'Marcado como do cliente'); App.navegar(true); } catch (er) { erro(er); }
    });
    $('#pq-atualizar').onclick = () => App.navegar(true);
    if (aba === 'resumo') mapa(a);
  }

  function kpisPc(a, usos) {
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus' }).format(new Date());
    const h = usos.find(u => u.dia === hoje) || { uso_min: 0, ligado_min: 0 };
    const dias = usos.filter(u => u.ligado_min > 0), media = dias.length ? dias.reduce((t, u) => t + u.uso_min, 0) / dias.length : 0;
    const ult = a.ultima_atividade || (a.sessao_estado === 'ativo' && a.ultimo_contato ? new Date(new Date(a.ultimo_contato) - (a.ocioso_seg || 0) * 1000).toISOString() : null);
    const ligado = agora(a).k !== 'off' && a.ligado_desde;
    return `<div class="kpis ap-kpis pq-kpis-det">
      <div class="card kpi ${agora(a).k === 'uso' ? 'verde' : ''}"><small>Última interação</small><strong>${ult ? relativo(ult) : '—'}</strong><span>${ult ? fmtDataHora(ult) + (a.usuario_logado ? ' · ' + esc(usuarioCurto(a.usuario_logado)) : '') : 'sem registro de uso'}</span></div>
      <div class="card kpi ciano"><small>Uso hoje</small><strong>${horas(h.uso_min)}</strong><span>ligado ${horas(h.ligado_min)} · média ${horas(media)}/dia</span></div>
      <div class="card kpi"><small>${ligado ? 'Ligado há' : 'Último contato'}</small><strong>${ligado ? duracao((Date.now() - new Date(a.ligado_desde)) / 1000) : a.ultimo_contato ? relativo(a.ultimo_contato) : '—'}</strong><span>${ligado ? 'desde ' + fmtDataHora(a.ligado_desde) : a.ultimo_contato ? fmtDataHora(a.ultimo_contato) : ''}</span></div>
      <div class="card kpi"><small>Navegador</small><strong>${a.navegador?.ultimo_uso ? relativo(a.navegador.ultimo_uso) : '—'}</strong><span>${a.navegador?.ultimo_navegador ? esc(a.navegador.ultimo_navegador) + ' · último uso' : 'sem registro'}</span></div>
    </div>`;
  }

  // chamados de manutenção deste equipamento
  const cartaoChamados = chs => `<div class="card card-pad pq-chs"><div class="pq-chs-cab"><h3>Chamados deste equipamento</h3><span class="muted small">${chs.length ? chs.length + ' no total' : ''}</span></div>
    ${chs.length ? chs.slice(0, 8).map(c => `<a class="pq-ch" href="#/chamado?id=${c.id}"><b>${numCh(c.id)}</b><span class="pq-ch-txt">${esc(c.tipo)} · ${esc((c.descricao || '').slice(0, 90))}</span>
      <span class="pq-ch-st pq-ch-${c.status === 'Concluído' ? 'ok' : c.status === 'Aberto' ? 'ab' : 'at'}">${esc(c.status)}</span><span class="muted small">${relativo(c.created_at)}</span></a>`).join('')
      : '<div class="muted small">Nenhum chamado ainda. Se este equipamento der problema, use <b>Abrir chamado</b> no alto da página.</div>'}</div>`;
  const dl = pares =>`<dl class="ap-dados pq-dl">${pares.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const barra = (pct, rotulo, extra = '') => pct == null ? '' : `<div class="pq-barra-uso"><div class="pq-bu-topo"><span>${rotulo}</span><b>${Math.round(pct)}%</b></div><div class="pq-bu-trilho"><i class="${pct >= 90 ? 'alto' : pct >= 75 ? 'medio' : ''}" style="width:${Math.min(100, Math.max(2, pct))}%"></i></div>${extra ? `<div class="small muted">${extra}</div>` : ''}</div>`;
  const okSelo = (v, sim = 'Ligado', nao = 'Desligado') => v == null ? '<span class="muted">—</span>' : v ? `<span class="pq-ok">✓ ${sim}</span>` : `<span class="pq-ruim">✕ ${nao}</span>`;

  function abaResumo(a, filhos, pai) {
    const sp = a.specs || {}, e = a.estado || {}, u = e.uso || {}, rede = e.rede || {}, l = a.localizacao || {};
    const venc = (d, rot) => { if (!d) return null; const n = diasAte(d); return `${fmtData(d)}${n < 0 ? ` <span class="pq-ruim">(${rot} vencida)</span>` : n <= 30 ? ` <span class="pq-aviso">(vence em ${n} dia${n === 1 ? '' : 's'})</span>` : ''}`; };
    const ident = dl([['Nº do ativo', a.patrimonio ? `<b>${esc(a.patrimonio)}</b>` : '<span class="muted">sem etiqueta</span>'], ['Tipo', esc(TIPOS[a.tipo])], ['Marca', esc(a.marca || '—')], ['Modelo', esc(a.modelo || '—')],
      ['Nº de série', `<span class="pq-mono">${esc(a.serie || '—')}</span>`],
      ['Setor', esc(nomeSetor(setorDe(a)))], ['Responsável', esc(a.responsavel || '—')], ['Situação', esc(SITU[a.situacao])],
      ['Propriedade', a.vinculo ? esc(propriedadeTxt(a)) : '<span class="pq-aviso">A confirmar</span>'],
      ...(ehLocacao(a) && ehEquipe() && a.valor_locacao ? [['Valor mensal', fmtPreco(a.valor_locacao)]] : []),
      ...(ehLocacao(a) ? [['Início da locação', a.locacao_inicio ? fmtData(a.locacao_inicio) : null], ['Fim da locação', venc(a.locacao_fim, 'locação')]] : []),
      ['Garantia até', venc(a.garantia_fim, 'garantia')],
      ['Origem dos dados', a.origem === 'agente' ? `Agente${a.agente_versao ? ' ' + esc(a.agente_versao) : ''} · inventário ${a.inventario_em ? relativo(a.inventario_em) : '—'}` : 'Cadastro manual'],
      ['Observações', a.observacoes ? esc(a.observacoes).replace(/\n/g, '<br>') : null]]);
    if (!ehPc(a)) {
      const mon = a.tipo === 'monitor' ? dl([['Tamanho', sp.polegadas ? String(sp.polegadas).replace('.', ',') + ' polegadas' : '—'], ['Resolução nativa', esc(sp.resolucao || '—')], ['Conexão', esc(sp.conexao || '—')],
        ['Fabricado em', sp.ano ? (sp.semana ? `semana ${sp.semana} de ` : '') + sp.ano : '—'], ['Código', esc([sp.codigo_fabricante, sp.codigo_produto].filter(Boolean).join(' ') || '—')],
        ['Ligado ao computador', pai ? `<a class="link" href="#/ativo?id=${pai.id}">${esc(pai.hostname || nomeAtivo(pai))}</a>${pai.usuario_logado ? ' · ' + esc(usuarioCurto(pai.usuario_logado)) : ''}` : 'Nenhum no momento'],
        ['Visto pela última vez', a.ultimo_contato ? fmtDataHora(a.ultimo_contato) : '—']]) : '';
      return `<div class="grid-2"><div class="card card-pad"><h3>Identificação e locação</h3>${ident}</div>${mon ? `<div class="card card-pad"><h3>Monitor</h3>${mon}</div>` : ''}</div>`;
    }
    const navs = a.navegador?.lista || [];
    const abertos = e.programas_abertos || [];
    return `<div class="grid-2">
      <div class="card card-pad"><h3>Atividade</h3>
        ${dl([['Usuário', a.usuario_logado ? `<b>${esc(usuarioCurto(a.usuario_logado))}</b> <span class="muted small">${esc(a.usuario_logado)}</span>` : 'Ninguém conectado'],
          ['Sessão', { ativo: 'Ativa', bloqueado: 'Tela bloqueada', desconectado: 'Desconectada' }[a.sessao_estado] || '—'],
          ['Sem mexer há', a.ocioso_seg != null && a.usuario_logado ? duracao(a.ocioso_seg) : null],
          ['Entrou no Windows', e.logon ? fmtDataHora(e.logon) : null], ['Ligado desde', a.ligado_desde ? fmtDataHora(a.ligado_desde) : null],
          ['Último contato do agente', a.ultimo_contato ? `${fmtDataHora(a.ultimo_contato)} <span class="muted small">(${relativo(a.ultimo_contato)})</span>` : '—']])}
        ${navs.length ? `<h4 class="ap-sub">Navegadores</h4><div class="pq-navs">${navs.map(n => `<div class="pq-nav"><b>${esc(n.nome)}</b><span class="muted small">${esc(n.versao ? 'versão ' + n.versao : '')}</span>
          <span class="pq-nav-uso">${n.aberto ? '<span class="pq-ok">● aberto agora</span>' : n.ultimo_uso ? 'usado ' + relativo(n.ultimo_uso) : 'sem uso registrado'}</span></div>`).join('')}</div>` : ''}
        ${abertos.length ? `<h4 class="ap-sub">Programas abertos ${e.em ? `<span class="muted small" style="font-weight:500">às ${fmtHora(e.em)}</span>` : ''}</h4><div class="pq-chips-prog">${abertos.map(p => `<span>${esc(p.nome)}</span>`).join('')}</div>` : ''}
      </div>
      <div class="card card-pad"><h3>Localização</h3>
        <div id="pq-mapa" class="pq-mapa">${l.lat == null ? '<div class="vazio">Localização ainda não informada.</div>' : ''}</div>
        ${dl([['Onde', l.lat == null ? null : `${esc([l.cidade, l.uf].filter(Boolean).join('/') || 'Coordenadas')} · <a class="link" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${l.lat},${l.lon}">abrir no mapa ↗</a>`],
          ['Precisão', l.lat == null ? null : l.fonte === 'windows' ? `cerca de ${fmtNum(l.precisao_m || 0)} m <span class="muted small">(serviço de localização do Windows)</span>` : 'aproximada, pela internet <span class="muted small">(cidade)</span>'],
          ['Atualizada', l.em ? relativo(l.em) : null], ['Rede', rede.wifi ? `Wi-Fi <b>${esc(rede.wifi)}</b>${rede.wifi_sinal ? ` · sinal ${esc(rede.wifi_sinal)}` : ''}` : rede.conexao ? esc(rede.conexao) : null],
          ['IP na rede', esc(a.ip_local || '—')], ['IP da internet', esc(a.ip_publico || '—')], ['Provedor', esc(l.provedor || '')], ['MAC', `<span class="pq-mono">${esc(a.mac || '—')}</span>`]])}
      </div>
      <div class="card card-pad"><h3>Identificação e locação</h3>${ident}</div>
      <div class="card card-pad"><h3>Desempenho agora ${e.em ? `<span class="muted small" style="font-weight:500">${relativo(e.em)}</span>` : ''}</h3>
        ${barra(u.cpu_pct, 'Processador')}${barra(u.ram_pct, 'Memória', a.ram_gb ? `de ${ramTxt(a.ram_gb)}` : '')}
        ${barra(u.disco_pct, 'Disco do sistema', u.disco_livre_gb != null ? `${gb(u.disco_livre_gb)} livres de ${gb(u.disco_total_gb)}` : '')}
        ${u.bateria_pct != null ? barra(u.bateria_pct, 'Bateria', u.na_tomada ? 'na tomada' : 'na bateria') : ''}
        ${!u.cpu_pct && u.cpu_pct !== 0 ? '<div class="vazio">Sem dados ainda.</div>' : ''}
        <h4 class="ap-sub">Configuração</h4>${dl([['Processador', esc(cpuCurto(a.cpu) || '—')], ['Memória', ramTxt(a.ram_gb) || '—'], ['Armazenamento', a.disco_gb ? gb(a.disco_gb) : '—'], ['Sistema', esc(a.so || '—')]])}
        <h4 class="ap-sub">Monitores ligados</h4>${filhos.length ? filhos.map(m => `<a class="pq-mon" href="#/ativo?id=${m.id}">${ico('monitor')}<div><b>${esc(nomeAtivo(m))}</b><div class="small muted">${esc([m.specs?.polegadas ? String(m.specs.polegadas).replace('.', ',') + '"' : '', m.specs?.resolucao, m.specs?.conexao, m.serie && 'série ' + m.serie].filter(Boolean).join(' · '))}</div></div></a>`).join('') : '<div class="muted small">Nenhum monitor externo encontrado.</div>'}
      </div></div>`;
  }

  // mapa do OpenStreetMap (sem chave): um quadro com o ponto marcado
  function mapa(a) {
    const l = a.localizacao, el = $('#pq-mapa');
    if (!el || !l || l.lat == null) return;
    const d = l.fonte === 'windows' ? Math.max(0.003, Math.min(0.03, (l.precisao_m || 300) / 50000)) : 0.06;
    const bbox = [l.lon - d * 1.6, l.lat - d, l.lon + d * 1.6, l.lat + d].map(n => n.toFixed(5)).join(',');
    el.innerHTML = `<iframe title="Localização do equipamento" loading="lazy" referrerpolicy="no-referrer" src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${l.lat},${l.lon}"></iframe>`;
  }

  function abaHardware(a) {
    const sp = a.specs || {}, mem = sp.memoria || {};
    if (!sp.processador) return '<div class="card vazio">O inventário completo ainda não chegou. O agente envia a cada 6 horas.</div>';
    const tabela = (cab, linhas) => linhas.length ? `<table class="tabela-compacta pq-tab"><thead><tr>${cab.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${linhas.map(l => `<tr>${l.map(c => `<td>${c ?? '—'}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<div class="muted small">—</div>';
    const saude = v => v === 'Boa' ? `<span class="pq-ok">✓ Boa</span>` : v ? `<span class="pq-aviso">${esc(v)}</span>` : '—';
    return `<div class="grid-2">
      <div class="card card-pad"><h3>Processador</h3>${(sp.processador || []).map(p => dl([['Modelo', esc(p.nome)], ['Núcleos / threads', `${p.nucleos ?? '—'} / ${p.threads ?? '—'}`], ['Velocidade', p.mhz ? (p.mhz / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' GHz' : '—'], ['Soquete', esc(p.soquete || '')]])).join('')}
        <h4 class="ap-sub">Placa-mãe e BIOS</h4>${dl([['Placa-mãe', esc([sp.placa_mae?.fabricante, sp.placa_mae?.modelo].filter(Boolean).join(' ') || '—')], ['Série da placa', esc(sp.placa_mae?.serie || '')],
          ['BIOS', esc([sp.bios?.fabricante, sp.bios?.versao].filter(Boolean).join(' ') || '—')], ['Data da BIOS', sp.bios?.data ? fmtData(sp.bios.data) : null], ['Modo', sp.bios?.uefi ? 'UEFI' : 'Legado']])}</div>
      <div class="card card-pad"><h3>Memória</h3>${dl([['Total', ramTxt(mem.total_gb) || '—'], ['Pentes', `${(mem.pentes || []).length}${mem.slots ? ` de ${mem.slots} encaixes` : ''}`], ['Encaixes livres', mem.slots_livres ?? null]])}
        ${tabela(['Encaixe', 'Tamanho', 'Tipo', 'Velocidade', 'Fabricante'], (mem.pentes || []).map(p => [esc(p.slot), p.gb ? Math.round(p.gb) + ' GB' : '—', esc(p.tipo || '—'), p.mhz ? p.mhz + ' MHz' : '—', esc(p.fabricante || '—')]))}</div>
      <div class="card card-pad"><h3>Armazenamento</h3>
        ${tabela(['Disco', 'Tipo', 'Tamanho', 'Saúde'], (sp.discos || []).map(d => [`${esc(d.modelo || '—')}${d.serie ? `<div class="small muted pq-mono">${esc(d.serie)}</div>` : ''}`, esc([d.tipo, d.interface].filter(Boolean).join(' · ') || '—'), gb(d.gb), saude(d.saude)]))}
        <h4 class="ap-sub">Partições</h4>${(sp.volumes || []).map(v => barra(v.gb ? 100 * (1 - v.livre_gb / v.gb) : null, `${esc(v.letra)} ${esc(v.nome || '')}`, `${gb(v.livre_gb)} livres de ${gb(v.gb)} · ${esc(v.sistema_arquivos || '')}`)).join('') || '—'}</div>
      <div class="card card-pad"><h3>Vídeo e bateria</h3>${tabela(['Placa de vídeo', 'Resolução', 'Driver'], (sp.video || []).map(v => [esc(v.nome), esc(v.resolucao || '—'), esc(v.driver || '—')]))}
        ${sp.bateria ? `<h4 class="ap-sub">Bateria</h4>${sp.bateria.saude_pct != null ? barra(sp.bateria.saude_pct, 'Saúde da bateria', 'capacidade atual comparada à de fábrica') : ''}${dl([['Ciclos de carga', sp.bateria.ciclos ?? null], ['Capacidade atual', sp.bateria.capacidade_atual_mwh ? fmtNum(sp.bateria.capacidade_atual_mwh) + ' mWh' : null], ['Capacidade de fábrica', sp.bateria.capacidade_projetada_mwh ? fmtNum(sp.bateria.capacidade_projetada_mwh) + ' mWh' : null]])}` : ''}</div>
      <div class="card card-pad"><h3>Rede</h3>${tabela(['Placa', 'MAC', 'Situação'], (sp.placas_rede || []).map(p => [esc(p.nome), `<span class="pq-mono">${esc(p.mac || '—')}</span>`, p.conectada ? `<span class="pq-ok">Conectada</span>${p.velocidade_mbps ? ` · ${fmtNum(p.velocidade_mbps)} Mbps` : ''}` : '<span class="muted">Desconectada</span>']))}</div>
      <div class="card card-pad"><h3>Impressoras instaladas</h3>${tabela(['Impressora', 'Porta', ''], (sp.impressoras || []).map(p => [esc(p.nome), `<span class="small">${esc(p.porta || '')}</span>`, p.padrao ? '<span class="pq-tag">Padrão</span>' : '']))}
        <h4 class="ap-sub">Usuários deste computador</h4>${tabela(['Usuário', 'Último uso do perfil'], (sp.usuarios_locais || []).map(u => [esc(u.nome), u.ultimo_uso ? fmtDataHora(u.ultimo_uso) : '—']))}</div>
    </div>`;
  }

  function abaSeguranca(a) {
    const sp = a.specs || {}, so = sp.sistema || {}, se = sp.seguranca || {};
    if (!sp.sistema) return '<div class="card vazio">O inventário completo ainda não chegou. O agente envia a cada 6 horas.</div>';
    const av = se.antivirus || [];
    const atual = se.ultima_atualizacao ? Math.floor((Date.now() - new Date(se.ultima_atualizacao)) / 864e5) : null;
    return `<div class="grid-2">
      <div class="card card-pad"><h3>Windows</h3>${dl([['Sistema', esc(so.nome || a.so || '—')], ['Versão', esc([so.versao, so.build && 'build ' + so.build].filter(Boolean).join(' · ') || '—')], ['Arquitetura', esc(so.arquitetura || '—')],
        ['Ativação', se.windows_ativado == null ? '—' : se.windows_ativado ? '<span class="pq-ok">✓ Ativado</span>' : '<span class="pq-ruim">✕ Não ativado</span>'], ['Licença', esc(se.licenca || '')],
        ['Instalado em', so.instalado_em ? fmtData(so.instalado_em) : null], ['Domínio / grupo', esc(so.dominio || '—') + (so.em_dominio ? ' <span class="pq-tag">domínio</span>' : '')], ['Idioma', esc(so.idioma || '')], ['Fuso horário', esc(so.fuso || '')]])}</div>
      <div class="card card-pad"><h3>Atualizações</h3>${dl([['Última atualização', se.ultima_atualizacao ? `${fmtData(se.ultima_atualizacao)} ${atual > 45 ? `<span class="pq-ruim">(há ${atual} dias)</span>` : `<span class="muted small">(há ${atual} dias)</span>`}` : '—'], ['Pacote', esc(se.ultima_atualizacao_kb || '')],
        ['Reinício pendente', se.reinicio_pendente == null ? '—' : se.reinicio_pendente ? '<span class="pq-aviso">Sim, precisa reiniciar</span>' : 'Não']])}</div>
      <div class="card card-pad"><h3>Proteção</h3>${dl([
        ['Antivírus', av.length ? av.map(x => `${esc(x.nome)} ${x.ligado ? '<span class="pq-ok">✓ ligado</span>' : '<span class="pq-ruim">✕ desligado</span>'}${x.ligado && !x.atualizado ? ' <span class="pq-aviso">desatualizado</span>' : ''}`).join('<br>') : '<span class="pq-aviso">Nenhum encontrado</span>'],
        ['Proteção em tempo real', se.defender ? okSelo(se.defender.tempo_real) : null], ['Vacinas do Defender', se.defender?.assinatura ? relativo(se.defender.assinatura) : null], ['Última verificação', se.defender?.ultima_verificacao ? fmtDataHora(se.defender.ultima_verificacao) : null],
        ['Firewall', (se.firewall || []).length ? se.firewall.map(f => `${esc({ Domain: 'Domínio', Private: 'Privada', Public: 'Pública' }[f.perfil] || f.perfil)}: ${okSelo(f.ligado)}`).join(' · ') : '—']])}</div>
      <div class="card card-pad"><h3>Disco e inicialização</h3>${dl([['BitLocker (criptografia)', se.bitlocker === 'Ligado' ? '<span class="pq-ok">✓ Ligado</span>' : esc(se.bitlocker || '—')], ['TPM', se.tpm ? `${okSelo(se.tpm.ligado, 'Ativo', 'Inativo')} ${se.tpm.versao ? 'versão ' + esc(se.tpm.versao) : ''}` : '—'],
        ['Inicialização segura', okSelo(se.secure_boot)]])}</div>
    </div>`;
  }

  function abaProgramas(el, progs) {
    el.innerHTML = `<div class="card cl-barra pq-barra-prog">${campoBusca({ id: 'pq-pbusca', placeholder: `Buscar entre ${progs.length} programas` })}</div>
      <div class="card cl-tabela-card"><table class="tabela pq-progs"><thead><tr><th>Programa</th><th>Versão</th><th>Editora</th><th>Instalado em</th></tr></thead><tbody id="pq-ptab"></tbody></table></div>`;
    const desenhar = t => { t = norm(t); const l = progs.filter(p => !t || norm([p.nome, p.editora].join(' ')).includes(t));
      $('#pq-ptab').innerHTML = l.length ? l.map(p => `<tr><td><b>${esc(p.nome)}</b></td><td class="pq-mono small">${esc(p.versao || '—')}</td><td>${esc(p.editora || '—')}</td><td>${p.instalado ? fmtData(p.instalado) : '—'}</td></tr>`).join('') : '<tr><td colspan="4" class="vazio">Nenhum programa encontrado.</td></tr>'; };
    $('#pq-pbusca').oninput = ev => desenhar(ev.target.value);
    desenhar('');
  }

  function abaUso(a, usos, hist) {
    let graf = '';
    if (ehPc(a) && a.origem === 'agente') {
      const dias = []; for (let i = 29; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5); dias.push(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus' }).format(d)); }
      const porDia = Object.fromEntries(usos.map(u => [u.dia, u]));
      const max = Math.max(60, ...usos.map(u => u.ligado_min));
      const usados = usos.filter(u => u.ligado_min > 0);
      const tot = usados.reduce((t, u) => t + u.uso_min, 0), totL = usados.reduce((t, u) => t + u.ligado_min, 0);
      graf = `<div class="card card-pad"><h3>Uso nos últimos 30 dias <span class="muted small" style="font-weight:500">verde = em uso · cinza = ligado sem uso</span></h3>
        <div class="pq-graf">${dias.map(d => { const u = porDia[d] || { ligado_min: 0, uso_min: 0 }; const dt = new Date(d + 'T12:00:00');
          return `<div class="pq-g-col${[0, 6].includes(dt.getDay()) ? ' fds' : ''}" title="${dt.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' })}: em uso ${horas(u.uso_min)}, ligado ${horas(u.ligado_min)}">
            <div class="pq-g-barra"><i class="lig" style="height:${u.ligado_min / max * 100}%"></i><i class="uso" style="height:${u.uso_min / max * 100}%"></i></div><span>${dt.getDate()}</span></div>`; }).join('')}</div>
        <div class="pq-g-tot"><div><small>Dias usados</small><b>${usados.length}</b></div><div><small>Em uso no total</small><b>${horas(tot)}</b></div><div><small>Média por dia usado</small><b>${horas(usados.length ? tot / usados.length : 0)}</b></div><div><small>Ligado no total</small><b>${horas(totL)}</b></div>
          <div><small>Primeiro sinal hoje</small><b>${(() => { const h = porDia[dias[29]]; return h?.primeiro ? fmtHora(h.primeiro) : '—'; })()}</b></div></div></div>`;
    }
    const ICO_H = { usuario: '👤', rede: '🌐', hardware: '🔧', sistema: '🪟', conexao: '🔌', agente: '📡', edicao: '✎' };
    return `${graf}<div class="card card-pad"><h3>Histórico</h3>${hist.length ? `<div class="pq-hist">${hist.map(h => `<div class="pq-h"><span class="pq-h-ico">${ICO_H[h.tipo] || '•'}</span><div><div>${esc(h.texto)}</div><div class="small muted">${fmtDataHora(h.em)} · ${relativo(h.em)}</div></div></div>`).join('')}</div>` : '<div class="vazio">Nada registrado ainda.</div>'}</div>`;
  }

  // ---------------------------------------------------------------- cadastro manual / edição (equipe)
  // confirmando = veio do aviso "De quem é": obriga a escolher Assistech ou cliente
  async function editar(a, clienteId, confirmando = false) {
    const novo = !a; a = a || { tipo: 'desktop', situacao: 'em_uso', vinculo: null, cliente_id: clienteId };
    const clientes = !a.cliente_id ? chk(await sb.from('clientes').select('id,nome').eq('ativo', true).order('nome')) : null;
    const setores = [...new Set(chk(await sb.from('ativos').select('setor').eq('cliente_id', a.cliente_id || (clientes?.[0]?.id ?? 0))).map(x => x.setor).filter(Boolean))].sort();
    const doAgente = a.origem === 'agente';
    const ro = doAgente ? ' readonly title="Preenchido pelo agente"' : '';
    abrirModal(novo ? 'Cadastrar equipamento' : confirmando ? `Confirmar ${(TIPOS[a.tipo] || 'equipamento').toLowerCase()} · ${esc(nomeAtivo(a))}` : 'Editar equipamento', `<div class="grid-form">
        ${clientes ? `<label class="campo full">Cliente<select id="pe-cli">${opcoes(clientes.map(c => ({ v: c.id, t: c.nome })))}</select></label>` : ''}
        <label class="campo">Tipo<select id="pe-tipo"${doAgente && a.tipo !== 'monitor' ? '' : ''}>${opcoes(Object.entries(TIPOS).map(([v, t]) => ({ v, t })), a.tipo)}</select></label>
        <label class="campo">Situação<select id="pe-situ">${opcoes(Object.entries(SITU).map(([v, t]) => ({ v, t })), a.situacao)}</select></label>
        <label class="campo">Marca<input id="pe-marca" value="${esc(a.marca || '')}"${ro} placeholder="Dell, HP, Lenovo…"></label>
        <label class="campo">Modelo<input id="pe-modelo" value="${esc(a.modelo || '')}"${ro}></label>
        <label class="campo">Nº de série<input id="pe-serie" value="${esc(a.serie || '')}"${ro}></label>
        <label class="campo">Nº do ativo<input id="pe-pat" value="${esc(a.patrimonio || '')}" placeholder="Nº da etiqueta. Ex.: 000123"></label>
        <label class="campo">Setor<input id="pe-setor" list="pe-setores" value="${esc(a.setor || '')}" placeholder="Ex.: Financeiro"><datalist id="pe-setores">${setores.map(s => `<option value="${esc(s)}">`).join('')}</datalist></label>
        ${campoFilial('pe-fil')}
        <label class="campo">Responsável<input id="pe-resp" value="${esc(a.responsavel || '')}" placeholder="Quem usa o equipamento"></label>
        ${doAgente ? '' : `<label class="campo">Nome do computador<input id="pe-host" value="${esc(a.hostname || '')}"></label>
        <label class="campo">Processador<input id="pe-cpu" value="${esc(a.cpu || '')}" placeholder="Ex.: Core i5-1235U"></label>
        <label class="campo">Memória (GB)<input id="pe-ram" inputmode="decimal" value="${a.ram_gb ?? ''}"></label>
        <label class="campo">Armazenamento (GB)<input id="pe-disco" inputmode="decimal" value="${a.disco_gb ?? ''}"></label>
        <label class="campo">Sistema<input id="pe-so" value="${esc(a.so || '')}" placeholder="Ex.: Windows 11 Pro"></label>`}
        <label class="campo">De quem é<select id="pe-vinc">${opcoes([{ v: '', t: 'A confirmar' }, { v: 'locacao', t: 'Da Assistech (locação)' }, { v: 'cliente', t: 'Próprio do cliente (sem locação)' }], a.vinculo || '')}</select></label>
        <label class="campo pe-loc">Valor mensal da locação<input id="pe-valor" data-fmt="moeda" inputmode="numeric" value="${a.valor_locacao != null ? String(a.valor_locacao).replace('.', ',') : ''}" placeholder="R$"></label>
        <label class="campo pe-loc">Início da locação<input type="date" id="pe-ini" value="${a.locacao_inicio || ''}"></label>
        <label class="campo pe-loc">Fim da locação<input type="date" id="pe-fim" value="${a.locacao_fim || ''}"></label>
        <label class="campo">Garantia até<input type="date" id="pe-gar" value="${a.garantia_fim || ''}"></label>
        <label class="campo full">Observações<textarea id="pe-obs" rows="2">${esc(a.observacoes || '')}</textarea></label>
      </div>${doAgente ? '<p class="small muted" style="margin:10px 0 0">Marca, modelo, série e configuração vêm do agente instalado no computador e se atualizam sozinhos.</p>' : '<p class="small muted" style="margin:10px 0 0">Se depois o agente for instalado neste computador, ele reconhece pelo número de série e completa os dados sozinho.</p>'}`, {
      salvar: novo ? 'Cadastrar' : confirmando ? 'Confirmar' : 'Salvar',
      extraRodape: !novo && !confirmando ? '<button class="btn btn-perigo" id="pe-excluir" style="margin-right:auto">Excluir</button>' : '',
      onSalvar: async () => {
        const v = s => ($(s)?.value ?? '').trim() || null, n = s => { const x = v(s); return x == null ? null : Number(x.replace(/\./g, '').replace(',', '.')); };
        const campos = { tipo: v('#pe-tipo'), situacao: v('#pe-situ'), patrimonio: v('#pe-pat'), setor: v('#pe-setor'), responsavel: v('#pe-resp'), vinculo: v('#pe-vinc'),
          valor_locacao: n('#pe-valor'), locacao_inicio: v('#pe-ini'), locacao_fim: v('#pe-fim'), garantia_fim: v('#pe-gar'), observacoes: v('#pe-obs'), filial_id: +(v('#pe-fil') || 0) || null };
        if (!doAgente) Object.assign(campos, { marca: v('#pe-marca'), modelo: v('#pe-modelo'), serie: v('#pe-serie'), hostname: v('#pe-host'), cpu: v('#pe-cpu'), ram_gb: n('#pe-ram'), disco_gb: n('#pe-disco'), so: v('#pe-so') });
        if (!doAgente && !campos.marca && !campos.modelo && !campos.serie && !campos.patrimonio) { toast('Informe ao menos marca, modelo, série ou nº do ativo', 'erro'); return false; }
        if (confirmando && !campos.vinculo) { toast('Escolha de quem é: da Assistech (locação) ou do cliente', 'erro'); $('#pe-vinc').focus(); return false; }
        // só o que é da Assistech tem locação
        if (campos.vinculo !== 'locacao') Object.assign(campos, { valor_locacao: null, locacao_inicio: null, locacao_fim: null });
        const dup = r => { if (r.error?.code === '23505') throw new Error(/já está/.test(r.error.message) ? r.error.message : `O ativo ${campos.patrimonio} já está em outro equipamento.`); return chk(r); };
        if ([campos.valor_locacao, campos.ram_gb, campos.disco_gb].some(x => x !== null && x !== undefined && isNaN(x))) { toast('Confira os números (valor, memória, armazenamento)', 'erro'); return false; }
        if (campos.locacao_inicio && campos.locacao_fim && campos.locacao_fim < campos.locacao_inicio) { toast('O fim da locação não pode ser antes do início', 'erro'); return false; }
        if (novo) {
          const r = dup(await sb.from('ativos').insert({ ...campos, cliente_id: clientes ? +$('#pe-cli').value : a.cliente_id, origem: 'manual' }).select('id').single());
          chk(await sb.from('ativo_historico').insert({ ativo_id: r.id, tipo: 'edicao', texto: 'Cadastrado à mão por ' + Est.eu.nome }));
          toast('Equipamento cadastrado'); location.hash = '#/ativo?id=' + r.id;
        } else { dup(await sb.from('ativos').update(campos).eq('id', a.id)); toast('Equipamento salvo'); App.navegar(true); }
      },
    });
    if (!window.AP_APP) $('#modal')?.classList.add('modal-largo');
    const fils = await buscarFiliais(clientes ? clientes.map(c => c.id) : [a.cliente_id]).catch(() => []);
    encherFilial('pe-fil', fils, clientes ? $('#pe-cli').value : a.cliente_id, a.filial_id);
    if (clientes) $('#pe-cli').addEventListener('change', () => encherFilial('pe-fil', fils, $('#pe-cli').value, null));
    const verLoc = () => $$('.pe-loc').forEach(l => { l.style.display = $('#pe-vinc').value === 'locacao' ? '' : 'none'; });
    $('#pe-vinc').onchange = verLoc; verLoc();
    if (confirmando) {
      // o que precisa ser confirmado vai para um bloco no topo: Nº do ativo, de quem é, filial e locação
      const g = $('#modal .grid-form'), bloco = document.createElement('div');
      bloco.className = 'pe-conf full';
      bloco.innerHTML = '<div class="pe-conf-tit"><b>Confirmação</b><span class="muted small">Etiqueta do ativo, de quem é e de qual filial. Se for da Assistech, informe o valor mensal da locação.</span></div><div class="pe-conf-grid"></div>';
      const grade = $('.pe-conf-grid', bloco);
      [$('#pe-pat').closest('label'), $('#pe-vinc').closest('label'), $('#pe-fil-campo'), ...$$('.pe-loc')].filter(Boolean).forEach(el => grade.appendChild(el));
      g.prepend(bloco);
      $('#pe-vinc').classList.add('pe-destaque');
      // sugere o próximo nº de ativo livre (maior número já usado em impressoras e equipamentos + 1)
      if (!a.patrimonio) Promise.all([sb.from('ativos').select('patrimonio').not('patrimonio', 'is', null), sb.from('equipamentos').select('numero_ativo').not('numero_ativo', 'is', null)]).then(([r1, r2]) => {
        const nums = [...(r1.data || []).map(x => x.patrimonio), ...(r2.data || []).map(x => x.numero_ativo)].map(s => String(s || '').trim()).filter(s => /^\d+$/.test(s));
        if (!nums.length || !$('#pe-pat')) return;
        const maior = nums.reduce((m, s) => (+s > +m ? s : m)), prox = String(+maior + 1).padStart(maior.length, '0');
        $('#pe-pat').closest('label').insertAdjacentHTML('beforeend', `<button type="button" class="pe-sugestao" id="pe-sug">Usar o próximo livre: <b>${prox}</b></button>`);
        $('#pe-sug').onclick = () => { $('#pe-pat').value = prox; $('#pe-sug').remove(); $('#pe-vinc').focus(); };
      }).catch(() => {});
      setTimeout(() => $('#pe-pat')?.focus(), 120);
    }
    if ($('#pe-excluir')) $('#pe-excluir').onclick = async () => {
      if (!await confirmar(`Excluir ${nomeAtivo(a)}? O histórico dele também é apagado. Se o agente ainda estiver instalado, o computador volta a aparecer na próxima coleta. Para tirar da lista sem apagar, use a situação "Devolvido".`, { titulo: 'Excluir equipamento', botao: 'Excluir' })) return;
      try { chk(await sb.from('ativos').delete().eq('id', a.id)); fecharModal(); toast('Equipamento excluído'); location.hash = ehEquipe() ? `#/cliente?id=${a.cliente_id}&aba=equipamentos` : '#/parque'; } catch (e) { erro(e); }
    };
  }

  return { tela, detalhe, editar, TIPOS, carregar, agora, ico, config, ehPc };
})();
