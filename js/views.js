// Telas principais
const Views = {};
const vista = () => $('#vista');
const filtroPadraoResp = () => (Estado.perfil?.papel === 'admin' ? '' : '');

function seletorResponsavel(id, atual, rotuloTodos = 'Todos os responsáveis') {
  const legados = ['Felipe'];
  return `<select id="${id}">
    ${opcoes([{ v: '', t: rotuloTodos }, { v: 'me', t: 'Meus leads' }, { v: 'none', t: 'Sem responsável' },
      ...Dados.opcoesResponsavel(), ...legados.map(n => ({ v: 'nome:' + n, t: n + ' (planilha)' }))], atual)}
  </select>`;
}

// ===================== DASHBOARD =====================
// Período do Dashboard: tudo, dia, semana, mês ou datas escolhidas. ref = dia de referência (as setas ‹ › andam com ele).
const dataISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const deISO = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
function lerPeriodoDash() {
  const p = { tipo: 'tudo', ref: dataISO(new Date()), de: '', ate: '', ...JSON.parse(sessionStorage.getItem('dash_per') || '{}') };
  if (!p.de) p.de = dataISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  if (!p.ate) p.ate = dataISO(new Date());
  return p;
}
function intervaloDash(p) {
  const ref = deISO(p.ref);
  let de, ate, rotulo;
  if (p.tipo === 'dia') { de = inicioDoDia(ref); ate = fimDoDia(ref); rotulo = ref.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }); }
  else if (p.tipo === 'semana') {
    de = inicioDoDia(ref); de.setDate(de.getDate() - ((de.getDay() + 6) % 7)); // segunda-feira
    ate = new Date(de); ate.setDate(ate.getDate() + 6); ate = fimDoDia(ate);
    rotulo = `${de.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} a ${ate.toLocaleDateString('pt-BR')}`;
  } else if (p.tipo === 'mes') {
    de = new Date(ref.getFullYear(), ref.getMonth(), 1); ate = fimDoDia(new Date(ref.getFullYear(), ref.getMonth() + 1, 0));
    rotulo = de.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  } else if (p.tipo === 'datas') {
    de = inicioDoDia(deISO(p.de)); ate = fimDoDia(deISO(p.ate)); if (ate < de) [de, ate] = [inicioDoDia(deISO(p.ate)), fimDoDia(deISO(p.de))];
    rotulo = `${de.toLocaleDateString('pt-BR')} a ${ate.toLocaleDateString('pt-BR')}`;
  } else return null;
  return { de: de.toISOString(), ate: ate.toISOString(), rotulo: rotulo.charAt(0).toUpperCase() + rotulo.slice(1) };
}
function andarPeriodoDash(p, passo) {
  const ref = deISO(p.ref);
  if (p.tipo === 'dia') ref.setDate(ref.getDate() + passo);
  else if (p.tipo === 'semana') ref.setDate(ref.getDate() + 7 * passo);
  else if (p.tipo === 'mes') { ref.setDate(1); ref.setMonth(ref.getMonth() + passo); }
  p.ref = dataISO(ref);
}

