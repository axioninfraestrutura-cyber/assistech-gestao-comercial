// Gestão Comercial › Logística: a tela de Logística do AssisPrint (assisprint/js/logistica.js) aberta dentro do portal,
// como o Fechamentos. Lê o banco do AssisPrint (projeto separado) com o login do AssisPrint: aproveita a sessão já
// aberta neste navegador ou pede o login do AssisPrint aqui mesmo. As permissões são as do AssisPrint
// (logistica.ver e logistica.rotas) e o servidor confere tudo de novo.
// Este arquivo vem antes de assisprint/js/mapa.js e assisprint/js/logistica.js (usa apCliente de fechamentos.js).

const LogCRM = { eu: null, perfis: {} };
const LG_TOPO = '<div class="fe-topo"><a href="#/inicio">← Todos os sistemas</a></div>';
const lgPode = k => { const e = LogCRM.eu; if (!e) return false; if (e.papel === 'admin') return true;
  return (e.permissoes?.[k] ?? LogCRM.perfis[e.papel]?.permissoes?.[k] ?? false) === true; };

window.LG_CTX = {
  db: () => apCliente(),
  alvo: () => { const v = feVista(); v.classList.add('lg-largo'); return v; },
  pode: lgPode,
  eu: () => LogCRM.eu,
  topo: LG_TOPO,
  chamado: id => `href="assisprint/#/chamado?id=${id}" target="_blank" rel="noopener" title="Abre o chamado no AssisPrint"`,
  equip: id => window.open('assisprint/#/equip?id=' + id, '_blank', 'noopener'),
  motorista: papel => !!LogCRM.perfis[papel]?.permissoes?.['entregas.fazer'] || papel === 'motorista',
  raiz: () => '',
};