Views.dashboard = async function () {
  const resp = sessionStorage.getItem('dash_resp') || '';
  const p = lerPeriodoDash();
  const per = intervaloDash(p);
  const salvarPer = () => { sessionStorage.setItem('dash_per', JSON.stringify(p)); Views.dashboard(); };
  // Leva o período para a lista de leads ao clicar num número
  const linkPer = campo => per ? `&pcampo=${campo}&pde=${encodeURIComponent(per.de)}&pate=${encodeURIComponent(per.ate)}&prot=${encodeURIComponent(per.rotulo)}` : '';
  vista().innerHTML = `
    <div class="barra-filtros">${seletorResponsavel('dash-resp', resp, 'Toda a equipe')}
      <div class="dash-periodo">
        ${[['tudo', 'Tudo'], ['dia', 'Diário'], ['semana', 'Semanal'], ['mes', 'Mensal'], ['datas', 'Escolher datas']].map(([v, t]) =>
          `<button type="button" class="${p.tipo === v ? 'ativo' : ''}" data-per="${v}">${t}</button>`).join('')}
      </div>
      ${['dia', 'semana', 'mes'].includes(p.tipo) ? `<span class="dash-nav"><button type="button" class="btn btn-sm" id="per-ant" title="Período anterior">‹</button>
        <strong>${esc(per.rotulo)}</strong><button type="button" class="btn btn-sm" id="per-prox" title="Próximo período">›</button>
        <button type="button" class="link small" id="per-hoje">${p.tipo === 'dia' ? 'Hoje' : p.tipo === 'semana' ? 'Esta semana' : 'Este mês'}</button></span>` : ''}
      ${p.tipo === 'datas' ? `<span class="dash-nav"><input type="date" id="per-de" value="${p.de}"> até <input type="date" id="per-ate" value="${p.ate}"></span>` : ''}
      <span class="espaco"></span>
      <span class="muted small">Atualizado ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></div>
    ${per ? `<p class="small muted dash-per-aviso">Mostrando <strong>${esc(per.rotulo)}</strong>: funil, em andamento e fechados contam os leads que <strong>entraram</strong> na etapa no período; o total conta os leads <strong>incluídos</strong>. Follow-ups e “sem próxima ação” mostram a situação de agora.</p>` : ''}
    <div id="dash" class="carregando">Carregando indicadores…</div>`;
  $('#dash-resp').onchange = e => { sessionStorage.setItem('dash_resp', e.target.value); Views.dashboard(); };
  $$('[data-per]').forEach(b => b.onclick = () => { p.tipo = b.dataset.per; p.ref = dataISO(new Date()); salvarPer(); });
  if ($('#per-ant')) { $('#per-ant').onclick = () => { andarPeriodoDash(p, -1); salvarPer(); }; $('#per-prox').onclick = () => { andarPeriodoDash(p, 1); salvarPer(); }; $('#per-hoje').onclick = () => { p.ref = dataISO(new Date()); salvarPer(); }; }
  if ($('#per-de')) { $('#per-de').onchange = e => { if (e.target.value) { p.de = e.target.value; salvarPer(); } }; $('#per-ate').onchange = e => { if (e.target.value) { p.ate = e.target.value; salvarPer(); } }; }

  const agora = new Date(); const fim7 = new Date(); fim7.setDate(fim7.getDate() + 7);
  const [r, cats, resps, proximas, vencidas, ultimas] = await Promise.all([
    Dados.resumo(resp, per), Dados.porCategoria(), Dados.porResponsavel(),
    Dados.atividadesPeriodo(inicioDoDia(), fim7, resp), Dados.atividadesVencidas(resp), Dados.ultimasInteracoes(10, per)
  ]);
  const e = r.porEtapa;
  const total = ETAPAS.reduce((s, x) => s + (e[x] || 0), 0);
  const noFunil = total - (e['Prospecção'] || 0);
  const abertos = noFunil - (e['Fechado'] || 0) - (e['Perdido'] || 0);
  const encerrados = (e['Fechado'] || 0) + (e['Perdido'] || 0);
  const conv = encerrados ? Math.round((e['Fechado'] || 0) * 100 / encerrados) : 0;
  const maxEtapa = Math.max(1, ...ETAPAS.filter(x => x !== 'Prospecção').map(x => e[x] || 0));
  const proxAgendadas = proximas.filter(a => a.status === 'Agendada');

  // categorias
  const catMap = {};
  cats.forEach(c => { catMap[c.categoria] = catMap[c.categoria] || { total: 0, funil: 0, fechado: 0 };
    catMap[c.categoria].total += c.quantidade; if (c.etapa !== 'Prospecção') catMap[c.categoria].funil += c.quantidade;
    if (c.etapa === 'Fechado') catMap[c.categoria].fechado += c.quantidade; });

  $('#dash').className = '';
  $('#dash').innerHTML = `
    <div class="kpis">
      ${per
        ? `<div class="card kpi" data-ir="#/leads?etapa=${linkPer('created_at')}"><small>Incluídos no período</small><strong>${fmtNum(r.incluidos)}</strong><span>${fmtNum(r.alterados)} alterados no período</span></div>`
        : `<div class="card kpi" data-ir="#/leads?etapa="><small>Total na base</small><strong>${fmtNum(total)}</strong><span>${fmtNum(e['Prospecção'])} em prospecção</span></div>`}
      <div class="card kpi ciano" data-ir="#/leads?etapa=abertos${linkPer('etapa_em')}"><small>Em andamento${per ? ' no período' : ''}</small><strong>${fmtNum(abertos)}</strong><span>${fmtNum(noFunil)} ${per ? 'movidos no funil' : 'já no funil'}</span></div>
      <div class="card kpi amarelo" data-ir="#/leads?etapa=Reunião${linkPer('etapa_em')}"><small>Reuniões / Propostas</small><strong>${fmtNum((e['Reunião'] || 0) + (e['Proposta'] || 0))}</strong><span>${fmtNum(e['Negociação'])} em negociação</span></div>
      <div class="card kpi verde" data-ir="#/leads?etapa=Fechado${linkPer('etapa_em')}"><small>Fechados${per ? ' no período' : ''}</small><strong>${fmtNum(e['Fechado'])}</strong><span>Conversão ${conv}% · ${fmtMoeda(r.valorAberto)} em aberto</span></div>
      <div class="card kpi vermelho" data-ir="#/leads?prazo=vencidos"><small>Follow-ups vencidos</small><strong>${fmtNum(r.vencidos)}</strong><span>${fmtNum(r.hoje)} para hoje${per ? ' · agora' : ''}</span></div>
      <div class="card kpi" data-ir="#/leads?prazo=sem"><small>Sem próxima ação</small><strong>${fmtNum(r.semProx)}</strong><span>leads abertos sem tarefa${per ? ' · agora' : ''}</span></div>
    </div>
    <div class="grid-2">
      <div class="card card-pad">
        <h3>Funil de vendas${per ? ' <span class="muted small" style="font-weight:500">entraram na etapa no período</span>' : ''} <a class="link small" href="#/funil">Abrir quadro →</a></h3>
        <div class="funil-barras">
          ${ETAPAS.filter(x => x !== 'Prospecção').map(x => `
            <div class="funil-linha" data-ir="#/leads?etapa=${encodeURIComponent(x)}${linkPer('etapa_em')}" title="${esc(ETAPA_DESC[x])}">
              <span class="funil-nome">${x}</span>
              <div class="funil-trilho"><div class="funil-barra" style="width:${(e[x] || 0) * 100 / maxEtapa}%;background:${ETAPA_COR[x]}"></div></div>
              <span class="funil-valor">${fmtNum(e[x])}</span>
            </div>`).join('')}
        </div>
        <p class="muted small" style="margin:14px 0 0">+ ${fmtNum(e['Prospecção'])} empresas na base de prospecção${per ? ' que entraram na prospecção no período' : ', ainda não trabalhadas'}.</p>
      </div>
      <div class="card card-pad">
        <h3>Agenda dos próximos 7 dias <a class="link small" href="#/agenda">Ver agenda →</a></h3>
        ${vencidas.length ? `<div class="msg erro" style="margin:0 0 10px">⚠ ${vencidas.length} atividade(s) atrasada(s). <a class="link" href="#/agenda">Resolver</a></div>` : ''}
        ${proxAgendadas.length ? proxAgendadas.slice(0, 7).map(a => itemAtividade(a)).join('') : '<div class="vazio">Nenhuma atividade agendada. Use “+ Agendar”.</div>'}
      </div>
    </div>
    <div class="grid-2">
      <div class="card card-pad">
        <h3>Qualificação da base <span class="muted small" style="font-weight:500">${per ? 'leads incluídos no período' : 'dados do CNPJ + perfil'}</span></h3>
        <div class="funil-barras">
          ${['A', 'B', 'C', 'D'].map(x => `
            <div class="funil-linha" data-ir="#/leads?qualificacao=${x}${linkPer('created_at')}" title="${esc(QUALIF_DESC[x])}">
              <span class="funil-nome">${x} · ${QUALIF_DESC[x]}</span>
              <div class="funil-trilho"><div class="funil-barra qualif-barra-${x}" style="width:${(r.porQualif[x] || 0) * 100 / Math.max(1, ...Object.values(r.porQualif))}%"></div></div>
              <span class="funil-valor">${fmtNum(r.porQualif[x])}</span>
            </div>`).join('')}
        </div>
        <p class="muted small" style="margin:14px 0 0">Passe o mouse no selo de qualificação para ver os motivos da nota.</p>
      </div>
      <div class="card card-pad">
        <h3>Melhores oportunidades <a class="link small" href="#/leads?qualificacao=A">Ver todas →</a></h3>
        <div id="dash-top" class="lista-top"><div class="carregando"></div></div>
      </div>
    </div>
    <div class="grid-3">
      <div class="card card-pad">
        <h3>Bases de leads</h3>
        <table><thead><tr><th>Base</th><th>Total</th><th>No funil</th><th>Fech.</th></tr></thead><tbody>
          ${Object.entries(catMap).sort((a, b) => b[1].total - a[1].total).map(([c, v]) => `
            <tr class="clicavel" data-ir="#/leads?categoria=${encodeURIComponent(c)}"><td><strong>${esc(c)}</strong></td><td>${fmtNum(v.total)}</td><td>${fmtNum(v.funil)}</td><td>${fmtNum(v.fechado)}</td></tr>`).join('')}
        </tbody></table>
      </div>
      <div class="card card-pad">
        <h3>Carteira por responsável</h3>
        <table><thead><tr><th>Responsável</th><th>Leads</th><th>Abertos</th><th>Venc.</th></tr></thead><tbody>
          ${resps.map(x => `<tr><td><strong>${esc(x.responsavel)}</strong></td><td>${fmtNum(x.total)}</td><td>${fmtNum(x.em_andamento)}</td>
            <td>${x.vencidos ? `<span class="selo vencido">${x.vencidos}</span>` : '0'}</td></tr>`).join('')}
        </tbody></table>
      </div>
      <div class="card card-pad">
        <h3>${per ? 'Interações no período' : 'Últimas interações'}</h3>
        <div class="timeline">
          ${ultimas.length ? ultimas.map(h => `
            <div class="tl-item"><div class="tl-ico">${TIPO_ICO[h.tipo] || '•'}</div>
              <div><div class="quando">${relativo(h.created_at)} · ${esc(Dados.nomeUsuario(h.autor_id) || 'Sistema')}</div>
              <a class="link" data-lead="${h.lead_id}">${esc(h.leads?.empresa || '')}</a>
              <div class="texto small">${esc((h.descricao || '').slice(0, 140))}</div></div></div>`).join('') : '<div class="vazio">Sem interações' + (per ? ' no período.' : ' ainda.') + '</div>'}
        </div>
      </div>
    </div>`;
  ligarNavegacao(vista());
  Dados.melhoresLeads(resp, 8).then(top => {
    $('#dash-top').innerHTML = top.length ? top.map(l => `
      <div class="top-item" data-lead="${l.id}">
        ${seloQualif(l.qualificacao, l.score, l.score_motivos)}
        <div class="top-corpo"><strong class="corta" title="${esc(l.empresa)}">${esc(l.empresa)}</strong>
          <div class="sub corta">${esc([l.segmento, l.categoria, l.etapa].filter(Boolean).join(' · '))}</div></div>
      </div>`).join('') : '<div class="vazio">Sem dados.</div>';
    $$('#dash-top [data-lead]').forEach(el => el.onclick = () => Lead.abrir(Number(el.dataset.lead), () => Views.dashboard()));
  }).catch(() => { $('#dash-top').innerHTML = '<div class="vazio">Erro ao carregar.</div>'; });
};

function itemAtividade(a, { mostrarLead = true } = {}) {
  const dt = new Date(a.data_hora);
  const venc = a.status === 'Agendada' && dt < new Date();
  const cls = a.status === 'Concluída' ? 'feita' : venc ? 'vencida' : '';
  return `<div class="ativ-item">
    <div class="ativ-data ${cls}">${String(dt.getDate()).padStart(2, '0')}<small>${dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</small><small>${fmtHora(a.data_hora)}</small></div>
    <div class="ativ-corpo">
      <strong>${TIPO_ICO[a.tipo] || ''} ${esc(a.titulo)}</strong>
      <div class="sub">${esc(a.tipo)} · ${esc(Dados.nomeUsuario(a.responsavel_id) || '—')} · ${a.status === 'Agendada' ? (venc ? '<span class="selo vencido">Atrasada</span>' : 'Agendada') : esc(a.status)}</div>
      ${mostrarLead && a.leads ? `<a class="link small" data-lead="${a.lead_id}">${esc(a.leads.empresa)}</a>` : ''}
      ${a.descricao ? `<div class="sub">${esc(a.descricao)}</div>` : ''}
      ${a.resultado ? `<div class="sub"><strong>Resultado:</strong> ${esc(a.resultado)}</div>` : ''}
    </div>
    <div style="display:flex;gap:4px;flex-direction:column">
      ${a.status === 'Agendada' ? `<button class="btn btn-sm" data-concluir="${a.id}">✓ Concluir</button>` : ''}
      <button class="btn btn-sm" data-editar-ativ="${a.id}">Editar</button>
    </div>
  </div>`;
}

// Liga cliques comuns: navegação, abrir lead, ações de atividade
let _ativCache = {};
function ligarNavegacao(raiz, ativs) {
  if (ativs) ativs.forEach(a => _ativCache[a.id] = a);
  $$('[data-ir]', raiz).forEach(el => el.onclick = () => { location.hash = el.dataset.ir; });
  $$('[data-lead]', raiz).forEach(el => el.onclick = ev => { ev.stopPropagation(); Lead.abrir(Number(el.dataset.lead)); });
  $$('[data-concluir]', raiz).forEach(el => el.onclick = async ev => {
    ev.stopPropagation();
    const a = await buscarAtiv(el.dataset.concluir); Lead.modalConcluir(a, () => App.recarregar());
  });
  $$('[data-editar-ativ]', raiz).forEach(el => el.onclick = async ev => {
    ev.stopPropagation();
    const a = await buscarAtiv(el.dataset.editarAtiv); Lead.modalAtividade(a, () => App.recarregar());
  });
}
async function buscarAtiv(id) {
  const { data, error } = await sb.from('atividades').select('*, leads(id,empresa,telefone,etapa)').eq('id', id).single();
  if (error) throw error; return data;
}