// pedaços do AssisPrint que a tela usa (toner do pedido, número do chamado e campo de busca)
const numCh = id => 'Nº ' + String(id).padStart(4, '0');
const CORES_TONER = [['preto', 'Preto'], ['ciano', 'Ciano'], ['magenta', 'Magenta'], ['amarelo', 'Amarelo']];
const nomeCor = k => (CORES_TONER.find(c => c[0] === k) || [k, 'Cor não informada'])[1];
function tonersDo(ch) {
  if (ch.tipo !== 'Toner') return null;
  const t = {}; let total = 0;
  for (const [k] of CORES_TONER) { const n = +(ch.toner?.[k] || 0); if (n) { t[k] = n; total += n; } }
  if (!total) { t.nao_informado = 1; total = 1; }
  return { porCor: t, total };
}
const pilulasToner = t => t ? Object.entries(t.porCor).map(([k, n]) => `<span class="ch-toner ct-${k}">${n}× ${nomeCor(k)}</span>`).join(' ') : '';
function campoBusca({ id, valor = '', placeholder = 'Buscar', classe = '' }) {
  return `<div class="ap-busca ${classe}"><svg class="ap-busca-lupa" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="${id}" value="${esc(valor)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" aria-label="${esc(placeholder)}"><button type="button" class="ap-busca-x" aria-label="Limpar pesquisa" tabindex="-1">×</button></div>`;
}
document.addEventListener('click', ev => { const x = ev.target.closest('.ap-busca-x'); if (!x) return; const i = x.parentElement.querySelector('input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); });

// pedaços do AssisPrint que as abas de toner usam (níveis das impressoras e estoque)
const ic = s => s;
const COR_SUP = { preto: '#1d1b2f', ciano: '#00AEEF', magenta: '#E4007C', amarelo: '#FFD100' };
const ehCilindro = s => /cilindro|drum|imaging|fotocondutor|photo ?conductor|\bopc\b|unidade de imagem|tambor/i.test(s?.nome || '');
function nomeEquip(e) { return e.apelido || e.modelo || 'Impressora'; }
async function todasLinhas(mk) {
  const tudo = [];
  for (let i = 0; ; i += 1000) { const r = chk(await mk().range(i, i + 999)); tudo.push(...r); if (r.length < 1000) return tudo; }
}
function barraToner(s, compacta = false) {
  const p = s.percentual, cor = COR_SUP[s.cor] || '#8a88a8';
  const txt = p === null || p === undefined ? (s.nivel === -3 ? 'OK' : '—') : p + '%';
  return `<div class="ap-toner ${compacta ? 'compacta' : ''} ${p !== null && p < 10 ? 'baixo' : ''}" title="${esc(s.nome)}: ${txt}">
    ${compacta ? '' : `<span class="ap-toner-nome">${esc(s.nome)}</span>`}
    <div class="ap-toner-trilho"><i style="width:${p ?? (s.nivel === -3 ? 100 : 0)}%;background:${cor}"></i></div>
    <span class="ap-toner-pct">${txt}</span></div>`;
}
function tonersCompactos(sups) {
  const t = (sups || []).filter(s => s.cor).sort((a, b) => ['preto', 'ciano', 'magenta', 'amarelo'].indexOf(a.cor) - ['preto', 'ciano', 'magenta', 'amarelo'].indexOf(b.cor));
  return t.length ? `<div class="ap-toners-mini">${t.map(s => barraToner(s, true)).join('')}</div>` : '<span class="muted small">—</span>';
}

const LogisticaCRM = {
  // confere o login do AssisPrint e a permissão; devolve false quando mostrou o login ou o aviso
  async entrar() {
    Portal.mostrar();
    const sbA = apCliente();
    const { data: { session } } = await sbA.auth.getSession();
    if (!session) { this.login(); return false; }
    const [eu, perfis] = await Promise.all([
      sbA.from('usuarios').select('user_id,nome,papel,ativo,permissoes').eq('user_id', session.user.id).maybeSingle().then(apChk),
      sbA.from('perfis').select('chave,nome,permissoes').then(r => apChk(r) || [])]);
    LogCRM.eu = eu?.ativo ? eu : null;
    LogCRM.perfis = Object.fromEntries(perfis.map(p => [p.chave, p]));
    if (!LogCRM.eu || !['logistica.ver', 'logistica.rotas', 'toner.ver', 'estoque.ver', 'estoque.editar'].some(lgPode)) {
      feVista().innerHTML = `${LG_TOPO}<div class="card card-pad fe-aviso"><h3>Sem permissão</h3><p>O login <b>${esc(session.user.email)}</b> do AssisPrint não tem acesso à Logística. Peça ao administrador do AssisPrint a permissão "Ver a logística", "Montar rotas de entrega" ou de toner e estoque.</p>
        <button class="btn" id="lg-sair">Entrar com outro login do AssisPrint</button></div>`;
      $('#lg-sair').onclick = async () => { await sbA.auth.signOut({ scope: 'local' }); App.navegar(); };
      return false;
    }
    return true;
  },
  async tela(p) {
    if (!await this.entrar()) return;
    await Logistica.tela(p?.get('aba') || 'pedidos');
    this.rodape();
  },
  async comprovante(p) {
    if (!await this.entrar()) return;
    await Logistica.comprovante(+p.get('id'));
  },
  // quem está logado no AssisPrint, com a opção de trocar
  rodape() {
    const v = feVista(); if (!v.querySelector('.ap-titulo')) return;
    v.querySelector('.ap-titulo').insertAdjacentHTML('beforeend', `<div class="small muted">AssisPrint · ${esc(LogCRM.eu.nome)} <button class="btn-link" id="lg-trocar">trocar login</button></div>`);
    $('#lg-trocar').onclick = async () => { Logistica.parar(); await apCliente().auth.signOut({ scope: 'local' }); App.navegar(); };
  },
  login() {
    feVista().innerHTML = `${LG_TOPO}<div class="card card-pad fe-login"><h3>Entrar no AssisPrint</h3>
      <p class="muted">Os pedidos de toner, as rotas e os motoristas ficam no AssisPrint. Entre com o seu login do AssisPrint.</p>
      <form id="lg-form"><label class="campo">E-mail<input id="lg-email" type="email" autocomplete="username" required></label>
      <label class="campo">Senha<input id="lg-senha" type="password" autocomplete="current-password" required></label>
      <button class="btn btn-primario" type="submit">Entrar</button></form></div>`;
    $('#lg-form').onsubmit = async ev => {
      ev.preventDefault(); const b = ev.submitter; b.disabled = true;
      try {
        const { error } = await apCliente().auth.signInWithPassword({ email: $('#lg-email').value.trim(), password: $('#lg-senha').value });
        if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message);
        App.navegar();
      } catch (e) { erro(e); b.disabled = false; }
    };
  },
};