// ===================== FUNIL (KANBAN) =====================
Views.funil = async function (params) {
  const f = {
    categoria: params.get('categoria') || sessionStorage.getItem('fun_cat') || '',
    responsavel: params.get('responsavel') ?? (sessionStorage.getItem('fun_resp') || ''),
    q: sessionStorage.getItem('fun_q') || '',
    prosp: sessionStorage.getItem('fun_prosp') === '1',
    qualificacao: sessionStorage.getItem('fun_qualif') || '',
    score_min: sessionStorage.getItem('fun_smin') || '',
    score_max: sessionStorage.getItem('fun_smax') || '',
    unidade: sessionStorage.getItem('fun_unid') || '',
    ordemFunil: sessionStorage.getItem('fun_ord') || 'score'
  };
  const etapas = ETAPAS.filter(e => f.prosp || e !== 'Prospecção');
  vista().innerHTML = `
    <div class="barra-filtros">
      <input type="search" id="fun-q" placeholder="Filtrar por empresa…" value="${esc(f.q)}">
      <select id="fun-cat">${opcoes(CATEGORIAS, f.categoria, 'Todas as bases')}</select>
      ${seletorResponsavel('fun-resp', f.responsavel)}
      <select id="fun-qualif">${opcoes(['A', 'B', 'C', 'D'].map(x => ({ v: x, t: 'Qualificação ' + x })), f.qualificacao, 'Toda qualificação')}</select>
      ${filtroPontuacao('fun', f)}
      <select id="fun-unid">${opcoes(['Matriz', 'Filial'], f.unidade, 'Matriz e filial')}</select>
      <select id="fun-ord">${opcoes([{ v: 'score', t: 'Ordenar: maior pontuação' }, { v: 'data_proxima_acao', t: 'Ordenar: próxima ação' }, { v: 'updated_at', t: 'Ordenar: atualizados' }, { v: 'qtd_filiais', t: 'Ordenar: mais filiais' }], f.ordemFunil)}</select>
      <label class="small" style="display:flex;gap:6px;align-items:center;font-weight:600"><input type="checkbox" id="fun-prosp" style="width:auto" ${f.prosp ? 'checked' : ''}> Mostrar Prospecção</label>
      <span class="espaco"></span><span class="muted small">Arraste os cards para mudar a etapa</span>
    </div>
    <div class="kanban" id="kanban">
      ${etapas.map(e => `<div class="coluna" data-etapa="${e}">
        <div class="coluna-topo" style="border-top-color:${ETAPA_COR[e]}"><strong title="${esc(ETAPA_DESC[e])}">${e}</strong><span data-cont="${e}">…</span></div>
        <div class="coluna-cards" data-cards="${e}"><div class="carregando"></div></div></div>`).join('')}
    </div>`;
  const salvar = () => { sessionStorage.setItem('fun_cat', $('#fun-cat').value); sessionStorage.setItem('fun_resp', $('#fun-resp').value);
    sessionStorage.setItem('fun_q', $('#fun-q').value); sessionStorage.setItem('fun_prosp', $('#fun-prosp').checked ? '1' : '0');
    sessionStorage.setItem('fun_qualif', $('#fun-qualif').value); sessionStorage.setItem('fun_smin', $('#fun-score_min').value);
    sessionStorage.setItem('fun_smax', $('#fun-score_max').value); sessionStorage.setItem('fun_unid', $('#fun-unid').value);
    sessionStorage.setItem('fun_ord', $('#fun-ord').value); Views.funil(new URLSearchParams()); };
  ['#fun-cat', '#fun-resp', '#fun-prosp', '#fun-qualif', '#fun-unid', '#fun-ord'].forEach(s => $(s).onchange = salvar);
  $('#fun-q').oninput = debounce(salvar, 450);
  $('#fun-score_min').oninput = debounce(salvar, 700); $('#fun-score_max').oninput = debounce(salvar, 700);

  const limite = {};
  const carregarColuna = async (e) => {
    limite[e] = limite[e] || 40;
    const { data, count } = await Dados.buscarLeads({ ...f, etapa: e, ordem: f.ordemFunil, asc: f.ordemFunil === 'data_proxima_acao' }, 0, limite[e]);
    $(`[data-cont="${CSS.escape(e)}"]`).textContent = fmtNum(count);
    const box = $(`[data-cards="${CSS.escape(e)}"]`);
    box.innerHTML = data.map(l => `
      <div class="kcard" draggable="true" data-id="${l.id}">
        <div class="empresa">${esc(l.empresa)}</div>
        <div class="linha">${seloQualif(l.qualificacao, l.score, l.score_motivos)} ${seloPrio(l.prioridade)} ${l.categoria ? `<span>${esc(l.categoria)}</span>` : ''}</div>
        ${unidadeDoLead(l) || l.qtd_filiais ? `<div class="linha" style="margin-top:4px">⌂ ${esc([unidadeDoLead(l), l.qtd_filiais ? l.qtd_filiais + ' filial(is)' : null].filter(Boolean).join(' · '))}</div>` : ''}
        <div class="linha" style="margin-top:6px">${l.etapa !== 'Prospecção' ? seloPrazo(l.data_proxima_acao) : ''}
          ${l.valor_estimado ? `<span class="selo ok">${fmtMoeda(l.valor_estimado)}</span>` : ''}</div>
        ${l.proxima_acao ? `<div class="linha" style="margin-top:4px">→ ${esc(l.proxima_acao)}</div>` : ''}
        ${Dados.nomeResp(l) ? `<div class="linha" style="margin-top:4px">☺ ${esc(Dados.nomeResp(l))}</div>` : ''}
      </div>`).join('') + (count > data.length ? `<button class="btn btn-sm mais" data-mais="${e}">Ver mais (${fmtNum(count - data.length)})</button>` : '') +
      (!data.length ? '<div class="vazio small">Vazio</div>' : '');
    $$('.kcard', box).forEach(c => {
      c.onclick = () => Lead.abrir(Number(c.dataset.id), () => recarregarTudo());
      c.ondragstart = ev => { ev.dataTransfer.setData('text/plain', c.dataset.id); ev.dataTransfer.setData('de', e); c.style.opacity = .5; };
      c.ondragend = () => { c.style.opacity = 1; };
    });
    const mais = $('[data-mais]', box); if (mais) mais.onclick = () => { limite[e] += 60; carregarColuna(e); };
  };
  const recarregarTudo = () => Promise.all(etapas.map(carregarColuna)).catch(erro);
  $$('.coluna').forEach(col => {
    col.ondragover = ev => { ev.preventDefault(); col.classList.add('arrastando-sobre'); };
    col.ondragleave = () => col.classList.remove('arrastando-sobre');
    col.ondrop = async ev => {
      ev.preventDefault(); col.classList.remove('arrastando-sobre');
      const id = Number(ev.dataTransfer.getData('text/plain')); const para = col.dataset.etapa;
      if (!id) return;
      try {
        const campos = { etapa: para };
        if (para === 'Perdido') {
          const motivo = prompt('Motivo da perda (opcional):'); if (motivo === null) return; campos.motivo_perda = motivo || null;
        }
        if (!Estado.perfil) return;
        await Dados.salvarLead(id, campos);
        toast(`Lead movido para ${para}`);
        recarregarTudo();
      } catch (e) { erro(e); }
    };
  });
  App.recarregar = recarregarTudo;
  await recarregarTudo();
};

// ===================== LISTA DE LEADS =====================
Views.leads = async function (params) {
  const salvo = JSON.parse(sessionStorage.getItem('leads_f') || '{}');
  const f = { etapa: '', categoria: '', prioridade: '', qualificacao: '', score_min: '', score_max: '', unidade: '', filiais: '', responsavel: '', situacao: '', segmento: '', prazo: '', q: '', ordem: 'score', asc: false, ...salvo };
  let veioDeLink = false;
  for (const k of ['etapa', 'categoria', 'prioridade', 'qualificacao', 'score_min', 'score_max', 'unidade', 'filiais', 'responsavel', 'situacao', 'prazo', 'q']) if (params.has(k)) { veioDeLink = true; }
  if (veioDeLink) { for (const k of ['etapa', 'categoria', 'prioridade', 'qualificacao', 'score_min', 'score_max', 'unidade', 'filiais', 'responsavel', 'situacao', 'segmento', 'prazo', 'q']) f[k] = params.get(k) || ''; }
  if (veioDeLink) { for (const k of ['pcampo', 'pde', 'pate', 'prot']) f[k] = params.get(k) || ''; } // período vindo do Dashboard
  let pagina = 0; const porPagina = 50; let selecionados = new Set();

  vista().innerHTML = `
    <div class="card card-pad" style="margin-bottom:14px">
      <div class="barra-filtros" style="margin:0">
        <input type="search" id="lf-q" placeholder="Buscar empresa, CNPJ, contato, e-mail…" value="${esc(f.q)}" style="min-width:260px">
        <select id="lf-etapa">${opcoes([{ v: '', t: 'Todas as etapas' }, { v: 'funil', t: 'Somente no funil (sem prospecção)' }, { v: 'abertos', t: 'Em andamento' }, ...ETAPAS], f.etapa)}</select>
        <select id="lf-categoria">${opcoes(CATEGORIAS, f.categoria, 'Todas as bases')}</select>
        <select id="lf-prioridade">${opcoes([{ v: 'A', t: 'Prioridade A' }, { v: 'B', t: 'Prioridade B' }, { v: 'C', t: 'Prioridade C' }], f.prioridade, 'Todas as prioridades')}</select>
        <select id="lf-qualificacao">${opcoes(['A', 'B', 'C', 'D'].map(x => ({ v: x, t: 'Qualificação ' + x + ' — ' + QUALIF_DESC[x] })), f.qualificacao, 'Toda qualificação')}</select>
        ${filtroPontuacao('lf', f)}
        <select id="lf-unidade">${opcoes(['Matriz', 'Filial'], f.unidade, 'Matriz e filial')}</select>
        <select id="lf-filiais">${opcoes([{ v: 'com', t: 'Com filiais' }, { v: 'sem', t: 'Sem filiais informadas' }], f.filiais, 'Qualquer nº de filiais')}</select>
        ${seletorResponsavel('lf-responsavel', f.responsavel)}
        <select id="lf-situacao">${opcoes(SITUACOES, f.situacao, 'Todas as situações')}</select>
        <select id="lf-prazo">${opcoes([{ v: 'vencidos', t: 'Follow-up vencido' }, { v: 'hoje', t: 'Ação para hoje' }, { v: 'semana', t: 'Próximos 7 dias' }, { v: 'sem', t: 'Sem próxima ação' }], f.prazo, 'Qualquer prazo')}</select>
        <select id="lf-segmento"><option value="">Todos os segmentos</option></select>
        <button class="btn btn-sm" id="lf-limpar">Limpar filtros</button>
      </div>
    </div>
    <div class="card">
      <div class="barra-filtros" style="padding:12px 14px 0;margin-bottom:8px">
        <strong id="lf-total">…</strong>${f.pcampo && f.prot ? `<span class="chip-periodo" title="Período vindo do Dashboard">📅 ${{ etapa_em: 'Entrou na etapa', created_at: 'Incluído', updated_at: 'Alterado' }[f.pcampo] || ''}: ${esc(f.prot)} <button type="button" id="lf-sem-per" title="Tirar o filtro de período">✕</button></span>` : ''}<span class="espaco"></span>
        <span id="lf-acoes-lote" class="hidden" style="display:flex;gap:8px;align-items:center">
          <span class="small muted" id="lf-sel"></span>
          <select id="lf-lote-etapa">${opcoes(ETAPAS, '', 'Mover para etapa…')}</select>
          <select id="lf-lote-resp">${opcoes(Dados.opcoesResponsavel(), '', 'Atribuir responsável…')}</select>
        </span>
        <button class="btn btn-sm" id="lf-csv">⇩ Exportar CSV</button>
      </div>
      <div class="tabela-wrap"><table class="tabela-compacta tabela-leads">
        <thead><tr>
          <th style="width:30px"><input type="checkbox" id="lf-todos" style="width:auto"></th>
          <th class="ordenavel" data-ord="empresa">Empresa</th>
          <th class="ordenavel" data-ord="score" title="Pontuação de qualificação (CNPJ + perfil)">Qualif.</th>
          <th class="ordenavel" data-ord="etapa">Etapa</th>
          <th>Situação</th>
          <th class="ordenavel" data-ord="prioridade">Prio.</th>
          <th>Contato</th>
          <th>Resp.</th>
          <th class="ordenavel" data-ord="data_proxima_acao">Próxima ação</th>
          <th class="ordenavel" data-ord="updated_at">Atualizado</th>
        </tr></thead>
        <tbody id="lf-corpo"><tr><td colspan="10"><div class="carregando"></div></td></tr></tbody>
      </table></div>
      <div class="paginacao"><span id="lf-pag"></span><span><button class="btn btn-sm" id="lf-ant">← Anterior</button> <button class="btn btn-sm" id="lf-prox">Próxima →</button></span></div>
    </div>`;

  Dados.segmentos().then(segs => { $('#lf-segmento').innerHTML = opcoes(segs, f.segmento, 'Todos os segmentos'); }).catch(() => {});

  const ler = () => { for (const k of ['etapa', 'categoria', 'prioridade', 'qualificacao', 'score_min', 'score_max', 'unidade', 'filiais', 'responsavel', 'situacao', 'prazo', 'segmento', 'q']) f[k] = $('#lf-' + k).value;
    sessionStorage.setItem('leads_f', JSON.stringify(f)); pagina = 0; carregar(); };
  ['etapa', 'categoria', 'prioridade', 'qualificacao', 'unidade', 'filiais', 'responsavel', 'situacao', 'prazo', 'segmento'].forEach(k => $('#lf-' + k).onchange = ler);
  $('#lf-score_min').oninput = debounce(ler, 600); $('#lf-score_max').oninput = debounce(ler, 600);
  $('#lf-q').oninput = debounce(ler, 400);
  $('#lf-limpar').onclick = () => { sessionStorage.removeItem('leads_f'); location.hash = '#/leads'; Views.leads(new URLSearchParams()); };
  if ($('#lf-sem-per')) $('#lf-sem-per').onclick = () => { for (const k of ['pcampo', 'pde', 'pate', 'prot']) f[k] = ''; sessionStorage.setItem('leads_f', JSON.stringify(f)); $('.chip-periodo').remove(); pagina = 0; carregar(); };
  $$('th[data-ord]').forEach(th => th.onclick = () => { if (f.ordem === th.dataset.ord) f.asc = !f.asc; else { f.ordem = th.dataset.ord; f.asc = !['updated_at', 'score'].includes(th.dataset.ord); }
    sessionStorage.setItem('leads_f', JSON.stringify(f)); carregar(); });
  $('#lf-ant').onclick = () => { if (pagina > 0) { pagina--; carregar(); } };
  $('#lf-prox').onclick = () => { pagina++; carregar(); };
  $('#lf-csv').onclick = async () => {
    toast('Gerando CSV…');
    try {
      const todos = await Dados.todosLeads(f);
      baixarCSV(`leads-assistech-${new Date().toISOString().slice(0, 10)}.csv`, todos.map(l => ({
        ID: l.id, Empresa: l.empresa, CNPJ: l.cnpj, Segmento: l.segmento, Base: l.categoria, Etapa: l.etapa, Situação: l.situacao, Prioridade: l.prioridade, Qualificação: l.qualificacao, Pontuação: l.score, 'Motivos da nota': l.score_motivos, Porte: l.rf_porte, 'Capital social': l.capital_social ?? l.rf_capital_social, Unidade: unidadeDoLead(l), Filiais: l.qtd_filiais, Abertura: l.rf_data_abertura, 'Situação Receita': l.rf_situacao,
        Contato: l.contato_nome, Cargo: l.contato_cargo, Telefone: l.telefone, WhatsApp: l.whatsapp, 'E-mail': l.email, Bairro: l.bairro, Endereço: l.endereco,
        Cidade: l.cidade, Oportunidade: l.oportunidade, 'Valor estimado': l.valor_estimado, Responsável: Dados.nomeResp(l), 'Próxima ação': l.proxima_acao,
        'Data próxima ação': l.data_proxima_acao ? fmtDataHora(l.data_proxima_acao) : '', 'Último contato': l.data_ultimo_contato ? fmtData(l.data_ultimo_contato) : '',
        Observações: l.observacoes })));
    } catch (e) { erro(e); }
  };
  const atualizarLote = () => {
    $('#lf-acoes-lote').classList.toggle('hidden', !selecionados.size);
    $('#lf-sel').textContent = `${selecionados.size} selecionado(s)`;
  };
  $('#lf-lote-etapa').onchange = async e => { if (!e.target.value) return;
    try { await Dados.atualizarLeads([...selecionados], { etapa: e.target.value }); toast(`${selecionados.size} lead(s) movidos para ${e.target.value}`); selecionados.clear(); carregar(); } catch (x) { erro(x); } };
  $('#lf-lote-resp').onchange = async e => { if (!e.target.value) return;
    try { await Dados.atualizarLeads([...selecionados], { responsavel_id: e.target.value }); toast('Responsável atribuído'); selecionados.clear(); carregar(); } catch (x) { erro(x); } };

  async function carregar() {
    const corpo = $('#lf-corpo');
    try {
      const { data, count } = await Dados.buscarLeads(f, pagina, porPagina);
      $('#lf-total').textContent = `${fmtNum(count)} lead(s)`;
      $('#lf-pag').textContent = count ? `Mostrando ${pagina * porPagina + 1}–${Math.min(count, (pagina + 1) * porPagina)} de ${fmtNum(count)}` : '';
      $('#lf-ant').disabled = pagina === 0; $('#lf-prox').disabled = (pagina + 1) * porPagina >= count;
      $$('th[data-ord]').forEach(th => th.textContent = th.textContent.replace(/ [▲▼]$/, '') + (f.ordem === th.dataset.ord ? (f.asc ? ' ▲' : ' ▼') : ''));
      corpo.innerHTML = data.length ? data.map(l => `
        <tr class="clicavel" data-id="${l.id}">
          <td><input type="checkbox" class="lf-chk" value="${l.id}" style="width:auto" ${selecionados.has(l.id) ? 'checked' : ''}></td>
          <td class="col-empresa"><div class="empresa corta" title="${esc(l.empresa)}">${esc(l.empresa)}</div><div class="sub corta">${esc([l.segmento, l.categoria, l.rf_porte, unidadeDoLead(l), l.qtd_filiais ? l.qtd_filiais + ' filial(is)' : null].filter(Boolean).join(' · '))}</div></td>
          <td>${seloQualif(l.qualificacao, l.score, l.score_motivos)}</td>
          <td>${seloEtapa(l.etapa)}</td>
          <td class="small corta" style="max-width:120px">${esc(l.situacao || '—')}</td>
          <td>${seloPrio(l.prioridade) || '—'}</td>
          <td class="col-contato"><div class="small corta">${esc(l.contato_nome || '—')}</div><div class="sub corta">${esc(l.telefone || '')}</div></td>
          <td class="small corta" style="max-width:110px">${esc(Dados.nomeResp(l) || '—')}</td>
          <td class="col-acao">${l.etapa === 'Prospecção' && !l.data_proxima_acao ? '<span class="muted small">—</span>' : seloPrazo(l.data_proxima_acao)}<div class="sub corta">${esc(l.proxima_acao || '')}</div></td>
          <td class="small muted" style="white-space:nowrap">${relativo(l.updated_at)}</td>
        </tr>`).join('') : '<tr><td colspan="10"><div class="vazio">Nenhum lead com esses filtros.</div></td></tr>';
      $$('tr[data-id]', corpo).forEach(tr => tr.onclick = ev => { if (ev.target.classList.contains('lf-chk')) return; Lead.abrir(Number(tr.dataset.id), carregar); });
      $$('.lf-chk', corpo).forEach(c => c.onchange = () => { const id = Number(c.value); c.checked ? selecionados.add(id) : selecionados.delete(id); atualizarLote(); });
      $('#lf-todos').checked = data.length && data.every(l => selecionados.has(l.id));
      $('#lf-todos').onchange = e => { data.forEach(l => e.target.checked ? selecionados.add(l.id) : selecionados.delete(l.id)); $$('.lf-chk', corpo).forEach(c => c.checked = e.target.checked); atualizarLote(); };
      atualizarLote();
    } catch (e) { erro(e); corpo.innerHTML = '<tr><td colspan="10"><div class="vazio">Erro ao carregar.</div></td></tr>'; }
  }
  App.recarregar = carregar;
  await carregar();
};

// ===================== AGENDA =====================
Views.agenda = async function () {
  let ref = new Date(Number(sessionStorage.getItem('ag_mes')) || Date.now()); ref.setDate(1);
  let selecionado = inicioDoDia(new Date(Number(sessionStorage.getItem('ag_dia')) || Date.now()));
  let resp = sessionStorage.getItem('ag_resp') ?? '';
  let tipo = sessionStorage.getItem('ag_tipo') || '';
  let ativs = [];

  vista().innerHTML = `
    <div class="barra-filtros">
      ${seletorResponsavel('ag-resp', resp, 'Agenda de toda a equipe').replace(/<option value="none".*?<\/option>/, '').replace(/<option value="nome:.*?<\/option>/g, '')}
      <select id="ag-tipo">${opcoes(TIPOS_ATIV, tipo, 'Todos os tipos')}</select>
      <span class="espaco"></span>
      <button class="btn btn-primario" id="ag-nova">+ Nova atividade</button>
    </div>
    <div class="agenda-layout">
      <div class="card card-pad">
        <div class="cal-topo"><button class="btn btn-sm" id="ag-ant">←</button><h3 id="ag-mes"></h3>
          <button class="btn btn-sm" id="ag-hoje">Hoje</button><button class="btn btn-sm" id="ag-prox">→</button></div>
        <div class="calendario" id="ag-cal"></div>
      </div>
      <div>
        <div class="card card-pad" style="margin-bottom:14px"><h3 id="ag-dia-titulo"></h3><div id="ag-dia"></div></div>
        <div class="card card-pad"><h3>Atrasadas</h3><div id="ag-atrasadas"><div class="carregando"></div></div></div>
      </div>
    </div>`;
  $('#ag-resp').onchange = e => { resp = e.target.value; sessionStorage.setItem('ag_resp', resp); carregar(); };
  $('#ag-tipo').onchange = e => { tipo = e.target.value; sessionStorage.setItem('ag_tipo', tipo); carregar(); };
  $('#ag-ant').onclick = () => { ref.setMonth(ref.getMonth() - 1); carregar(); };
  $('#ag-prox').onclick = () => { ref.setMonth(ref.getMonth() + 1); carregar(); };
  $('#ag-hoje').onclick = () => { ref = new Date(); ref.setDate(1); selecionado = inicioDoDia(); carregar(); };
  $('#ag-nova').onclick = () => { const d = new Date(selecionado); d.setHours(9, 0, 0, 0); Lead.modalAtividade({ data_hora: d.toISOString() }, carregar); };

  function renderDia() {
    sessionStorage.setItem('ag_dia', selecionado.getTime());
    $('#ag-dia-titulo').innerHTML = `${selecionado.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })}
      <button class="btn btn-sm" id="ag-nova-dia">+ Agendar</button>`;
    $('#ag-nova-dia').onclick = () => { const d = new Date(selecionado); d.setHours(9, 0, 0, 0); Lead.modalAtividade({ data_hora: d.toISOString() }, carregar); };
    const doDia = ativs.filter(a => mesmoDia(a.data_hora, selecionado));
    $('#ag-dia').innerHTML = doDia.length ? doDia.map(a => itemAtividade(a)).join('') : '<div class="vazio small">Nada agendado neste dia.</div>';
    ligarNavegacao($('#ag-dia'), doDia);
    $$('.cal-dia').forEach(d => d.classList.toggle('selecionado', Number(d.dataset.dia) === selecionado.getTime()));
  }

  async function carregar() {
    sessionStorage.setItem('ag_mes', ref.getTime());
    $('#ag-mes').textContent = ref.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    const ini = new Date(ref); ini.setDate(1 - ini.getDay()); ini.setHours(0, 0, 0, 0);
    const fim = new Date(ini); fim.setDate(fim.getDate() + 41); fim.setHours(23, 59, 59, 999);
    try {
      ativs = await Dados.atividadesPeriodo(ini, fim, resp);
      if (tipo) ativs = ativs.filter(a => a.tipo === tipo);
      const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
      let html = dias.map(d => `<div class="cal-cab">${d}</div>`).join('');
      for (let i = 0; i < 42; i++) {
        const d = new Date(ini); d.setDate(ini.getDate() + i);
        const evs = ativs.filter(a => mesmoDia(a.data_hora, d));
        html += `<div class="cal-dia ${d.getMonth() !== ref.getMonth() ? 'fora' : ''} ${mesmoDia(d, new Date()) ? 'hoje' : ''}" data-dia="${inicioDoDia(d).getTime()}">
          <span class="num">${d.getDate()}</span>
          ${evs.slice(0, 3).map(a => `<div class="cal-ev ${a.status} ${a.status === 'Agendada' && new Date(a.data_hora) < new Date() ? 'vencida' : ''}" title="${esc(a.titulo)}">${fmtHora(a.data_hora)} ${esc(a.titulo)}</div>`).join('')}
          ${evs.length > 3 ? `<div class="cal-mais">+${evs.length - 3} mais</div>` : ''}
        </div>`;
      }
      $('#ag-cal').innerHTML = html;
      $$('.cal-dia').forEach(el => {
        el.onclick = () => { selecionado = new Date(Number(el.dataset.dia)); renderDia(); };
        el.ondblclick = () => { const d = new Date(Number(el.dataset.dia)); d.setHours(9, 0, 0, 0); Lead.modalAtividade({ data_hora: d.toISOString() }, carregar); };
      });
      renderDia();
      const atrasadas = (await Dados.atividadesVencidas(resp)).filter(a => !tipo || a.tipo === tipo);
      $('#ag-atrasadas').innerHTML = atrasadas.length ? atrasadas.map(a => itemAtividade(a)).join('') : '<div class="vazio small">Nenhuma atividade atrasada. 👍</div>';
      ligarNavegacao($('#ag-atrasadas'), atrasadas);
    } catch (e) { erro(e); }
  }
  App.recarregar = carregar;
  await carregar();
};

// ===================== PORTAIS DE FORNECEDOR =====================
Views.portais = async function () {
  vista().innerHTML = '<div class="carregando"></div>';
  const lista = await Dados.portais();
  const status = ['Não iniciado', 'Em cadastro', 'Cadastrado', 'Homologado', 'Recusado', 'Sem canal'];
  const filtro = sessionStorage.getItem('port_f') || '';
  const render = (q = filtro) => {
    const itens = lista.filter(p => !q || (p.empresa + ' ' + (p.segmento || '') + ' ' + (p.status_comercial || '')).toLowerCase().includes(q.toLowerCase()));
    const cont = s => lista.filter(p => (p.status_comercial || 'Não iniciado') === s).length;
    vista().innerHTML = `
      <div class="kpis">${status.slice(0, 4).map(s => `<div class="card kpi"><small>${s}</small><strong>${cont(s)}</strong></div>`).join('')}
        <div class="card kpi ciano"><small>Canal identificado</small><strong>${lista.filter(p => (p.validacao || '').startsWith('Canal')).length}</strong><span>de ${lista.length} empresas</span></div></div>
      <div class="card">
        <div class="barra-filtros" style="padding:12px 14px 0">
          <input type="search" id="port-q" placeholder="Filtrar empresa, segmento ou status…" value="${esc(q)}">
          <span class="espaco"></span><button class="btn btn-primario btn-sm" id="port-novo">+ Novo portal</button>
        </div>
        <p class="muted small" style="padding:0 14px">Cadastro de fornecedores em grandes empresas. Canais identificados não garantem acesso a cotações; valide compras indiretas.</p>
        <div class="tabela-wrap"><table><thead><tr><th>Empresa</th><th>Segmento</th><th>Forma de acesso</th><th>Validação</th><th>Status</th><th>Responsável</th><th>Link</th></tr></thead>
        <tbody>${itens.map(p => `<tr class="clicavel" data-port="${p.id}">
          <td class="empresa">${esc(p.empresa)}</td><td class="small">${esc(p.segmento || '—')}</td><td class="small">${esc(p.forma_acesso || '—')}</td>
          <td class="small">${esc(p.validacao || '—')}</td><td><span class="selo ${p.status_comercial === 'Cadastrado' || p.status_comercial === 'Homologado' ? 'ok' : ''}">${esc(p.status_comercial || 'Não iniciado')}</span></td>
          <td class="small">${esc(p.responsavel_nome || '—')}</td>
          <td>${p.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener" class="link small" data-nao-abrir>Abrir ↗</a>` : '—'}</td></tr>`).join('')}</tbody></table></div>
      </div>`;
    $('#port-q').oninput = debounce(e => { sessionStorage.setItem('port_f', e.target.value); render(e.target.value); $('#port-q').focus(); }, 300);
    $('#port-novo').onclick = () => editar({});
    $$('[data-port]').forEach(tr => tr.onclick = ev => { if (ev.target.closest('[data-nao-abrir]')) return; editar(lista.find(p => p.id === Number(tr.dataset.port))); });
  };
  const editar = (p) => abrirModal(p.id ? 'Editar portal de fornecedor' : 'Novo portal de fornecedor', `
    <div class="grid-form">
      <label class="campo full">Empresa<input id="pf-empresa" value="${esc(p.empresa || '')}"></label>
      <label class="campo">Segmento<input id="pf-segmento" value="${esc(p.segmento || '')}"></label>
      <label class="campo">Forma de acesso<input id="pf-forma" value="${esc(p.forma_acesso || '')}"></label>
      <label class="campo full">Link<input id="pf-link" value="${esc(p.link || '')}"></label>
      <label class="campo">Validação<select id="pf-valid">${opcoes(['Canal identificado', 'A validar', 'Sem canal'], p.validacao, '—')}</select></label>
      <label class="campo">Status comercial<select id="pf-status">${opcoes(status, p.status_comercial || 'Não iniciado')}</select></label>
      <label class="campo">Responsável<input id="pf-resp" value="${esc(p.responsavel_nome || Estado.perfil.nome)}"></label>
      <label class="campo">Data de cadastro<input type="date" id="pf-data" value="${esc(p.data_cadastro || '')}"></label>
      <label class="campo full">Observações<textarea id="pf-obs">${esc(p.observacoes || '')}</textarea></label>
    </div>`, {
    extraRodape: p.id ? `<button class="btn btn-perigo" style="margin-right:auto" onclick="confirmar('Excluir este portal?').then(ok => ok && Dados.excluirPortal(${p.id}).then(()=>{fecharModal();Views.portais();}).catch(erro))">Excluir</button>` : '',
    onSalvar: async () => {
      const r = { id: p.id, empresa: $('#pf-empresa').value.trim(), segmento: $('#pf-segmento').value || null, forma_acesso: $('#pf-forma').value || null,
        link: $('#pf-link').value || null, validacao: $('#pf-valid').value || null, status_comercial: $('#pf-status').value,
        responsavel_nome: $('#pf-resp').value || null, data_cadastro: $('#pf-data').value || null, observacoes: $('#pf-obs').value || null };
      if (!r.empresa) { toast('Informe a empresa', 'erro'); return false; }
      if (!r.id) delete r.id;
      await Dados.salvarPortal(r); toast('Portal salvo'); Views.portais();
    }
  });
  render();
};

// ===================== PLATAFORMAS =====================
Views.plataformas = async function () {
  vista().innerHTML = '<div class="carregando"></div>';
  const lista = await Dados.plataformas();
  const status = ['Não cadastrado', 'Em cadastro', 'Cadastrado', 'Ativo recebendo cotações', 'Descartado'];
  vista().innerHTML = `
    <div class="card">
      <div class="barra-filtros" style="padding:12px 14px 0"><strong>Plataformas de compras e fontes de prospecção</strong><span class="espaco"></span>
        <button class="btn btn-primario btn-sm" id="pl-novo">+ Adicionar</button></div>
      <div class="tabela-wrap"><table><thead><tr><th>Nome</th><th>Tipo</th><th>Prioridade</th><th>Status</th><th>Observações</th><th>Site</th></tr></thead>
      <tbody>${lista.map(p => `<tr class="clicavel" data-pl="${p.id}"><td class="empresa">${esc(p.nome)}</td><td class="small">${esc(p.tipo || '')}</td>
        <td>${p.prioridade ? `<span class="selo ${p.prioridade === 'Muito alta' ? 'prio-A' : 'prio-B'}">${esc(p.prioridade)}</span>` : '—'}</td>
        <td><span class="selo ${(p.status || '').startsWith('Cadastrado') || (p.status || '').startsWith('Ativo') ? 'ok' : ''}">${esc(p.status || '—')}</span></td>
        <td class="small">${esc(p.observacoes || '')}</td>
        <td>${p.site ? `<a href="${esc(p.site)}" target="_blank" rel="noopener" class="link small" data-nao-abrir>Abrir ↗</a>` : ''}</td></tr>`).join('')}</tbody></table></div>
    </div>`;
  const editar = (p) => abrirModal(p.id ? 'Editar plataforma' : 'Nova plataforma', `
    <div class="grid-form">
      <label class="campo full">Nome<input id="pl-nome" value="${esc(p.nome || '')}"></label>
      <label class="campo full">Site<input id="pl-site" value="${esc(p.site || '')}"></label>
      <label class="campo">Tipo<select id="pl-tipo">${opcoes(['Plataforma de compras', 'Fonte de prospecção'], p.tipo || 'Plataforma de compras')}</select></label>
      <label class="campo">Prioridade<select id="pl-prio">${opcoes(['Muito alta', 'Alta', 'Média', 'Baixa'], p.prioridade, '—')}</select></label>
      <label class="campo full">Status<select id="pl-status">${opcoes(status, p.status || 'Não cadastrado')}</select></label>
      <label class="campo full">Observações<textarea id="pl-obs">${esc(p.observacoes || '')}</textarea></label>
    </div>`, {
    extraRodape: p.id ? `<button class="btn btn-perigo" style="margin-right:auto" onclick="confirmar('Excluir esta plataforma?').then(ok => ok && Dados.excluirPlataforma(${p.id}).then(()=>{fecharModal();Views.plataformas();}).catch(erro))">Excluir</button>` : '',
    onSalvar: async () => {
      const r = { nome: $('#pl-nome').value.trim(), site: $('#pl-site').value || null, tipo: $('#pl-tipo').value, prioridade: $('#pl-prio').value || null,
        status: $('#pl-status').value, observacoes: $('#pl-obs').value || null };
      if (!r.nome) { toast('Informe o nome', 'erro'); return false; }
      if (p.id) r.id = p.id;
      await Dados.salvarPlataforma(r); toast('Salvo'); Views.plataformas();
    }
  });
  $('#pl-novo').onclick = () => editar({});
  $$('[data-pl]').forEach(tr => tr.onclick = ev => { if (ev.target.closest('[data-nao-abrir]')) return; editar(lista.find(p => p.id === Number(tr.dataset.pl))); });
};

