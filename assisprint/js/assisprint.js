// AssisPrint — gestão de impressoras em outsourcing (equipe Assistech) e portal do cliente.
// Equipe (admin/técnico): clientes, equipamentos, leituras, consumo, faturamento, chamados, agente coletor e acessos.
// Cliente: as impressoras dele, páginas impressas, nível de toner e chamados.
const sb = supabase.createClient(AP_CONFIG.SUPABASE_URL, AP_CONFIG.SUPABASE_KEY);
const CLI_COLS = 'id,nome,cnpj,contato,email,telefone,endereco,cep,logradouro,numero,complemento,bairro,cidade,uf,franquia_pb,franquia_cor,valor_mensal,modalidade,valor_franquia_pb,valor_franquia_cor,valor_excedente_pb,valor_excedente_cor,valor_a3_pb,valor_a3_cor,dia_fechamento,observacoes,contrato,ativo,agente_visto_em,agente_versao,agente_maquina,created_at';
const STATUS_TXT = { ok: 'Funcionando', aviso: 'Atenção', erro: 'Com erro', offline: 'Desligada', desconhecido: 'Sem informação', semcom: 'Sem comunicação' };
const COR_SUP = { preto: '#1d1b2f', ciano: '#00AEEF', magenta: '#E4007C', amarelo: '#FFD100' };
const TIPOS_CHAMADO = ['Toner', 'Defeito', 'Papel atolado', 'Manutenção', 'Suporte', 'Outro'];
// chamados de computador, notebook, monitor etc. (equipamento de TI em vez de impressora)
const ehChamadoTI = t => t === 'Manutenção';
const STATUS_CHAMADO = ['Aberto', 'Em atendimento', 'Concluído'];
// Equipamentos de TI (computador, notebook, monitor...): nome, nº do ativo e de quem é (usado no portal, nos chamados e no app)
const TIPOS_ATIVO = { desktop: 'Desktop', notebook: 'Notebook', all_in_one: 'All-in-one', monitor: 'Monitor', servidor: 'Servidor', tablet: 'Tablet', outro: 'Outro' };
const PROPRIEDADE = { locacao: 'Assistech (locação)', cliente: 'Próprio do cliente' };
const propriedadeTxt = a => PROPRIEDADE[a.vinculo] || 'A confirmar';
// "Dell" + "DELL P2422H" -> "Dell P2422H" (sem repetir a marca)
function nomeAtivo(a) {
  const n = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const m = a.modelo && a.marca && n(a.modelo).startsWith(n(a.marca)) && /^[\s-]/.test(a.modelo.slice(a.marca.length)) ? a.modelo.slice(a.marca.length + 1).trim() : a.modelo;
  return [a.marca, m].filter(Boolean).join(' ') || TIPOS_ATIVO[a.tipo] || 'Equipamento';
}
// "Ativo 0102 · Dell OptiPlex 7090"
const rotuloAtivo = a => [a.patrimonio && 'Ativo ' + a.patrimonio, nomeAtivo(a)].filter(Boolean).join(' · ');
const ATIVO_COLS_CH = 'id,cliente_id,tipo,marca,modelo,serie,patrimonio,hostname,setor,responsavel,usuario_logado,vinculo,situacao';

function chk(r) { if (r.error) throw r.error; return r.data; }
async function erroFn(error, data) {
  if (error) { let m = error.message; try { m = (await error.context.json()).erro || m; } catch { /* mensagem padrão */ } throw new Error(m); }
  if (data?.erro) throw new Error(data.erro);
}
// Cadastro de acessos (função no servidor). Se a sessão deste navegador foi encerrada em outro lugar,
// renova uma vez; se não der, pede para entrar de novo (em vez de repetir "Faça login novamente").
async function chamarUsuarios(corpo) {
  let r = await sb.functions.invoke('usuarios', { body: corpo });
  if (r.error?.context?.status === 401) {
    const { error } = await sb.auth.refreshSession();
    if (error) {
      fecharModal(); await sb.auth.signOut({ scope: 'local' });
      throw new Error('Sua sessão foi encerrada. Entre de novo com seu e-mail e senha e tente outra vez.');
    }
    r = await sb.functions.invoke('usuarios', { body: corpo });
  }
  return r;
}
const Est = { usuario: null, eu: null, canal: null, perfis: {} };
// Perfis de acesso: cada acesso tem um perfil (papel) do tipo equipe (interna), tecnico (campo) ou cliente.
// O Administrador pode tudo; os demais seguem as permissões do perfil + ajustes individuais do acesso.
const perfilDe = papel => Est.perfis[papel] || { chave: papel, nome: papel, permissoes: {},
  tipo: ['cliente', 'cliente_admin'].includes(papel) ? 'cliente' : ['tecnico', 'terceirizado'].includes(papel) ? 'tecnico' : 'equipe' };
const tipoEu = () => Est.eu ? perfilDe(Est.eu.papel).tipo : null;
const ehAdmin = () => Est.eu?.papel === 'admin';
const ehInterno = () => tipoEu() === 'equipe';                              // equipe interna (escritório)
const ehTecnico = () => tipoEu() === 'tecnico';                             // vê só os chamados direcionados a ele
const ehEquipe = () => ehInterno() || ehTecnico();                          // qualquer pessoa da Assistech
const ehCliente = () => tipoEu() === 'cliente';
const pode = k => !!Est.eu && (ehAdmin() || (Est.eu.permissoes?.[k] ?? perfilDe(Est.eu.papel).permissoes?.[k] ?? false) === true);
const podeAlgum = (...ks) => ks.some(pode);
const nomePapel = papel => perfilDe(papel).nome || papel;
// atalhos usados nas telas
const veValores = () => ehInterno() ? pode('contratos.ver') || pode('faturamento.ver') : ehCliente() ? pode('portal.valores') : false;
const podeAbrirChamado = () => ehInterno() ? pode('chamados.abrir') : ehCliente() ? pode('portal.chamados_abrir') : false;
const vista = () => $('#vista');

// ---------- utilidades ----------
function statusReal(e) {
  if (!e.ultima_leitura_em) return 'desconhecido';
  if (Date.now() - new Date(e.ultima_leitura_em) > AP_CONFIG.SEM_COMUNICACAO_HORAS * 3600e3) return 'semcom';
  return e.status || 'desconhecido';
}
function seloStatus(e) { const s = statusReal(e); return `<span class="ap-status st-${s}" title="${esc(e.status_texto || '')}">${STATUS_TXT[s]}</span>`; }
// No AssisPrint os valores são cobrança: sempre com centavos (R$ 130,00). Substitui o fmtMoeda arredondado do util.js só nesta página.
function fmtMoeda(v) { return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function nomeEquip(e) { return e.apelido || e.modelo || 'Impressora'; }
// cilindro / unidade de imagem / fotocondutor: não entra no "toner baixo"
const ehCilindro = s => /cilindro|drum|imaging|fotocondutor|photo ?conductor|\bopc\b|unidade de imagem|tambor/i.test(s?.nome || '');

// Troca de impressora: a nova pega o IP da antiga. Grupos de impressoras ativas do mesmo cliente no mesmo IP
// que a equipe ainda não conferiu (a mais antiga primeiro)
function trocasPendentes(eqs) {
  const g = {}; eqs.filter(e => e.ip && e.ativo && e.monitorar !== false).forEach(e => (g[e.cliente_id + '|' + e.ip] ||= []).push(e));
  return Object.values(g).filter(l => l.length > 1 && l.some(e => e.ip_conferido !== e.ip))
    .map(l => l.sort((a, b) => new Date(a.created_at) - new Date(b.created_at)));
}
function blocoTrocas(conflitos, cliMap) {
  if (!conflitos.length) return '';
  const item = e => `<div class="eq-troca-linha"><div><b>${esc(nomeEquip(e))}</b> <span class="muted">${esc(e.modelo && e.modelo !== nomeEquip(e) ? e.modelo : '')}</span>
      <div class="small muted">Série <span class="pq-mono">${esc(e.serie || '—')}</span> · contador ${e.contador_total != null ? fmtNum(e.contador_total) : '—'} · cadastrada ${fmtData(e.created_at)} · última leitura ${e.ultima_leitura_em ? relativo(e.ultima_leitura_em) : '—'}</div></div>
      ${e.numero_ativo ? `<span class="ap-ativo">Ativo ${esc(e.numero_ativo)}</span>` : ''}</div>`;
  return `<div class="card eq-trocas"><div class="eq-trocas-cab"><b>Possível troca de impressora</b>
      <span class="muted small">Impressoras diferentes respondendo no mesmo IP. Confirme se o técnico trocou a impressora.</span></div>
    ${conflitos.map((l, i) => `<div class="eq-troca"><div class="eq-troca-info"><div class="small"><b>${esc(cliMap[l[0].cliente_id]?.nome || '')}</b> · IP <span class="pq-mono">${esc(l[0].ip)}</span></div>
        <div class="eq-troca-linhas">${l.map(item).join('')}</div></div>
      <button class="btn btn-sm btn-perigo-suave" data-troca="${i}">É troca?</button></div>`).join('')}</div>`;
}
function ligarTrocas(conflitos, cliMap) {
  $$('[data-troca]').forEach(b => b.onclick = () => {
    const l = conflitos[+b.dataset.troca], nova = l[l.length - 1];
    abrirModal('Foi troca de impressora?', `
      <p style="margin-top:0">${esc(cliMap[l[0].cliente_id]?.nome || '')}: ${l.length} impressoras no IP <b class="pq-mono">${esc(l[0].ip)}</b>. Qual é a impressora <b>nova</b>, a que ficou no cliente?</p>
      ${l.map(e => `<label class="opcao-radio full eq-troca-op"><input type="radio" name="tr-nova" value="${e.id}" ${e.id === nova.id ? 'checked' : ''}>
        <span><b>${esc(nomeEquip(e))}</b> · série <span class="pq-mono">${esc(e.serie || '—')}</span><br><span class="small muted">contador ${e.contador_total != null ? fmtNum(e.contador_total) : '—'} · cadastrada ${fmtData(e.created_at)}</span></span></label>`).join('')}
      <p class="small muted">Sim, foi troca: a antiga sai do contrato (fica no histórico) e a nova recebe o nome, setor, nº do ativo, valores e alertas dela.<br>
        Não é troca: as duas continuam e este aviso some.</p>`, {
      salvar: 'Sim, foi troca',
      extraRodape: '<button class="btn" id="tr-nao" style="margin-right:auto">Não é troca</button>',
      onSalvar: async () => {
        const nv = +$('input[name="tr-nova"]:checked').value;
        for (const e of l.filter(x => x.id !== nv)) chk(await sb.rpc('confirmar_troca', { antiga: e.id, nova: nv }));
        toast('Troca registrada'); App.navegar(true);
      },
    });
    $('#tr-nao').onclick = async () => {
      try {
        chk(await sb.from('equipamentos').update({ ip_conferido: l[0].ip }).in('id', l.map(e => e.id)));
        chk(await sb.from('alertas').update({ resolvido_em: new Date().toISOString() }).in('equipamento_id', l.map(e => e.id)).eq('tipo', 'troca').is('resolvido_em', null));
        fecharModal(); toast('Marcado: não é troca'); App.navegar(true);
      } catch (e) { erro(e); }
    };
  });
}
// Lê todas as linhas de uma consulta, de 1000 em 1000 (o servidor devolve no máximo 1000 por vez).
// mk monta a consulta de novo a cada página e precisa ter uma ordem fixa (ex.: .order('id')).
async function todasLinhas(mk) {
  const tudo = [];
  for (let i = 0; ; i += 1000) { const r = chk(await mk().range(i, i + 999)); tudo.push(...r); if (r.length < 1000) return tudo; }
}
// Chave "Aviso de toner na tela" de cada computador com o agente (janela do Windows às 10h e 16h; agente 1.8 ou mais novo)
function chaveTonerTela(p, edita) {
  if (!p.id) return '<span class="muted small">—</span>';
  return edita ? `<label class="aj-sw" title="Mostrar neste computador a janela de toner baixo (10h e 16h)"><input type="checkbox" data-toner-tela="${p.id}" ${p.aviso_toner_tela ? 'checked' : ''}><span></span></label>`
    : p.aviso_toner_tela ? 'Ligado' : '<span class="muted">Desligado</span>';
}
function ligarTonerTela(raiz = document) {
  $$('[data-toner-tela]', raiz).forEach(c => {
    c.closest('td').onclick = ev => ev.stopPropagation();
    c.onchange = async () => {
      try { chk(await sb.rpc('ativo_aviso_toner', { ids: [+c.dataset.tonerTela], ligar: c.checked }));
        toast(c.checked ? 'Aviso de toner ligado neste computador. Vale a partir da próxima coleta (até 15 min).' : 'Aviso de toner desligado neste computador'); }
      catch (e) { c.checked = !c.checked; erro(e); }
    };
  });
}
// Campo de pesquisa padrão: lupa, botão de limpar (aparece só com texto) e foco suave
function campoBusca({ id, valor = '', placeholder = 'Buscar', classe = '' }) {
  return `<div class="ap-busca ${classe}"><svg class="ap-busca-lupa" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" id="${id}" value="${esc(valor)}" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false" aria-label="${esc(placeholder)}"><button type="button" class="ap-busca-x" aria-label="Limpar pesquisa" tabindex="-1">×</button></div>`;
}
document.addEventListener('click', ev => { const x = ev.target.closest('.ap-busca-x'); if (!x) return; const i = x.parentElement.querySelector('input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus(); });
// Seletor de tipo do hub "Equipamentos" (equipe): alterna entre impressoras e computadores/TI, mantendo cada rota.
function abasEquip(ativa) {
  return `<nav class="ap-tipo-sel" aria-label="Tipo de equipamento">
    <a href="#/equipamentos" class="${ativa === 'equipamentos' ? 'ativo' : ''}">Impressoras</a>
    <a href="#/parque" class="${ativa === 'parque' ? 'ativo' : ''}">Computadores e TI</a></nav>`;
}
// Número do ativo (patrimônio) da impressora
const seloAtivo = e => e.numero_ativo ? `<span class="ap-ativo" title="Número do ativo (patrimônio)">Ativo ${esc(e.numero_ativo)}</span>` : '';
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
// Período de faturamento: do dia de fechamento do mês até a véspera no mês seguinte
function periodoMes(ano, mes, dia = 1) {
  const de = new Date(ano, mes, dia, 0, 0, 0), ate = new Date(ano, mes + 1, dia, 0, 0, 0); ate.setSeconds(-1);
  return { de, ate };
}
const nomeMes = (a, m) => new Date(a, m, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase());
// P&B e cor: impressoras que não separam os contadores contam tudo como P&B
// A3: páginas A3 P&B e cor (parte do P&B e da cor), quando a impressora informa
function separar(c) { const pb = Number(c.pb) || 0, cor = Number(c.cor) || 0, tot = Number(c.total) || 0, a3pb = Number(c.a3_pb) || 0, a3cor = Number(c.a3_cor) || 0;
  return pb || cor ? { pb, cor, total: Math.max(tot, pb + cor), a3pb: Math.min(a3pb, pb), a3cor: Math.min(a3cor, cor) } : { pb: tot, cor: 0, total: tot, a3pb: Math.min(a3pb, tot), a3cor: 0 }; }
async function consumo(cliente, de, ate) {
  const r = chk(await sb.rpc('consumo', { c: cliente, de: de.toISOString(), ate: ate.toISOString() }));
  const porEq = {}; let pb = 0, cor = 0, total = 0, a3pb = 0, a3cor = 0;
  for (const x of r) { const s = separar(x); porEq[x.equipamento_id] = { ...s, ini: x.leitura_inicial, fim: x.leitura_final }; pb += s.pb; cor += s.cor; total += s.total; a3pb += s.a3pb; a3cor += s.a3cor; }
  return { porEq, pb, cor, total, a3pb, a3cor };
}
function grafico(meses) {
  const max = Math.max(1, ...meses.map(m => m.total));
  return `<div class="ap-grafico">${meses.map(m => `
    <div class="ap-col" title="${esc(m.rotulo)}: ${fmtNum(m.total)} páginas${m.cor ? ` (${fmtNum(m.cor)} coloridas)` : ''}">
      <span class="ap-col-valor">${m.total ? fmtNum(m.total) : ''}</span>
      <div class="ap-col-barra"><i style="height:${m.total * 100 / max}%"></i>${m.cor ? `<b style="height:${m.cor * 100 / max}%"></b>` : ''}</div>
      <span class="ap-col-mes">${esc(m.curto)}</span></div>`).join('')}</div>`;
}
async function graficoCliente(c, meses = 12) {
  const r = chk(await sb.rpc('consumo_mensal', { c, meses }));
  return r.map(x => { const d = new Date(x.mes + 'T12:00:00'); const s = separar(x);
    return { ...s, rotulo: nomeMes(d.getFullYear(), d.getMonth()), curto: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') + '/' + String(d.getFullYear()).slice(2) }; });
}
function seletorMes(id, valor) {
  const hoje = new Date(); const ops = [];
  for (let i = 0; i < 18; i++) { const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1); ops.push({ v: `${d.getFullYear()}-${d.getMonth()}`, t: nomeMes(d.getFullYear(), d.getMonth()) }); }
  return `<select id="${id}" aria-label="Mês">${opcoes(ops, valor)}</select>`;
}
const mesAtual = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth()}`; };
const lerMes = v => v.split('-').map(Number);

// ============================== Login ==============================
const Login = {
  modo: 'entrar',
  async mostrar(msg) {
    $('#app').classList.add('hidden'); $('#tela-login').classList.remove('hidden');
    if (msg) this.aviso(msg, 'erro');
    try { const temAdmin = chk(await sb.rpc('tem_admin')); $('#alterna-primeiro').classList.toggle('hidden', !!temAdmin); } catch { /* sem conexão */ }
  },
  aviso(t, tipo = 'ok') { const m = $('#login-msg'); m.className = 'msg ' + tipo; m.textContent = t; },
  ligar() {
    $('#form-login').onsubmit = async ev => {
      ev.preventDefault();
      const email = $('#login-email').value.trim(), senha = $('#login-senha').value, b = $('#login-btn');
      b.disabled = true;
      try {
        if (this.modo === 'primeiro') {
          const nome = $('#login-nome').value.trim();
          if (!nome) throw new Error('Informe o seu nome');
          const { data, error } = await sb.auth.signUp({ email, password: senha, options: { data: { nome }, emailRedirectTo: location.origin + location.pathname } });
          if (error) throw error;
          if (!data.session) { this.aviso('Conta criada. Confirme pelo link enviado ao seu e-mail e depois entre aqui.'); this.trocar('entrar'); }
        } else {
          const { error } = await sb.auth.signInWithPassword({ email, password: senha });
          if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : /confirm/i.test(error.message) ? 'Confirme o seu e-mail pelo link enviado antes de entrar.' : error.message);
        }
      } catch (e) { this.aviso(e.message, 'erro'); }
      finally { b.disabled = false; }
    };
    $('#link-esqueci').onclick = async ev => {
      ev.preventDefault();
      const email = $('#login-email').value.trim();
      if (!email) { this.aviso('Digite o seu e-mail no campo acima e clique de novo em "Esqueci minha senha".', 'erro'); return; }
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      this.aviso(error ? error.message : 'Se o e-mail tiver acesso, enviamos um link para criar uma nova senha.', error ? 'erro' : 'ok');
    };
    $('#link-primeiro').onclick = ev => { ev.preventDefault(); this.trocar(this.modo === 'primeiro' ? 'entrar' : 'primeiro'); };
  },
  trocar(modo) {
    this.modo = modo; const p = modo === 'primeiro';
    $('#campo-nome').classList.toggle('hidden', !p);
    $('#login-titulo').textContent = p ? 'Primeiro administrador' : 'Entrar';
    $('#login-sub').textContent = p ? 'Crie o acesso de quem vai administrar o AssisPrint. Os demais acessos são criados por você depois.' : 'Acesse com o e-mail e a senha que a Assistech enviou para você.';
    $('#login-btn').textContent = p ? 'Criar acesso' : 'Entrar';
    $('#link-primeiro').textContent = p ? 'Voltar para entrar' : 'Criar o primeiro acesso de administrador';
    $('#login-senha').autocomplete = p ? 'new-password' : 'current-password';
  },
};

function modalNovaSenha() {
  abrirModal('Criar nova senha', `<div class="grid-form">
      <label class="campo">Nova senha<input type="password" id="ns-1" autocomplete="new-password" minlength="8"></label>
      <label class="campo">Repita a senha<input type="password" id="ns-2" autocomplete="new-password"></label></div>
    <p class="small muted" style="margin:10px 0 0">Mínimo 8 caracteres.</p>`, {
    salvar: 'Salvar senha',
    onSalvar: async () => {
      const a = $('#ns-1').value, b = $('#ns-2').value;
      if (a.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres');
      if (a !== b) throw new Error('As senhas não conferem');
      const { error } = await sb.auth.updateUser({ password: a }); if (error) throw error;
      toast('Senha salva');
    }
  });
}

// ============================== Aplicativo ==============================
const App = {
  async entrar(sessao) {
    Est.usuario = sessao.user;
    const eu = chk(await sb.from('usuarios').select('*').eq('user_id', sessao.user.id).maybeSingle());
    if (!eu || !eu.ativo) { await sb.auth.signOut({ scope: 'local' }); Login.mostrar('Este login não tem acesso ao AssisPrint. Fale com a Assistech.'); return; }
    try { Est.perfis = Object.fromEntries((chk(await sb.from('perfis').select('*').order('ordem')) || []).map(p => [p.chave, p])); } catch { Est.perfis = {}; }
    Est.eu = eu;
    if (window.AP_APP && ehCliente()) { Est.eu = null; await sb.auth.signOut({ scope: 'local' }); Login.mostrar('Este aplicativo é só para os técnicos da Assistech. Clientes acessam pelo site do AssisPrint.'); return; }
    $('#tela-login').classList.add('hidden'); $('#app').classList.remove('hidden');
    $('#ap-nome').textContent = eu.nome;
    $('#ap-papel').textContent = nomePapel(eu.papel);
    const menu = (window.AP_APP ? [['chamados', 'Chamados'], ['equipamentos', 'Equipamentos', podeAlgum('equipamentos.ver', 'ti.ver') || ehTecnico()]]
      : ehTecnico() ? [['chamados', 'Meus chamados']]
      : ehInterno() ? [['painel', 'Painel', pode('painel.ver')], ['clientes', 'Clientes', pode('clientes.ver')], ['equipamentos', 'Equipamentos', podeAlgum('equipamentos.ver', 'ti.ver')],
          ['chamados', 'Chamados', podeAlgum('chamados.ver', 'chamados.ver_toner', 'chamados.abrir')], ['faturamento', 'Faturamento', podeAlgum('faturamento.ver', 'fornecedores.ver')],
          ['relatorios', 'Relatórios', pode('relatorios.ver') && veValores()], ['acessos', 'Acessos', podeAlgum('acessos.ver', 'acessos.editar', 'perfis.editar')]]
      : [['inicio', 'Painel'], ['equipamentos', 'Meus equipamentos', podeAlgum('portal.equipamentos', 'portal.parque')], ['consumo', 'Consumo e fatura', pode('portal.consumo')],
          ['relatorios', 'Relatórios', pode('portal.relatorios') && veValores()], ['chamados', 'Chamados'], ['auditech', 'Auditech', pode('portal.auditech')], ['agente', 'Agente coletor', pode('portal.agente')], ['acessos', 'Acessos', pode('portal.acessos')]]).filter(m => m[2] !== false);
    Est.menu = menu.map(m => m[0]);
    $('#ap-menu').innerHTML = menu.map(([r, t]) => `<a href="#/${r}" data-rota="${r}">${t}</a>`).join('');
    // app: ao abrir/entrar, começa sempre na lista de chamados (só abre um chamado direto quando veio de uma notificação)
    if (window.AP_APP) { const h = location.hash; history.replaceState(null, '', /[?&]aviso=1/.test(h) ? h.replace(/[?&]aviso=1/, '') : soEntregas() ? '#/entregas' : '#/chamados'); }
    if (!window.AP_APP) { Conta.iniciar(); const ini = (Est.eu.prefs || {}).inicio; if (ini && !/^#\/[a-z]/.test(location.hash)) history.replaceState(null, '', '#/' + ini); }
    this.tempoReal();
    this.navegar();
  },
  tempoReal() {
    if (Est.canal) sb.removeChannel(Est.canal);
    const atualizar = debounce(() => { if ($('#modal-fundo').classList.contains('hidden')) this.navegar(true); }, 1500);
    Est.canal = sb.channel('assisprint')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipamentos' }, atualizar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chamados' }, atualizar)
      .subscribe();
  },
  async navegar(silencioso = false) {
    if (!Est.eu) return;
    const h = location.hash.replace(/^#\/?/, '');
    const [nome, qs] = h.split('?'); const p = new URLSearchParams(qs || '');
    const rotas = window.AP_APP ? { chamados: () => soEntregas() ? Entregas.tela() : AppTec.chamados(silencioso), entregas: () => Entregas.tela(), 'entrega-comprovante': () => Logistica.comprovante(+p.get('id')), chamado: () => Chamados.detalhe(+p.get('id')), 'chamado-relatorio': () => Chamados.relatorioAtendimento(+p.get('id')), novo: () => AppTec.novo(p), avisos: () => Avisos.tela(), equipamentos: () => AppTec.equipamentos(silencioso), equip: () => Telas.equipamento(+p.get('id')), ativo: () => Parque.detalhe(+p.get('id'), p.get('aba')) }
      : ehTecnico()
      ? { chamados: () => Telas.chamados(), chamado: () => Chamados.detalhe(+p.get('id')), 'chamado-relatorio': () => Chamados.relatorioAtendimento(+p.get('id')), equip: () => Telas.equipamento(+p.get('id')), ativo: () => Parque.detalhe(+p.get('id'), p.get('aba')), ...Conta.rotas() }
      : ehInterno()
      ? { painel: () => Equipe.painel(), 'chamado-relatorio': () => Chamados.relatorioAtendimento(+p.get('id')), clientes: () => Equipe.clientes(), cliente: () => Equipe.cliente(+p.get('id'), p.get('aba') || 'info'),
          equipamentos: () => Equipe.equipamentos(), toner: () => Telas.irLogistica(p.get('aba') === 'estoque' ? 'estoque' : 'toner'), logistica: () => Telas.irLogistica(p.get('aba') || 'pedidos'), 'entrega-comprovante': () => Logistica.comprovante(+p.get('id')), equip: () => Telas.equipamento(+p.get('id')), chamados: () => Telas.chamados(),
          faturamento: () => Equipe.faturamento(p.get('mes') || mesAtual()), acessos: () => p.get('aba') === 'perfis' || !podeAlgum('acessos.ver', 'acessos.editar') ? Permissoes.perfis() : Equipe.acessos(), relatorios: () => Relatorios.tela(), 'chamados-relatorio': () => Chamados.relatorio(), chamado: () => Chamados.detalhe(+p.get('id')),
          parque: () => Parque.tela(), ativo: () => Parque.detalhe(+p.get('id'), p.get('aba')), ...Conta.rotas() }
      : { parque: () => Parque.tela({ clienteId: Est.eu.cliente_id }), 'entrega-comprovante': () => Logistica.comprovante(+p.get('id')), auditech: () => Auditech.tela(), 'chamado-relatorio': () => Chamados.relatorioAtendimento(+p.get('id')), ativo: () => Parque.detalhe(+p.get('id'), p.get('aba')), inicio: () => Cliente.inicio(), equipamentos: () => Cliente.impressoras(), consumo: () => Cliente.faturamento(), relatorios: () => Relatorios.tela(), 'chamados-relatorio': () => Chamados.relatorio(), chamado: () => Chamados.detalhe(+p.get('id')), equip: () => Telas.equipamento(+p.get('id')), chamados: () => Telas.chamados(), acessos: () => Permissoes.acessosEmpresa(), agente: () => Cliente.agente(), ...Conta.rotas() };
    // Telas liberadas por permissão (o servidor também barra: isto só evita abrir uma tela vazia)
    const exige = window.AP_APP || ehTecnico() ? {}
      : ehInterno() ? { painel: ['painel.ver'], clientes: ['clientes.ver'], cliente: ['clientes.ver'], equipamentos: ['equipamentos.ver', 'ti.ver'], equip: ['equipamentos.ver'], toner: ['toner.ver', 'estoque.ver', 'estoque.editar'], logistica: ['logistica.ver', 'logistica.rotas'],
          chamados: ['chamados.ver', 'chamados.ver_toner', 'chamados.abrir'], chamado: ['chamados.ver', 'chamados.ver_toner', 'chamados.abrir'], faturamento: ['faturamento.ver', 'fornecedores.ver'],
          acessos: ['acessos.ver', 'acessos.editar', 'perfis.editar'], relatorios: ['relatorios.ver'], 'chamados-relatorio': ['relatorios.ver'], parque: ['ti.ver'], ativo: ['ti.ver'], documentos: ['documentos.ver'] }
      : { equipamentos: ['portal.equipamentos', 'portal.parque'], equip: ['portal.equipamentos'], parque: ['portal.parque'], ativo: ['portal.parque'], consumo: ['portal.consumo'],
          relatorios: ['portal.relatorios'], 'chamados-relatorio': ['portal.relatorios'], acessos: ['portal.acessos'], documentos: ['portal.documentos'], agente: ['portal.agente'], auditech: ['portal.auditech'] };
    const liberado = r => (!exige[r] || podeAlgum(...exige[r])) && (r !== 'relatorios' || ehTecnico() || veValores());   // relatórios de cobrança mostram valores
    rotas.semacesso = () => { vista().innerHTML = `<div class="card card-pad pm-sem"><h2>Sem acesso a esta tela</h2><p class="muted">O seu perfil (${esc(nomePapel(Est.eu.papel))}) não tem permissão para esta área. Fale com o administrador do AssisPrint.</p></div>`; };
    const inicial = window.AP_APP || ehTecnico() ? 'chamados' : (Est.menu || []).find(r => rotas[r] && liberado(r)) || 'semacesso';
    if (rotas[nome] && !liberado(nome) && !silencioso) toast('Seu perfil não tem acesso a esta tela.');
    const rota = rotas[nome] && liberado(nome) ? nome : inicial;
    $$('#ap-menu a').forEach(a => a.classList.toggle('ativo', a.dataset.rota === rota || (rota === 'cliente' && a.dataset.rota === 'clientes') || (['parque', 'ativo', 'equip'].includes(rota) && a.dataset.rota === 'equipamentos') || (['chamados-relatorio', 'chamado', 'chamado-relatorio', 'novo'].includes(rota) && a.dataset.rota === 'chamados') || (rota === 'entrega-comprovante' && ['entregas', 'logistica'].includes(a.dataset.rota))));
    const rolagem = window.scrollY;
    // app: cada tela volta para onde estava (lista) e as telas novas abrem no topo
    const rol = (Est.rolagens ||= {}); if (window.AP_APP && !silencioso && Est.hashAtual) rol[Est.hashAtual] = Est.rolagemAntes ?? rolagem;
    Est.hashAtual = location.hash;
    // no app, telas com dados guardados aparecem na hora (sem tela de "Carregando")
    if (!silencioso && !(window.AP_APP && AppTec.dados && ['chamados', 'equipamentos', 'novo', 'avisos'].includes(rota))) vista().innerHTML = window.AP_APP ? '<div class="app-esqueleto"><i></i><i></i><i></i></div>' : '<div class="vazio">Carregando…</div>';
    try { await rotas[rota](); if (ehCliente() && !veValores()) ocultarValores(); if (silencioso) window.scrollTo(0, rolagem); else if (window.AP_APP) window.scrollTo(0, rol[location.hash] || 0); }
    catch (e) { erro(e); if (!silencioso) vista().innerHTML = `<div class="vazio">Não foi possível carregar: ${esc(e.message)}</div>`; }
  },
};

// ============================== Telas comuns (equipe e cliente) ==============================
const Telas = {
  // Toner e Logística saíram do AssisPrint: ficam na Logística do sistema Assistech (mesmo login do AssisPrint)
  irLogistica(aba) {
    if (window.AP_APP) { location.hash = '#/'; return; }
    vista().innerHTML = `<div class="card card-pad vazio">Toner e Logística agora ficam na <b>Logística do sistema Assistech</b>. Abrindo…</div>`;
    location.replace('../#/logistica?aba=' + encodeURIComponent(aba));
  },
  // histórico de toner da impressora: cada cartucho acompanhado pelo agente (colocado, trocado, páginas) e os toners entregues
  historicoToner(h, e) {
    if (!h) return '';
    const cs = h.cartuchos || [], ents = h.entregas || [];
    const dias = (a, b) => Math.max(0, Math.round((new Date(b || Date.now()) - new Date(a)) / 864e5));
    const trocados = cs.filter(c => c.fim_em && c.paginas > 0), media = trocados.length ? Math.round(trocados.reduce((s, c) => s + c.paginas, 0) / trocados.length) : null;
    const totalEnt = ents.reduce((s, x) => s + Object.values(x.toner || {}).reduce((a, n) => a + (+n || 0), 0), 0);
    const cor = c => `<span class="ch-toner ct-${esc(c.cor || 'preto')}">${esc(nomeCor(c.cor || 'preto'))}</span>`;
    const rend = c => c.paginas != null && c.esperado ? `<span class="ht-rend ${c.paginas < c.esperado * .3 && c.fim_em ? 'ruim' : ''}">${Math.round(c.paginas / c.esperado * 100)}%</span><small>de ${fmtNum(c.esperado)} pág.</small>` : '<span class="muted">—</span>';
    return `<div class="card card-pad ht"><div class="ht-topo"><h3>Histórico de toner</h3><span class="small muted">o agente acompanha cada cartucho desde que ele é colocado</span></div>
      <div class="ht-nums"><div><small>Cartuchos acompanhados</small><b>${cs.length}</b></div><div><small>Trocas de toner</small><b>${cs.filter(c => c.fim_em).length}</b></div>
        <div><small>Páginas por cartucho (média)</small><b>${media != null ? fmtNum(media) : '—'}</b></div><div><small>Toners entregues</small><b>${fmtNum(totalEnt)}</b></div></div>
      ${cs.length ? `<div class="tabela-wrap"><table class="tabela-compacta ht-tab"><thead><tr><th>Cartucho</th><th>Colocado em</th><th>Trocado em</th><th>Durou</th><th>Nível</th><th>Páginas impressas</th><th>Rendeu</th></tr></thead><tbody>
        ${cs.map(c => `<tr class="${c.fim_em ? '' : 'ht-atual'}"><td>${cor(c)} <span class="small">${esc(c.nome)}</span></td><td>${fmtDataHora(c.instalado_em)}</td>
          <td>${c.fim_em ? fmtDataHora(c.fim_em) : '<b class="ht-uso">Em uso</b>'}</td><td>${dias(c.instalado_em, c.fim_em)} dia(s)</td>
          <td>${c.pct_inicio != null ? c.pct_inicio + '%' : '—'} → ${c.fim_em ? (c.pct_fim != null ? c.pct_fim + '%' : '—') : (c.pct_agora != null ? c.pct_agora + '% agora' : '—')}</td>
          <td><b>${c.paginas != null ? fmtNum(c.paginas) : '—'}</b>${c.fim_em ? '' : ' <small class="muted">até agora</small>'}</td><td>${rend(c)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="vazio">Ainda não há cartucho acompanhado. O histórico começa sozinho com as próximas leituras do agente: cada troca de toner (nível que sobe de repente) abre uma linha nova.</div>'}
      ${ents.length ? `<h4 class="ap-sub">Toners entregues</h4><div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Data</th><th>Pedido</th><th>Toner</th><th>Recebido por</th></tr></thead><tbody>
        ${ents.map(x => `<tr><td>${fmtDataHora(x.quando)}</td><td><a class="link" href="#/chamado?id=${x.id}">${numCh(x.id)}</a></td><td>${pilulasToner(tonersDo({ tipo: 'Toner', toner: x.toner }))}</td><td>${esc(x.recebedor || x.atendente_nome || '—')}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>`;
  },
  async equipamento(id) {
    const [e, sups, leit, alertas, hist] = await Promise.all([
      sb.from('equipamentos').select('*').eq('id', id).maybeSingle().then(chk),
      sb.from('suprimentos').select('*').eq('equipamento_id', id).order('nome').then(chk),
      sb.from('leituras').select('*').eq('equipamento_id', id).order('lida_em', { ascending: false }).limit(400).then(chk),
      sb.from('alertas').select('*').eq('equipamento_id', id).order('criado_em', { ascending: false }).limit(30).then(chk),
      sb.rpc('toner_historico', { p_equip: id }).then(r => r.data || null, () => null),
    ]);
    if (!e) { vista().innerHTML = '<div class="vazio">Equipamento não encontrado.</div>'; return; }
    const cli = ehEquipe() ? chk(await sb.from('clientes').select('id,nome').eq('id', e.cliente_id).maybeSingle()) : null;
    // Páginas por mês a partir das leituras (maior contador do mês − maior do mês anterior)
    const porMes = {};
    [...leit].reverse().forEach(l => { const d = new Date(l.lida_em); porMes[`${d.getFullYear()}-${d.getMonth()}`] = l; });
    const meses = []; const hoje = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1), k = `${d.getFullYear()}-${d.getMonth()}`;
      const ant = Object.keys(porMes).filter(x => { const [a, m] = x.split('-').map(Number); return a * 12 + m < d.getFullYear() * 12 + d.getMonth(); }).sort((x, y) => { const [a1, m1] = x.split('-').map(Number), [a2, m2] = y.split('-').map(Number); return a1 * 12 + m1 - (a2 * 12 + m2); }).pop();
      const fim = porMes[k], ini = ant ? porMes[ant] : leit.length ? leit[leit.length - 1] : null;
      const s = fim && ini ? separar({ total: Math.max(0, (fim.total || 0) - (ini.total || 0)), pb: Math.max(0, (fim.pb || 0) - (ini.pb || 0)), cor: Math.max(0, (fim.cor || 0) - (ini.cor || 0)),
        a3_pb: fim.a3_pb != null && ini.a3_pb != null ? Math.max(0, fim.a3_pb - ini.a3_pb) : 0, a3_cor: fim.a3_cor != null && ini.a3_cor != null ? Math.max(0, fim.a3_cor - ini.a3_cor) : 0 }) : { total: 0, pb: 0, cor: 0, a3pb: 0, a3cor: 0 };
      meses.push({ ...s, rotulo: nomeMes(d.getFullYear(), d.getMonth()), curto: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') });
    }
    const st = statusReal(e);
    // Média mensal: a impressora só informa o contador acumulado (sem média nem data de início de uso).
    // 1) meses inteiros já monitorados; 2) sem isso, estimativa pelo contador total ÷ meses desde "Instalada em".
    const primeira = leit.length ? new Date(leit[leit.length - 1].lida_em) : null;
    const media = (() => {
      const inteiros = meses.slice(0, 11).filter((m, i) => primeira && primeira <= new Date(hoje.getFullYear(), hoje.getMonth() - 11 + i, 1));
      if (inteiros.length) return { valor: Math.round(inteiros.reduce((s, m) => s + m.total, 0) / inteiros.length), texto: `${inteiros.length} ${inteiros.length > 1 ? 'meses' : 'mês'} monitorado${inteiros.length > 1 ? 's' : ''}` };
      if (e.instalada_em && e.contador_total) {
        const m = Math.max(1, (Date.now() - new Date(e.instalada_em + 'T12:00:00')) / (30.44 * 864e5));
        return { valor: Math.round(e.contador_total / m), texto: 'estimada desde a instalação' };
      }
      return { valor: null, texto: pode('equipamentos.editar') ? 'informe "Instalada em" ou aguarde 1 mês' : 'disponível após 1 mês de leituras' };
    })();
    media.semMesPassado = !primeira || primeira > new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
    vista().innerHTML = `
      <a class="voltar" href="${ehInterno() ? `#/cliente?id=${e.cliente_id}` : ehTecnico() ? '#/chamados' : '#/equipamentos'}">← ${ehInterno() ? esc(cli?.nome || 'Cliente') : 'Minhas impressoras'}</a>
      <div class="ap-titulo"><div><h1>${esc(nomeEquip(e))} ${seloAtivo(e)} ${seloStatus(e)}</h1>
        <p class="muted">${esc([e.fabricante, e.modelo].filter(Boolean).join(' · '))}${e.setor ? ' · ' + esc(e.setor) : ''}</p></div>
        <div class="ap-acoes">${pode('leituras.lancar') ? `<button class="btn" id="eq-leitura">+ Leitura manual</button>` : ''}${podeAlgum('equipamentos.editar', 'contratos.editar') ? `<button class="btn" id="eq-editar">✎ Editar</button>` : ''}
          ${podeAbrirChamado() ? '<button class="btn btn-primario" id="eq-chamado">Abrir chamado</button>' : ''}</div></div>
      ${pode('equipamentos.editar') && e.confirmar ? `<div class="card pq-confirmar"><div><b>Impressora nova encontrada pelo agente</b>
        <span>Confirme o Nº do ativo, de quem é (Assistech ou cliente)${''} e de qual filial. Se for da Assistech, informe o valor mensal.</span></div>
        <div class="pq-confirmar-bts"><button class="btn btn-primario" id="eq-confirmar">Confirmar</button></div></div>` : ''}
      ${st !== 'ok' && e.status_texto ? `<div class="msg ${st === 'erro' ? 'erro' : 'aviso'}" style="margin-bottom:14px">${esc(e.status_texto)}</div>` : ''}
      ${st === 'semcom' ? `<div class="msg aviso" style="margin-bottom:14px">Sem comunicação desde ${fmtDataHora(e.ultima_leitura_em)}. A impressora pode estar desligada, fora da rede, ou o computador do agente desligado.</div>` : ''}
      <div class="kpis ap-kpis">
        <div class="card kpi"><small>Contador total</small><strong>${e.contador_total != null ? fmtNum(e.contador_total) : '—'}</strong><span>${e.ultima_leitura_em ? 'lido ' + relativo(e.ultima_leitura_em) : 'sem leitura'}</span></div>
        <div class="card kpi ciano"><small>Páginas este mês</small><strong>${fmtNum(meses[11].total)}</strong><span>${e.colorida ? fmtNum(meses[11].cor) + ' coloridas' : 'P&B'}${e.a3 ? ' · ' + fmtNum(meses[11].a3pb + meses[11].a3cor) + ' A3' : ''}</span></div>
        <div class="card kpi"><small>Mês passado</small>${media.semMesPassado ? '<strong>—</strong><span>monitoramento começou depois</span>' : `<strong>${fmtNum(meses[10].total)}</strong><span>${e.colorida ? fmtNum(meses[10].cor) + ' coloridas' : 'P&B'}</span>`}</div>
        <div class="card kpi"><small>Média mensal</small><strong>${media.valor != null ? fmtNum(media.valor) : '—'}</strong><span>${esc(media.texto)}</span></div>
      </div>
      <div class="grid-2">
        <div class="card card-pad"><h3>Suprimentos</h3>
          ${sups.length ? sups.map(s => barraToner(s)).join('') : '<div class="vazio">O agente ainda não informou o nível dos suprimentos.</div>'}
          ${sups.length ? `<p class="small muted" style="margin:10px 0 0">Atualizado ${relativo(sups[0].atualizado_em)}. "OK" = a impressora informa que ainda tem, sem dizer quanto.</p>` : ''}</div>
        <div class="card card-pad"><h3>Dados do equipamento</h3>
          <dl class="ap-dados">
            <dt>Nº do ativo</dt><dd>${esc(e.numero_ativo || '—')}</dd>
            <dt>Número de série</dt><dd>${esc(e.serie || '—')}</dd>
            <dt>IP</dt><dd>${esc(e.ip || '—')}</dd>
            <dt>MAC</dt><dd>${esc(e.mac || '—')}</dd>
            <dt>Tipo</dt><dd>${e.colorida ? 'Colorida' : 'Monocromática (P&B)'}</dd>
            <dt>Papel</dt><dd>${e.a3 ? `Imprime A3${e.a3_auto ? ' <span class="muted small">(detectado pelo agente)</span>' : ''}` : 'Até A4 (ofício)'}</dd>
            ${e.a3 ? `<dt>Contador A3</dt><dd>${e.contador_a3_pb != null ? fmtNum(e.contador_a3_pb) + ' P&B' : '—'}${e.contador_a3_cor != null ? ' · ' + fmtNum(e.contador_a3_cor) + ' cor' : ''}</dd>` : ''}
            <dt>Setor / local</dt><dd>${esc(e.setor || '—')}</dd>
            <dt>Instalada em</dt><dd>${e.instalada_em ? fmtData(e.instalada_em) : '—'}</dd>
            ${e.observacoes ? `<dt>Observações</dt><dd>${esc(e.observacoes)}</dd>` : ''}
          </dl></div>
      </div>
      <div class="card card-pad"><h3>Páginas impressas por mês</h3>${grafico(meses)}</div>
      ${Telas.historicoToner(hist, e)}
      <div class="grid-2">
        <div class="card card-pad"><h3>Histórico de leituras</h3>
          <div class="tabela-wrap ap-rolagem"><table class="tabela-compacta"><thead><tr><th>Data</th><th>Contador</th><th>P&B</th><th>Cor</th>${e.a3 ? '<th>A3 P&B</th><th>A3 cor</th>' : ''}<th>Origem</th>${pode('leituras.lancar') ? '<th></th>' : ''}</tr></thead><tbody>
            ${leit.slice(0, 120).map(l => `<tr><td>${fmtDataHora(l.lida_em)}</td><td><strong>${fmtNum(l.total)}</strong></td><td>${l.pb != null ? fmtNum(l.pb) : '—'}</td><td>${l.cor != null ? fmtNum(l.cor) : '—'}</td>${e.a3 ? `<td>${l.a3_pb != null ? fmtNum(l.a3_pb) : '—'}</td><td>${l.a3_cor != null ? fmtNum(l.a3_cor) : '—'}</td>` : ''}
              <td>${l.origem === 'manual' ? 'Manual' : 'Agente'}</td>${pode('leituras.lancar') ? `<td><button class="btn-icone" data-x-leit="${l.id}" title="Excluir leitura">🗑</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="6" class="vazio">Nenhuma leitura ainda.</td></tr>'}
          </tbody></table></div></div>
        <div class="card card-pad"><h3>Alertas</h3>
          ${alertas.length ? alertas.map(a => `<div class="ap-alerta ${a.resolvido_em ? 'resolvido' : ''}"><span>${a.tipo === 'erro' ? '⚠' : '🖨'}</span>
            <div><strong>${esc(a.mensagem)}</strong><div class="small muted">${fmtDataHora(a.criado_em)}${a.resolvido_em ? ' · resolvido ' + relativo(a.resolvido_em) : ' · aberto'}</div></div></div>`).join('') : '<div class="vazio">Nenhum alerta.</div>'}
        </div>
      </div>`;
    if ($('#eq-chamado')) $('#eq-chamado').onclick = () => Telas.modalChamado({ cliente_id: e.cliente_id, equipamento_id: e.id }, [e]);
    {
      if ($('#eq-editar')) $('#eq-editar').onclick = () => Equipe.modalEquipamento(e);
      if ($('#eq-confirmar')) $('#eq-confirmar').onclick = () => Equipe.modalEquipamento(e, null, true);
      if ($('#eq-leitura')) $('#eq-leitura').onclick = () => Equipe.modalLeitura(e);
      $$('[data-x-leit]').forEach(b => b.onclick = async () => {
        if (!await confirmar('Excluir esta leitura? O consumo do mês é recalculado sem ela.')) return;
        try { chk(await sb.from('leituras').delete().eq('id', b.dataset.xLeit)); toast('Leitura excluída'); App.navegar(true); } catch (er) { erro(er); }
      });
    }
  },

  // Chamados: lista, abrir, atender, finalizar e relatório ficam em js/chamados.js
  chamados() { return Chamados.lista(); },
  modalChamado(base, equips) { return Chamados.abrir(base, equips); },
};

// ============================== Portal do cliente ==============================
const Cliente = {
  async inicio() {
    const c = Est.eu.cliente_id;
    const hoje = new Date();
    const [cli, eqs, sups, chs, ativos, meses] = await Promise.all([
      sb.from('clientes').select('id,nome,franquia_pb,franquia_cor,dia_fechamento').eq('id', c).maybeSingle().then(chk),
      sb.from('equipamentos').select('*').eq('cliente_id', c).eq('ativo', true).order('apelido').then(chk),
      sb.from('suprimentos').select('*').then(chk),
      sb.from('chamados').select('*').eq('cliente_id', c).order('created_at', { ascending: false }).limit(5).then(chk),
      sb.from('ativos').select('id,tipo,vinculo,situacao,origem,ultimo_contato').neq('situacao', 'devolvido').then(chk),
      graficoCliente(c, 12),
    ]);
    const p = periodoMes(hoje.getFullYear(), hoje.getMonth() - (hoje.getDate() < (cli?.dia_fechamento || 1) ? 1 : 0), cli?.dia_fechamento || 1);
    const pa = periodoMes(p.de.getFullYear(), p.de.getMonth() - 1, cli?.dia_fechamento || 1);
    const [cAtual, cAnt] = await Promise.all([consumo(c, p.de, p.ate), consumo(c, pa.de, pa.ate)]);
    const supPor = {}; sups.forEach(s => (supPor[s.equipamento_id] ||= []).push(s));
    const problemas = eqs.filter(e => statusReal(e) !== 'ok').length;
    const baixos = eqs.filter(e => (supPor[e.id] || []).some(s => s.cor && s.percentual !== null && s.percentual < 10)).length;
    const icoCh = t => t === 'Toner'
      ? '<svg class="pn-ico pn-ico-toner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 18h10v3H7z"/></svg>'
      : '<svg class="pn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6.5a3.8 3.8 0 0 0-5 4.9l-6.1 6.1a1.6 1.6 0 0 0 2.3 2.3l6.1-6.1a3.8 3.8 0 0 0 4.9-5l-2.4 2.4-2.2-2.2z"/></svg>';
    const chsHtml = chs.length ? chs.map(ch => `<a class="ap-alerta link-bloco" href="#/chamado?id=${ch.id}"><span>${icoCh(ch.tipo)}</span><div><strong>${esc(ch.tipo)} · <span class="ap-ch st-${STATUS_CHAMADO.indexOf(ch.status)}">${esc(ch.status)}</span></strong>
      <div class="small">${esc(ch.descricao.slice(0, 120))}</div>${ch.resposta ? `<div class="small ap-resposta"><b>Assistech:</b> ${esc(ch.resposta)}</div>` : ''}<div class="small muted">${relativo(ch.created_at)}</div></div></a>`).join('') : '<div class="vazio">Nenhum chamado.</div>';
    const pctCl = cAnt.total > 0 ? Math.round((cAtual.total - cAnt.total) / cAnt.total * 100) : null;
    const tendCl = pctCl === null || pctCl === 0 ? '' : `<span class="kpi-t flat">${pctCl > 0 ? '▲' : '▼'} ${Math.abs(pctCl)}% vs. período anterior</span>`;
    const totalEquip = eqs.length + ativos.length;
    // Parque por tipo (impressoras + TI), empilhado por propriedade
    const TIPOS = [['impressora', 'Impressora'], ...Object.entries(TIPOS_ATIVO)];
    const prop = a => a.vinculo === 'locacao' ? 'as' : a.vinculo === 'cliente' ? 'cli' : 'conf';
    const torre = TIPOS.map(() => ({ as: 0, cli: 0, conf: 0 })); const tIdx = Object.fromEntries(TIPOS.map(([k], i) => [k, i]));
    eqs.forEach(() => torre[0].as++);
    ativos.forEach(a => { const i = tIdx[a.tipo] ?? tIdx.outro; torre[i][prop(a)]++; });
    const vis = TIPOS.map(([, nome], i) => ({ nome, i })).filter(({ i }) => torre[i].as + torre[i].cli + torre[i].conf > 0);
    const comps = ativos.filter(a => a.tipo !== 'monitor'); let cOn = 0, cSem = 0, cMan = 0;
    comps.forEach(a => { if (a.origem !== 'agente') cMan++; else if (a.ultimo_contato && Date.now() - new Date(a.ultimo_contato) <= 3 * 864e5) cOn++; else cSem++; });
    const nTi = ativos.length;
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>${esc(cli?.nome || 'Painel')}</h1>
        <p class="muted">Período atual: ${fmtData(p.de)} a ${fmtData(p.ate)}</p></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="cl-chamado">+ Pedir toner ou suporte</button></div></div>
      <div class="kpis ap-kpis">
        <div class="card kpi ciano" data-ir="#/consumo"><small>Páginas no período</small><strong>${fmtNum(cAtual.total)}</strong><div class="kpi-sub"><span class="muted">${cAtual.cor ? fmtNum(cAtual.cor) + ' coloridas' : 'P&B + cor'}</span> ${tendCl}</div></div>
        <div class="card kpi" data-ir="#/equipamentos"><small>Equipamentos</small><strong>${fmtNum(totalEquip)}</strong><div class="kpi-sub"><span class="muted">${eqs.length} impressora${eqs.length === 1 ? '' : 's'} · ${nTi} de TI</span></div></div>
        <div class="card kpi ${problemas ? 'vermelho' : 'verde'}" data-ir="#/equipamentos"${problemas ? ' data-filtro="atencao"' : ''}><small>Impressoras</small><strong>${eqs.length}</strong><div class="kpi-sub"><span class="${problemas ? 'texto-perigo' : 'muted'}">${problemas ? problemas + ' precisam de atenção' : 'todas funcionando'}</span></div></div>
        <div class="card kpi" data-ir="#/equipamentos"><small>Computadores em uso</small><strong>${cOn}</strong><div class="kpi-sub"><span class="${cSem ? 'texto-perigo' : 'muted'}">${comps.length} no total${cSem ? ' · ' + cSem + ' sem comunicação' : ''}</span></div></div>
        <div class="card kpi ${baixos ? 'amarelo' : ''}" data-ir="#/equipamentos"${baixos ? ' data-filtro="toner"' : ''}><small>Toner baixo</small><strong>${baixos}</strong><div class="kpi-sub"><span class="muted">${baixos ? (baixos > 1 ? 'impressoras' : 'impressora') + ' · a Assistech já foi avisada' : 'nenhum toner acabando'}</span></div></div>
      </div>
      <div class="grid-2 an-grid">
        <div class="card card-pad an-card"><div class="an-cab"><h3>Páginas por mês</h3><span class="muted small">P&B x coloridas · 12 meses</span></div><div class="an-graf-sm"><canvas id="cl-g-pag"></canvas></div></div>
        ${totalEquip ? `<div class="card card-pad an-card"><div class="an-cab"><h3>Meus equipamentos por tipo</h3><span class="muted small">impressoras, computadores, monitores…</span></div><div class="an-graf-sm"><canvas id="cl-g-torre"></canvas></div></div>`
          : `<div class="card card-pad"><h3>Meus equipamentos</h3><div class="vazio">Nenhum equipamento cadastrado ainda.</div></div>`}
      </div>
      <div class="grid-2 an-grid">
        ${eqs.length ? `<div class="card card-pad an-card"><div class="an-cab"><h3>Status das impressoras</h3><span class="muted small">situação atual</span></div><div class="an-graf-sm"><canvas id="cl-g-st"></canvas></div></div>`
          : `<div class="card card-pad"><h3>Status das impressoras</h3><div class="vazio">Nenhuma impressora cadastrada ainda.</div></div>`}
        ${comps.length ? `<div class="card card-pad an-card"><div class="an-cab"><h3>Situação dos computadores</h3><span class="muted small">comunicação com o agente</span></div><div class="an-graf-sm"><canvas id="cl-g-comp"></canvas></div></div>`
          : `<div class="card card-pad"><h3>Situação dos computadores</h3><div class="vazio">Nenhum computador com agente coletor ainda.</div></div>`}
      </div>
      <div class="grid-2 an-grid">
        <div class="card card-pad"><h3>Últimos chamados <a class="link small" href="#/chamados">Ver todos →</a></h3>${chsHtml}</div>
        <div class="card card-pad cl-atalho"><h3>Meus equipamentos</h3>
          <p class="muted">${eqs.length} impressora${eqs.length === 1 ? '' : 's'} e ${nTi} equipamento${nTi === 1 ? '' : 's'} de TI${problemas ? ' · ' + problemas + ' precisam de atenção' : ''}. Veja cada um, com toner, páginas e situação.</p>
          <a class="btn" href="#/equipamentos">Ver meus equipamentos →</a></div>
      </div>`;
    $('#cl-chamado').onclick = () => Telas.modalChamado({ cliente_id: c }, eqs);
    if (/[?&]pedir=toner/.test(location.hash)) { history.replaceState(null, '', '#/inicio'); Telas.modalChamado({ cliente_id: c, tipo: 'Toner' }, eqs); }   // botão "Solicitar toner" da janela do agente
    $$('.ap-kpis [data-ir]').forEach(k => k.onclick = () => { if (k.dataset.filtro) sessionStorage.setItem('ap_cl_imp', JSON.stringify({ situacao: k.dataset.filtro })); location.hash = k.dataset.ir; });
    if (Analises._disp()) {
      Analises._destruir();
      Analises._novo('cl-g-pag', Analises.cfgLinha(meses.map(m => m.curto), [{ label: 'P&B', data: meses.map(m => m.pb), cor: 'grafite', area: true }, { label: 'Coloridas', data: meses.map(m => m.cor), cor: 'ciano', area: true }], 'num'));
      if (totalEquip) Analises._novo('cl-g-torre', Analises.cfgBarras(vis.map(v => v.nome), [
        { label: 'Da Assistech (locação)', data: vis.map(v => torre[v.i].as), cor: 'roxo' },
        { label: 'Do cliente', data: vis.map(v => torre[v.i].cli), cor: 'ciano' },
        { label: 'A confirmar', data: vis.map(v => torre[v.i].conf), cor: 'cinza' }]));
      if (eqs.length) {
        const stc = {}; eqs.forEach(e => { const k = statusReal(e); stc[k] = (stc[k] || 0) + 1; }); const ks = Object.keys(stc);
        const corSt = { ok: 'verde', aviso: 'amarelo', erro: 'vermelho', offline: 'cinza', semcom: 'laranja', desconhecido: 'cinza' };
        Analises._novo('cl-g-st', Analises.cfgRosca(ks.map(k => STATUS_TXT[k] || k), ks.map(k => stc[k]), ks.map(k => corSt[k] || 'cinza')));
      }
      if (comps.length) Analises._novo('cl-g-comp', Analises.cfgRosca(['Comunicando', 'Sem comunicação', 'Cadastro manual'], [cOn, cSem, cMan], ['verde', 'vermelho', 'cinza']));
    }
  },

  // Impressoras do cliente (aba do hub "Meus equipamentos"): lista com busca, filtros e páginas por setor
  async impressoras() {
    const c = Est.eu.cliente_id;
    const hoje = new Date();
    const [cli, eqs, sups] = await Promise.all([
      sb.from('clientes').select('id,dia_fechamento').eq('id', c).maybeSingle().then(chk),
      sb.from('equipamentos').select('*').eq('cliente_id', c).eq('ativo', true).order('apelido').then(chk),
      sb.from('suprimentos').select('*').then(chk),
    ]);
    const p = periodoMes(hoje.getFullYear(), hoje.getMonth() - (hoje.getDate() < (cli?.dia_fechamento || 1) ? 1 : 0), cli?.dia_fechamento || 1);
    const cAtual = await consumo(c, p.de, p.ate);
    const supPor = {}; sups.forEach(s => (supPor[s.equipamento_id] ||= []).push(s));
    vista().innerHTML = `
      ${abasEquip('equipamentos')}
      <div class="ap-titulo"><div><h1>Impressoras</h1><p class="muted">Suas impressoras, com páginas no período, nível de toner e situação.</p></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="cl-chamado">+ Pedir toner ou suporte</button></div></div>
      ${eqs.length ? `<div class="card cl-barra">
        ${campoBusca({ id: 'cl-busca', placeholder: 'Buscar por impressora, modelo, nº do ativo, série ou IP' })}
        <label class="cl-campo"><span>Setor</span><select id="cl-setor"></select></label>
        <label class="cl-campo"><span>Ordenar por</span><select id="cl-ordem">${opcoes([{ v: 'setor', t: 'Setor' }, { v: 'uso', t: 'Mais impressões no período' }, { v: 'toner', t: 'Menos toner primeiro' }, { v: 'nome', t: 'Nome da impressora' }], 'setor')}</select></label>
        <div class="cl-campo"><span>Exibir</span><div class="cl-vis" role="group" aria-label="Forma de exibir">
          <button type="button" data-vis="cartoes"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>Cartões</button>
          <button type="button" data-vis="lista"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>Lista</button></div></div>
        <div class="cl-chips" id="cl-chips"></div>
      </div>` : ''}
      <div id="cl-lista">${eqs.length ? '' : '<div class="card vazio">Nenhuma impressora cadastrada ainda.</div>'}</div>
      ${eqs.some(e => e.setor) ? '<div class="card card-pad cl-setores-card"><h3>Páginas por setor no período</h3><div id="cl-por-setor"></div></div>' : ''}`;
    $('#cl-chamado').onclick = () => Telas.modalChamado({ cliente_id: c }, eqs);
    if (eqs.length) this.listaImpressoras(eqs, supPor, cAtual);
  },

  // Impressoras do cliente: agrupadas por setor, com busca, filtros e visão em cartões ou lista
  listaImpressoras(eqs, supPor, cAtual) {
    const st = { busca: '', setor: '', situacao: '', ordem: 'setor', vis: (Est.eu.prefs || {}).visao || 'cartoes', fechados: [], ...JSON.parse(sessionStorage.getItem('ap_cl_imp') || '{}') };
    const guardar = () => sessionStorage.setItem('ap_cl_imp', JSON.stringify(st));
    const semSetor = 'Sem setor definido', setorDe = e => (e.setor || '').trim() || semSetor;
    // setor escrito todo em maiúsculas fica mais fácil de ler assim: ADMINISTRATIVO → Administrativo (siglas curtas como RH e TI continuam)
    const nomeSetor = s => s !== s.toUpperCase() && s !== s.toLowerCase() ? s : s.toLowerCase().replace(/[\p{L}\d]+/gu, (w, i) =>
      ['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no'].includes(w) && i > 0 ? w : w.length === 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));
    const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const paginas = e => cAtual.porEq[e.id]?.total || 0;
    const toners = e => (supPor[e.id] || []).filter(s => s.cor && s.percentual !== null && s.percentual !== undefined);
    const menorToner = e => Math.min(101, ...toners(e).map(s => s.percentual));
    const tonerBaixo = e => menorToner(e) < 10;
    const atencao = e => statusReal(e) !== 'ok';
    const SITUACOES = [['', 'Todas'], ['ok', 'Funcionando'], ['atencao', 'Precisam de atenção'], ['toner', 'Toner baixo']];
    const passaSituacao = (e, s = st.situacao) => !s || (s === 'ok' ? !atencao(e) && !tonerBaixo(e) : s === 'atencao' ? atencao(e) : tonerBaixo(e));
    const setores = [...new Set(eqs.map(setorDe))].sort((a, b) => (a === semSetor) - (b === semSetor) || a.localeCompare(b, 'pt-BR'));
    if (st.setor && !setores.includes(st.setor)) st.setor = '';
    $('#cl-setor').innerHTML = opcoes([{ v: '', t: `Todos os setores (${setores.length})` }, ...setores.map(s => ({ v: s, t: `${nomeSetor(s)} (${eqs.filter(e => setorDe(e) === s).length})` }))], st.setor);
    $('#cl-busca').value = st.busca; $('#cl-ordem').value = st.ordem;
    if (setores.length < 2) $('#cl-setor').closest('label').style.display = 'none';

    const NOME_COR = { preto: 'Preto', ciano: 'Ciano', magenta: 'Magenta', amarelo: 'Amarelo' };
    const ORD_COR = ['preto', 'ciano', 'magenta', 'amarelo'];
    const tonerHtml = e => {
      const t = (supPor[e.id] || []).filter(s => s.cor).sort((a, b) => ORD_COR.indexOf(a.cor) - ORD_COR.indexOf(b.cor));
      if (!t.length) return '<div class="cl-sem-toner">Nível de toner não informado</div>';
      return `<div class="cl-toners">${t.map(s => { const p = s.percentual ?? null, ok = s.nivel === -3;
        return `<div class="cl-tn${p !== null && p < 10 ? ' baixo' : ''}" title="${esc(s.nome || '')}">
          <span class="cl-tn-nome"><i style="background:${COR_SUP[s.cor] || '#8a88a8'}"></i>${NOME_COR[s.cor] || esc(s.cor)}</span>
          <span class="cl-tn-trilho"><b style="width:${p ?? (ok ? 100 : 0)}%;background:${COR_SUP[s.cor] || '#8a88a8'}"></b></span>
          <span class="cl-tn-pct">${p !== null ? p + '%' : ok ? 'OK' : '—'}</span></div>`; }).join('')}</div>`;
    };
    const cartao = e => `<a class="card cl-imp${atencao(e) ? ' atencao' : ''}" href="#/equip?id=${e.id}">
        <div class="cl-imp-topo"><div><strong>${esc(nomeEquip(e))}</strong>
          <div class="cl-imp-sub">${[e.apelido && e.modelo && e.apelido !== e.modelo ? e.modelo : '', e.numero_ativo ? 'Ativo ' + e.numero_ativo : ''].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div>${seloStatus(e)}</div>
        ${atencao(e) && e.status_texto ? `<div class="cl-imp-aviso">${esc(e.status_texto)}</div>` : ''}
        <div class="cl-imp-num"><div><small>Impressas no período</small><b>${fmtNum(paginas(e))}</b></div><div><small>Contador total</small><b>${e.contador_total != null ? fmtNum(e.contador_total) : '—'}</b></div></div>
        ${tonerHtml(e)}
      </a>`;
    const linha = e => `<tr data-eq="${e.id}"><td><b>${esc(nomeEquip(e))}</b><div class="small muted">${esc(e.numero_ativo ? 'Ativo ' + e.numero_ativo : e.modelo || '')}</div></td>
        <td>${esc(nomeSetor(setorDe(e)))}</td><td>${seloStatus(e)}${atencao(e) && e.status_texto ? `<div class="cl-sit-txt">${esc(e.status_texto)}</div>` : ''}</td>
        <td class="num">${fmtNum(paginas(e))}</td><td class="num">${e.contador_total != null ? fmtNum(e.contador_total) : '—'}</td>
        <td><div class="cl-tn-linha">${toners(e).length ? toners(e).sort((a, b) => ORD_COR.indexOf(a.cor) - ORD_COR.indexOf(b.cor)).map(s => `<span class="cl-tn-mini${s.percentual < 10 ? ' baixo' : ''}" title="${NOME_COR[s.cor] || esc(s.cor)}: ${s.percentual}%"><span class="cl-tn-mini-trilho"><b style="width:${Math.max(4, s.percentual)}%;background:${COR_SUP[s.cor] || '#8a88a8'}"></b></span>${s.percentual}%</span>`).join('') : '<span class="muted">Não informado</span>'}</div></td></tr>`;

    const desenhar = () => {
      const termo = norm(st.busca.trim());
      const base = eqs.filter(e => (!st.setor || setorDe(e) === st.setor)
        && (!termo || norm([e.apelido, e.modelo, e.numero_ativo && 'ativo ' + e.numero_ativo, e.serie, e.ip, e.setor].join(' ')).includes(termo)));
      $('#cl-chips').innerHTML = SITUACOES.map(([v, t]) => { const n = base.filter(e => passaSituacao(e, v)).length;
        return `<button type="button" data-sit="${v}" class="${st.situacao === v ? 'ativo' : ''} sit-${v || 'todas'}"${v && !n ? ' disabled' : ''}>${v ? '<i class="cl-dot"></i>' : ''}${t}<span>${n}</span></button>`; }).join('');
      $$('.cl-vis button').forEach(b => b.classList.toggle('ativo', b.dataset.vis === st.vis));
      const lista = base.filter(e => passaSituacao(e)).sort((a, b) => st.ordem === 'uso' ? paginas(b) - paginas(a)
        : st.ordem === 'toner' ? menorToner(a) - menorToner(b) : nomeEquip(a).localeCompare(nomeEquip(b), 'pt-BR', { numeric: true }));
      const alvo = $('#cl-lista');
      if (!lista.length) { alvo.innerHTML = `<div class="card vazio">Nenhuma impressora com esses filtros. <button class="btn-link" id="cl-limpar">Limpar filtros</button></div>`;
        $('#cl-limpar').onclick = () => { Object.assign(st, { busca: '', setor: '', situacao: '' }); $('#cl-busca').value = ''; $('#cl-setor').value = ''; guardar(); desenhar(); }; return; }
      const agrupar = st.ordem === 'setor' && setores.length > 1 && !st.setor;
      const grupos = agrupar ? setores.map(s => [s, lista.filter(e => setorDe(e) === s)]).filter(([, l]) => l.length) : [[null, lista]];
      const resumo = l => { const at = l.filter(atencao).length, tb = l.filter(tonerBaixo).length;
        return `<span class="cl-r">${l.length} impressora${l.length > 1 ? 's' : ''}</span><span class="cl-r">${fmtNum(l.reduce((t, e) => t + paginas(e), 0))} páginas no período</span>${at ? `<span class="cl-r cl-r-at">${at} precisa${at > 1 ? 'm' : ''} de atenção</span>` : ''}${tb ? `<span class="cl-r cl-r-tb">${tb} com toner baixo</span>` : ''}`; };
      const corpo = l => st.vis === 'lista'
        ? `<div class="card cl-tabela-card"><table class="tabela cl-tabela${agrupar ? ' agrupada' : ''}"><thead><tr><th>Impressora</th><th>Setor</th><th>Situação</th><th class="num">Impressas no período</th><th class="num">Contador total</th><th>Toner</th></tr></thead><tbody>${l.map(linha).join('')}</tbody></table></div>`
        : `<div class="cl-grade">${l.map(cartao).join('')}</div>`;
      alvo.innerHTML = grupos.map(([s, l]) => s === null ? corpo(l) : `
        <details class="cl-grupo" data-setor="${esc(s)}"${st.fechados.includes(s) ? '' : ' open'}>
          <summary><svg class="cl-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg><span class="cl-grupo-nome">${esc(nomeSetor(s))}</span><span class="cl-grupo-resumo">${resumo(l)}</span></summary>${corpo(l)}</details>`).join('');
      if (!agrupar && (st.setor || st.ordem !== 'setor')) alvo.insertAdjacentHTML('afterbegin', `<div class="cl-resumo-unico">${st.setor ? '<b>' + esc(nomeSetor(st.setor)) + '</b>' : ''}${resumo(lista)}</div>`);
      $$('.cl-grupo', alvo).forEach(d => d.ontoggle = () => { const s = d.dataset.setor; st.fechados = st.fechados.filter(x => x !== s); if (!d.open) st.fechados.push(s); guardar(); });
      $$('tr[data-eq]', alvo).forEach(tr => tr.onclick = () => { location.hash = '#/equip?id=' + tr.dataset.eq; });
    };
    // páginas por setor (barras)
    if ($('#cl-por-setor')) {
      const tot = setores.map(s => [s, eqs.filter(e => setorDe(e) === s).reduce((t, e) => t + paginas(e), 0)]).sort((a, b) => b[1] - a[1]);
      const max = Math.max(1, ...tot.map(x => x[1]));
      $('#cl-por-setor').innerHTML = tot.map(([s, n]) => `<button type="button" class="cl-ps" data-setor="${esc(s)}"><span class="cl-ps-nome">${esc(s)}</span>
        <span class="cl-ps-trilho"><b style="width:${Math.round(n / max * 100)}%"></b></span><span class="cl-ps-num">${fmtNum(n)}</span></button>`).join('');
      $$('.cl-ps').forEach(b => b.onclick = () => { st.setor = b.dataset.setor; $('#cl-setor').value = st.setor; guardar(); desenhar(); $('.cl-barra').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    }
    let quadro = 0;
    $('#cl-busca').oninput = ev => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = ev.target.value; guardar(); desenhar(); }); };
    $('#cl-setor').onchange = ev => { st.setor = ev.target.value; guardar(); desenhar(); };
    $('#cl-ordem').onchange = ev => { st.ordem = ev.target.value; guardar(); desenhar(); };
    $('#cl-chips').onclick = ev => { const b = ev.target.closest('[data-sit]'); if (!b) return; st.situacao = b.dataset.sit; guardar(); desenhar(); };
    $$('.cl-vis button').forEach(b => b.onclick = () => { st.vis = b.dataset.vis; guardar(); desenhar(); });
    // os quadros do topo também filtram
    $$('.ap-kpis [data-kpi]').forEach(k => k.onclick = () => { st.situacao = st.situacao === k.dataset.kpi ? '' : k.dataset.kpi; guardar(); desenhar(); $('.cl-barra').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    desenhar();
  },

  // Agente coletor no portal (permissão "portal.agente"): instalar nos computadores da empresa e acompanhar a situação.
  // Gerar nova chave, faixas de IP e bloqueio de computadores ficam com a Assistech.
  async agente() {
    const cid = Est.eu.cliente_id;
    const [c, pcs, eventos] = await Promise.all([
      sb.from('clientes').select('id,nome,agente_visto_em,agente_maquina').eq('id', cid).single().then(chk),
      sb.from('ativos').select('id,hostname,marca,modelo,setor,ultimo_contato,agente_versao,usuario_logado,aviso_toner_tela').eq('cliente_id', cid).eq('origem', 'agente').neq('tipo', 'monitor').order('hostname').then(chk),
      sb.from('agente_eventos').select('*').eq('cliente_id', cid).order('em', { ascending: false }).limit(30).then(chk)]);
    const ligado = p => p.ultimo_contato && Date.now() - new Date(p.ultimo_contato) < 35 * 6e4;
    const parado = p => !p.ultimo_contato || Date.now() - new Date(p.ultimo_contato) > 3 * 864e5;
    const ACAO = { instalado: ['ok', 'Instalado'], removido: ['', 'Desinstalado'], recusado: ['vencido', 'Chave errada'], chave_nova: ['', 'Chave trocada'], bloqueado: ['vencido', 'Bloqueado'], desbloqueado: ['ok', 'Desbloqueado'] };
    const vePc = pode('portal.parque');
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Agente coletor</h1><p class="muted">O agente é um programa leve instalado nos computadores da empresa. Ele envia à Assistech o status, o toner e as páginas das impressoras e o inventário dos computadores.</p></div></div>
      <div class="kpis ap-kpis">
        <div class="card kpi"><small>Computadores com o agente</small><strong>${pcs.length}</strong><div class="kpi-sub muted">${pcs.filter(ligado).length} ligados agora</div></div>
        <div class="card kpi ${pcs.filter(parado).length ? 'vermelho' : ''}"><small>Sem enviar há 3 dias ou mais</small><strong>${pcs.filter(parado).length}</strong><div class="kpi-sub muted">desligados ou sem rede</div></div>
        <div class="card kpi"><small>Impressoras: último envio</small><strong class="kpi-txt">${c.agente_visto_em ? relativo(c.agente_visto_em) : 'nunca'}</strong><div class="kpi-sub muted">${esc(c.agente_maquina ? 'pelo computador ' + c.agente_maquina : 'nenhum computador procura as impressoras ainda')}</div></div>
      </div>
      <div class="grid-2">
        <div class="card card-pad"><h3>Instalar o agente</h3>
          <ol class="ap-passos">
            <li>Baixe o <b>instalador (.exe)</b> no botão abaixo.</li>
            <li>Rode em cada computador e notebook da empresa (Windows 8, 10, 11 ou Server) e clique em <b>Sim</b> no pedido de administrador.</li>
            <li>Leia e aceite o <b>termo de uso e privacidade (LGPD)</b>. O aceite fica registrado nesta página.</li>
            <li>Digite a <b>chave de instalação</b> da empresa, que aparece abaixo.</li>
            <li>Em <b>um</b> computador que fique sempre ligado, marque <b>procurar as impressoras</b> da rede. Clique em <b>Instalar</b>.</li>
          </ol>
          <div class="ag-chave"><small>Chave de instalação de ${esc(c.nome)}</small>
            <div class="ag-chave-linha"><code id="ag-chave-txt" class="oculta">AP-••••-••••-••••</code>
              <button class="btn btn-sm" id="ag-ver">Mostrar</button><button class="btn btn-sm" id="ag-copiar">Copiar</button></div>
            <span class="small muted">Ela é pedida para instalar e para desinstalar. Não compartilhe fora da empresa. Para trocar a chave, fale com a Assistech.</span></div>
          <div class="ap-acoes" style="margin-top:12px"><button class="btn btn-primario" id="ag-baixar">⇩ Baixar instalador (.exe)</button></div>
          <p class="small muted" style="margin:12px 0 0">Se o Windows mostrar <b>"O Windows protegeu o computador"</b>: <b>Mais informações → Executar assim mesmo</b>. No Chrome, se avisar sobre o arquivo, escolha <b>Manter</b>.</p>
          <details class="ag-mais"><summary>Instalação em vários computadores (sem perguntas)</summary>
            <p class="small">No Prompt de Comando como administrador, ou por GPO/ferramenta de acesso remoto:</p>
            <code class="ag-cmd">AssisPrint-Agente.exe /silencioso /aceitar /chave AP-XXXX-XXXX-XXXX /impressoras nao</code>
            <p class="small"><code>/aceitar</code> aceita o termo de uso e privacidade em nome da empresa. Para desinstalar: <b>Aplicativos instalados</b> do Windows (pede a chave).</p></details>
        </div>
        <div class="card card-pad"><h3>Computadores</h3>
          ${pcs.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Computador</th><th>Setor</th><th>Último envio</th><th>Situação</th><th title="Janela de toner baixo no Windows às 10h e 16h">Toner</th></tr></thead><tbody>
            ${pcs.map(p => `<tr${vePc ? ` class="clicavel" data-ir="#/ativo?id=${p.id}"` : ''}><td><strong>${esc(p.hostname || '—')}</strong><div class="sub">${esc([p.marca, p.modelo].filter(Boolean).join(' ') || (p.agente_versao ? 'agente ' + p.agente_versao : ''))}</div></td>
              <td>${esc(p.setor || '—')}</td><td class="${parado(p) ? 'texto-perigo' : ''}">${p.ultimo_contato ? relativo(p.ultimo_contato) : '—'}</td>
              <td>${ligado(p) ? '<span class="selo ok">Ligado</span>' : parado(p) ? '<span class="selo vencido">Sem enviar</span>' : '<span class="selo">Desligado</span>'}</td><td>${chaveTonerTela(p, true)}</td></tr>`).join('')}</tbody></table></div>`
            : '<div class="vazio">Nenhum computador com o agente ainda. Instale pelo passo a passo ao lado.</div>'}
          <h4 class="ap-sub">Instalações e desinstalações</h4>
          ${eventos.length ? `<div class="ag-eventos">${eventos.map(ev => { const [cls, t] = ACAO[ev.acao] || ['', ev.acao];
            return `<div class="ag-ev"><span class="selo ${cls}">${t}</span><div><b>${esc(ev.maquina || ev.detalhe || '—')}</b>${ev.maquina && ev.detalhe ? `<div class="small muted">${esc(ev.detalhe)}</div>` : ''}<div class="small muted">${fmtDataHora(ev.em)}</div></div></div>`; }).join('')}</div>` : '<div class="muted small">Nada registrado ainda.</div>'}
        </div>
      </div>`;
    let chave = null;
    const pegar = async () => chave ||= chk(await sb.rpc('chave_agente', { c: cid }));
    $('#ag-ver').onclick = async () => { try { const el = $('#ag-chave-txt'), ocultar = !el.classList.contains('oculta');
      el.classList.toggle('oculta', ocultar); el.textContent = ocultar ? 'AP-••••-••••-••••' : await pegar(); $('#ag-ver').textContent = ocultar ? 'Mostrar' : 'Ocultar'; } catch (e) { erro(e); } };
    $('#ag-copiar').onclick = async () => { try { await navigator.clipboard.writeText(await pegar()); toast('Chave copiada'); } catch (e) { erro(e); } };
    $('#ag-baixar').onclick = async () => { const b = $('#ag-baixar'); b.disabled = true; try { await baixarInstaladorExe(); } catch (e) { erro(e); } finally { b.disabled = false; } };
    ligarTonerTela();
    $$('#vista tr[data-ir]').forEach(tr => tr.onclick = () => { location.hash = tr.dataset.ir; });
  },

  // Consumo e fatura do cliente: por mês de faturamento (com a fatura) ou por datas escolhidas (só consumo)
  async faturamento() {
    const c = Est.eu.cliente_id;
    const modo = sessionStorage.getItem('ap_cf_modo') || 'mes';
    const cli = chk(await sb.from('clientes').select('id,nome,dia_fechamento,modalidade,franquia_pb,franquia_cor,valor_mensal,valor_franquia_pb,valor_franquia_cor,valor_excedente_pb,valor_excedente_cor,valor_a3_pb,valor_a3_cor').eq('id', c).maybeSingle());
    if (!cli) { vista().innerHTML = '<div class="vazio">Contrato não encontrado. Fale com a Assistech.</div>'; return; }
    const hoje = new Date(), dia = cli.dia_fechamento || 1;
    const mesPadrao = (() => { const d = new Date(hoje.getFullYear(), hoje.getMonth() - (hoje.getDate() < dia ? 1 : 0), 1); return `${d.getFullYear()}-${d.getMonth()}`; })();
    const mesSel = sessionStorage.getItem('ap_cf_mes') || mesPadrao; const [ano, mes] = lerMes(mesSel);
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const deTxt = sessionStorage.getItem('ap_cf_de') || iso(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ateTxt = sessionStorage.getItem('ap_cf_ate') || iso(hoje);
    const per = modo === 'mes' ? periodoMes(ano, mes, dia) : { de: new Date(deTxt + 'T00:00:00'), ate: new Date(ateTxt + 'T23:59:59') };
    if (per.ate < per.de) throw new Error('A data final é antes da data inicial.');
    const [eqs, cons, mensal] = await Promise.all([
      sb.from('equipamentos').select('*').eq('cliente_id', c).order('apelido').then(chk), consumo(c, per.de, per.ate), mensalPorEq(c)]);
    const visiveis = eqs.filter(e => e.ativo || cons.porEq[e.id]?.total);
    const fat = modo === 'mes' ? calcularFatura(cli, cons, eqs) : null;
    const porPag = cli.modalidade === 'pagina';
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Consumo e fatura</h1><p class="muted">Páginas impressas por impressora e quanto isso representa no seu contrato.</p></div>
        <div class="ap-acoes"><button class="btn" id="cf-csv">⇩ Exportar CSV</button></div></div>
      <div class="card card-pad ap-filtro-datas">
        <div class="ap-seg ap-seg-mini" id="cf-modo">
          <button type="button" data-modo="mes" class="${modo === 'mes' ? 'ativo' : ''}"><b>Mês de faturamento</b><small>fatura completa do mês</small></button>
          <button type="button" data-modo="datas" class="${modo === 'datas' ? 'ativo' : ''}"><b>Escolher datas</b><small>consumo entre duas datas</small></button>
        </div>
        <div class="ap-filtro-campos">${modo === 'mes'
          ? `<label class="campo">Mês${seletorMes('cf-mes', mesSel)}</label><span class="muted small">${fmtData(per.de)} a ${fmtData(per.ate)} · fecha todo dia ${dia}</span>`
          : `<label class="campo">De<input type="date" id="cf-de" value="${deTxt}" max="${iso(hoje)}"></label><label class="campo">Até<input type="date" id="cf-ate" value="${ateTxt}" max="${iso(hoje)}"></label>
             <button class="btn btn-primario" id="cf-aplicar">Filtrar</button>
             <span class="ap-atalhos">${[['7 dias', 7], ['30 dias', 30], ['90 dias', 90]].map(([t, n]) => `<button class="btn btn-sm" data-dias="${n}">${t}</button>`).join('')}</span>`}</div>
      </div>
      <div class="kpis ap-kpis">
        <div class="card kpi"><small>Páginas P&B</small><strong>${fmtNum(cons.pb)}</strong><span>${fat && !porPag && cli.franquia_pb ? `franquia de ${fmtNum(cli.franquia_pb)}` : 'no período'}</span></div>
        <div class="card kpi ciano"><small>Páginas coloridas</small><strong>${fmtNum(cons.cor)}</strong><span>${fat && !porPag && cli.franquia_cor ? `franquia de ${fmtNum(cli.franquia_cor)}` : 'no período'}</span></div>
        ${cons.a3pb || cons.a3cor ? `<div class="card kpi"><small>Páginas A3</small><strong>${fmtNum(cons.a3pb + cons.a3cor)}</strong><span>${fmtNum(cons.a3pb)} P&B · ${fmtNum(cons.a3cor)} cor${fat && fat.valorA3 ? ' · ' + fmtMoeda(fat.valorA3) : ''}</span></div>` : ''}
        ${fat ? `<div class="card kpi ${fat.excPb || fat.excCor ? 'amarelo' : ''}"><small>${porPag ? 'Cobrança' : 'Uso da franquia P&B'}</small><strong>${porPag ? 'Por página' : cli.franquia_pb ? Math.round(fat.poolPb * 100 / cli.franquia_pb) + '%' : '—'}</strong><span>${porPag ? fmtPreco(cli.valor_excedente_pb) + ' a página P&B' : fat.excPb ? fmtNum(fat.excPb) + ' páginas acima' : 'dentro da franquia'}</span></div>
        <div class="card kpi verde"><small>Valor do mês</small><strong>${fmtMoeda(fat.total)}</strong><span>${hoje <= per.ate ? 'parcial: o mês ainda não fechou' : 'mês fechado'}</span></div>`
        : `<div class="card kpi"><small>Total de páginas</small><strong>${fmtNum(cons.total)}</strong><span>${Math.max(1, Math.round((per.ate - per.de) / 864e5))} dias</span></div>
        <div class="card kpi"><small>Média por dia</small><strong>${fmtNum(Math.round(cons.total / Math.max(1, Math.round((per.ate - per.de) / 864e5))))}</strong><span>páginas</span></div>`}
      </div>
      <div class="card card-pad ap-sel-imp" id="cons-imp"></div>
      <div class="grid-2">
        ${fat ? `<div class="card card-pad"><h3>Fatura de ${esc(nomeMes(ano, mes))}</h3>${tabelaFatura(cli, cons, fat, eqs)}
          <p class="small muted" style="margin:10px 0 0">${porPag ? 'Sem franquia: cada página impressa é cobrada pelo preço do contrato.' : 'A franquia é cobrada inteira no mês; as páginas que passarem dela saem pelo preço excedente.'} Valores sujeitos à conferência da Assistech na emissão da nota.</p></div>`
        : `<div class="card card-pad"><h3>Período escolhido</h3><p>${fmtData(per.de)} a ${fmtData(per.ate)}</p>
          <p class="small muted">A fatura é fechada por mês de faturamento (todo dia ${dia}). Para ver os valores, escolha <b>Mês de faturamento</b>.</p></div>`}
        <div class="card card-pad" id="cons-grafico"></div>
      </div>
      <div class="card" id="cons-tabela"></div>`;
    ligarFiltroImpressoras({ chave: c, eqs: visiveis, cons, mensal, csv: '#cf-csv', csvNome: `consumo-${iso(per.de)}-a-${iso(per.ate)}.csv` });
    $$('#cf-modo button').forEach(b => b.onclick = () => { sessionStorage.setItem('ap_cf_modo', b.dataset.modo); App.navegar(true); });
    if (modo === 'mes') $('#cf-mes').onchange = ev => { sessionStorage.setItem('ap_cf_mes', ev.target.value); App.navegar(true); };
    else {
      $('#cf-aplicar').onclick = () => { if (!$('#cf-de').value || !$('#cf-ate').value) return toast('Informe as duas datas'); sessionStorage.setItem('ap_cf_de', $('#cf-de').value); sessionStorage.setItem('ap_cf_ate', $('#cf-ate').value); App.navegar(true); };
      $$('[data-dias]').forEach(b => b.onclick = () => { sessionStorage.setItem('ap_cf_de', iso(new Date(Date.now() - (+b.dataset.dias - 1) * 864e5))); sessionStorage.setItem('ap_cf_ate', iso(hoje)); App.navegar(true); });
    }
  },
};

// Páginas por mês separadas por impressora (para o gráfico com filtro)
async function mensalPorEq(c, meses = 12) { return chk(await sb.rpc('consumo_mensal_eq', { c, meses })); }
function montarMeses(linhas, sel) {
  const por = {}, todos = [...new Set(linhas.map(x => x.mes))].sort();
  for (const x of linhas) {
    if (sel && !sel.has(x.equipamento_id)) continue;
    const s = separar(x), m = (por[x.mes] ||= { total: 0, pb: 0, cor: 0 });
    m.total += s.total; m.pb += s.pb; m.cor += s.cor;
  }
  return todos.map(mes => { const d = new Date(mes + 'T12:00:00');
    return { ...(por[mes] || { total: 0, pb: 0, cor: 0 }), rotulo: nomeMes(d.getFullYear(), d.getMonth()), curto: d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') + '/' + String(d.getFullYear()).slice(2) }; });
}

// Filtro de marcar impressoras: atualiza resumo, gráfico, tabela e CSV sem recarregar a página.
// A seleção fica guardada por cliente enquanto a aba do navegador estiver aberta.
function ligarFiltroImpressoras({ chave, eqs, cons, mensal, csv, csvNome }) {
  const k = 'ap_sel_imp_' + chave;
  let sel = null;   // null = todas
  try { const a = JSON.parse(sessionStorage.getItem(k) || 'null'); if (Array.isArray(a)) { const s = new Set(a.filter(id => eqs.some(e => e.id === id))); if (s.size && s.size < eqs.length) sel = s; } } catch { /* seleção inválida: todas */ }
  const escolhidas = () => sel ? eqs.filter(e => sel.has(e.id)) : eqs;
  const desenhar = () => {
    const lista = escolhidas(), soma = lista.reduce((t, e) => { const x = cons.porEq[e.id] || {}; return { pb: t.pb + (x.pb || 0), cor: t.cor + (x.cor || 0), total: t.total + (x.total || 0) }; }, { pb: 0, cor: 0, total: 0 });
    const parcial = { porEq: cons.porEq, ...soma };
    $('#cons-imp').innerHTML = eqs.length < 2 && !sel ? `<div class="small muted">Impressora: <b>${esc(eqs[0] ? [eqs[0].numero_ativo && 'Ativo ' + eqs[0].numero_ativo, nomeEquip(eqs[0])].filter(Boolean).join(' · ') : '—')}</b> · ${fmtNum(soma.total)} páginas no período</div>` : `
      <div class="ap-sel-topo"><b>Ver consumo por impressora</b><span class="small muted">Marque as impressoras para filtrar o gráfico e a tabela.</span></div>
      <div class="ap-chips">
        <label class="ap-chip ${!sel ? 'ativo' : ''}"><input type="checkbox" data-todas ${!sel ? 'checked' : ''}> Todas (${eqs.length})</label>
        ${eqs.map(e => { const on = !sel || sel.has(e.id); return `<label class="ap-chip ${on ? 'ativo' : ''}"><input type="checkbox" value="${e.id}" ${on ? 'checked' : ''}>
          ${e.numero_ativo ? `<b>${esc(e.numero_ativo)}</b> · ` : ''}${esc(nomeEquip(e))}${e.setor ? ` <span class="muted">· ${esc(e.setor)}</span>` : ''} <span class="ap-chip-num">${fmtNum(cons.porEq[e.id]?.total)}</span></label>`; }).join('')}
      </div>
      <div class="small ap-sel-resumo">${sel ? `Mostrando <b>${lista.length} de ${eqs.length}</b> impressoras: ` : 'Todas as impressoras: '}<b>${fmtNum(soma.pb)}</b> P&B · <b>${fmtNum(soma.cor)}</b> coloridas · <b>${fmtNum(soma.total)}</b> páginas no período</div>`;
    $('#cons-grafico').innerHTML = `<h3>Páginas por mês${sel ? ' <span class="ap-ativo">filtrado</span>' : ''} <span class="muted small" style="font-weight:500">roxo = total · rosa = coloridas</span></h3>${grafico(montarMeses(mensal, sel))}`;
    $('#cons-tabela').innerHTML = tabelaConsumo(lista, parcial);
    $$('#cons-imp input[type=checkbox]').forEach(cb => cb.onchange = () => {
      if (cb.hasAttribute('data-todas')) sel = null;
      else {
        const s = new Set(sel || eqs.map(e => e.id));
        if (cb.checked) s.add(+cb.value); else s.delete(+cb.value);
        sel = s.size && s.size < eqs.length ? s : null;   // nenhuma ou todas marcadas = todas
      }
      sessionStorage.setItem(k, JSON.stringify(sel ? [...sel] : null));
      desenhar();
    });
  };
  desenhar();
  if (csv) $(csv).onclick = () => baixarCSV(csvNome, linhasConsumoCSV(escolhidas(), cons));
}

// Tabela de páginas por impressora no período (equipe e cliente)
function tabelaConsumo(eqs, cons) {
  const a3 = eqs.reduce((s, e) => { const x = cons.porEq[e.id] || {}; s.pb += x.a3pb || 0; s.cor += x.a3cor || 0; return s; }, { pb: 0, cor: 0 }), temA3 = eqs.some(e => e.a3) || a3.pb || a3.cor;
  return `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Ativo</th><th>Impressora</th><th>Setor</th><th>Série</th><th>Leitura inicial</th><th>Leitura final</th><th>P&B</th><th>Cor</th>${temA3 ? '<th>A3 P&B</th><th>A3 cor</th>' : ''}<th>Total</th></tr></thead><tbody>
    ${eqs.map(e => { const x = cons.porEq[e.id] || {}; return `<tr><td><strong>${esc(e.numero_ativo || '—')}</strong></td><td>${esc(nomeEquip(e))}</td><td>${esc(e.setor || '')}</td><td class="small">${esc(e.serie || '')}</td>
      <td class="small">${x.ini ? fmtDataHora(x.ini) : '—'}</td><td class="small">${x.fim ? fmtDataHora(x.fim) : '—'}</td><td>${fmtNum(x.pb)}</td><td>${fmtNum(x.cor)}</td>${temA3 ? `<td>${e.a3 || x.a3pb ? fmtNum(x.a3pb || 0) : '—'}</td><td>${e.a3 || x.a3cor ? fmtNum(x.a3cor || 0) : '—'}</td>` : ''}<td><strong>${fmtNum(x.total)}</strong></td></tr>`; }).join('') || '<tr><td colspan="11" class="vazio">Nenhuma impressora.</td></tr>'}
    <tr class="ap-total"><td colspan="6">Total</td><td>${fmtNum(cons.pb)}</td><td>${fmtNum(cons.cor)}</td>${temA3 ? `<td>${fmtNum(a3.pb)}</td><td>${fmtNum(a3.cor)}</td>` : ''}<td>${fmtNum(cons.total)}</td></tr>
  </tbody></table></div>`;
}
const linhasConsumoCSV = (eqs, cons) => eqs.map(e => { const x = cons.porEq[e.id] || {};
  return { Ativo: e.numero_ativo || '', Impressora: nomeEquip(e), Modelo: e.modelo, Setor: e.setor, 'Série': e.serie, IP: e.ip, 'Leitura inicial': x.ini ? fmtDataHora(x.ini) : '', 'Leitura final': x.fim ? fmtDataHora(x.fim) : '',
    'Páginas P&B': x.pb || 0, 'Páginas cor': x.cor || 0, 'Páginas A3 P&B': x.a3pb || 0, 'Páginas A3 cor': x.a3cor || 0, 'Total de páginas': x.total || 0 }; });

// ============================== Equipe Assistech ==============================
const Equipe = {
  async painel() {
    const stPn = { meses: 12, ...JSON.parse(sessionStorage.getItem('ap_pn') || '{}') };
    const meses = stPn.meses === 6 ? 6 : 12;
    const [clis, eqs, alertas, chs, sups, ativos] = await Promise.all([
      sb.from('clientes').select(CLI_COLS).eq('ativo', true).order('nome').then(chk),
      sb.from('equipamentos').select('id,cliente_id,apelido,modelo,setor,status,status_texto,ultima_leitura_em,ativo,monitorar,valor_mensal,valor_pagina_pb,valor_pagina_cor,a3,valor_pagina_a3_pb,valor_pagina_a3_cor,ip,ip_conferido,serie,numero_ativo,contador_total,created_at').eq('ativo', true).neq('monitorar', false).then(chk),
      sb.from('alertas').select('*').is('resolvido_em', null).order('criado_em', { ascending: false }).limit(100).then(chk),
      sb.from('chamados').select('*').neq('status', 'Concluído').order('created_at', { ascending: false }).limit(50).then(chk),
      sb.from('suprimentos').select('equipamento_id,nome,percentual,cor').then(chk),
      sb.from('ativos').select('id,cliente_id,tipo,vinculo,situacao,origem,ultimo_contato').neq('situacao', 'devolvido').then(chk),
    ]);
    const cliMap = Object.fromEntries(clis.map(c => [c.id, c])), eqMap = Object.fromEntries(eqs.map(e => [e.id, e]));
    // Série mensal por cliente: alimenta KPIs (mês atual x anterior) e os gráficos.
    const serie = await Promise.all(clis.map(async c => ({ c, rows: chk(await sb.rpc('consumo_mensal_eq', { c: c.id, meses: Math.max(meses, 2) })) })));
    const mesesSet = new Set(); serie.forEach(s => s.rows.forEach(r => mesesSet.add(r.mes)));
    const mesesArr = [...mesesSet].sort(); const n = mesesArr.length, idx = Object.fromEntries(mesesArr.map((m, i) => [m, i]));
    const pagPb = Array(n).fill(0), pagCor = Array(n).fill(0), fatMensal = Array(n).fill(0), fatFixo = Array(n).fill(0);
    const consMes = {}, consAnt = {}, fatCliMes = {};
    serie.forEach(({ c, rows }) => {
      const eqsC = eqs.filter(e => e.cliente_id === c.id); const byMes = {};
      rows.forEach(r => { const s = separar(r); (byMes[r.mes] ||= { porEq: {}, pb: 0, cor: 0, total: 0 }); const b = byMes[r.mes]; b.porEq[r.equipamento_id] = { pb: s.pb, cor: s.cor, a3pb: s.a3pb, a3cor: s.a3cor }; b.pb += s.pb; b.cor += s.cor; b.total += s.total; });
      mesesArr.forEach(m => { const b = byMes[m] || { porEq: {}, pb: 0, cor: 0, total: 0 }; const i = idx[m]; const f = calcularFatura(c, b, eqsC); pagPb[i] += b.pb; pagCor[i] += b.cor; fatMensal[i] += f.total; fatFixo[i] += f.fixo; });
      consMes[c.id] = byMes[mesesArr[n - 1]] || { porEq: {}, pb: 0, cor: 0, total: 0 };
      consAnt[c.id] = byMes[mesesArr[n - 2]] || { porEq: {}, pb: 0, cor: 0, total: 0 };
      fatCliMes[c.id] = calcularFatura(c, consMes[c.id], eqsC).total;
    });
    const semCom = eqs.filter(e => statusReal(e) === 'semcom'), comErro = eqs.filter(e => ['erro', 'aviso'].includes(statusReal(e)));
    const comunicando = eqs.filter(e => !['semcom', 'desconhecido'].includes(statusReal(e)));
    const agentesParados = clis.filter(c => !c.agente_visto_em || Date.now() - new Date(c.agente_visto_em) > AP_CONFIG.SEM_COMUNICACAO_HORAS * 3600e3);
    const tonerBaixoEqs = new Set(sups.filter(s => s.percentual != null && s.percentual < 10 && !ehCilindro(s) && eqMap[s.equipamento_id]).map(s => s.equipamento_id));
    const paginasMes = clis.reduce((s, c) => s + consMes[c.id].total, 0), paginasAnt = clis.reduce((s, c) => s + consAnt[c.id].total, 0);
    const corMes = clis.reduce((s, c) => s + consMes[c.id].cor, 0);
    const fatMes = clis.reduce((s, c) => s + fatCliMes[c.id], 0), fatAnt = clis.reduce((s, c) => s + calcularFatura(c, consAnt[c.id], eqs.filter(e => e.cliente_id === c.id)).total, 0);
    const fat12 = fatMensal.reduce((a, b) => a + b, 0);
    const pct = (a, b) => b > 0 ? Math.round((a - b) / b * 100) : null;
    const tend = (a, b, bomSobe = true) => { const p = pct(a, b); if (p === null) return a > 0 ? '<span class="kpi-t novo">novo no mês</span>' : ''; if (p === 0) return '<span class="kpi-t flat">estável</span>';
      const sobe = p > 0, bom = bomSobe === sobe; return `<span class="kpi-t ${bom ? 'bom' : 'ruim'}">${sobe ? '▲' : '▼'} ${Math.abs(p)}% vs. mês passado</span>`; };
    const usoFranquia = clis.filter(c => c.modalidade !== 'pagina' && c.franquia_pb).map(c => { const pb = consMes[c.id].pb; return { c, pb, fr: c.franquia_pb, p: Math.round(pb * 100 / c.franquia_pb) }; }).sort((a, b) => b.p - a.p);
    const topCli = clis.map(c => ({ c, fat: fatCliMes[c.id], pag: consMes[c.id].total })).filter(t => t.pag || t.fat).sort((a, b) => b.fat - a.fat).slice(0, 6);
    const probs = [...comErro, ...semCom];
    // Gráficos: parque por tipo (torre), por cliente e status
    const labels = mesesArr.map(m => Analises._rotuloMes(m));
    const TIPOS = [['impressora', 'Impressora'], ...Object.entries(TIPOS_ATIVO)];
    const prop = a => a.vinculo === 'locacao' ? 'as' : a.vinculo === 'cliente' ? 'cli' : 'conf';
    const torre = TIPOS.map(() => ({ as: 0, cli: 0, conf: 0 })); const tIdx = Object.fromEntries(TIPOS.map(([k], i) => [k, i]));
    eqs.forEach(() => torre[0].as++);
    ativos.forEach(a => { const i = tIdx[a.tipo] ?? tIdx.outro; torre[i][prop(a)]++; });
    const vis = TIPOS.map(([, nome], i) => ({ nome, i })).filter(({ i }) => torre[i].as + torre[i].cli + torre[i].conf > 0);
    const ehComp = t => ['desktop', 'notebook', 'all_in_one', 'servidor'].includes(t);
    const porCli = clis.map(c => { const at = ativos.filter(a => a.cliente_id === c.id); return { nome: c.nome, imp: eqs.filter(e => e.cliente_id === c.id).length, comp: at.filter(a => ehComp(a.tipo)).length, mon: at.filter(a => a.tipo === 'monitor').length, out: at.filter(a => a.tipo === 'tablet' || a.tipo === 'outro').length }; }).map(x => ({ ...x, tot: x.imp + x.comp + x.mon + x.out })).filter(x => x.tot).sort((a, b) => b.tot - a.tot).slice(0, 10);
    const fatCli = clis.map(c => ({ nome: c.nome, fat: fatCliMes[c.id] })).filter(x => x.fat).sort((a, b) => b.fat - a.fat).slice(0, 10);
    const stImp = {}; eqs.forEach(e => { const k = statusReal(e); stImp[k] = (stImp[k] || 0) + 1; }); const impKeys = Object.keys(stImp);
    const corImp = { ok: 'verde', aviso: 'amarelo', erro: 'vermelho', offline: 'cinza', semcom: 'laranja', desconhecido: 'cinza' };
    const comps = ativos.filter(a => a.tipo !== 'monitor'); let cOn = 0, cSem = 0, cMan = 0;
    comps.forEach(a => { if (a.origem !== 'agente') cMan++; else if (a.ultimo_contato && Date.now() - new Date(a.ultimo_contato) <= 3 * 864e5) cOn++; else cSem++; });
    const totalEquip = eqs.length + ativos.length;
    const ICO = {
      erro: '<svg class="pn-ico pn-ico-erro" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.8 1.7 18.5a2 2 0 0 0 1.7 3h17.2a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0z"/><path d="M12 9v4.5M12 17.5h.01"/></svg>',
      toner: '<svg class="pn-ico pn-ico-toner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 18h10v3H7z"/></svg>',
      chamado: '<svg class="pn-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6.5a3.8 3.8 0 0 0-5 4.9l-6.1 6.1a1.6 1.6 0 0 0 2.3 2.3l6.1-6.1a3.8 3.8 0 0 0 4.9-5l-2.4 2.4-2.2-2.2z"/></svg>',
    };
    const grafCard = (tit, sub, id, alto) => `<div class="card card-pad an-card"><div class="an-cab"><h3>${tit}</h3>${sub ? `<span class="muted small">${sub}</span>` : ''}</div><div class="an-graf${alto ? '' : ' an-graf-sm'}"><canvas id="${id}"></canvas></div></div>`;
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Painel</h1><p class="muted">Visão geral do parque de impressoras e do faturamento de todos os clientes.</p></div>
        <div class="ap-acoes">${pode('clientes.criar') ? '<button class="btn btn-primario" id="pn-novo">+ Novo cliente</button>' : ''}</div></div>
      ${blocoTrocas(trocasPendentes(eqs), cliMap)}
      <div class="kpis ap-kpis">
        <div class="card kpi" data-ir="#/faturamento" data-valores><small>Faturamento do mês</small><strong>${fmtMoeda(fatMes)}</strong><div class="kpi-sub">${tend(fatMes, fatAnt) || '<span class="muted">estimado pelos contratos</span>'}</div></div>
        <div class="card kpi ciano" data-ir="#/faturamento"><small>Páginas este mês</small><strong>${fmtNum(paginasMes)}</strong><div class="kpi-sub">${tend(paginasMes, paginasAnt) || `<span class="muted">${fmtNum(corMes)} coloridas</span>`}</div></div>
        <div class="card kpi verde" data-ir="#/equipamentos"><small>Equipamentos</small><strong>${fmtNum(totalEquip)}</strong><div class="kpi-sub"><span class="muted">${eqs.length} impressoras · ${ativos.length} de TI</span></div></div>
        <div class="card kpi" data-ir="#/clientes"><small>Clientes ativos</small><strong>${clis.length}</strong><div class="kpi-sub"><span class="${agentesParados.length ? 'texto-perigo' : 'muted'}">${agentesParados.length ? agentesParados.length + ' com agente parado' : 'agentes em dia'}</span></div></div>
        <div class="card kpi amarelo"><small>Alertas / toner</small><strong>${alertas.length}</strong><div class="kpi-sub"><span class="muted">${tonerBaixoEqs.size} impressora${tonerBaixoEqs.size === 1 ? '' : 's'} com toner baixo</span></div></div>
        <div class="card kpi vermelho" data-ir="#/chamados"><small>Chamados em aberto</small><strong>${chs.length}</strong><div class="kpi-sub"><span class="${chs.filter(c => c.status === 'Aberto').length ? 'texto-perigo' : 'muted'}">${chs.filter(c => c.status === 'Aberto').length} ainda não atendidos</span></div></div>
      </div>
      <div class="cl-barra an-barra"><div class="an-periodo" role="group" aria-label="Período dos gráficos"><button data-meses="6" class="${meses === 6 ? 'ativo' : ''}">6 meses</button><button data-meses="12" class="${meses === 12 ? 'ativo' : ''}">12 meses</button></div><span class="muted small">últimos ${meses} meses${veValores() ? ` · faturamento total no período ${fmtMoeda(fat12)}` : ''}</span></div>
      ${grafCard('Faturamento mensal', 'estimado pelos contratos', 'an-fat', true)}
      <div class="grid-2 an-grid">
        ${grafCard('Páginas impressas', 'P&B x coloridas', 'an-pag')}
        ${grafCard('Parque por tipo de equipamento', 'por propriedade', 'an-torre')}
      </div>
      <div class="grid-2 an-grid">
        ${grafCard('Equipamentos por cliente', 'top 10', 'an-porcli')}
        ${grafCard('Faturamento por cliente', 'mês atual · top 10', 'an-fatcli')}
      </div>
      <div class="grid-2 an-grid">
        ${grafCard('Status das impressoras', 'situação atual', 'an-stimp')}
        ${grafCard('Situação dos computadores', 'comunicação com o agente', 'an-stcomp')}
      </div>
      <div class="grid-2">
        <div class="card card-pad"><h3>Uso da franquia P&B <span class="muted small">neste mês</span></h3>
          ${usoFranquia.length ? `<div class="pn-uso">${usoFranquia.slice(0, 8).map(u => `<a class="pn-uso-item link-bloco" href="#/cliente?id=${u.c.id}&aba=consumo">
            <div class="pn-uso-top"><span>${esc(u.c.nome)}</span><b class="${u.p > 100 ? 'texto-perigo' : ''}">${u.p}%</b></div>
            <div class="pn-barra ${u.p > 100 ? 'over' : u.p >= 85 ? 'alto' : ''}"><i style="width:${Math.min(100, u.p)}%"></i></div>
            <div class="small muted">${fmtNum(u.pb)} de ${fmtNum(u.fr)} páginas${u.p > 100 ? ' · excedeu a franquia' : ''}</div></a>`).join('')}</div>` : '<div class="vazio">Nenhum cliente com franquia definida (todos por página).</div>'}
        </div>
        <div class="card card-pad"><h3>Chamados em aberto <a class="link small" href="#/chamados">Ver todos →</a></h3>
          ${chs.length ? chs.slice(0, 8).map(c => `<a class="ap-alerta link-bloco" href="#/chamados"><span>${c.tipo === 'Toner' ? ICO.toner : ICO.chamado}</span>
            <div><strong>${esc(c.tipo)} · ${esc(cliMap[c.cliente_id]?.nome || '')}</strong><div class="small">${esc(c.descricao.slice(0, 90))}</div>
            <div class="small muted"><span class="ap-ch st-${STATUS_CHAMADO.indexOf(c.status)}">${esc(c.status)}</span> · ${relativo(c.created_at)}</div></div></a>`).join('') : '<div class="vazio">Nenhum chamado em aberto.</div>'}
        </div>
      </div>
      <div class="grid-2">
        <div class="card card-pad"><h3>Impressoras com problema</h3>
          ${probs.length ? probs.slice(0, 12).map(e => `<a class="ap-alerta link-bloco" href="#/equip?id=${e.id}"><span>${ICO.toner}</span>
            <div><strong>${esc(nomeEquip(e))} ${seloStatus(e)}</strong><div class="small muted">${esc(cliMap[e.cliente_id]?.nome || '')}${e.setor ? ' · ' + esc(e.setor) : ''} · ${statusReal(e) === 'semcom' ? 'última leitura ' + relativo(e.ultima_leitura_em) : esc(e.status_texto || '')}</div></div></a>`).join('') : '<div class="vazio">Todas as impressoras estão funcionando.</div>'}
        </div>
        <div class="card card-pad"><h3>Alertas (toner e erros)</h3>
          ${alertas.length ? alertas.slice(0, 12).map(a => { const e = eqMap[a.equipamento_id]; return `<a class="ap-alerta link-bloco" href="#/equip?id=${a.equipamento_id}"><span>${a.tipo === 'erro' ? ICO.erro : ICO.toner}</span>
            <div><strong>${esc(a.mensagem)}</strong><div class="small muted">${esc(cliMap[e?.cliente_id]?.nome || '')} · ${esc(e ? nomeEquip(e) : '')}${e?.setor ? ' · ' + esc(e.setor) : ''} · ${relativo(a.criado_em)}</div></div></a>`; }).join('') : '<div class="vazio">Nenhum alerta aberto.</div>'}
        </div>
      </div>
      <div class="grid-2">
        <div class="card card-pad"><h3>Top clientes do mês <span class="muted small">por faturamento</span></h3>
          ${topCli.length ? `<table class="tabela-compacta"><thead><tr><th>Cliente</th><th>Páginas</th><th>Faturamento</th></tr></thead><tbody>
            ${topCli.map(t => `<tr class="clicavel" data-ir="#/cliente?id=${t.c.id}&aba=consumo"><td><strong>${esc(t.c.nome)}</strong></td><td>${fmtNum(t.pag)}</td><td><b>${fmtMoeda(t.fat)}</b></td></tr>`).join('')}
          </tbody></table>` : '<div class="vazio">Sem páginas registradas neste mês.</div>'}
        </div>
        <div class="card card-pad"><h3>Agentes coletores</h3>
          ${clis.length ? `<table class="tabela-compacta"><thead><tr><th>Cliente</th><th>Último contato</th><th>Computador</th></tr></thead><tbody>
            ${clis.map(c => `<tr class="clicavel" data-ir="#/cliente?id=${c.id}&aba=agente"><td><strong>${esc(c.nome)}</strong></td>
              <td>${c.agente_visto_em ? `<span class="${agentesParados.includes(c) ? 'texto-perigo' : ''}">${relativo(c.agente_visto_em)}</span>` : '<span class="muted">não instalado</span>'}</td><td class="small">${esc(c.agente_maquina || '—')}</td></tr>`).join('')}
          </tbody></table>` : '<div class="vazio">Cadastre o primeiro cliente para começar.</div>'}
        </div>
      </div>`;
    $$('[data-ir]').forEach(el => el.onclick = () => { location.hash = el.dataset.ir; });
    if ($('#pn-novo')) $('#pn-novo').onclick = () => this.modalCliente();
    ligarTrocas(trocasPendentes(eqs), cliMap);
    $$('.an-periodo button').forEach(b => b.onclick = () => { sessionStorage.setItem('ap_pn', JSON.stringify({ meses: +b.dataset.meses })); App.navegar(true); });
    if (Analises._disp()) {
      Analises._destruir();
      Analises._novo('an-fat', Analises.cfgLinha(labels, [{ label: 'Faturamento', data: fatMensal, cor: 'roxo', area: true }, { label: 'Parte fixa (contratos)', data: fatFixo, cor: 'cinza', tracejado: true }], 'moeda'));
      Analises._novo('an-pag', Analises.cfgLinha(labels, [{ label: 'P&B', data: pagPb, cor: 'grafite', area: true }, { label: 'Coloridas', data: pagCor, cor: 'ciano', area: true }], 'num'));
      Analises._novo('an-torre', Analises.cfgBarras(vis.map(v => v.nome), [
        { label: 'Da Assistech (locação)', data: vis.map(v => torre[v.i].as), cor: 'roxo' },
        { label: 'Do cliente', data: vis.map(v => torre[v.i].cli), cor: 'ciano' },
        { label: 'A confirmar', data: vis.map(v => torre[v.i].conf), cor: 'cinza' }]));
      Analises._novo('an-porcli', Analises.cfgBarras(porCli.map(x => x.nome), [
        { label: 'Impressoras', data: porCli.map(x => x.imp), cor: 'roxo' }, { label: 'Computadores', data: porCli.map(x => x.comp), cor: 'ciano' },
        { label: 'Monitores', data: porCli.map(x => x.mon), cor: 'verde' }, { label: 'Outros', data: porCli.map(x => x.out), cor: 'cinza' }], { horizontal: true }));
      Analises._novo('an-fatcli', Analises.cfgBarras(fatCli.map(x => x.nome), [{ label: 'Faturamento do mês', data: fatCli.map(x => x.fat), cor: 'roxo' }], { horizontal: true, fmt: 'moeda', stacked: false }));
      Analises._novo('an-stimp', Analises.cfgRosca(impKeys.map(k => STATUS_TXT[k] || k), impKeys.map(k => stImp[k]), impKeys.map(k => corImp[k] || 'cinza')));
      Analises._novo('an-stcomp', Analises.cfgRosca(['Comunicando', 'Sem comunicação', 'Cadastro manual'], [cOn, cSem, cMan], ['verde', 'vermelho', 'cinza']));
    }
    // sem permissão de ver valores: tira o faturamento do painel
    if (!veValores()) { ['an-fat', 'an-fatcli'].forEach(id => document.getElementById(id)?.closest('.card')?.remove()); $$('#vista .card').filter(c => /faturamento/i.test($('h3', c)?.textContent || '')).forEach(c => c.remove()); $$('[data-valores]').forEach(el => el.remove()); }
  },

  async clientes() {
    const [clis, eqs, ativos, chs] = await Promise.all([sb.from('clientes').select(CLI_COLS).order('nome').then(chk),
      sb.from('equipamentos').select('id,cliente_id,status,ultima_leitura_em,ativo,monitorar,confirmar').then(chk),
      sb.from('ativos').select('id,cliente_id').neq('situacao', 'devolvido').then(chk),
      sb.from('chamados').select('id,cliente_id').neq('status', 'Concluído').then(chk)]);
    const hoje = new Date(); const { de, ate } = periodoMes(hoje.getFullYear(), hoje.getMonth(), 1);
    const consumos = Object.fromEntries(await Promise.all(clis.map(c => consumo(c.id, de, ate).then(r => [c.id, r]))));
    const conta = (lista, id) => lista.reduce((n, x) => n + (x.cliente_id === id), 0);
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Clientes</h1><p class="muted">Empresas com contrato de outsourcing de impressão.</p></div>
        <div class="ap-acoes">${pode('clientes.criar') ? '<button class="btn btn-primario" id="cl-novo">+ Novo cliente</button>' : ''}</div></div>
      <div class="card card-pad ch-filtros cl-filtros">
        <div class="ch-busca">${campoBusca({ id: 'cl-busca', placeholder: 'Buscar cliente, CNPJ, cidade ou contato' })}</div>
        <label class="campo">Situação<select id="cl-f-sit"><option value="">Todos</option><option value="ativo">Ativos</option><option value="inativo">Inativos</option></select></label>
        <label class="campo">Agente<select id="cl-f-ag"><option value="">Todos</option><option value="on">Comunicando (última hora)</option><option value="off">Sem comunicação</option><option value="sem">Não instalado</option></select></label>
        <label class="campo">Impressoras<select id="cl-f-imp"><option value="">Todas</option><option value="prob">Com problema</option><option value="ok">Sem problema</option><option value="nenhuma">Sem impressoras</option></select></label>
        <label class="campo">Cobrança<select id="cl-f-cob"><option value="">Todas</option><option value="franquia">Com franquia</option><option value="pagina">Sem franquia (por página)</option></select></label>
        <button class="btn btn-sm cl-limpar hidden" id="cl-limpar">Limpar filtros</button>
        <span class="muted small cl-contagem" id="cl-contagem"></span>
      </div>
      <div class="card"><div class="tabela-wrap"><table class="tabela-compacta cli-tabela"><thead><tr><th>Cliente</th><th>Equipamentos</th><th>Consumo do mês</th><th>Agente coletor</th><th>Atenção</th></tr></thead><tbody id="cl-corpo">
        ${clis.map(c => {
          const meus = eqs.filter(e => e.cliente_id === c.id && e.ativo && e.monitorar !== false), prob = meus.filter(e => statusReal(e) !== 'ok').length, cons = consumos[c.id];
          const nTi = conta(ativos, c.id), nCh = conta(chs, c.id), nConf = eqs.filter(e => e.cliente_id === c.id && e.confirmar).length;
          const ag = !c.agente_visto_em ? 'sem' : (Date.now() - new Date(c.agente_visto_em)) < 3600e3 ? 'on' : 'off';
          const uso = c.modalidade !== 'pagina' && c.franquia_pb ? cons.pb * 100 / c.franquia_pb : null;
          const local = [c.cidade, c.uf].filter(Boolean).join('/');
          const atencao = [prob && `<span class="cl-alerta erro">${prob} impressora${prob > 1 ? 's' : ''} com problema</span>`,
            nCh && `<span class="cl-alerta">${nCh} chamado${nCh > 1 ? 's' : ''} aberto${nCh > 1 ? 's' : ''}</span>`,
            nConf && `<span class="cl-alerta aviso">${nConf} nova${nConf > 1 ? 's' : ''} para confirmar</span>`,
            uso > 100 && `<span class="cl-alerta aviso">franquia estourada</span>`,
            ag === 'off' && c.ativo && `<span class="cl-alerta erro">agente sem comunicação</span>`].filter(Boolean);
          return `<tr class="clicavel ${c.ativo ? '' : 'cl-inativo'}" data-ir="#/cliente?id=${c.id}" data-busca="${esc([c.nome, c.cnpj, String(c.cnpj || '').replace(/\D/g, ''), c.contato, c.email, c.cidade].filter(Boolean).join(' ').toLowerCase())}"
            data-sit="${c.ativo ? 'ativo' : 'inativo'}" data-ag="${ag}" data-imp="${!meus.length ? 'nenhuma' : prob ? 'prob' : 'ok'}" data-cob="${c.modalidade === 'pagina' ? 'pagina' : 'franquia'}">
            <td><div class="cl-nome"><span class="ft-avatar">${esc(c.nome.trim().slice(0, 1).toUpperCase())}</span><div>
              <strong>${esc(c.nome)}</strong>${c.ativo ? '' : ' <span class="selo">Inativo</span>'}
              <div class="sub">${esc([c.cnpj, local].filter(Boolean).join(' · ') || '—')}</div></div></div></td>
            <td><div class="cl-eq"><span title="Impressoras monitoradas"><b>${meus.length}</b> impressora${meus.length === 1 ? "" : "s"}</span><span title="Computadores, monitores e outros equipamentos de TI"><b>${nTi}</b> de TI</span></div></td>
            <td>${uso !== null ? `<div class="ft-uso"><div class="ft-uso-barra ${uso > 100 ? 'estourou' : uso > 85 ? 'quase' : ''}"><i style="width:${Math.min(100, uso)}%"></i></div>
                <span class="small"><b>${fmtNum(cons.pb)}</b> de ${fmtNum(c.franquia_pb)} P&B · ${Math.round(uso)}%</span></div>`
              : `<b>${fmtNum(cons.total)}</b> <span class="small muted">páginas${c.modalidade === 'pagina' ? ' · por página' : ''}</span>`}</td>
            <td><span class="cl-ag ${ag}">${ag === 'sem' ? 'Não instalado' : ag === 'on' ? 'Comunicando' : 'Sem comunicação'}</span>${c.agente_visto_em ? `<div class="sub">${relativo(c.agente_visto_em)}</div>` : ''}</td>
            <td>${atencao.length ? `<div class="cl-alertas">${atencao.join('')}</div>` : '<span class="cl-ok">✓ Tudo em dia</span>'}</td></tr>`; }).join('') || '<tr><td colspan="5" class="vazio">Nenhum cliente cadastrado.</td></tr>'}
      </tbody></table></div></div>`;
    $$('[data-ir]').forEach(el => el.onclick = () => { location.hash = el.dataset.ir; });
    if ($('#cl-novo')) $('#cl-novo').onclick = () => this.modalCliente();
    // busca + filtros (guardados enquanto a aba estiver aberta)
    const F = ['sit', 'ag', 'imp', 'cob'];
    let salvos = {}; try { salvos = JSON.parse(sessionStorage.getItem('ap_cl_f') || '{}'); } catch { }
    F.forEach(k => { if (salvos[k]) $('#cl-f-' + k).value = salvos[k]; });
    if (salvos.busca) $('#cl-busca').value = salvos.busca;
    const filtrar = () => {
      const t = $('#cl-busca').value.toLowerCase().trim(), td = t.replace(/\D/g, ''), v = Object.fromEntries(F.map(k => [k, $('#cl-f-' + k).value]));
      sessionStorage.setItem('ap_cl_f', JSON.stringify({ ...v, busca: $('#cl-busca').value }));
      let n = 0; const linhas = $$('#cl-corpo tr[data-busca]');
      linhas.forEach(tr => {
        const ok = (!t || tr.dataset.busca.includes(t) || (td.length >= 3 && tr.dataset.busca.includes(td))) && F.every(k => !v[k] || tr.dataset[k] === v[k]);
        tr.classList.toggle('hidden', !ok); if (ok) n++;
      });
      const algum = t || F.some(k => v[k]);
      $('#cl-limpar').classList.toggle('hidden', !algum);
      $('#cl-contagem').textContent = linhas.length ? (algum ? `${n} de ${linhas.length} cliente(s)` : `${linhas.length} cliente(s)`) : '';
      let vazio = $('#cl-nenhum');
      if (linhas.length && !n) { if (!vazio) $('#cl-corpo').insertAdjacentHTML('beforeend', '<tr id="cl-nenhum"><td colspan="5" class="vazio">Nenhum cliente com esses filtros.</td></tr>'); }
      else vazio?.remove();
    };
    $('#cl-busca').oninput = filtrar;
    F.forEach(k => $('#cl-f-' + k).onchange = filtrar);
    $('#cl-limpar').onclick = () => { $('#cl-busca').value = ''; F.forEach(k => $('#cl-f-' + k).value = ''); filtrar(); };
    filtrar();
  },

  modalCliente(c = {}) {
    abrirModal(c.id ? 'Editar cliente' : 'Novo cliente', `<div class="grid-form">
        <label class="campo full mc-c2">Nome da empresa *<input id="mc-nome" value="${esc(c.nome || '')}"></label>
        <label class="campo">CNPJ / CPF<input id="mc-cnpj" data-fmt="cnpj" inputmode="numeric" placeholder="00.000.000/0000-00" value="${esc(c.cnpj || '')}"></label>
        <label class="campo">Contato<input id="mc-contato" data-fmt="contato" placeholder="Nome ou telefone" value="${esc(c.contato || '')}"></label>
        <label class="campo">E-mail<input id="mc-email" type="email" data-fmt="email" placeholder="nome@empresa.com.br" value="${esc(c.email || '')}"></label>
        <label class="campo">Telefone<input id="mc-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 9 8577-5000" value="${esc(c.telefone || '')}"></label>
        ${camposEndereco('mc', c)}
        <h4 class="full ap-sub">Contrato</h4>
        <label class="campo full">Identificação do contrato (sai nos relatórios)<input id="mc-contrato" placeholder="ex.: CONTRATO ASSISTECH Nº 2017/07 - ESCOLA" value="${esc(c.contrato || '')}"></label>
        <div class="campo full">Tipo de cobrança
          <div class="ap-seg" id="mc-modo">
            <button type="button" data-modo="franquia" class="${c.modalidade !== 'pagina' ? 'ativo' : ''}"><b>Com franquia</b><small>paga a franquia + o que passar dela</small></button>
            <button type="button" data-modo="pagina" class="${c.modalidade === 'pagina' ? 'ativo' : ''}"><b>Sem franquia</b><small>cobrado por página impressa</small></button>
          </div></div>
        <label class="campo" data-so="franquia">Franquia P&B (quantidade de páginas)<input id="mc-fpb" inputmode="numeric" placeholder="ex.: 5000" value="${c.franquia_pb || ''}"></label>
        <label class="campo" data-so="franquia">Franquia colorida (quantidade de páginas)<input id="mc-fcor" inputmode="numeric" placeholder="ex.: 500" value="${c.franquia_cor || ''}"></label>
        <label class="campo" data-so="franquia">Preço por página da franquia P&B (R$)<input id="mc-vfpb" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="ex.: 0,012" value="${valorInput(c.valor_franquia_pb)}"></label>
        <label class="campo" data-so="franquia">Preço por página da franquia colorida (R$)<input id="mc-vfcor" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="ex.: 0,40" value="${valorInput(c.valor_franquia_cor)}"></label>
        <label class="campo"><span data-so="franquia">Preço por página excedente P&B (R$)</span><span data-so="pagina">Preço por página P&B (R$)</span><input id="mc-epb" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="ex.: 0,015" value="${valorInput(c.valor_excedente_pb)}"></label>
        <label class="campo"><span data-so="franquia">Preço por página excedente colorida (R$)</span><span data-so="pagina">Preço por página colorida (R$)</span><input id="mc-ecor" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="ex.: 0,50" value="${valorInput(c.valor_excedente_cor)}"></label>
        <label class="campo">Preço por página A3 P&B (R$)<input id="mc-a3pb" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="ex.: 0,030 (vazio = A3 conta como página normal)" value="${valorInput(c.valor_a3_pb, true)}"></label>
        <label class="campo">Preço por página A3 colorida (R$)<input id="mc-a3cor" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="ex.: 0,80 (vazio = A3 conta como página normal)" value="${valorInput(c.valor_a3_cor, true)}"></label>
        <p class="full small muted" style="margin:-4px 0 0">Vale para as impressoras que imprimem A3 (detectadas pelo agente ou marcadas na impressora). As páginas A3 saem da franquia e são cobradas por este preço; a impressora pode ter um preço A3 próprio.</p>
        <div class="full ap-resumo-contrato" id="mc-resumo"></div>
        <label class="campo">Dia do fechamento<input id="mc-dia" type="number" min="1" max="28" value="${c.dia_fechamento ?? 1}"></label>
        <p class="small muted" style="margin:22px 0 0">Impressoras com valor próprio (em ✎ Editar impressora) são somadas a este contrato.</p>
        <label class="campo full mc-c2">Observações<textarea id="mc-obs" rows="2">${esc(c.observacoes || '')}</textarea></label>
        ${c.id ? `<label class="opcao-radio full"><input type="checkbox" id="mc-ativo" ${c.ativo ? 'checked' : ''}> Cliente ativo (inativo: o agente para de enviar e o portal fica bloqueado)</label>` : ''}
      </div>`, {
      extraRodape: c.id && pode('clientes.excluir') ? '<button class="btn btn-perigo" id="mc-excluir" style="margin-right:auto">Excluir cliente</button>' : '',
      onSalvar: async () => { validarFormatos($('#modal'));
        const campos = { nome: $('#mc-nome').value.trim(), cnpj: $('#mc-cnpj').value.trim() || null, contato: $('#mc-contato').value.trim() || null,
          email: $('#mc-email').value.trim() || null, telefone: $('#mc-tel').value.trim() || null, ...lerEndereco(),
          ...(pode('contratos.editar') ? { valor_mensal: 0, dia_fechamento: Math.min(28, Math.max(1, +$('#mc-dia').value || 1)), ...lerContrato(),
          contrato: $('#mc-contrato').value.trim() || null } : {}), observacoes: $('#mc-obs').value.trim() || null };
        if (!campos.nome) throw new Error('Informe o nome da empresa');
        if (c.id) { campos.ativo = $('#mc-ativo').checked; chk(await sb.from('clientes').update(campos).eq('id', c.id)); toast('Cliente salvo'); App.navegar(true); }
        else { const n = chk(await sb.from('clientes').insert(campos).select('id').single()); toast('Cliente cadastrado. Agora instale o agente coletor.'); location.hash = `#/cliente?id=${n.id}&aba=agente`; }
      }
    });
    if (!window.AP_APP) $('#modal').classList.add('modal-cliente');   // janela larga, formulário em 4 colunas
    ligarContrato();
    ligarCep('mc', c.cep);
    travarContrato();
    if ($('#mc-excluir')) $('#mc-excluir').onclick = async () => {
      if (!await confirmar(`Excluir o cliente "${c.nome}" com todas as impressoras, leituras e chamados? Não dá para desfazer.`)) return;
      try { chk(await sb.from('clientes').delete().eq('id', c.id)); fecharModal(); toast('Cliente excluído'); location.hash = '#/clientes'; } catch (e) { erro(e); }
    };
  },

  // Filial do cliente: CNPJ, endereço e contato próprio (ou o mesmo da matriz)
  modalFilial(f, c) {
    const proprio = !!f.contato_proprio, matriz = [c.contato, c.telefone, c.email].filter(Boolean).join(' · ') || 'sem contato cadastrado';
    abrirModal(f.id ? `Editar filial · ${f.nome}` : `Nova filial · ${c.nome}`, `<div class="grid-form">
        <label class="campo full mc-c2">Nome da filial *<input id="mf-nome" placeholder="Ex.: Loja Centro" value="${esc(f.nome || '')}"></label>
        <label class="campo">CNPJ<input id="mf-cnpj" data-fmt="cnpj" inputmode="numeric" placeholder="00.000.000/0000-00" value="${esc(f.cnpj || '')}"></label>
        ${camposEndereco('mf', f)}
        <h4 class="full ap-sub">Contato</h4>
        <label class="opcao-radio full"><input type="checkbox" id="mf-mesmo" ${proprio ? '' : 'checked'}> <span>Usar o contato da matriz <span class="muted small">(${esc(matriz)})</span></span></label>
        <label class="campo mf-ct">Contato<input id="mf-contato" data-fmt="contato" placeholder="Nome ou telefone" value="${esc(f.contato || '')}"></label>
        <label class="campo mf-ct">Telefone<input id="mf-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 9 8577-5000" value="${esc(f.telefone || '')}"></label>
        <label class="campo mf-ct">E-mail<input id="mf-email" type="email" data-fmt="email" placeholder="loja@empresa.com.br" value="${esc(f.email || '')}"></label>
        <label class="campo full">Observações<textarea id="mf-obs" rows="2">${esc(f.observacoes || '')}</textarea></label>
      </div>`, {
      salvar: f.id ? 'Salvar' : 'Cadastrar filial',
      extraRodape: f.id ? '<button class="btn btn-perigo" id="mf-excluir" style="margin-right:auto">Excluir filial</button>' : '',
      onSalvar: async () => {
        const mesmo = $('#mf-mesmo').checked;
        if (mesmo) ['#mf-contato', '#mf-tel', '#mf-email'].forEach(s => { $(s).value = ''; });
        validarFormatos($('#modal'));
        const v = s => $(s).value.trim() || null;
        const campos = { cliente_id: f.cliente_id, nome: v('#mf-nome'), cnpj: v('#mf-cnpj'), ...lerEndereco('mf'), contato_proprio: !mesmo,
          contato: v('#mf-contato'), telefone: v('#mf-tel'), email: v('#mf-email'), observacoes: v('#mf-obs') };
        if (!campos.nome) throw new Error('Informe o nome da filial');
        if (!mesmo && !campos.contato && !campos.telefone && !campos.email) throw new Error('Preencha o contato da filial ou marque "Usar o contato da matriz".');
        if (f.id) chk(await sb.from('filiais').update(campos).eq('id', f.id));
        else chk(await sb.from('filiais').insert(campos));
        toast(f.id ? 'Filial salva' : 'Filial cadastrada'); App.navegar(true);
      },
    });
    ligarCep('mf', f.cep);
    const contatos = () => $$('.mf-ct').forEach(el => el.classList.toggle('hidden', $('#mf-mesmo').checked));
    $('#mf-mesmo').onchange = contatos; contatos();
    if (f.id) $('#mf-excluir').onclick = async () => {
      if (!await confirmar(`Excluir a filial "${f.nome}"? As impressoras e equipamentos dela passam para a matriz.`, { titulo: 'Excluir filial', botao: 'Excluir' })) return;
      try { chk(await sb.from('filiais').delete().eq('id', f.id)); fecharModal(); toast('Filial excluída'); App.navegar(true); } catch (e) { erro(e); }
    };
  },

  async cliente(id, aba) {
    if (aba === 'parque') aba = 'equipamentos';   // Impressoras e TI ficam na mesma aba
    const [c, todosEqs, sups, chs, acessos, filiais] = await Promise.all([
      sb.from('clientes').select(CLI_COLS).eq('id', id).maybeSingle().then(chk),
      sb.from('equipamentos').select('*').eq('cliente_id', id).order('apelido').then(chk),
      sb.from('suprimentos').select('*').then(chk),
      sb.from('chamados').select('*').eq('cliente_id', id).order('created_at', { ascending: false }).limit(100).then(chk),
      sb.from('usuarios').select('*').eq('cliente_id', id).order('nome').then(chk),
      sb.from('filiais').select('*').eq('cliente_id', id).order('nome').then(chk),
    ]);
    if (!c) { vista().innerHTML = '<div class="vazio">Cliente não encontrado.</div>'; return; }
    // "não monitorar": fora das listas; aparecem só em "Impressoras ignoradas" (aba Agente coletor)
    const eqs = todosEqs.filter(e => e.monitorar !== false), ignoradas = todosEqs.filter(e => e.monitorar === false);
    const hoje = new Date();
    const mesSel = sessionStorage.getItem('ap_cli_mes') || mesAtual(); const [ano, mes] = lerMes(mesSel);
    const per = periodoMes(ano, mes, c.dia_fechamento);
    const [cons, mensal] = await Promise.all([consumo(id, per.de, per.ate), aba === 'consumo' ? mensalPorEq(id) : []]);
    const supPor = {}; sups.forEach(s => (supPor[s.equipamento_id] ||= []).push(s));
    const fat = calcularFatura(c, cons, eqs);
    const filMap = Object.fromEntries(filiais.map(f => [f.id, f])), nomeFil = e => e.filial_id ? filMap[e.filial_id]?.nome || 'Filial' : 'Matriz';
    const abas = [['info', 'Informações', true], ['equipamentos', 'Equipamentos', podeAlgum('equipamentos.ver', 'ti.ver')], ['consumo', 'Consumo e faturamento', veValores()],
      ['chamados', 'Chamados', podeAlgum('chamados.ver', 'chamados.ver_toner')], ['agente', 'Agente coletor', podeAlgum('agente.gerenciar', 'equipamentos.ver')], ['auditech', 'Auditech', pode('auditech.ver')], ['portal', 'Acesso do cliente', podeAlgum('acessos.ver', 'acessos.editar')]].filter(a => a[2]);
    if (!abas.some(a => a[0] === aba)) aba = 'info';
    vista().innerHTML = `
      <a class="voltar" href="#/clientes">← Clientes</a>
      <div class="ap-titulo"><div><h1>${esc(c.nome)} ${c.ativo ? '' : '<span class="selo">Inativo</span>'}</h1>
        <p class="muted">${esc([c.cnpj, c.contato, c.telefone, c.email].filter(Boolean).join(' · ') || 'Sem dados de contato')}</p></div>
        <div class="ap-acoes">${podeAlgum('clientes.editar', 'contratos.editar') ? '<button class="btn" id="cd-editar">✎ Editar cliente</button>' : ''}</div></div>
      <div class="ap-abas">${abas.map(([k, t]) => `<a href="#/cliente?id=${id}&aba=${k}" class="${aba === k ? 'ativo' : ''}">${t}</a>`).join('')}</div>
      <div id="cd-aba"></div>`;
    const corpo = $('#cd-aba');
    if (aba === 'auditech') { if ($('#cd-editar')) $('#cd-editar').onclick = () => this.modalCliente(c); return Auditech.tela({ clienteId: id, alvo: corpo }); }
    if (aba === 'info') {
      const contatoFil = f => f.contato_proprio ? [f.contato, f.telefone, f.email].filter(Boolean).map(esc).join('<br>') || '—' : '<span class="muted">Mesmo da matriz</span>';
      corpo.innerHTML = `<div class="grid-2 ci-info">
        <div class="card card-pad"><h3>Dados do cliente ${podeAlgum('clientes.editar', 'contratos.editar') ? '<button class="btn btn-sm" id="ci-editar">✎ Editar</button>' : ''}</h3>
          <dl class="ap-dados">
            <dt>Empresa</dt><dd>${esc(c.nome)} ${c.ativo ? '<span class="selo ok">Ativo</span>' : '<span class="selo">Inativo</span>'}</dd>
            <dt>${String(c.cnpj || '').replace(/\D/g, '').length === 11 ? 'CPF' : 'CNPJ'}</dt><dd>${esc(c.cnpj || '—')}</dd>
            <dt>Contato</dt><dd>${esc(c.contato || '—')}</dd>
            <dt>Telefone</dt><dd>${esc(c.telefone || '—')}</dd>
            <dt>E-mail</dt><dd>${esc(c.email || '—')}</dd>
            <dt>Endereço</dt><dd>${esc(c.endereco || '—')}</dd>
            <dt>Contrato</dt><dd>${esc(c.contrato || '—')}</dd>
            <dt>Cobrança</dt><dd>${c.modalidade === 'pagina' ? 'Sem franquia (por página)' : `Com franquia: ${fmtNum(c.franquia_pb || 0)} P&B${c.franquia_cor ? ' + ' + fmtNum(c.franquia_cor) + ' coloridas' : ''}`}</dd>
            <dt>Fechamento</dt><dd>Todo dia ${c.dia_fechamento ?? 1}</dd>
            ${c.observacoes ? `<dt>Observações</dt><dd>${esc(c.observacoes)}</dd>` : ''}
          </dl></div>
        <div class="card card-pad"><h3>Filiais ${pode('clientes.editar') ? '<button class="btn btn-sm btn-primario" id="ci-nova-filial">+ Nova filial</button>' : ''}</h3>
          <p class="small muted" style="margin-top:-6px">Cada filial tem CNPJ e endereço próprios. As impressoras e equipamentos de TI podem ser ligados a uma filial, e uma faixa de IP do agente também (aba Agente coletor).</p>
          ${filiais.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Filial</th><th>Endereço</th><th>Contato</th>${pode('clientes.editar') ? '<th></th>' : ''}</tr></thead><tbody>
            ${filiais.map(f => `<tr><td><strong>${esc(f.nome)}</strong><div class="sub">${esc(f.cnpj || 'sem CNPJ')}</div></td><td class="small">${esc(f.endereco || '—')}</td>
              <td class="small">${contatoFil(f)}</td>
              ${pode('clientes.editar') ? `<td><button class="btn btn-sm" data-filial="${f.id}">✎ Editar</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
            : '<div class="vazio">Nenhuma filial cadastrada. Tudo fica na matriz.</div>'}
        </div></div>`;
      {
        if ($('#ci-editar')) $('#ci-editar').onclick = () => this.modalCliente(c);
        if ($('#ci-nova-filial')) $('#ci-nova-filial').onclick = () => this.modalFilial({ cliente_id: id }, c);
        $$('[data-filial]', corpo).forEach(b => b.onclick = () => this.modalFilial(filMap[+b.dataset.filial], c));
      }
    } else if (aba === 'equipamentos') {
      corpo.innerHTML = `<div class="ce-sec"><h3>Impressoras</h3><div class="ap-acoes">${pode('equipamentos.editar') ? '<button class="btn btn-sm btn-primario" id="cd-equip">+ Cadastrar impressora</button>' : ''}</div></div>
        <div class="card">${eqs.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Ativo</th><th>Impressora</th>${filiais.length ? '<th>Filial</th>' : ''}<th>Setor</th><th>Série / IP</th><th>Status</th><th>Toner</th><th>Contador</th><th>Páginas no período</th></tr></thead><tbody>
        ${eqs.map(e => `<tr class="clicavel ${e.ativo ? '' : 'inativo'}" data-ir="#/equip?id=${e.id}"><td><strong>${esc(e.numero_ativo || '—')}</strong></td><td><strong>${esc(nomeEquip(e))}</strong>${e.confirmar ? ' <span class="selo aviso" title="Encontrada pelo agente: confirme na aba Agente coletor">a confirmar</span>' : ''}<div class="sub">${esc(e.modelo || '')}</div></td>${filiais.length ? `<td>${esc(nomeFil(e))}</td>` : ''}<td>${esc(e.setor || '—')}</td>
          <td class="small">${esc(e.serie || '—')}<div class="sub">${esc(e.ip || '')}</div></td><td>${seloStatus(e)}${e.ultima_leitura_em ? `<div class="sub">${relativo(e.ultima_leitura_em)}</div>` : ''}</td>
          <td>${tonersCompactos(supPor[e.id])}</td><td><strong>${e.contador_total != null ? fmtNum(e.contador_total) : '—'}</strong></td><td>${fmtNum(cons.porEq[e.id]?.total)}</td></tr>`).join('')}
        </tbody></table></div>` : `<div class="vazio">Nenhuma impressora ainda. Instale o agente coletor (aba <a class="link" href="#/cliente?id=${id}&aba=agente">Agente coletor</a>): ele encontra as impressoras da rede sozinho. Ou cadastre manualmente em "+ Cadastrar impressora".</div>`}</div>
        <div class="ce-sec" id="ce-sec-ti"><h3>Computadores e outros equipamentos de TI</h3></div><div id="cd-ti"></div>`;
      await Parque.tela({ clienteId: id, alvo: $('#cd-ti'), titulo: false });
      const barraTi = $('#cd-ti .pq-acoes-aba'); if (barraTi) $('#ce-sec-ti').appendChild(barraTi);
    } else if (aba === 'consumo') {
      // Equipamentos de TI do cliente (todos, menos os devolvidos); os da Assistech em locação entram na fatura
      const ativosCli = chk(await sb.from('ativos').select('id,tipo,marca,modelo,serie,patrimonio,hostname,setor,responsavel,vinculo,valor_locacao,locacao_inicio,locacao_fim,situacao,filial_id')
        .eq('cliente_id', id).neq('situacao', 'devolvido').order('tipo').order('patrimonio'));
      const locados = ativosCli.filter(a => a.vinculo === 'locacao' && Number(a.valor_locacao));
      const totalTi = locados.reduce((s, a) => s + Number(a.valor_locacao), 0), totalGeral = fat.total + totalTi;
      // locação agrupada por tipo + modelo + valor (ex.: 3× Desktop Dell OptiPlex 3000)
      const grupos = []; locados.forEach(a => { const nome = `${TIPOS_ATIVO[a.tipo] || 'Equipamento'} ${nomeAtivo(a)}`, v = Number(a.valor_locacao);
        const g = grupos.find(x => x.nome === nome && x.v === v); if (g) g.q++; else grupos.push({ nome, v, q: 1 }); });
      const donoTi = a => a.vinculo === 'locacao' ? '<span class="selo ok">Assistech · locação</span>' : a.vinculo === 'cliente' ? '<span class="selo">Do cliente</span>' : '<span class="selo aviso">A confirmar</span>';
      const usoFranquia = c.franquia_pb ? Math.round(cons.pb * 100 / c.franquia_pb) : null;
      corpo.innerHTML = `
        <div class="barra-filtros">Período de faturamento: ${seletorMes('cd-mes', mesSel)} <span class="muted small">${fmtData(per.de)} a ${fmtData(per.ate)} (fecha todo dia ${c.dia_fechamento ?? 1})</span><span class="espaco"></span>
          <button class="btn btn-sm" id="cd-csv">⇩ Impressoras (CSV)</button><button class="btn btn-sm" id="cd-csv-ti">⇩ Equipamentos de TI (CSV)</button></div>
        <div class="kpis ap-kpis cf-kpis">
          <div class="card kpi verde"><small>Total do período</small><strong>${fmtMoeda(totalGeral)}</strong><span>impressão ${fmtMoeda(fat.total)} · TI ${fmtMoeda(totalTi)}</span></div>
          <div class="card kpi ciano"><small>Páginas impressas</small><strong>${fmtNum(cons.total)}</strong><span>${fmtNum(cons.pb)} P&B · ${fmtNum(cons.cor)} coloridas</span></div>
          <div class="card kpi ${usoFranquia > 100 ? 'vermelho' : ''}"><small>Franquia P&B usada</small><strong>${usoFranquia === null ? '—' : usoFranquia + '%'}</strong><span>${c.franquia_pb ? `${fmtNum(cons.pb)} de ${fmtNum(c.franquia_pb)}${fat.excedente ? ' · excedente ' + fmtMoeda(fat.excedente) : ''}` : 'sem franquia'}</span></div>
          <div class="card kpi"><small>Equipamentos de TI</small><strong>${ativosCli.length}</strong><span>${locados.length} em locação · ${fmtMoeda(totalTi)}/mês</span></div>
        </div>
        <div class="grid-2 cf-grade">
          <div class="card card-pad cf-fatura"><h3>Fatura do período</h3>
            <h4 class="ap-sub">Impressão</h4>${tabelaFatura(c, cons, fat, eqs, 'Subtotal de impressão')}
            <h4 class="ap-sub">Locação de equipamentos de TI</h4>
            <table class="tabela-compacta ap-fatura"><tbody>
              ${grupos.map(g => `<tr><td>${g.q > 1 ? g.q + '× ' : ''}${esc(g.nome)}</td><td>${g.q > 1 ? `${g.q} × ${fmtMoeda(g.v)} = ` : ''}<b>${fmtMoeda(g.q * g.v)}</b></td></tr>`).join('')
                || '<tr><td colspan="2" class="muted">Nenhum equipamento de TI em locação. Marque como "Da Assistech (locação)" e informe o valor mensal em Equipamentos de TI.</td></tr>'}
              <tr class="ap-total"><td>Subtotal de locação de TI</td><td>${fmtMoeda(totalTi)}</td></tr></tbody></table>
            <div class="cf-total"><span>Total do período</span><b>${fmtMoeda(totalGeral)}</b></div>
          </div>
          <div class="card card-pad" id="cons-grafico"></div>
        </div>
        <div class="card card-pad"><h3>Impressoras</h3><div class="ap-sel-imp" id="cons-imp"></div><div id="cons-tabela"></div></div>
        <div class="card card-pad"><h3>Equipamentos de TI</h3>
          ${ativosCli.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Ativo</th><th>Equipamento</th><th>Setor / responsável</th>${filiais.length ? '<th>Filial</th>' : ''}<th>De quem é</th><th>Locação</th><th>Valor mensal</th></tr></thead><tbody>
            ${ativosCli.map(a => `<tr class="clicavel" data-ir="#/ativo?id=${a.id}"><td><strong>${esc(a.patrimonio || '—')}</strong></td>
              <td><strong>${esc(TIPOS_ATIVO[a.tipo] || 'Equipamento')}</strong> ${esc(nomeAtivo(a))}<div class="sub">${esc([a.hostname, a.serie].filter(Boolean).join(' · '))}</div></td>
              <td>${esc(a.setor || '—')}${a.responsavel ? `<div class="sub">${esc(a.responsavel)}</div>` : ''}</td>${filiais.length ? `<td>${esc(nomeFil(a))}</td>` : ''}
              <td>${donoTi(a)}</td><td class="small">${a.vinculo === 'locacao' && (a.locacao_inicio || a.locacao_fim) ? `${a.locacao_inicio ? fmtData(new Date(a.locacao_inicio + 'T12:00:00')) : '—'} a ${a.locacao_fim ? fmtData(new Date(a.locacao_fim + 'T12:00:00')) : 'sem fim'}` : '—'}</td>
              <td>${a.vinculo === 'locacao' && Number(a.valor_locacao) ? `<strong>${fmtMoeda(a.valor_locacao)}</strong>` : '—'}</td></tr>`).join('')}
            <tr class="ap-total"><td colspan="${filiais.length ? 6 : 5}">Total de locação de TI</td><td>${fmtMoeda(totalTi)}</td></tr></tbody></table></div>`
            : '<div class="vazio">Nenhum equipamento de TI cadastrado. Instale o agente nos computadores ou cadastre em Equipamentos de TI.</div>'}
        </div>`;
      $('#cd-mes').onchange = ev => { sessionStorage.setItem('ap_cli_mes', ev.target.value); App.navegar(true); };
      ligarFiltroImpressoras({ chave: id, eqs, cons, mensal, csv: '#cd-csv', csvNome: `consumo-${c.nome.replace(/\W+/g, '-')}-${ano}-${String(mes + 1).padStart(2, '0')}.csv` });
      $('#cd-csv-ti').onclick = () => baixarCSV(`equipamentos-ti-${c.nome.replace(/\W+/g, '-')}.csv`, ativosCli.map(a => ({ Ativo: a.patrimonio || '', Tipo: TIPOS_ATIVO[a.tipo] || a.tipo, Equipamento: nomeAtivo(a),
        'Série': a.serie || '', Setor: a.setor || '', 'Responsável': a.responsavel || '', ...(filiais.length ? { Filial: nomeFil(a) } : {}),
        'De quem é': a.vinculo === 'locacao' ? 'Assistech (locação)' : a.vinculo === 'cliente' ? 'Do cliente' : 'A confirmar',
        'Valor mensal': a.vinculo === 'locacao' && Number(a.valor_locacao) ? Number(a.valor_locacao).toFixed(2) : '' })));
    } else if (aba === 'chamados') {
      corpo.innerHTML = `<div class="card">${chs.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>#</th><th>Aberto</th><th>Tipo</th><th>Impressora</th><th>Descrição</th><th>Status</th><th></th></tr></thead><tbody>
        ${chs.map(ch => { const e = eqs.find(x => x.id === ch.equipamento_id); return `<tr><td>${ch.id}</td><td>${fmtDataHora(ch.created_at)}<div class="sub">${esc(ch.solicitante || '')}</div></td><td>${esc(ch.tipo)}</td>
          <td>${e ? esc(nomeEquip(e)) : '—'}</td><td class="ap-desc">${esc(ch.descricao)}${ch.resposta ? `<div class="ap-resposta"><b>Assistech:</b> ${esc(ch.resposta)}</div>` : ''}</td>
          <td><span class="ap-ch st-${STATUS_CHAMADO.indexOf(ch.status)}">${esc(ch.status)}</span></td><td><button class="btn btn-sm" data-atender="${ch.id}">Atender</button></td></tr>`; }).join('')}
        </tbody></table></div>` : '<div class="vazio">Nenhum chamado deste cliente.</div>'}</div>`;
      $$('[data-atender]').forEach(b => b.onclick = () => this.modalAtender(chs.find(x => x.id === +b.dataset.atender)));
    } else if (aba === 'agente') {
      const [eventos, ativosAg, tokens] = await Promise.all([
        sb.from('agente_eventos').select('*').eq('cliente_id', id).order('em', { ascending: false }).limit(40).then(chk),
        sb.from('ativos').select('id,maquina_id,hostname,marca,modelo,ultimo_contato,agente_versao,usuario_logado,setor,aviso_toner_tela').eq('cliente_id', id).eq('origem', 'agente').neq('tipo', 'monitor').order('hostname').then(chk),
        // token de cada computador (o hash do token nunca é lido pelo navegador)
        sb.from('agente_tokens').select('id,maquina_id,maquina,criado_em,visto_em,versao,bloqueado_em,redes,usar_principal,faixas,faixas_filial,config_em').eq('cliente_id', id).then(chk),
      ]);
      // computadores: os que enviam inventário + os que já receberam token e ainda não enviaram
      const pcs = ativosAg.map(a => ({ ...a, tk: tokens.find(t => t.maquina_id === a.maquina_id) || null }));
      tokens.filter(t => !ativosAg.some(a => a.maquina_id === t.maquina_id)).forEach(t => pcs.push({ id: null, hostname: t.maquina, ultimo_contato: t.visto_em, agente_versao: t.versao, tk: t }));
      const ACAO = { instalado: ['ok', 'Instalado'], removido: ['', 'Desinstalado'], recusado: ['vencido', 'Chave errada'], chave_nova: ['', 'Chave trocada'], bloqueado: ['vencido', 'Bloqueado'], desbloqueado: ['ok', 'Desbloqueado'] };
      const situacaoPc = p => !p.tk ? '<span class="selo" title="Instalado com uma versão antiga do agente (token do cliente). Instale o agente novo para poder bloquear.">Versão antiga</span>'
        : p.tk.bloqueado_em ? `<span class="selo vencido" title="Bloqueado em ${fmtDataHora(p.tk.bloqueado_em)}">Bloqueado</span>` : '<span class="selo ok">Liberado</span>';
      // Onde cada agente procura impressoras: faixa principal (rede do próprio computador) + faixas extras
      const comToken = tokens.filter(t => !t.bloqueado_em).sort((a, b) => (b.redes?.length || 0) - (a.redes?.length || 0) || new Date(b.visto_em || 0) - new Date(a.visto_em || 0));
      const faixasTxt = t => {
        const p = t.usar_principal !== false ? (t.redes?.length ? t.redes.map(r => `<span class="ag-faixa principal" title="Rede deste computador">${esc(r)}</span>`).join('') : '<span class="muted small">rede do computador (aparece após a próxima coleta com o agente 1.6)</span>') : '<span class="muted small">faixa principal desligada</span>';
        return p + (t.faixas || []).map(f => { const fil = filMap[t.faixas_filial?.[f]]; return `<span class="ag-faixa"${fil ? ` title="Filial ${esc(fil.nome)}"` : ''}>${esc(f)}${fil ? ` · ${esc(fil.nome)}` : ''}</span>`; }).join('');
      };
      const eqMonit = eqs.filter(e => e.ativo);
      // Encontradas pelo agente e ainda não conferidas: de quem é, se monitora e de qual filial
      const pendentes = eqs.filter(e => e.confirmar);
      const selFil = e => filiais.length ? `<select class="ag-cf-fil"><option value="">Matriz (principal)</option>${filiais.map(f => `<option value="${f.id}" ${e.filial_id === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select>` : '';
      const cardConfirmar = pendentes.length && pode('equipamentos.editar') ? `<div class="card card-pad ag-confirmar"><h3>Impressoras novas para confirmar <span class="muted small">(${pendentes.length})</span></h3>
          <p class="small muted" style="margin-top:-6px">O agente encontrou estas impressoras na rede. Diga de quem é cada uma${filiais.length ? ' e de qual filial' : ''}. Se não fizer parte do contrato, clique em <b>Não monitorar</b>.${filiais.length ? ' A filial já vem marcada quando a faixa de IP está ligada a ela.' : ''}</p>
          <div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Impressora</th><th>IP / série</th><th>Nº do ativo</th><th>De quem é</th>${filiais.length ? '<th>Filial</th>' : ''}<th></th></tr></thead><tbody>
          ${pendentes.map(e => `<tr data-cf="${e.id}"><td><b>${esc(nomeEquip(e))}</b><div class="sub">${esc(e.modelo || '')}</div></td>
            <td class="small pq-mono">${esc(e.ip || '—')}<div class="sub">${esc(e.serie || '')}</div></td>
            <td><input class="ag-cf-ativo" placeholder="Nº da etiqueta" value="${esc(e.numero_ativo || '')}"></td>
            <td><select class="ag-cf-prop"><option value="">Escolha…</option>${Object.entries(DONO_IMP).map(([v, t]) => `<option value="${v}" ${e.propriedade === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
            ${filiais.length ? `<td>${selFil(e)}</td>` : ''}
            <td class="ag-cf-acoes"><button class="btn btn-sm btn-primario" data-cf-ok>Confirmar</button><button class="btn btn-sm" data-cf-nao>Não monitorar</button></td></tr>`).join('')}
          </tbody></table></div></div>` : '';
      corpo.innerHTML = `${cardConfirmar}<div class="grid-2 ag-config">
        <div class="card card-pad"><h3>Onde procurar impressoras</h3>
          <p class="small muted" style="margin-top:-6px">Cada agente procura na <b>faixa principal</b> (a rede do computador onde está instalado) e nas <b>faixas extras</b> que você adicionar, por exemplo as lojas ligadas a um servidor central. Vale a partir da próxima coleta (até 15 min).</p>
          ${comToken.length ? `<div class="ag-faixas-lista">${comToken.map(t => `<div class="ag-faixas-item"><div><b>${esc(t.maquina || '—')}</b>
              <div class="small muted">${t.visto_em ? 'último envio ' + relativo(t.visto_em) : 'ainda não enviou'}${t.versao ? ' · versão ' + esc(t.versao) : ''}</div>
              <div class="ag-faixas">${faixasTxt(t)}</div></div>
              ${pode('agente.gerenciar') ? `<button class="btn btn-sm" data-faixas="${t.id}">Configurar faixas</button>` : ''}</div>`).join('')}</div>`
            : '<div class="vazio">Instale o agente (ao lado) para configurar as faixas de IP.</div>'}
          ${pode('agente.gerenciar') ? '' : '<p class="small muted">Seu perfil não altera as faixas de IP.</p>'}
        </div>
        <div class="card card-pad"><h3>Impressoras monitoradas <span class="muted small">(${eqMonit.length})</span></h3>
          <p class="small muted" style="margin-top:-6px">Impressora da rede que não é do contrato? Clique em <b>Não monitorar</b>: ela some das listas, dos painéis e dos alertas e o agente para de gravar os dados dela.</p>
          ${eqMonit.length ? `<div class="tabela-wrap ag-monit"><table class="tabela-compacta"><tbody>${eqMonit.map(e => `<tr><td><b>${esc(nomeEquip(e))}</b><div class="sub">${esc([e.modelo, e.setor, filiais.length ? nomeFil(e) : null].filter(Boolean).join(' · '))}</div></td>
            <td class="small pq-mono">${esc(e.ip || '—')}<div class="sub">${esc(e.serie || '')}</div></td>
            <td>${pode('equipamentos.editar') ? `<button class="btn btn-sm" data-monitorar="${e.id}" data-valor="0">Não monitorar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Nenhuma impressora monitorada.</div>'}
          <h4 class="ap-sub">Impressoras ignoradas <span class="muted small">(${ignoradas.length})</span></h4>
          ${ignoradas.length ? `<table class="tabela-compacta"><tbody>${ignoradas.map(e => `<tr class="inativo"><td><b>${esc(nomeEquip(e))}</b><div class="sub">${esc(e.modelo || '')}</div></td>
            <td class="small pq-mono">${esc(e.ip || '—')}<div class="sub">${esc(e.serie || '')}</div></td>
            <td>${pode('equipamentos.editar') ? `<button class="btn btn-sm btn-primario" data-monitorar="${e.id}" data-valor="1">Voltar a monitorar</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="muted small">Nenhuma impressora ignorada.</div>'}
        </div></div>
      <div class="grid-2">
        <div class="card card-pad"><h3>Instalar o agente</h3>
          <div class="ap-seg ag-so">${[['win', 'Windows', 'instalador .exe'], ['mac', 'Mac', 'comando no Terminal'], ['lnx', 'Linux', 'comando no Terminal']].map(([k, t, d]) => `<button type="button" data-so="${k}" class="${k === 'win' ? 'ativo' : ''}"><b>${t}</b><small>${d}</small></button>`).join('')}</div>
          <div data-so-painel="win">
          <ol class="ap-passos">
            <li>Baixe o <b>instalador (.exe)</b>. É o mesmo para todos os clientes.</li>
            <li>Rode em cada computador e notebook do cliente (Windows 8, 10, 11 ou Server) e clique em <b>Sim</b> no pedido de administrador.</li>
            <li>O assistente mostra o <b>termo de uso e privacidade (LGPD)</b>: a pessoa lê e aceita. O aceite fica registrado aqui embaixo, em "Instalações e desinstalações".</li>
            <li>Digite a <b>chave de instalação</b> deste cliente. Sem a chave certa ele não instala e não desinstala.</li>
            <li>Marque se aquele computador também deve <b>procurar as impressoras</b> da rede: basta <b>um</b> por cliente, que fique sempre ligado. Clique em <b>Instalar</b>.</li>
          </ol></div>
          <div data-so-painel="mac" hidden>
          <ol class="ap-passos">
            <li>No Mac, abra o <b>Terminal</b> (Aplicativos → Utilitários) com um usuário <b>administrador</b> (macOS 11 ou mais novo).</li>
            <li>Clique em <b>Copiar comando</b> aqui embaixo, cole no Terminal e tecle Enter. Ele pede a <b>senha do Mac</b>.</li>
            <li>O Terminal mostra o <b>termo de uso e privacidade (LGPD)</b>: a pessoa lê e digita <b>SIM</b>. O aceite fica registrado aqui embaixo.</li>
            <li>Ele confere a chave, instala e já faz a primeira coleta (computador e impressoras da rede). Depois roda sozinho a cada 15 minutos.</li>
          </ol></div>
          <div data-so-painel="lnx" hidden>
          <ol class="ap-passos">
            <li>Abra o <b>Terminal</b> com um usuário que possa usar <b>sudo</b> (Ubuntu, Debian, Mint, Fedora, Red Hat, openSUSE e outros).</li>
            <li>Clique em <b>Copiar comando</b> aqui embaixo, cole no Terminal e tecle Enter. Ele pede a senha do usuário.</li>
            <li>O Terminal mostra o <b>termo de uso e privacidade (LGPD)</b>: a pessoa lê e digita <b>SIM</b>. O aceite fica registrado aqui embaixo.</li>
            <li>Ele confere a chave, instala o pacote <b>SNMP</b> se faltar (para ler as impressoras) e já faz a primeira coleta. Depois roda a cada 15 minutos.</li>
          </ol></div>
          ${pode('agente.gerenciar') ? `<div class="ag-chave"><small>Chave de instalação de ${esc(c.nome)}</small>
            <div class="ag-chave-linha"><code id="ag-chave-txt" class="oculta">AP-••••-••••-••••</code>
              <button class="btn btn-sm" id="ag-ver">Mostrar</button><button class="btn btn-sm" id="ag-copiar">Copiar</button><button class="btn btn-sm" id="ag-nova">Gerar nova chave</button></div>
            <span class="small muted">Só administradores veem. Ela é pedida para instalar e para desinstalar.</span></div>`
          : '<div class="msg aviso" style="margin:12px 0">A chave de instalação fica com os administradores do AssisPrint. Peça a um deles.</div>'}
          <div data-so-painel="win">
          <div class="ap-acoes" style="margin-top:12px"><button class="btn btn-primario" id="ag-baixar">⇩ Baixar instalador (.exe)</button></div>
          <p class="small muted" style="margin:12px 0 0">Se o Windows mostrar <b>"O Windows protegeu o computador"</b>: <b>Mais informações → Executar assim mesmo</b>. No Chrome, se avisar sobre o arquivo, escolha <b>Manter</b>.</p>
          <details class="ag-mais"><summary>Instalação em vários computadores (sem perguntas)</summary>
            <p class="small">No Prompt de Comando como administrador, ou por GPO/ferramenta de acesso remoto:</p>
            <code class="ag-cmd">AssisPrint-Agente.exe /silencioso /aceitar /chave AP-XXXX-XXXX-XXXX /impressoras nao</code>
            <p class="small">O que coletar: <code>/computador sim|nao</code> (informações deste computador) e <code>/impressoras sim|nao</code> (impressoras da rede). Ao menos um deve ficar em <code>sim</code>.</p>
            <p class="small"><code>/aceitar</code> aceita o termo de uso e privacidade em nome da empresa (o texto pode ser salvo com <code>AssisPrint-Agente.exe /termo</code>).</p>
            <p class="small">Impressoras em outra rede/VLAN: <code>/faixas 10.0.5.1-254</code>. Para desinstalar: <b>Aplicativos instalados</b> do Windows, ou o instalador com <code>/remover</code> (pede a chave).</p></details></div>
          <div data-so-painel="mac lnx" hidden>
          <code class="ag-cmd" id="ag-cmd" style="margin-top:12px">${esc(cmdSh('AP-XXXX-XXXX-XXXX'))}</code>
          <div class="ap-acoes" style="margin-top:10px"><button class="btn btn-primario" id="ag-copiar-cmd">Copiar comando${pode('agente.gerenciar') ? ' com a chave' : ''}</button><button class="btn" id="ag-baixar-sh">⇩ Baixar script (.sh)</button></div>
          <p class="small muted" style="margin:10px 0 0">${pode('agente.gerenciar') ? 'O comando copiado já leva a chave deste cliente. ' : 'Troque AP-XXXX-XXXX-XXXX pela chave de instalação do cliente. '}O mesmo script serve para Mac e Linux.</p>
          <details class="ag-mais"><summary>Vários computadores, desinstalar e registro</summary>
            <p class="small">Sem perguntas (aceita o termo em nome da empresa, para acesso remoto ou ferramenta de gestão): acrescente <code>--aceito</code>. Impressoras da rede: <code>--impressoras sim|nao</code>. Só as impressoras, sem este computador: <code>--sem-inventario</code>.</p>
            <p class="small">Ver se está funcionando: <code>sudo bash /opt/assisprint/assisprint-agente.sh status</code>. Atualizar para a versão do site: <code>… atualizar</code>. Desinstalar: <code>sudo bash /opt/assisprint/assisprint-agente.sh remover</code> (pede a chave).</p>
            <p class="small">Registro do agente: <code>/opt/assisprint/agente.log</code>. No Mac roda pelo launchd; no Linux pelo systemd (ou cron).</p></details></div>
        </div>
        <div class="card card-pad"><h3>Situação</h3>
          <dl class="ap-dados">
            <dt>Impressoras: último envio</dt><dd>${c.agente_visto_em ? fmtDataHora(c.agente_visto_em) + ' (' + relativo(c.agente_visto_em) + ')' : 'Ainda não enviou'}</dd>
            <dt>Computador das impressoras</dt><dd>${esc(c.agente_maquina || '—')}</dd>
            <dt>Impressoras encontradas</dt><dd>${eqs.length}</dd>
            <dt>Computadores com o agente</dt><dd>${pcs.length} · ${pcs.filter(p => p.ultimo_contato && Date.now() - new Date(p.ultimo_contato) < 35 * 6e4).length} ligados agora</dd>
          </dl>
          ${pcs.length ? `<h4 class="ap-sub">Computadores</h4><div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Computador</th><th>Setor</th><th>Último envio</th><th>Versão</th><th>Situação</th><th title="Janela de toner baixo no Windows às 10h e 16h">Toner</th>${pode('agente.gerenciar') ? '<th></th>' : ''}</tr></thead><tbody>
            ${pcs.map(p => `<tr${p.id ? ` class="clicavel" data-ir="#/ativo?id=${p.id}"` : ''}><td><strong>${esc(p.hostname || '—')}</strong><div class="sub">${esc([p.marca, p.modelo].filter(Boolean).join(' '))}</div></td><td>${esc(p.setor || '—')}</td>
              <td class="${p.ultimo_contato && Date.now() - new Date(p.ultimo_contato) > 3 * 864e5 ? 'texto-perigo' : ''}">${p.ultimo_contato ? relativo(p.ultimo_contato) : '—'}</td><td class="small">${esc(p.agente_versao || '—')}</td>
              <td>${situacaoPc(p)}</td><td>${chaveTonerTela(p, podeAlgum('toner.alertas', 'agente.gerenciar'))}</td>${pode('agente.gerenciar') ? `<td>${p.tk ? `<button class="btn btn-sm" data-bloq="${p.tk.id}" data-bloquear="${p.tk.bloqueado_em ? 0 : 1}">${p.tk.bloqueado_em ? 'Desbloquear' : 'Bloquear'}</button>` : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>
            <p class="small muted" style="margin:6px 0 0">Cada computador tem um acesso só dele. <b>Bloquear</b> corta na hora: ele para de enviar, não recebe atualizações e não reinstala até ser desbloqueado.</p>` : ''}
          <h4 class="ap-sub">Instalações e desinstalações</h4>
          ${eventos.length ? `<div class="ag-eventos">${eventos.map(ev => { const [cls, t] = ACAO[ev.acao] || ['', ev.acao];
            return `<div class="ag-ev"><span class="selo ${cls}">${t}</span><div><b>${esc(ev.maquina || ev.detalhe || '—')}</b>${ev.maquina && ev.detalhe ? `<div class="small muted">${esc(ev.detalhe)}</div>` : ''}<div class="small muted">${fmtDataHora(ev.em)}${ev.ip ? ' · IP ' + esc(ev.ip) : ''}</div></div></div>`; }).join('')}</div>` : '<div class="muted small">Nada registrado ainda.</div>'}
          <h4 class="ap-sub">Se uma impressora não aparece</h4>
          <ul class="small ap-lista">
            <li>Ative o <b>SNMP</b> na impressora (versão 1/2c, comunidade <b>public</b>).</li>
            <li>O computador que procura as impressoras precisa alcançar o IP delas (porta UDP 161).</li>
            <li>Registro do agente: <code>C:\\ProgramData\\AssisPrint\\agente.log</code> · Mac e Linux: <code>/opt/assisprint/agente.log</code></li>
          </ul></div></div>`;
      $('#ag-baixar').onclick = () => baixarInstaladorExe().catch(erro);
      // Windows, Mac ou Linux: mostra os passos e o jeito de instalar de cada sistema
      $$('.ag-so [data-so]', corpo).forEach(b => b.onclick = () => {
        $$('.ag-so [data-so]', corpo).forEach(x => x.classList.toggle('ativo', x === b));
        $$('[data-so-painel]', corpo).forEach(p => { p.hidden = !p.dataset.soPainel.split(' ').includes(b.dataset.so); });
      });
      $('#ag-copiar-cmd').onclick = async () => {
        try {
          const k = pode('agente.gerenciar') ? chk(await sb.rpc('chave_agente', { c: id })) : 'AP-XXXX-XXXX-XXXX';
          await navigator.clipboard.writeText(cmdSh(k));
          toast(pode('agente.gerenciar') ? 'Comando copiado com a chave. Cole no Terminal do computador.' : 'Comando copiado. Troque AP-XXXX-XXXX-XXXX pela chave do cliente.');
        } catch (e) { erro(e); }
      };
      $('#ag-baixar-sh').onclick = async () => {
        try {
          const r = await fetch('agente/assisprint-agente.sh?v=' + Date.now());
          if (!r.ok) throw new Error('Não encontrei o script no site');
          salvarArquivo(new Blob([await r.arrayBuffer()], { type: 'text/x-shellscript' }), 'assisprint-agente.sh');
          toast('Script baixado. No computador: sudo bash assisprint-agente.sh instalar --chave AP-…');
        } catch (e) { erro(e); }
      };
      $$('[data-monitorar]', corpo).forEach(b => b.onclick = async ev => {
        ev.stopPropagation();
        const sim = b.dataset.valor === '1', e = todosEqs.find(x => x.id === +b.dataset.monitorar);
        if (!sim && !await confirmar(`Não monitorar ${nomeEquip(e)}${e.ip ? ' (' + e.ip + ')' : ''}? Ela sai das listas, dos painéis, dos alertas e do faturamento, e o agente para de gravar os dados dela. Dá para voltar a monitorar aqui mesmo.`, { titulo: 'Não monitorar impressora', botao: 'Não monitorar' })) return;
        try {
          chk(await sb.from('equipamentos').update({ monitorar: sim, ativo: sim, confirmar: false }).eq('id', e.id));
          if (!sim) chk(await sb.from('alertas').update({ resolvido_em: new Date().toISOString() }).eq('equipamento_id', e.id).is('resolvido_em', null));
          toast(sim ? 'Impressora volta a ser monitorada' : 'Impressora ignorada'); App.navegar(true);
        } catch (er) { erro(er); }
      });
      $$('[data-cf]', corpo).forEach(tr => {
        const e = todosEqs.find(x => x.id === +tr.dataset.cf), prop = () => $('.ag-cf-prop', tr).value || null, fil = () => +($('.ag-cf-fil', tr)?.value || 0) || null, ativo = () => $('.ag-cf-ativo', tr).value.trim() || null;
        $('[data-cf-ok]', tr).onclick = async () => {
          if (!prop()) { $('.ag-cf-prop', tr).focus(); return toast('Escolha de quem é a impressora (Assistech ou cliente).', 'erro'); }
          try { chk(await sb.from('equipamentos').update({ propriedade: prop(), filial_id: fil(), numero_ativo: ativo(), confirmar: false }).eq('id', e.id)); toast(`${nomeEquip(e)} confirmada`); App.navegar(true); } catch (er) { erro(er); }
        };
        $('[data-cf-nao]', tr).onclick = async () => {
          if (!await confirmar(`Não monitorar ${nomeEquip(e)}${e.ip ? ' (' + e.ip + ')' : ''}? Ela sai das listas e do faturamento e o agente para de gravar os dados dela. Dá para voltar a monitorar em "Impressoras ignoradas".`, { titulo: 'Não monitorar impressora', botao: 'Não monitorar' })) return;
          try {
            chk(await sb.from('equipamentos').update({ monitorar: false, ativo: false, confirmar: false, propriedade: prop(), filial_id: fil() }).eq('id', e.id));
            chk(await sb.from('alertas').update({ resolvido_em: new Date().toISOString() }).eq('equipamento_id', e.id).is('resolvido_em', null));
            toast('Impressora ignorada'); App.navegar(true);
          } catch (er) { erro(er); }
        };
      });
      $$('[data-faixas]', corpo).forEach(b => b.onclick = () => this.modalFaixas(tokens.find(t => t.id === +b.dataset.faixas), filiais));
      ligarTonerTela(corpo);
      $$('[data-bloq]', corpo).forEach(b => b.onclick = async ev => {
        ev.stopPropagation();
        const bloquear = b.dataset.bloquear === '1', nome = b.closest('tr').querySelector('strong').textContent;
        if (!await confirmar(bloquear
          ? `Bloquear o agente do computador ${nome}? Ele para de enviar dados, não recebe atualizações e não consegue reinstalar até você desbloquear.`
          : `Desbloquear o agente do computador ${nome}? Ele volta a enviar na próxima coleta.`, { titulo: bloquear ? 'Bloquear computador' : 'Desbloquear computador', botao: bloquear ? 'Bloquear' : 'Desbloquear' })) return;
        try { chk(await sb.rpc('bloquear_agente', { t: +b.dataset.bloq, bloquear })); toast(bloquear ? 'Computador bloqueado' : 'Computador desbloqueado'); App.navegar(); } catch (e) { erro(e); }
      });
      if (pode('agente.gerenciar')) {
        let chave = null;
        const pegar = async () => chave ||= chk(await sb.rpc('chave_agente', { c: id }));
        $('#ag-ver').onclick = async () => { try { const el = $('#ag-chave-txt'); const ocultar = !el.classList.contains('oculta');
          el.classList.toggle('oculta', ocultar); el.textContent = ocultar ? 'AP-••••-••••-••••' : await pegar(); $('#ag-ver').textContent = ocultar ? 'Mostrar' : 'Ocultar'; } catch (e) { erro(e); } };
        $('#ag-copiar').onclick = async () => { try { await navigator.clipboard.writeText(await pegar()); toast('Chave copiada'); } catch (e) { erro(e); } };
        $('#ag-nova').onclick = async () => {
          if (!await confirmar('Gerar uma nova chave de instalação? A chave atual deixa de servir para instalar e para desinstalar. Os agentes já instalados continuam enviando normalmente.', { titulo: 'Gerar nova chave', botao: 'Gerar nova chave' })) return;
          try { chave = chk(await sb.rpc('nova_chave_agente', { c: id })); const el = $('#ag-chave-txt'); el.classList.remove('oculta'); el.textContent = chave; $('#ag-ver').textContent = 'Ocultar'; toast('Nova chave gerada'); } catch (e) { erro(e); }
        };
      }
      $$('#cd-aba [data-ir]').forEach(tr => tr.onclick = () => { location.hash = tr.dataset.ir; });
    } else if (aba === 'portal') {
      corpo.innerHTML = `<div class="card card-pad"><h3>Acesso do cliente ao AssisPrint ${pode('acessos.editar') ? '<button class="btn btn-sm btn-primario" id="pt-novo">+ Criar acesso</button>' : ''}</h3>
        <p class="muted small" style="margin-top:-6px">Quem entra com estes logins vê só as impressoras de ${esc(c.nome)}: status, toner, páginas impressas e chamados. Endereço: <a class="link" href="${esc(location.origin + location.pathname)}" target="_blank">${esc(location.origin + location.pathname)}</a></p>
        ${acessos.length ? `<table class="tabela-compacta"><thead><tr><th>Nome</th><th>E-mail</th><th>Situação</th><th></th></tr></thead><tbody>
          ${acessos.map(u => `<tr><td><strong>${esc(u.nome)}</strong><div class="sub">${esc(nomePapel(u.papel))}</div></td><td>${esc(u.email)}</td><td>${u.ativo ? '<span class="selo ok">Liberado</span>' : '<span class="selo vencido">Bloqueado</span>'}</td>
            <td>${pode('acessos.editar') ? `<button class="btn btn-sm" data-ed-acesso="${u.user_id}">✎ Editar</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="vazio">Nenhum acesso criado para este cliente.</div>'}
        ${pode('acessos.editar') ? '' : '<p class="small muted">Seu perfil não cria nem altera acessos.</p>'}</div>`;
      if (pode('acessos.editar')) {
        $('#pt-novo').onclick = () => this.modalAcesso({ papel: 'cliente', cliente_id: id }, [c]);
        $$('[data-ed-acesso]').forEach(b => b.onclick = () => this.modalAcesso(acessos.find(u => u.user_id === b.dataset.edAcesso), [c]));
      }
    }
    $$('[data-ir]', corpo).forEach(el => el.onclick = () => { location.hash = el.dataset.ir; });
    if ($('#cd-editar')) $('#cd-editar').onclick = () => this.modalCliente(c);
    if ($('#cd-equip')) $('#cd-equip').onclick = () => this.modalEquipamento({ cliente_id: id });
  },

  modalFaixas(t, filiais = []) {
    const selFil = v => filiais.length ? `<select class="ag-faixa-fil" title="De qual filial é esta faixa"><option value="">Matriz (principal)</option>${filiais.map(f => `<option value="${f.id}" ${+v === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}</select>` : '';
    const linhaFaixa = (v = '') => `<div class="ag-faixa-ed${filiais.length ? ' com-filial' : ''}"><input class="ag-faixa-in" inputmode="decimal" value="${esc(v)}" placeholder="Ex.: 192.168.10.1-254">${selFil(t.faixas_filial?.[v])}<button type="button" class="btn btn-sm" data-tirar title="Remover">✕</button></div>`;
    abrirModal(`Faixas de IP · ${t.maquina || 'computador'}`, `
      <label class="opcao-radio full"><input type="checkbox" id="fx-principal" ${t.usar_principal !== false ? 'checked' : ''}>
        <span>Procurar na <b>faixa principal</b>: ${t.redes?.length ? t.redes.map(r => `<span class="ag-faixa principal">${esc(r)}</span>`).join(' ') : '<span class="muted">rede deste computador (detectada na próxima coleta)</span>'}</span></label>
      <h4 class="ap-sub">Faixas extras</h4>
      <p class="small muted" style="margin-top:-6px">Para impressoras em outras redes que este computador alcança: lojas ligadas ao servidor, VLANs, outro andar. Formatos: <code>192.168.10.1-254</code>, <code>192.168.10.0/24</code> ou um IP só (<code>10.0.5.20</code>).${filiais.length ? ' Escolha ao lado de qual <b>filial</b> é cada faixa: as impressoras novas encontradas nela já entram nessa filial.' : ''}</p>
      <div id="fx-lista">${(t.faixas || []).map(f => linhaFaixa(f)).join('')}</div>
      <button type="button" class="btn btn-sm" id="fx-add">+ Adicionar faixa de IP</button>
      <p class="small muted">O computador precisa alcançar essas redes (rota/VPN) e as impressoras precisam responder ao SNMP (porta UDP 161).</p>`, {
      onSalvar: async () => {
        const extras = [...new Set($$('.ag-faixa-in').map(i => i.value.trim().replace(/\s+/g, '')).filter(Boolean))];
        const mapa = {}; $$('.ag-faixa-ed').forEach(l => { const f = $('.ag-faixa-in', l).value.trim().replace(/\s+/g, ''), fil = +($('.ag-faixa-fil', l)?.value || 0); if (f && fil) mapa[f] = fil; });
        const ruim = extras.find(f => !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.(\d{1,3}(-\d{1,3})?|0\/24)$/.test(f) || f.split(/[.\-/]/).slice(0, 4).some(n => +n > 255));
        if (ruim) throw new Error(`Faixa de IP inválida: ${ruim}. Use 192.168.10.1-254, 192.168.10.0/24 ou um IP.`);
        if (!$('#fx-principal').checked && !extras.length) throw new Error('Deixe a faixa principal ligada ou adicione ao menos uma faixa extra.');
        chk(await sb.rpc('configurar_agente', { t: t.id, principal: $('#fx-principal').checked, extras, filiais: mapa }));
        toast('Faixas salvas. Valem na próxima coleta do agente.'); App.navegar(true);
      },
    });
    const ligar = () => $$('[data-tirar]').forEach(b => b.onclick = () => b.closest('.ag-faixa-ed').remove());
    $('#fx-add').onclick = () => { $('#fx-lista').insertAdjacentHTML('beforeend', linhaFaixa()); ligar(); $$('.ag-faixa-in').pop().focus(); };
    if (!(t.faixas || []).length) $('#fx-add').click();
    ligar();
  },

  // confirmando = impressora nova do agente: os campos da confirmação vão para um bloco no topo e "De quem é" é obrigatório
  async modalEquipamento(e, clientes = null, confirmando = false) {
    const pedeCliente = !e.id && !e.cliente_id && clientes && clientes.length;
    let fils = []; try { fils = await buscarFiliais(pedeCliente ? clientes.map(c => c.id) : [e.cliente_id]); } catch { }
    abrirModal(confirmando ? `Confirmar impressora · ${esc(nomeEquip(e))}` : e.id ? 'Editar impressora' : 'Nova impressora', `<div class="grid-form">
        ${pedeCliente ? `<label class="campo full">Cliente<select id="me-cli">${opcoes(clientes.map(c => ({ v: c.id, t: c.nome })))}</select></label>` : ''}
        <label class="campo">Nº do ativo (patrimônio)<input id="me-numativo" value="${esc(e.numero_ativo || '')}" placeholder="Ex.: 000123"></label>
        <label class="campo">De quem é<select id="me-prop">${opcoes([{ v: '', t: 'Não informado' }, ...Object.entries(DONO_IMP).map(([v, t]) => ({ v, t }))], e.propriedade || '')}</select></label>
        ${campoFilial('me-fil')}
        <label class="campo">Nome / apelido<input id="me-apelido" value="${esc(e.apelido || '')}" placeholder="Ex.: Impressora do Financeiro"></label>
        <label class="campo">Setor / local<input id="me-setor" value="${esc(e.setor || '')}"></label>
        <label class="campo">Fabricante<input id="me-fab" value="${esc(e.fabricante || '')}"></label>
        <label class="campo">Modelo<input id="me-modelo" value="${esc(e.modelo || '')}"></label>
        <label class="campo">Número de série<input id="me-serie" value="${esc(e.serie || '')}"></label>
        <label class="campo">IP<input id="me-ip" data-fmt="ip" inputmode="decimal" placeholder="192.168.0.46" value="${esc(e.ip || '')}"></label>
        <label class="campo">Instalada em<input id="me-inst" type="date" value="${esc(e.instalada_em || '')}"></label>
        <label class="campo">Tipo<select id="me-cor">${opcoes([{ v: '0', t: 'Monocromática (P&B)' }, { v: '1', t: 'Colorida' }], e.colorida ? '1' : '0')}</select></label>
        <label class="campo">Tamanho de papel<select id="me-a3">${opcoes([{ v: '0', t: 'Até A4 (ofício)' }, { v: '1', t: 'Imprime A3' }], e.a3 ? '1' : '0')}</select>${e.a3_auto ? '<span class="sub">A3 detectado pelo agente</span>' : ''}</label>
        <h4 class="full ap-sub me-val">Valores desta impressora</h4>
        <label class="campo me-val">Valor mensal da impressora (R$)<input id="me-valor" data-fmt="moeda" inputmode="numeric" placeholder="ex.: 150,00" value="${valorInput(e.valor_mensal)}"></label>
        <span class="me-val"></span>
        <label class="campo me-val">Preço por página P&B (R$)<input id="me-ppb" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="vazio = usa a franquia do contrato" value="${valorInput(e.valor_pagina_pb, true)}"></label>
        <label class="campo me-val">Preço por página colorida (R$)<input id="me-pcor" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="vazio = usa a franquia do contrato" value="${valorInput(e.valor_pagina_cor, true)}"></label>
        <label class="campo me-a3c me-val">Preço por página A3 P&B (R$)<input id="me-pa3pb" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="vazio = usa o preço A3 do contrato" value="${valorInput(e.valor_pagina_a3_pb, true)}"></label>
        <label class="campo me-a3c me-val">Preço por página A3 colorida (R$)<input id="me-pa3cor" data-fmt="moeda" data-casas="3" inputmode="numeric" placeholder="vazio = usa o preço A3 do contrato" value="${valorInput(e.valor_pagina_a3_cor, true)}"></label>
        <p class="full small muted me-a3c me-val" style="margin:-4px 0 0">Páginas A3 têm preço próprio: saem do P&B/cor normal e são cobradas por esse preço. Sem preço A3 (aqui e no contrato), contam como páginas normais.</p>
        <p class="full small muted me-val" style="margin:-4px 0 0">O valor mensal é somado ao contrato do cliente. Com preço por página, todas as páginas desta impressora são cobradas por esse preço (ex.: 0,015) e não entram na franquia. Vazio = as páginas entram na franquia/excedente do contrato.</p>
        <h4 class="full ap-sub">Monitoramento e avisos</h4>
        <label class="opcao-radio full"><input type="checkbox" id="me-monitorar" ${e.monitorar !== false ? 'checked' : ''}> Monitorar esta impressora pelo agente <span class="muted small">(desmarcada: some das listas e fica em “Impressoras ignoradas”, na aba Agente coletor do cliente)</span></label>
        <label class="opcao-radio"><input type="checkbox" id="me-al-toner" ${e.alerta_toner !== false ? 'checked' : ''}> <span>Avisar <b>toner baixo</b> no sino de notificações</span></label>
        <label class="campo">Avisar quando o toner chegar a (%)<input id="me-lim-toner" type="number" min="1" max="50" value="${e.limite_toner ?? 10}"></label>
        <label class="opcao-radio"><input type="checkbox" id="me-al-cil" ${e.alerta_cilindro !== false ? 'checked' : ''}> <span>Avisar <b>cilindro</b> (unidade de imagem) no fim</span></label>
        <label class="campo">Avisar quando o cilindro chegar a (%)<input id="me-lim-cil" type="number" min="1" max="50" value="${e.limite_cilindro ?? 10}"></label>
        <p class="full small muted" style="margin:-4px 0 0">O aviso aparece no sino dos administradores e dos acessos do cliente que pediram avisos de toner, e some sozinho quando o suprimento é trocado.</p>
        <label class="campo full">Observações<textarea id="me-obs" rows="2">${esc(e.observacoes || '')}</textarea></label>
        ${e.id ? `<label class="opcao-radio full"><input type="checkbox" id="me-ativo" ${e.ativo ? 'checked' : ''}> Ativa no contrato (desmarque quando a impressora for retirada do cliente)</label>` : ''}
      </div>
      <p class="small muted" style="margin:10px 0 0">O agente coletor preenche modelo, série, IP e contadores sozinho. O nome e o setor que você digitar aqui são mantidos.</p>`, {
      salvar: confirmando ? 'Confirmar' : undefined,
      extraRodape: e.id && !confirmando && pode('equipamentos.excluir') ? '<button class="btn btn-perigo" id="me-excluir" style="margin-right:auto">Excluir</button>' : '',
      onSalvar: async () => { validarFormatos($('#modal'));
        const campos = { apelido: $('#me-apelido').value.trim() || null, setor: $('#me-setor').value.trim() || null, fabricante: $('#me-fab').value.trim() || null,
          modelo: $('#me-modelo').value.trim() || null, serie: $('#me-serie').value.trim() || null, ip: $('#me-ip').value.trim() || null,
          instalada_em: $('#me-inst').value || null, colorida: $('#me-cor').value === '1', observacoes: $('#me-obs').value.trim() || null,
          valor_mensal: lerValor('#me-valor', 'Valor mensal da impressora') ?? 0,
          valor_pagina_pb: lerValor('#me-ppb', 'Preço por página P&B'), valor_pagina_cor: lerValor('#me-pcor', 'Preço por página colorida'),
          a3: $('#me-a3').value === '1', valor_pagina_a3_pb: lerValor('#me-pa3pb', 'Preço por página A3 P&B'), valor_pagina_a3_cor: lerValor('#me-pa3cor', 'Preço por página A3 colorida') };
        if (!pode('contratos.editar')) ['valor_mensal', 'valor_pagina_pb', 'valor_pagina_cor', 'valor_pagina_a3_pb', 'valor_pagina_a3_cor'].forEach(k => delete campos[k]);
        campos.numero_ativo = $('#me-numativo').value.trim() || null;
        if (confirmando && !$('#me-prop').value) { $('#me-prop').focus(); throw new Error('Escolha de quem é a impressora: da Assistech ou do cliente'); }
        Object.assign(campos, { propriedade: $('#me-prop').value || null, filial_id: +($('#me-fil')?.value || 0) || null, confirmar: false });
        const lim = (s, r) => { const v = Math.round(Number($(s).value)); if (!(v >= 1 && v <= 50)) throw new Error(`${r}: use um valor de 1 a 50%`); return v; };
        Object.assign(campos, { alerta_toner: $('#me-al-toner').checked, alerta_cilindro: $('#me-al-cil').checked, monitorar: $('#me-monitorar').checked,
          limite_toner: lim('#me-lim-toner', 'Aviso de toner'), limite_cilindro: lim('#me-lim-cil', 'Aviso de cilindro') });
        if (!campos.apelido && !campos.modelo) throw new Error('Informe um nome ou o modelo');
        const ativoDup = r => { if (r.error?.code === '23505') throw new Error(`O ativo ${campos.numero_ativo} já está em outra impressora.`); return chk(r); };
        // não monitorar = sai das listas (ativo falso); voltar a monitorar = volta para o contrato
        if (e.id) { campos.ativo = campos.monitorar ? ($('#me-ativo').checked || e.monitorar === false) : false; ativoDup(await sb.from('equipamentos').update(campos).eq('id', e.id)); toast('Impressora salva'); }
        else { const cid = e.cliente_id ?? (pedeCliente ? +$('#me-cli').value : null); if (!cid) throw new Error('Escolha o cliente'); const n = ativoDup(await sb.from('equipamentos').insert({ ...campos, cliente_id: cid }).select('id').single()); toast('Impressora cadastrada'); location.hash = `#/equip?id=${n.id}`; return; }
        App.navegar(true);
      }
    });
    const cliAtual = () => pedeCliente ? $('#me-cli').value : e.cliente_id;
    encherFilial('me-fil', fils, cliAtual(), e.filial_id);
    if (pedeCliente) $('#me-cli').addEventListener('change', () => encherFilial('me-fil', fils, cliAtual(), null));
    if (confirmando) {
      const g = $('#modal .grid-form'), bloco = document.createElement('div');
      bloco.className = 'pe-conf full';
      bloco.innerHTML = '<div class="pe-conf-tit"><b>Confirmação</b><span class="muted small">Etiqueta do ativo, de quem é e de qual filial. Se for da Assistech, o valor mensal da impressora.</span></div><div class="pe-conf-grid"></div>';
      [$('#me-numativo').closest('label'), $('#me-prop').closest('label'), $('#me-fil-campo'), $('#me-valor').closest('label')].filter(Boolean).forEach(el => $('.pe-conf-grid', bloco).appendChild(el));
      g.prepend(bloco); $('#me-prop').classList.add('pe-destaque');
      sugerirProximoAtivo('#me-numativo', '#me-prop');
    }
    const pv = pode('contratos.editar'); if (!pv) $$('.me-val').forEach(x => x.classList.add('hidden'));
    const togA3 = () => $$('.me-a3c').forEach(x => x.classList.toggle('hidden', $('#me-a3').value !== '1' || (!pv && x.classList.contains('me-val')))); $('#me-a3').onchange = togA3; togA3();
    if (e.id && $('#me-excluir')) $('#me-excluir').onclick = async () => {
      if (!await confirmar('Excluir esta impressora com todo o histórico de leituras? Para só tirar do contrato, desmarque "Ativa no contrato".')) return;
      try { chk(await sb.from('equipamentos').delete().eq('id', e.id)); fecharModal(); toast('Impressora excluída'); location.hash = `#/cliente?id=${e.cliente_id}`; } catch (er) { erro(er); }
    };
  },

  modalLeitura(e) {
    abrirModal('Leitura manual de contador', `<div class="grid-form">
        <label class="campo">Data e hora<input id="ml-data" type="datetime-local" value="${paraInputDT(new Date())}"></label>
        <label class="campo">Contador total *<input id="ml-total" type="number" min="0" value="${e.contador_total ?? ''}"></label>
        ${e.colorida ? `<label class="campo">Contador P&B<input id="ml-pb" type="number" min="0"></label><label class="campo">Contador colorido<input id="ml-cor" type="number" min="0"></label>` : ''}
        ${e.a3 ? `<label class="campo">Contador A3 P&B<input id="ml-a3pb" type="number" min="0" value="${e.contador_a3_pb ?? ''}"></label>${e.colorida ? `<label class="campo">Contador A3 colorido<input id="ml-a3cor" type="number" min="0" value="${e.contador_a3_cor ?? ''}"></label>` : ''}` : ''}
      </div><p class="small muted" style="margin:10px 0 0">Use quando a impressora não tem rede/SNMP ou para corrigir uma leitura. Copie o contador da página de configuração da impressora.</p>`, {
      salvar: 'Registrar leitura',
      onSalvar: async () => {
        const total = +$('#ml-total').value; if (!$('#ml-total').value || total < 0) throw new Error('Informe o contador total');
        const pb = e.colorida && $('#ml-pb').value ? +$('#ml-pb').value : (e.colorida ? null : total), cor = e.colorida && $('#ml-cor').value ? +$('#ml-cor').value : null;
        const lida_em = deInputDT($('#ml-data').value) || new Date().toISOString();
        const num = s => $(s) && $(s).value !== '' ? +$(s).value : null, a3_pb = num('#ml-a3pb'), a3_cor = num('#ml-a3cor');
        chk(await sb.from('leituras').insert({ equipamento_id: e.id, total, pb, cor, a3_pb, a3_cor, origem: 'manual', autor_id: Est.usuario.id, lida_em }));
        if (!e.ultima_leitura_em || new Date(lida_em) >= new Date(e.ultima_leitura_em)) chk(await sb.from('equipamentos').update({ contador_total: total, contador_pb: pb, contador_cor: cor, ...(a3_pb !== null ? { contador_a3_pb: a3_pb } : {}), ...(a3_cor !== null ? { contador_a3_cor: a3_cor } : {}), ultima_leitura_em: lida_em }).eq('id', e.id));
        toast('Leitura registrada'); App.navegar(true);
      }
    });
  },

  modalChamadoEquipe(clis) {
    abrirModal('Abrir chamado', `<label class="campo">Cliente<select id="ce-cli">${opcoes(clis.map(c => ({ v: c.id, t: c.nome })), '', 'Escolha o cliente')}</select></label>`, {
      salvar: 'Continuar',
      onSalvar: async () => {
        const id = +$('#ce-cli').value; if (!id) throw new Error('Escolha o cliente');
        const eqs = chk(await sb.from('equipamentos').select('id,apelido,modelo,setor,numero_ativo,colorida').eq('cliente_id', id));
        setTimeout(() => Telas.modalChamado({ cliente_id: id }, eqs), 0);
      }
    });
  },

  modalAtender(ch) { return Chamados.editar(ch); },

  async equipamentos() {
    const [eqs, clis, sups] = await Promise.all([todasLinhas(() => sb.from('equipamentos').select('*').order('id')), sb.from('clientes').select('id,nome').order('nome').then(chk), todasLinhas(() => sb.from('suprimentos').select('*').order('equipamento_id').order('nome'))]);
    const cliMap = Object.fromEntries(clis.map(c => [c.id, c])); const supPor = {}; sups.forEach(s => (supPor[s.equipamento_id] ||= []).push(s));
    const ativos = eqs.filter(e => e.ativo && e.monitorar !== false);
    // duas (ou mais) impressoras ativas do mesmo cliente no mesmo IP: o técnico trocou a impressora e a nova pegou o IP da antiga
    const conflitos = trocasPendentes(ativos), emTroca = new Set(conflitos.flat().map(e => e.id));
    const menorToner = e => Math.min(101, ...(supPor[e.id] || []).filter(s => !ehCilindro(s)).map(s => s.percentual).filter(p => p != null && p >= 0));
    const comunicando = e => !['semcom', 'desconhecido'].includes(statusReal(e));
    const comProblema = e => ['erro', 'aviso', 'offline'].includes(statusReal(e));
    const tonerBaixo = e => menorToner(e) < 10;
    const setorNome = e => e.setor || '(sem setor)';
    const st = Object.assign({ busca: '', cli: '', setor: '', fab: '', ordem: 'cliente', filtro: '', vis: 'lista' }, JSON.parse(sessionStorage.getItem('ap_eq2') || '{}'));
    const guardar = () => sessionStorage.setItem('ap_eq2', JSON.stringify(st));
    const setores = [...new Set(ativos.map(setorNome))].sort((a, b) => (a === '(sem setor)') - (b === '(sem setor)') || a.localeCompare(b, 'pt-BR'));
    const fabricantes = [...new Set(ativos.map(e => e.fabricante).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const conta = f => ativos.filter(f).length;
    const FILTROS = [['', 'Todos'], ['comunicando', 'Em comunicação'], ['semcom', 'Sem comunicação'], ['problema', 'Com problema'], ['toner', 'Toner baixo']];
    const passa = (e, f = st.filtro) => !f || (f === 'comunicando' ? comunicando(e) : f === 'semcom' ? statusReal(e) === 'semcom' : f === 'problema' ? comProblema(e) : f === 'toner' ? tonerBaixo(e) : true);
    const icoImp = '<svg class="pq-ico" viewBox="0 0 24 24" fill="none" stroke="var(--roxo)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 18h10v3H7z"/><circle cx="17.5" cy="12" r=".6"/></svg>';
    const sub = e => [e.modelo && nomeEquip(e) !== e.modelo ? e.modelo : '', cliMap[e.cliente_id]?.nome].filter(Boolean).map(esc).join(' · ');
    vista().innerHTML = `
      ${abasEquip('equipamentos')}
      <div class="ap-titulo"><div><h1>Impressoras</h1><p class="muted">Todas as impressoras em contrato.</p></div>
        <div class="ap-acoes"><button class="btn" id="eq-csv">⇩ Exportar planilha</button><button class="btn btn-primario" id="eq-novo">+ Cadastrar impressora</button></div></div>
      ${blocoTrocas(conflitos, cliMap)}
      ${ativos.length ? `<div class="card cl-barra eq-barra">
        ${campoBusca({ id: 'eq-busca', placeholder: 'Buscar por nº do ativo, nome, cliente, modelo, série, IP ou setor' })}
        <label class="cl-campo"><span>Cliente</span><select id="eq-cli"></select></label>
        <label class="cl-campo"><span>Setor</span><select id="eq-setor"></select></label>
        <label class="cl-campo"><span>Fabricante</span><select id="eq-fab"></select></label>
        <label class="cl-campo"><span>Ordenar por</span><select id="eq-ordem">${opcoes([{ v: 'cliente', t: 'Cliente' }, { v: 'nome', t: 'Nome' }, { v: 'status', t: 'Situação' }, { v: 'contador', t: 'Contador' }, { v: 'toner', t: 'Toner (menor)' }], st.ordem)}</select></label>
        <div class="cl-campo"><span>Exibir</span><div class="cl-vis" role="group" aria-label="Forma de exibir">
          <button type="button" data-vis="lista">Lista</button><button type="button" data-vis="cartoes">Cartões</button></div></div>
        <div class="cl-chips" id="eq-chips"></div>
      </div>` : ''}
      <div id="eq-lista">${ativos.length ? '' : '<div class="card vazio">Nenhuma impressora ainda. Instale o agente coletor em cada cliente (ele encontra as impressoras da rede sozinho) ou use “+ Cadastrar impressora”.</div>'}</div>`;
    $('#eq-novo').onclick = () => this.modalEquipamento({}, clis);
    $('#eq-csv').onclick = () => baixarCSV('impressoras.csv', ativos.map(e => ({ Cliente: cliMap[e.cliente_id]?.nome || '', 'Nº do ativo': e.numero_ativo || '', Nome: nomeEquip(e), Fabricante: e.fabricante || '', Modelo: e.modelo || '', 'Nº de série': e.serie || '', IP: e.ip || '', Setor: e.setor || '', 'Tipo': e.colorida ? 'Colorida' : 'P&B', 'Situação': STATUS_TXT[statusReal(e)], 'Menor toner (%)': menorToner(e) <= 100 ? menorToner(e) : '', Contador: e.contador_total ?? '', 'Última leitura': e.ultima_leitura_em ? fmtDataHora(e.ultima_leitura_em) : '' })));
    if (!ativos.length) return;
    $('#eq-cli').innerHTML = opcoes([{ v: '', t: 'Todos os clientes' }, ...clis.filter(c => ativos.some(e => e.cliente_id === c.id)).map(c => ({ v: String(c.id), t: c.nome }))], st.cli);
    $('#eq-setor').innerHTML = opcoes([{ v: '', t: `Todos os setores (${setores.length})` }, ...setores.map(s => ({ v: s, t: `${s} (${conta(e => setorNome(e) === s)})` }))], st.setor);
    $('#eq-fab').innerHTML = opcoes([{ v: '', t: 'Todos os fabricantes' }, ...fabricantes.map(f => ({ v: f, t: `${f} (${conta(e => e.fabricante === f)})` }))], st.fab);
    $('#eq-busca').value = st.busca;

    ligarTrocas(conflitos, cliMap);
    const linha = e => `<tr data-eq="${e.id}"${emTroca.has(e.id) ? ' class="eq-em-troca" title="Mesmo IP de outra impressora: confirme se foi troca"' : ''}>
        <td><strong>${esc(e.numero_ativo || '—')}</strong></td>
        <td>${esc(cliMap[e.cliente_id]?.nome || '')}</td>
        <td><div class="pq-nome">${icoImp}<div><b>${esc(nomeEquip(e))}</b><div class="small muted">${esc(e.modelo || (e.colorida ? 'Colorida' : 'P&B'))}</div></div></div></td>
        <td>${esc(e.setor || '—')}</td>
        <td class="pq-mono small">${esc(e.serie || '—')}${e.ip ? `<div class="muted">${esc(e.ip)}</div>` : ''}</td>
        <td>${seloStatus(e)}${e.ultima_leitura_em ? `<div class="small muted">${relativo(e.ultima_leitura_em)}</div>` : ''}</td>
        <td>${tonersCompactos(supPor[e.id])}</td>
        <td><strong>${e.contador_total != null ? fmtNum(e.contador_total) : '—'}</strong></td></tr>`;
    const cartao = e => `<a class="card pq-cartao eqc-${statusReal(e)}" href="#/equip?id=${e.id}">
        <div class="pq-c-topo">${icoImp}<div class="pq-c-tit"><strong>${esc(nomeEquip(e))}</strong><span>${sub(e) || '&nbsp;'}</span></div></div>
        <div class="pq-c-st">${seloStatus(e)}${e.ultima_leitura_em ? `<span class="muted small">${relativo(e.ultima_leitura_em)}</span>` : ''}</div>
        ${(supPor[e.id] || []).some(x => x.cor) ? `<div class="eq-c-toner">${tonersCompactos(supPor[e.id])}</div>` : ''}
        <dl class="pq-c-dados"><dt>Nº do ativo</dt><dd>${e.numero_ativo ? `<b>${esc(e.numero_ativo)}</b>` : '—'}</dd><dt>Série</dt><dd class="pq-mono">${esc(e.serie || '—')}</dd><dt>IP</dt><dd class="pq-mono">${esc(e.ip || '—')}</dd><dt>Contador</dt><dd><b>${e.contador_total != null ? fmtNum(e.contador_total) : '—'}</b></dd></dl></a>`;
    const sev = e => { const s = statusReal(e); return s === 'semcom' || s === 'erro' ? 0 : s === 'aviso' || s === 'offline' ? 1 : s === 'ok' ? 2 : 3; };
    const desenhar = () => {
      const termo = (st.busca || '').trim().toLowerCase();
      const base = ativos.filter(e => (!st.cli || String(e.cliente_id) === st.cli) && (!st.setor || setorNome(e) === st.setor) && (!st.fab || e.fabricante === st.fab)
        && (!termo || [e.numero_ativo, cliMap[e.cliente_id]?.nome, e.apelido, e.fabricante, e.modelo, e.serie, e.ip, e.setor].join(' ').toLowerCase().includes(termo)));
      $('#eq-chips').innerHTML = FILTROS.map(([v, t]) => { const n = base.filter(e => passa(e, v)).length; const cls = v === 'comunicando' ? 'sit-ok' : v === 'problema' ? 'sit-atencao' : v === 'toner' ? 'sit-toner' : '';
        return `<button type="button" data-f="${v}" class="${st.filtro === v ? 'ativo' : ''} ${cls}"${v && !n && st.filtro !== v ? ' disabled' : ''}>${t}<span>${n}</span></button>`; }).join('');
      $$('.eq-barra .cl-vis button').forEach(b => b.classList.toggle('ativo', b.dataset.vis === st.vis));
      const lista = base.filter(e => passa(e)).sort((a, b) => st.ordem === 'nome' ? nomeEquip(a).localeCompare(nomeEquip(b), 'pt-BR', { numeric: true })
        : st.ordem === 'status' ? sev(a) - sev(b) || nomeEquip(a).localeCompare(nomeEquip(b), 'pt-BR')
        : st.ordem === 'contador' ? (b.contador_total || 0) - (a.contador_total || 0)
        : st.ordem === 'toner' ? menorToner(a) - menorToner(b)
        : (cliMap[a.cliente_id]?.nome || '').localeCompare(cliMap[b.cliente_id]?.nome || '', 'pt-BR') || nomeEquip(a).localeCompare(nomeEquip(b), 'pt-BR', { numeric: true }));
      const el = $('#eq-lista');
      if (!lista.length) { el.innerHTML = '<div class="card vazio">Nenhuma impressora com esses filtros. <button class="btn-link" id="eq-limpar">Limpar filtros</button></div>';
        $('#eq-limpar').onclick = () => { Object.assign(st, { busca: '', cli: '', setor: '', fab: '', filtro: '' }); ['#eq-busca', '#eq-cli', '#eq-setor', '#eq-fab'].forEach(s => $(s) && ($(s).value = '')); guardar(); desenhar(); }; return; }
      const resumo = l => { const prob = l.filter(comProblema).length, sc = l.filter(e => statusReal(e) === 'semcom').length, tb = l.filter(tonerBaixo).length;
        return `<span class="cl-r">${l.length} impressora${l.length > 1 ? 's' : ''}</span>${prob ? `<span class="cl-r cl-r-at">${prob} com problema</span>` : ''}${sc ? `<span class="cl-r">${sc} sem comunicação</span>` : ''}${tb ? `<span class="cl-r cl-r-tb">${tb} com toner baixo</span>` : ''}`; };
      el.innerHTML = `<div class="cl-resumo-unico">${resumo(lista)}</div>` + (st.vis === 'lista'
        ? `<div class="card cl-tabela-card"><table class="tabela pq-tabela eq-tabela"><thead><tr><th>Ativo</th><th>Cliente</th><th>Impressora</th><th>Setor</th><th>Série / IP</th><th>Situação</th><th>Toner</th><th>Contador</th></tr></thead><tbody>${lista.map(linha).join('')}</tbody></table></div>`
        : `<div class="pq-grade">${lista.map(cartao).join('')}</div>`);
      $$('tr[data-eq]', el).forEach(tr => tr.onclick = () => { location.hash = '#/equip?id=' + tr.dataset.eq; });
    };
    let quadro = 0;
    $('#eq-busca').oninput = ev => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = ev.target.value; guardar(); desenhar(); }); };
    [['#eq-cli', 'cli'], ['#eq-setor', 'setor'], ['#eq-fab', 'fab'], ['#eq-ordem', 'ordem']].forEach(([s, k]) => { if ($(s)) $(s).onchange = ev => { st[k] = ev.target.value; guardar(); desenhar(); }; });
    $('#eq-chips').onclick = ev => { const b = ev.target.closest('[data-f]'); if (!b) return; st.filtro = b.dataset.f; guardar(); desenhar(); };
    $$('.eq-barra .cl-vis button').forEach(b => b.onclick = () => { st.vis = b.dataset.vis; guardar(); desenhar(); });
    desenhar();
  },

  // Faturamento do mês: impressão (contrato, franquia, impressoras, páginas, excedente) + locação dos equipamentos de TI,
  // cliente a cliente, com comparação ao mês anterior. Cada linha abre o detalhe da fatura.
  async faturamento(mesSel) {
    const [ano, mes] = lerMes(mesSel);
    const st = { filtro: '', busca: '', abertos: [], ...JSON.parse(sessionStorage.getItem('ap_ft') || '{}') };
    const guardar = () => sessionStorage.setItem('ap_ft', JSON.stringify(st));
    const [clis, todosEqs, todosAtivos] = await Promise.all([
      sb.from('clientes').select(CLI_COLS).eq('ativo', true).order('nome').then(chk),
      sb.from('equipamentos').select('id,cliente_id,apelido,modelo,setor,serie,numero_ativo,ativo,monitorar,valor_mensal,valor_pagina_pb,valor_pagina_cor,a3,valor_pagina_a3_pb,valor_pagina_a3_cor').then(chk),
      sb.from('ativos').select('id,cliente_id,tipo,marca,modelo,serie,patrimonio,vinculo,valor_locacao,situacao').neq('situacao', 'devolvido').then(chk)]);
    const [anoAnt, mesAnt] = mes === 0 ? [ano - 1, 11] : [ano, mes - 1];
    const linhas = await Promise.all(clis.map(async c => {
      const eqs = todosEqs.filter(e => e.cliente_id === c.id), p = periodoMes(ano, mes, c.dia_fechamento), pa = periodoMes(anoAnt, mesAnt, c.dia_fechamento);
      const [cons, consAnt] = await Promise.all([consumo(c.id, p.de, p.ate), consumo(c.id, pa.de, pa.ate)]);
      const fat = calcularFatura(c, cons, eqs), fatAnt = calcularFatura(c, consAnt, eqs);
      const ti = todosAtivos.filter(a => a.cliente_id === c.id), locados = ti.filter(a => a.vinculo === 'locacao' && Number(a.valor_locacao));
      const valorTi = locados.reduce((s, a) => s + Number(a.valor_locacao), 0);
      const grupos = []; locados.forEach(a => { const nome = `${TIPOS_ATIVO[a.tipo] || 'Equipamento'} ${nomeAtivo(a)}`, v = Number(a.valor_locacao);
        const g = grupos.find(x => x.nome === nome && x.v === v); if (g) g.q++; else grupos.push({ nome, v, q: 1 }); });
      const nImp = eqs.filter(e => e.ativo !== false && e.monitorar !== false).length;
      const usoPb = c.modalidade !== 'pagina' && c.franquia_pb ? cons.pb * 100 / c.franquia_pb : null;
      return { c, p, cons, fat, ti, locados, grupos, valorTi, nImp, usoPb, eqs, total: fat.total + valorTi, totalAnt: fatAnt.total + valorTi,
        semLeitura: nImp > 0 && !cons.total };
    }));
    const soma = (f) => linhas.reduce((s, l) => s + f(l), 0);
    const T = {
      total: soma(l => l.total), totalAnt: soma(l => l.totalAnt),
      contrato: soma(l => Number(l.c.valor_mensal || 0) + l.fat.franquia), impressoras: soma(l => l.fat.fixoImp),
      paginas: soma(l => l.fat.porPagina), excedente: soma(l => l.fat.excedente), ti: soma(l => l.valorTi),
      pb: soma(l => l.cons.pb), cor: soma(l => l.cons.cor), nImp: soma(l => l.nImp), nTi: soma(l => l.locados.length),
    };
    T.impressao = T.contrato + T.impressoras + T.paginas + T.excedente;
    const variacao = (a, b) => { if (!b) return a ? '<span class="ft-var sobe">novo</span>' : ''; const v = (a - b) * 100 / b;
      return Math.abs(v) < 0.5 ? '<span class="ft-var">= mês anterior</span>' : `<span class="ft-var ${v > 0 ? 'sobe' : 'desce'}">${v > 0 ? '▲' : '▼'} ${Math.abs(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span>`; };
    const pct = v => T.total ? v * 100 / T.total : 0;
    const PARTES = [['contrato', 'Contratos e franquias', T.contrato], ['impressoras', 'Aluguel das impressoras', T.impressoras], ['paginas', 'Páginas por preço próprio', T.paginas],
      ['excedente', 'Excedente de páginas', T.excedente], ['ti', 'Locação de equipamentos de TI', T.ti]];
    const comExc = linhas.filter(l => l.fat.excedente > 0).length, comTi = linhas.filter(l => l.locados.length).length, semLeit = linhas.filter(l => l.semLeitura).length;
    const nomeArq = `faturamento-${ano}-${String(mes + 1).padStart(2, '0')}`;

    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Faturamento</h1><p class="muted">${esc(nomeMes(ano, mes))} · impressão e locação de equipamentos de todos os contratos ativos</p></div>
        <div class="ap-acoes">${seletorMes('ft-mes', mesSel)}<button class="btn" id="ft-csv">⇩ Exportar planilha</button></div></div>

      <section class="card ft-hero">
        <div class="ft-hero-total">
          <small>Total a faturar</small>
          <strong>${fmtMoeda(T.total)}</strong>
          <div class="ft-hero-sub">${variacao(T.total, T.totalAnt)} <span class="muted">${fmtMoeda(T.totalAnt)} em ${esc(nomeMes(anoAnt, mesAnt).toLowerCase())}</span></div>
          <div class="ft-hero-mini">
            <div><b>${linhas.length}</b><span>contrato${linhas.length === 1 ? '' : 's'} ativo${linhas.length === 1 ? '' : 's'}</span></div>
            <div><b>${fmtNum(T.nImp)}</b><span>impressora${T.nImp === 1 ? '' : 's'}</span></div>
            <div><b>${fmtNum(T.nTi)}</b><span>equip. de TI em locação</span></div>
            <div><b>${fmtNum(T.pb + T.cor)}</b><span>páginas (${fmtNum(T.cor)} cor)</span></div>
          </div>
        </div>
        <div class="ft-hero-comp">
          <div class="ft-comp-topo"><b>Composição do faturamento</b><span class="muted small">Impressão ${fmtMoeda(T.impressao)} · TI ${fmtMoeda(T.ti)}</span></div>
          <div class="ft-barra">${PARTES.filter(p => p[2] > 0).map(([k, t, v]) => `<i class="ft-c-${k}" style="width:${pct(v)}%" title="${esc(t)}: ${fmtMoeda(v)}"></i>`).join('') || '<i class="ft-vazia" style="width:100%"></i>'}</div>
          <ul class="ft-legenda">${PARTES.map(([k, t, v]) => `<li class="${v ? '' : 'zero'}"><span class="ft-ponto ft-c-${k}"></span><span>${t}</span><b>${fmtMoeda(v)}</b><em>${T.total ? Math.round(pct(v)) + '%' : '—'}</em></li>`).join('')}</ul>
        </div>
      </section>

      <div class="card cl-barra ft-barra-filtros">
        ${campoBusca({ id: 'ft-busca', valor: st.busca, placeholder: 'Buscar cliente ou CNPJ' })}
        <div class="ft-chips" id="ft-chips">
          ${[['', 'Todos', linhas.length], ['exc', 'Com excedente', comExc], ['ti', 'Com locação de TI', comTi], ['sem', 'Sem leitura no período', semLeit]]
            .map(([k, t, n]) => `<button type="button" class="ft-chip ${st.filtro === k ? 'ativo' : ''} ${k === 'sem' && n ? 'alerta' : ''}" data-f="${k}">${t} <b>${n}</b></button>`).join('')}
        </div>
        <span class="muted small" id="ft-cont"></span>
      </div>

      <div class="card ft-lista">
        <div class="ft-cab"><span>Cliente</span><span>Uso da franquia P&B</span><span class="num">Impressão</span><span class="num">Locação de TI</span><span class="num">Total</span><span></span></div>
        <div id="ft-linhas"></div>
        <div class="ft-rodape"><span>Total ${linhas.length > 1 ? `dos ${linhas.length} contratos` : ''}</span><span></span><span class="num">${fmtMoeda(T.impressao)}</span><span class="num">${fmtMoeda(T.ti)}</span><span class="num"><b>${fmtMoeda(T.total)}</b></span><span></span></div>
      </div>
      <p class="small muted">Cada cliente fecha no seu dia de fechamento. Páginas = último contador do período − último contador antes dele; impressoras com preço próprio por página não entram na franquia. Locação de TI = equipamentos marcados como "Assistech (locação)" com valor mensal.</p>`;

    const detalhe = l => `
      <div class="ft-det">
        <div class="ft-det-col"><h4>Impressão <span class="muted small">${fmtData(l.p.de)} a ${fmtData(l.p.ate)}</span></h4>${tabelaFatura(l.c, l.cons, l.fat, l.eqs, 'Subtotal de impressão')}</div>
        <div class="ft-det-col"><h4>Locação de equipamentos de TI</h4>
          <table class="tabela-compacta ap-fatura"><tbody>
            ${l.grupos.map(g => `<tr><td>${g.q > 1 ? g.q + '× ' : ''}${esc(g.nome)}</td><td>${g.q > 1 ? `${g.q} × ${fmtMoeda(g.v)} = ` : ''}<b>${fmtMoeda(g.q * g.v)}</b></td></tr>`).join('')
              || `<tr><td colspan="2" class="muted">Nenhum equipamento de TI em locação${l.ti.length ? ` (${l.ti.length} cadastrado${l.ti.length > 1 ? 's' : ''}, nenhum como locação com valor)` : ''}.</td></tr>`}
            <tr class="ap-total"><td>Subtotal de locação de TI</td><td>${fmtMoeda(l.valorTi)}</td></tr></tbody></table>
          <div class="ft-det-total"><span>Total de ${esc(l.c.nome)}</span><b>${fmtMoeda(l.total)}</b></div>
          <div class="ft-det-acoes"><a class="btn btn-sm" href="#/cliente?id=${l.c.id}&aba=consumo">Ver consumo do cliente</a><a class="btn btn-sm" href="#/relatorios">Emitir fatura / relatório</a></div>
        </div>
      </div>`;

    const desenhar = () => {
      const t = st.busca.toLowerCase().trim();
      const lista = linhas.filter(l => (!t || `${l.c.nome} ${l.c.cnpj || ''}`.toLowerCase().includes(t))
        && (!st.filtro || (st.filtro === 'exc' ? l.fat.excedente > 0 : st.filtro === 'ti' ? l.locados.length > 0 : l.semLeitura)));
      $('#ft-cont').textContent = lista.length === linhas.length ? '' : `${lista.length} de ${linhas.length}`;
      $$('#ft-chips .ft-chip').forEach(b => b.classList.toggle('ativo', b.dataset.f === st.filtro));
      $('#ft-linhas').innerHTML = lista.map(l => { const aberto = st.abertos.includes(l.c.id), u = l.usoPb;
        return `<div class="ft-item ${aberto ? 'aberto' : ''}" data-id="${l.c.id}">
          <div class="ft-linha" role="button" tabindex="0">
            <div class="ft-cli"><span class="ft-avatar">${esc(l.c.nome.trim().slice(0, 1).toUpperCase())}</span><div>
              <strong>${esc(l.c.nome)}</strong>
              <div class="sub">${esc([l.c.cnpj, `fecha dia ${l.c.dia_fechamento ?? 1}`, `${l.nImp} impressora${l.nImp === 1 ? '' : 's'}`, l.locados.length ? `${l.locados.length} equip. de TI` : ''].filter(Boolean).join(' · '))}</div>
              <div class="ft-selos">${l.c.modalidade === 'pagina' ? '<span class="selo">Por página</span>' : '<span class="selo">Com franquia</span>'}${l.fat.excedente > 0 ? `<span class="selo vencido">Excedente ${fmtMoeda(l.fat.excedente)}</span>` : ''}${l.semLeitura ? '<span class="selo aviso">Sem leitura no período</span>' : ''}</div>
            </div></div>
            <div class="ft-uso">${u === null ? `<span class="muted small">${l.c.modalidade === 'pagina' ? `${fmtNum(l.cons.pb)} P&B · ${fmtNum(l.cons.cor)} cor` : 'sem franquia'}</span>` : `
              <div class="ft-uso-barra ${u > 100 ? 'estourou' : u > 85 ? 'quase' : ''}"><i style="width:${Math.min(100, u)}%"></i></div>
              <span class="small"><b>${fmtNum(l.cons.pb)}</b> de ${fmtNum(l.c.franquia_pb)} · ${Math.round(u)}%</span>`}</div>
            <div class="num">${fmtMoeda(l.fat.total)}</div>
            <div class="num">${l.valorTi ? fmtMoeda(l.valorTi) : '<span class="muted">—</span>'}</div>
            <div class="num ft-tot"><b>${fmtMoeda(l.total)}</b>${variacao(l.total, l.totalAnt)}</div>
            <div class="ft-seta">›</div>
          </div>
          ${aberto ? detalhe(l) : ''}
        </div>`; }).join('') || '<div class="vazio">Nenhum contrato com esses filtros.</div>';
      $$('#ft-linhas .ft-linha').forEach(el => {
        const abrir = () => { const id = +el.parentElement.dataset.id; st.abertos = st.abertos.includes(id) ? st.abertos.filter(x => x !== id) : [...st.abertos, id]; guardar(); desenhar(); };
        el.onclick = abrir; el.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrir(); } };
      });
    };
    desenhar();
    $('#ft-busca').oninput = ev => { st.busca = ev.target.value; guardar(); desenhar(); };
    $('#ft-chips').onclick = ev => { const b = ev.target.closest('[data-f]'); if (!b) return; st.filtro = st.filtro === b.dataset.f ? '' : b.dataset.f; guardar(); desenhar(); };
    $('#ft-mes').onchange = ev => { location.hash = '#/faturamento?mes=' + ev.target.value; };
    $('#ft-csv').onclick = () => baixarCSV(`${nomeArq}.csv`, linhas.map(({ c, p, cons, fat, valorTi, locados, total, nImp }) => ({
      Cliente: c.nome, CNPJ: c.cnpj || '', 'Início': fmtData(p.de), 'Fim': fmtData(p.ate), 'Tipo de cobrança': c.modalidade === 'pagina' ? 'Sem franquia (por página)' : 'Com franquia',
      Impressoras: nImp, 'Páginas P&B': cons.pb, 'Páginas cor': cons.cor, 'Páginas A3 P&B': cons.a3pb || 0, 'Páginas A3 cor': cons.a3cor || 0, 'Valor das páginas A3': (fat.valorA3 || 0).toFixed(2), 'Franquia P&B': c.franquia_pb || 0, 'Excedente P&B': fat.excPb, 'Franquia cor': c.franquia_cor || 0, 'Excedente cor': fat.excCor,
      'Contrato e franquia': (Number(c.valor_mensal || 0) + fat.franquia).toFixed(2), 'Aluguel das impressoras': fat.fixoImp.toFixed(2), 'Páginas por preço próprio': fat.porPagina.toFixed(2),
      'Valor excedente': fat.excedente.toFixed(2), 'Subtotal impressão': fat.total.toFixed(2), 'Equipamentos de TI em locação': locados.length, 'Locação de TI': valorTi.toFixed(2), 'Total': total.toFixed(2) })));
  },

  async acessos() {
    const [us, clis, listaServ] = await Promise.all([sb.from('usuarios').select('*').order('papel').order('nome').then(chk), sb.from('clientes').select('id,nome').order('nome').then(chk),
      sb.from('tecnico_servicos').select('id,user_id').eq('ativo', true).then(r => r.data || [])]);
    const servs = {}; listaServ.forEach(s => (servs[s.user_id] ||= []).push(s));
    const cliMap = Object.fromEntries(clis.map(c => [c.id, c]));
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Acessos</h1><p class="muted">Quem entra no AssisPrint e com qual perfil. O perfil define as telas e o que a pessoa pode alterar.</p></div>
        <div class="ap-acoes">${pode('acessos.editar') ? '<button class="btn btn-primario" id="ac-novo">+ Criar acesso</button>' : ''}</div></div>
      ${Permissoes.abasAcessos('pessoas')}
      <div class="card card-pad ch-filtros cl-filtros">
        <div class="ch-busca">${campoBusca({ id: 'ac-busca', placeholder: 'Buscar por nome, e-mail ou cliente' })}</div>
        <label class="campo">Perfil<select id="ac-f-papel"><option value="">Todos</option>${Object.values(Est.perfis).sort((a, b) => a.ordem - b.ordem).map(p => `<option value="${esc(p.chave)}">${esc(p.nome)}${p.cliente_id ? ' · só ' + esc(cliMap[p.cliente_id]?.nome || 'uma empresa') : ''}</option>`).join('')}</select></label>
        <label class="campo">Situação<select id="ac-f-sit"><option value="">Todas</option><option value="liberado">Liberado</option><option value="bloqueado">Bloqueado</option></select></label>
        <button class="btn btn-sm cl-limpar hidden" id="ac-limpar">Limpar filtros</button>
        <span class="muted small cl-contagem" id="ac-contagem"></span>
      </div>
      <div class="card"><div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Cliente</th><th>Situação</th></tr></thead><tbody id="ac-corpo">
        ${us.map(u => `<tr class="clicavel" data-ed="${u.user_id}" title="Clique para editar${u.papel === 'terceirizado' ? ' e ver os serviços e valores' : ''}" data-busca="${esc([u.nome, u.email, u.empresa_nome, u.documento, cliMap[u.cliente_id]?.nome].filter(Boolean).join(' ').toLowerCase())}" data-papel="${u.papel}" data-sit="${u.ativo ? 'liberado' : 'bloqueado'}"><td><strong>${esc(u.nome)}</strong>${u.user_id === Est.usuario.id ? ' <span class="selo">Você</span>' : ''}${u.papel === 'terceirizado' && (u.empresa_nome || u.documento) ? `<div class="sub">${esc([u.empresa_nome, u.documento].filter(Boolean).join(' · '))}</div>` : ''}</td><td>${esc(u.email)}</td>
          <td>${esc(nomePapel(u.papel))}${u.permissoes && Object.keys(u.permissoes).length ? '<div class="sub">com ajustes</div>' : ''}${u.papel === 'terceirizado' ? `<div class="sub">${(servs[u.user_id] || []).length} serviço(s)</div>` : ''}</td><td>${esc(cliMap[u.cliente_id]?.nome || '—')}</td>
          <td>${u.ativo ? '<span class="selo ok">Liberado</span>' : '<span class="selo vencido">Bloqueado</span>'}</td></tr>`).join('')}
      </tbody></table></div></div>`;
    if ($('#ac-novo')) $('#ac-novo').onclick = () => this.modalAcesso({ papel: 'tecnico' }, clis);
    // clicar na linha abre o acesso (e, para terceirizado, os serviços e valores no mesmo lugar)
    if (pode('acessos.editar')) $$('#ac-corpo tr[data-ed]').forEach(tr => tr.onclick = () => this.modalAcesso(us.find(u => u.user_id === tr.dataset.ed), clis));
    // busca + filtros de papel e situação (guardados enquanto a aba estiver aberta)
    const F = ['papel', 'sit'];
    let salvos = {}; try { salvos = JSON.parse(sessionStorage.getItem('ap_ac_f') || '{}'); } catch { }
    F.forEach(k => { if (salvos[k]) $('#ac-f-' + k).value = salvos[k]; });
    if (salvos.busca) $('#ac-busca').value = salvos.busca;
    const filtrar = () => {
      const t = $('#ac-busca').value.toLowerCase().trim(), v = Object.fromEntries(F.map(k => [k, $('#ac-f-' + k).value]));
      sessionStorage.setItem('ap_ac_f', JSON.stringify({ ...v, busca: $('#ac-busca').value }));
      let n = 0; const linhas = $$('#ac-corpo tr[data-busca]');
      linhas.forEach(tr => {
        const ok = (!t || tr.dataset.busca.includes(t)) && F.every(k => !v[k] || tr.dataset[k] === v[k]);
        tr.classList.toggle('hidden', !ok); if (ok) n++;
      });
      const algum = t || F.some(k => v[k]);
      $('#ac-limpar').classList.toggle('hidden', !algum);
      $('#ac-contagem').textContent = algum ? `${n} de ${linhas.length} acesso(s)` : `${linhas.length} acesso(s)`;
      const vazio = $('#ac-nenhum');
      if (linhas.length && !n) { if (!vazio) $('#ac-corpo').insertAdjacentHTML('beforeend', '<tr id="ac-nenhum"><td colspan="5" class="vazio">Nenhum acesso com esses filtros.</td></tr>'); }
      else vazio?.remove();
    };
    $('#ac-busca').oninput = filtrar;
    F.forEach(k => $('#ac-f-' + k).onchange = filtrar);
    $('#ac-limpar').onclick = () => { $('#ac-busca').value = ''; F.forEach(k => $('#ac-f-' + k).value = ''); filtrar(); };
    filtrar();
  },

  // Acesso (login) da pessoa. Para o técnico terceirizado, os serviços com valor fixo ficam no mesmo formulário:
  // aparecem ao direcionar um chamado para ele e o valor entra no fechamento de fornecedores.
  async modalAcesso(u, clis) {
    const novo = !u.user_id, eu = u.user_id === Est.usuario.id, aj = Permissoes.ajustes(u, { leitura: eu });
    let servicos = [];
    if (!novo) try { servicos = chk(await sb.from('tecnico_servicos').select('*').eq('user_id', u.user_id).order('ativo', { ascending: false }).order('descricao')); } catch (e) { return erro(e); }
    const linhaSv = s => `<div class="sv-linha" data-id="${s.id || ''}">
        <input class="sv-desc" placeholder="Ex.: Visita técnica com troca de peça" value="${esc(s.descricao || '')}">
        <input class="sv-valor" data-fmt="moeda" inputmode="numeric" placeholder="0,00" value="${s.valor != null ? String(s.valor).replace('.', ',') : ''}">
        <label class="sv-ativo" title="Desmarque para deixar de oferecer este serviço"><input type="checkbox" ${s.ativo !== false ? 'checked' : ''}> Ativo</label>
        ${s.id ? '<span></span>' : '<button type="button" class="btn-icone" data-tirar title="Remover">✕</button>'}</div>`;
    const m = abrirModal(novo ? 'Criar acesso' : `Acesso · ${u.nome}`, `<div class="ma-duas"><div class="ma-dados"><div class="grid-form">
        <label class="campo">Nome *<input id="ma-nome" value="${esc(u.nome || '')}"></label>
        <label class="campo">E-mail de login *<input id="ma-email" type="email" data-fmt="email" required placeholder="nome@empresa.com.br" value="${esc(u.email || '')}"></label>
        <label class="campo full">Perfil de acesso<select id="ma-papel" ${eu ? 'disabled' : ''}>${opcoes(Permissoes.opcoesPerfil(['equipe', 'tecnico', 'cliente'], u.papel, u.cliente_id || null), u.papel)}</select><span class="sub" id="ma-papel-tipo"></span></label>
        <label class="campo ma-terc" id="ma-emp-campo">Nome da empresa<input id="ma-empresa" placeholder="Ex.: JS Manutenção de Impressoras" value="${esc(u.empresa_nome || '')}"></label>
        <label class="campo ma-terc" id="ma-doc-campo">CPF ou CNPJ<input id="ma-doc" data-fmt="cnpj" inputmode="numeric" placeholder="000.000.000-00 ou 00.000.000/0000-00" value="${esc(u.documento || '')}"></label>
        <label class="campo" id="ma-cli-campo">Cliente<select id="ma-cli">${opcoes(clis.map(c => ({ v: c.id, t: c.nome })), u.cliente_id || '', 'Escolha o cliente')}</select></label>
        ${novo ? `<div class="campo full">Como a pessoa vai entrar
            <label class="opcao-radio"><input type="radio" name="ma-modo" value="senha" checked> Eu defino uma senha provisória</label>
            <label class="opcao-radio"><input type="radio" name="ma-modo" value="convite"> Enviar convite por e-mail (a pessoa cria a senha)</label></div>` : `
          <label class="opcao-radio full"><input type="checkbox" id="ma-ativo" ${u.ativo ? 'checked' : ''} ${eu ? 'disabled' : ''}> Acesso liberado</label>`}
        <label class="campo" id="ma-senha-campo">${novo ? 'Senha provisória *' : 'Nova senha (em branco = manter)'}<input id="ma-senha" type="password" autocomplete="new-password"></label>
        <label class="campo" id="ma-senha2-campo">Repita a senha<input id="ma-senha2" type="password" autocomplete="new-password"></label>
      </div><p class="small muted" style="margin:10px 0 0">Mínimo 8 caracteres. Envie a senha para a pessoa por um canal seguro.</p>
      <div class="ma-servicos hidden" id="ma-serv">
        <h3>Serviços e valores</h3>
        <p class="muted small" style="margin:0 0 10px">Serviços que o terceirizado faz com valor fixo. Ao direcionar um chamado para ele, você escolhe um destes serviços; o valor entra no fechamento do dia 21.</p>
        <div class="sv-cab"><span>Serviço</span><span>Valor (R$)</span><span></span><span></span></div>
        <div id="sv-lista">${servicos.map(linhaSv).join('')}</div>
        <button type="button" class="btn btn-sm" id="sv-add" style="margin-top:8px">+ Cadastrar serviço</button>
        <p class="small muted" style="margin:8px 0 0">Serviços já usados em chamados não são apagados: desmarque "Ativo" para não oferecê-los mais.</p>
      </div></div>
      <aside class="ma-perms">${aj.html}</aside></div>`, {
      salvar: novo ? 'Criar acesso' : 'Salvar',
      extraRodape: !novo && !eu && pode('acessos.editar') ? '<button class="btn btn-perigo" id="ma-excluir" style="margin-right:auto">Remover acesso</button>' : '',
      onSalvar: async () => { validarFormatos($('#modal'));
        const modo = novo ? $('input[name="ma-modo"]:checked').value : null;
        const s1 = $('#ma-senha').value, s2 = $('#ma-senha2').value;
        if (s1 !== s2) throw new Error('As senhas não conferem');
        const papel = eu ? u.papel : $('#ma-papel').value;
        // confere os serviços antes de gravar qualquer coisa
        const svs = papel !== 'terceirizado' ? [] : $$('#sv-lista .sv-linha').map(l => ({ id: +l.dataset.id || null, descricao: $('.sv-desc', l).value.trim(), valor: $('.sv-valor', l).value.trim(), ativo: $('.sv-ativo input', l).checked }))
          .filter(l => l.id || l.descricao || l.valor).map(l => {
            const v = Number(l.valor.replace(/\./g, '').replace(',', '.'));
            if (!l.descricao) throw new Error('Preencha a descrição de todos os serviços.');
            if (!l.valor || !isFinite(v) || v < 0) throw new Error(`Valor inválido em "${l.descricao}".`);
            return { ...l, valor: Math.round(v * 100) / 100 };
          });
        const corpo = { acao: novo ? 'criar' : 'editar', user_id: u.user_id, nome: $('#ma-nome').value.trim(), email: $('#ma-email').value.trim(),
          papel, cliente_id: perfilDe(papel).tipo === 'cliente' ? +$('#ma-cli').value || null : null, permissoes: eu ? u.permissoes : aj.ler(), modo, senha: modo === 'convite' ? undefined : (s1 || undefined),
          ativo: novo ? true : $('#ma-ativo').checked, site: location.origin + location.pathname };
        const { data, error } = await chamarUsuarios(corpo); await erroFn(error, data);
        const uid = u.user_id || data?.id;
        // terceirizado: empresa e CPF/CNPJ (os outros papéis ficam sem)
        const terc = papel === 'terceirizado', emp = terc ? $('#ma-empresa').value.trim() || null : null, doc = terc ? $('#ma-doc').value.trim() || null : null;
        if (uid && (terc || u.empresa_nome || u.documento)) chk(await sb.from('usuarios').update({ empresa_nome: emp, documento: doc }).eq('user_id', uid));
        if (uid) for (const s of svs) {
          const campos = { user_id: uid, descricao: s.descricao, valor: s.valor, ativo: s.ativo };
          if (s.id) chk(await sb.from('tecnico_servicos').update(campos).eq('id', s.id));
          else chk(await sb.from('tecnico_servicos').insert(campos));
        }
        toast(novo ? (modo === 'convite' ? 'Convite enviado por e-mail' : 'Acesso criado') : 'Acesso salvo'); App.navegar(true);
      }
    });
    m.classList.add('modal-acesso');
    const ligarSv = () => $$('[data-tirar]', m).forEach(b => b.onclick = () => b.closest('.sv-linha').remove());
    $('#sv-add').onclick = () => { $('#sv-lista').insertAdjacentHTML('beforeend', linhaSv({})); ligarSv(); $$('#sv-lista .sv-desc').pop().focus(); };
    ligarSv();
    const ajustar = () => {
      const papel = $('#ma-papel').value, pf = perfilDe(papel), cli = pf.tipo === 'cliente'; $('#ma-cli-campo').classList.toggle('hidden', !cli);
      $('#ma-serv').classList.toggle('hidden', papel !== 'terceirizado');
      $('#ma-papel-tipo').textContent = TIPO_PERFIL[pf.tipo] + (pf.tipo === 'tecnico' ? ' · vê só os chamados direcionados a ele' : pf.tipo === 'cliente' ? ' · vê só a própria empresa' : '');
      aj.ligar(papel);
      $$('.ma-terc', m).forEach(c => c.classList.toggle('hidden', papel !== 'terceirizado'));
      if (papel === 'terceirizado' && !$$('#sv-lista .sv-linha').length) { $('#sv-lista').insertAdjacentHTML('beforeend', linhaSv({})); ligarSv(); }
      const conv = novo && $('input[name="ma-modo"]:checked')?.value === 'convite';
      $('#ma-senha-campo').classList.toggle('hidden', conv); $('#ma-senha2-campo').classList.toggle('hidden', conv);
    };
    // perfis próprios de uma empresa só aparecem para acessos dessa empresa
    $('#ma-cli').onchange = () => { const sel = $('#ma-papel'), v = sel.value;
      sel.innerHTML = opcoes(Permissoes.opcoesPerfil(['equipe', 'tecnico', 'cliente'], u.papel, +$('#ma-cli').value || null), v); if (sel.value !== v) sel.value = 'cliente'; ajustar(); };
    $('#ma-papel').onchange = ajustar; $$('input[name="ma-modo"]').forEach(r => r.onchange = ajustar); ajustar();
    if ($('#ma-excluir')) $('#ma-excluir').onclick = async () => {
      if (!await confirmar(`Remover o acesso de ${u.nome}? O login é apagado.`)) return;
      try { const { data, error } = await chamarUsuarios({ acao: 'excluir', user_id: u.user_id }); await erroFn(error, data); fecharModal(); toast('Acesso removido'); App.navegar(true); } catch (e) { erro(e); }
    };
  },
};

// ---------- faturamento ----------
// Valores com vírgula ou ponto: "0,015", "1.234,56", "890.5"
function numeroBR(txt) {
  let s = String(txt ?? '').replace(/[R$\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}
// Endereço do cadastro de cliente: as partes + "endereco" numa linha só (usada nos relatórios)
// Filiais: campo "Filial" (Matriz + filiais do cliente) que só aparece quando o cliente tem filial
// Nº do ativo: sugere o próximo livre (maior número já usado em impressoras e equipamentos de TI + 1), abaixo do campo
async function sugerirProximoAtivo(campo, proximoFoco) {
  const inp = $(campo); if (!inp || inp.value.trim()) return;
  setTimeout(() => inp.focus(), 120);
  try {
    const [r1, r2] = await Promise.all([sb.from('ativos').select('patrimonio').not('patrimonio', 'is', null), sb.from('equipamentos').select('numero_ativo').not('numero_ativo', 'is', null)]);
    const nums = [...(r1.data || []).map(x => x.patrimonio), ...(r2.data || []).map(x => x.numero_ativo)].map(s => String(s || '').trim()).filter(s => /^\d+$/.test(s));
    if (!nums.length || !document.body.contains(inp)) return;
    const maior = nums.reduce((m, s) => (+s > +m ? s : m)), prox = String(+maior + 1).padStart(maior.length, '0');
    inp.closest('label').insertAdjacentHTML('beforeend', `<button type="button" class="pe-sugestao">Usar o próximo livre: <b>${prox}</b></button>`);
    const b = inp.closest('label').querySelector('.pe-sugestao');
    b.onclick = ev => { ev.preventDefault(); inp.value = prox; b.remove(); $(proximoFoco)?.focus(); };
  } catch { /* sem sugestão */ }
}
async function buscarFiliais(clienteIds) {
  const ids = [...new Set(clienteIds.filter(Boolean).map(Number))];
  return ids.length ? chk(await sb.from('filiais').select('id,cliente_id,nome').in('cliente_id', ids).order('nome')) : [];
}
const campoFilial = id => `<label class="campo hidden" id="${id}-campo">Filial<select id="${id}"></select></label>`;
function encherFilial(id, filiais, clienteId, valor) {
  const l = filiais.filter(f => f.cliente_id === +clienteId), sel = $('#' + id); if (!sel) return;
  sel.innerHTML = '<option value="">Matriz (principal)</option>' + l.map(f => `<option value="${f.id}" ${+valor === f.id ? 'selected' : ''}>${esc(f.nome)}</option>`).join('');
  $('#' + id + '-campo').classList.toggle('hidden', !l.length);
}
const DONO_IMP = { assistech: 'Da Assistech (contrato)', cliente: 'Do cliente' };

// Campos de endereço (cliente "mc", filial "mf"): CEP, Cidade/UF, Rua, Número/Complemento, Bairro
function camposEndereco(p, o = {}) {
  return `<label class="campo">CEP<input id="${p}-cep" data-fmt="cep" inputmode="numeric" placeholder="00000-000 (preenche o resto)" value="${esc(o.cep || '')}"></label>
    <div class="campo mc-duo mc-cid"><label class="campo">Cidade<input id="${p}-cidade" value="${esc(o.cidade || '')}"></label><label class="campo">UF<input id="${p}-uf" maxlength="2" placeholder="AM" value="${esc(o.uf || '')}"></label></div>
    <label class="campo full mc-c2">Rua / avenida<input id="${p}-rua" placeholder="Ex.: Av. Djalma Batista" value="${esc(o.logradouro || (!o.cep && !o.numero ? o.endereco || '' : ''))}"></label>
    <div class="campo mc-duo mc-num"><label class="campo">Número<input id="${p}-numero" placeholder="Nº ou s/n" value="${esc(o.numero || '')}"></label><label class="campo">Complemento<input id="${p}-compl" placeholder="Sala, bloco (se tiver)" value="${esc(o.complemento || '')}"></label></div>
    <label class="campo">Bairro<input id="${p}-bairro" value="${esc(o.bairro || '')}"></label>`;
}
// CEP completo: busca rua, bairro, cidade e UF (ViaCEP) e leva o cursor para o número
function ligarCep(p, cepAtual) {
  let buscado = digitosFmt(cepAtual || '');
  $(`#${p}-cep`).addEventListener('input', async ev => {
    const d = digitosFmt(ev.target.value); if (d.length !== 8 || d === buscado) return; buscado = d;
    try {
      const r = await (await fetch(`https://viacep.com.br/ws/${d}/json/`)).json();
      if (r.erro) return mostrarErroCampo(ev.target, 'CEP não encontrado. Confira o número ou preencha o endereço à mão.');
      mostrarErroCampo(ev.target, '');
      if (r.logradouro) $(`#${p}-rua`).value = r.logradouro;
      if (r.bairro) $(`#${p}-bairro`).value = r.bairro;
      $(`#${p}-cidade`).value = r.localidade || ''; $(`#${p}-uf`).value = r.uf || '';
      ($(`#${p}-rua`).value ? $(`#${p}-numero`) : $(`#${p}-rua`)).focus();
    } catch { toast('Não consegui buscar o CEP agora. Preencha o endereço à mão.', 'erro'); }
  });
  $(`#${p}-uf`).addEventListener('input', ev => { ev.target.value = ev.target.value.replace(/[^a-z]/gi, '').toUpperCase(); });
}
function lerEndereco(p = 'mc') {
  const v = s => $(`#${p}-${s}`).value.trim() || null;
  const e = { cep: v('cep'), logradouro: v('rua'), numero: v('numero'), complemento: v('compl'), bairro: v('bairro'), cidade: v('cidade'), uf: v('uf') };
  const rua = [e.logradouro, e.numero].filter(Boolean).join(', ') + (e.complemento ? ' - ' + e.complemento : '');
  const cid = [e.cidade, e.uf].filter(Boolean).join('/');
  e.endereco = [rua, e.bairro, cid, e.cep ? 'CEP ' + e.cep : ''].filter(Boolean).join(' - ') || null;
  return e;
}

function lerValor(sel, rotulo) {
  const n = numeroBR($(sel).value);
  if (Number.isNaN(n) || (n !== null && n < 0)) throw new Error(`${rotulo}: valor inválido. Use por exemplo 0,015 ou 150,00`);
  return n;
}
function lerPaginas(sel, rotulo) {
  const txt = $(sel).value.trim();
  const n = numeroBR(/^[1-9]\d{0,2}(\.\d{3})+$/.test(txt) ? txt.replace(/\./g, '') : txt);   // "5.000" = cinco mil páginas
  if (n === null) return 0;
  if (Number.isNaN(n) || n < 0 || !Number.isInteger(n)) throw new Error(`${rotulo} é a quantidade de páginas (número inteiro, ex.: 5000). O preço por página vai no campo "Preço por página".`);
  return n;
}
// Formulário do contrato: botão com/sem franquia, campos que aparecem em cada modo e resumo do valor
const modoContrato = () => $('#mc-modo .ativo')?.dataset.modo || 'franquia';
// Cliente sem "Ver valores (R$)": tira da tela o valor do mês e as faturas, deixando só as quantidades de páginas
function ocultarValores(raiz = vista()) {
  $$('.kpi.verde', raiz).forEach(el => el.remove());
  $$('.card', raiz).filter(c => /^Fatura\b/.test($('h3', c)?.textContent.trim() || '')).forEach(el => el.remove());
  $$('table', raiz).forEach(t => {
    const cols = $$('thead th', t).map((th, i) => /R\$|valor|preço/i.test(th.textContent) ? i : -1).filter(i => i >= 0);
    if (cols.length) $$('tr', t).forEach(tr => cols.slice().reverse().forEach(i => tr.children[i]?.remove()));
  });
}
// Sem "contratos.editar": a parte de contrato do cadastro do cliente fica só para leitura (ou some, sem "contratos.ver")
function travarContrato() {
  if (pode('contratos.editar')) return;
  const ve = pode('contratos.ver'), h = $$('#modal .grid-form > h4').find(x => x.textContent.trim() === 'Contrato');
  if (!h) return;
  for (let el = h; el && !el.querySelector('#mc-obs'); el = el.nextElementSibling) {
    if (!ve) { el.classList.add('hidden'); continue; }
    $$('input, select, textarea, button', el).forEach(x => { x.disabled = true; });
  }
  if (ve) h.insertAdjacentHTML('beforeend', ' <span class="selo">só leitura</span>');
}
function ligarContrato() {
  const atualizar = () => {
    const modo = modoContrato();
    $$('[data-so]', $('#mc-modo').closest('.grid-form')).forEach(el => { el.style.display = el.dataset.so === modo ? '' : 'none'; });
    const v = s => { const n = numeroBR($(s).value); return Number.isFinite(n) ? n : 0; };
    const p = s => { const t = $(s).value.trim(); const n = numeroBR(/^[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t); return Number.isFinite(n) ? n : 0; };
    if (modo === 'pagina') {
      $('#mc-resumo').innerHTML = `Sem valor fixo: cada página impressa é cobrada por <b>${fmtPreco(v('#mc-epb'))}</b> (P&B)${v('#mc-ecor') ? ` e <b>${fmtPreco(v('#mc-ecor'))}</b> (colorida)` : ''}.`;
    } else {
      const fpb = p('#mc-fpb') * v('#mc-vfpb'), fcor = p('#mc-fcor') * v('#mc-vfcor');
      $('#mc-resumo').innerHTML = `Valor da franquia: <b>${fmtMoeda(fpb + fcor)}/mês</b>
        <span class="muted">(${fmtNum(p('#mc-fpb'))} × ${fmtPreco(v('#mc-vfpb'))}${fcor ? ` + ${fmtNum(p('#mc-fcor'))} × ${fmtPreco(v('#mc-vfcor'))}` : ''}). Cobrado mesmo que imprima menos; o que passar da franquia sai pelo preço excedente.</span>`;
    }
  };
  $$('#mc-modo button').forEach(b => b.onclick = () => { $$('#mc-modo button').forEach(x => x.classList.toggle('ativo', x === b)); atualizar(); });
  ['#mc-fpb', '#mc-fcor', '#mc-vfpb', '#mc-vfcor', '#mc-epb', '#mc-ecor'].forEach(s => $(s).addEventListener('input', atualizar));
  atualizar();
}
function lerContrato() {
  const a3 = { valor_a3_pb: lerValor('#mc-a3pb', 'Preço por página A3 P&B'), valor_a3_cor: lerValor('#mc-a3cor', 'Preço por página A3 colorida') };
  if (modoContrato() === 'pagina') return { modalidade: 'pagina', ...a3, franquia_pb: 0, franquia_cor: 0, valor_franquia_pb: 0, valor_franquia_cor: 0,
    valor_excedente_pb: lerValor('#mc-epb', 'Preço por página P&B') ?? 0, valor_excedente_cor: lerValor('#mc-ecor', 'Preço por página colorida') ?? 0 };
  return { modalidade: 'franquia', ...a3, franquia_pb: lerPaginas('#mc-fpb', 'Franquia P&B'), franquia_cor: lerPaginas('#mc-fcor', 'Franquia colorida'),
    valor_franquia_pb: lerValor('#mc-vfpb', 'Preço por página da franquia P&B') ?? 0, valor_franquia_cor: lerValor('#mc-vfcor', 'Preço por página da franquia colorida') ?? 0,
    valor_excedente_pb: lerValor('#mc-epb', 'Preço por página excedente P&B') ?? 0, valor_excedente_cor: lerValor('#mc-ecor', 'Preço por página excedente colorida') ?? 0 };
}
const valorFranquia = c => c.modalidade === 'pagina' ? 0 : (c.franquia_pb || 0) * Number(c.valor_franquia_pb || 0) + (c.franquia_cor || 0) * Number(c.valor_franquia_cor || 0);

const valorInput = (v, vazioSeNulo = false) => v === null || v === undefined || (!vazioSeNulo && !Number(v)) ? '' : String(Number(v)).replace('.', ',');
const fmtPreco = v => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 });

// Fatura do período:
//   valor do contrato + valor mensal de cada impressora ativa
// + páginas das impressoras com preço próprio × esse preço
// + páginas das demais acima da franquia × preço excedente do contrato
// Preço da página A3 da impressora: o próprio ou o do contrato; null = A3 conta como página normal
function precoA3(c, e, tipo) {
  const p = tipo === 'pb' ? e.valor_pagina_a3_pb : e.valor_pagina_a3_cor, pc = tipo === 'pb' ? c.valor_a3_pb : c.valor_a3_cor;
  if (p !== null && p !== undefined && p !== '') return Number(p);
  if (e.a3 && pc !== null && pc !== undefined && pc !== '') return Number(pc);
  return null;
}
function calcularFatura(c, cons, eqs = []) {
  const ativas = eqs.filter(e => e.ativo !== false);
  let fixoImp = 0, porPagina = 0, poolPb = 0, poolCor = 0, a3Pb = 0, a3Cor = 0, valorA3 = 0;
  const itens = [];
  for (const e of ativas) fixoImp += Number(e.valor_mensal || 0);
  for (const e of eqs) {
    const x0 = cons.porEq[e.id] || { pb: 0, cor: 0 }, x = { pb: x0.pb || 0, cor: x0.cor || 0 };
    // A3 com preço próprio: sai do P&B/cor normal e é cobrado à parte
    for (const [k, rot, campo] of [['pb', 'A3 P&B', 'a3pb'], ['cor', 'A3 cor', 'a3cor']]) {
      const pag = Math.min(x0[campo] || 0, x[k]), preco = precoA3(c, e, k);
      if (preco === null || !pag) continue;
      const v = pag * preco; x[k] -= pag; porPagina += v; valorA3 += v; if (k === 'pb') a3Pb += pag; else a3Cor += pag;
      itens.push({ e, tipo: rot, pag, preco, valor: v, a3: true });
    }
    const temPb = e.valor_pagina_pb !== null && e.valor_pagina_pb !== undefined, temCor = e.valor_pagina_cor !== null && e.valor_pagina_cor !== undefined;
    if (temPb) { const v = x.pb * Number(e.valor_pagina_pb); porPagina += v; if (x.pb) itens.push({ e, tipo: 'P&B', pag: x.pb, preco: e.valor_pagina_pb, valor: v }); } else poolPb += x.pb;
    if (temCor) { const v = x.cor * Number(e.valor_pagina_cor); porPagina += v; if (x.cor) itens.push({ e, tipo: 'cor', pag: x.cor, preco: e.valor_pagina_cor, valor: v }); } else poolCor += x.cor;
  }
  if (!eqs.length) { poolPb = cons.pb; poolCor = cons.cor; }
  const excPb = Math.max(0, poolPb - (c.franquia_pb || 0)), excCor = Math.max(0, poolCor - (c.franquia_cor || 0));
  const excedente = excPb * Number(c.valor_excedente_pb || 0) + excCor * Number(c.valor_excedente_cor || 0);
  const franquia = valorFranquia(c);
  const fixo = Number(c.valor_mensal || 0) + franquia + fixoImp;
  return { excPb, excCor, excedente, franquia, fixoImp, porPagina, poolPb, poolCor, a3Pb, a3Cor, valorA3, itens, fixo, total: fixo + porPagina + excedente };
}
function tabelaFatura(c, cons, f, eqs = [], rotuloTotal = 'Total do período') {
  const comValor = eqs.filter(e => e.ativo !== false && Number(e.valor_mensal));
  const porPag = c.modalidade === 'pagina', temCor = f.poolCor || c.franquia_cor || Number(c.valor_excedente_cor);
  const linha = (rot, pag, preco) => `<tr><td>${rot}</td><td>${fmtNum(pag)} × ${fmtPreco(preco)} = <b>${fmtMoeda(pag * Number(preco || 0))}</b></td></tr>`;
  return `<table class="tabela-compacta ap-fatura"><tbody>
    <tr><td>Tipo de cobrança</td><td>${porPag ? 'Sem franquia (por página)' : 'Com franquia'}</td></tr>
    ${Number(c.valor_mensal) ? `<tr><td>Valor fixo do contrato</td><td>${fmtMoeda(c.valor_mensal)}</td></tr>` : ''}
    ${comValor.map(e => `<tr><td>Impressora ${esc(nomeEquip(e))}${e.setor ? ' · ' + esc(e.setor) : ''}</td><td>${fmtMoeda(e.valor_mensal)}</td></tr>`).join('')}
    ${f.itens.map(i => `<tr><td>Páginas ${i.tipo} · ${esc(nomeEquip(i.e))}</td><td>${fmtNum(i.pag)} × ${fmtPreco(i.preco)} = <b>${fmtMoeda(i.valor)}</b></td></tr>`).join('')}
    ${porPag ? `${linha('Páginas P&B', f.excPb, c.valor_excedente_pb)}${temCor ? linha('Páginas coloridas', f.excCor, c.valor_excedente_cor) : ''}` : `
    ${linha('Franquia P&B', c.franquia_pb || 0, c.valor_franquia_pb)}
    <tr><td>Páginas P&B impressas</td><td>${fmtNum(f.poolPb)} <span class="muted">de ${fmtNum(c.franquia_pb)} da franquia</span></td></tr>
    ${linha('Excedente P&B', f.excPb, c.valor_excedente_pb)}
    ${temCor ? `${linha('Franquia colorida', c.franquia_cor || 0, c.valor_franquia_cor)}
    <tr><td>Páginas coloridas impressas</td><td>${fmtNum(f.poolCor)} <span class="muted">de ${fmtNum(c.franquia_cor)} da franquia</span></td></tr>
    ${linha('Excedente colorido', f.excCor, c.valor_excedente_cor)}` : ''}`}
    <tr class="ap-total"><td>${rotuloTotal}</td><td>${fmtMoeda(f.total)}</td></tr></tbody></table>`;
}

// ---------- instalador do agente ----------
function salvarArquivo(blob, nome) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// O instalador (.exe) é o mesmo para todos os clientes: na instalação ele pede a chave de instalação do cliente
// Mac e Linux: comando para colar no Terminal (baixa o script do site e instala com a chave do cliente)
function cmdSh(chave) {
  const url = new URL('agente/assisprint-agente.sh', location.origin + location.pathname).href;
  return `curl -fsSL ${url} -o /tmp/assisprint-agente.sh && sudo bash /tmp/assisprint-agente.sh instalar --chave ${chave}`;
}

async function baixarInstaladorExe() {
  const r = await fetch('agente/AssisPrint-Agente.exe?v=' + Date.now());
  if (!r.ok) throw new Error('Não encontrei o instalador no site');
  salvarArquivo(new Blob([await r.arrayBuffer()], { type: 'application/octet-stream' }), 'AssisPrint-Agente.exe');
  toast('Instalador baixado. Rode em cada computador e informe a chave de instalação.');
}

// ============================== Início ==============================
const Tema = {
  aplicar(t) { document.documentElement.dataset.tema = t; localStorage.setItem('tema', t); $$('.btn-tema').forEach(b => { b.textContent = t === 'escuro' ? '☀' : '☾'; }); },
  ligar() { this.aplicar(document.documentElement.dataset.tema === 'escuro' ? 'escuro' : 'claro'); $$('.btn-tema').forEach(b => b.onclick = () => this.aplicar(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro')); },
};
(async function iniciar() {
  Tema.ligar(); Login.ligar();
  $('#ap-sair').onclick = async () => { await sb.auth.signOut({ scope: 'local' }); };
  window.addEventListener('hashchange', () => App.navegar());
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#modal-fundo').classList.contains('hidden')) fecharModal(); });
  let iniciou = false;
  sb.auth.onAuthStateChange((evento, sessao) => {
    if (evento === 'PASSWORD_RECOVERY') setTimeout(modalNovaSenha, 300);
    if (evento === 'SIGNED_OUT') { Est.eu = null; if (Est.canal) sb.removeChannel(Est.canal); Login.mostrar(); return; }
    if (sessao && (!iniciou || evento === 'SIGNED_IN') && !Est.eu) { iniciou = true; setTimeout(() => App.entrar(sessao).catch(erro), 0); }
  });
  const { data } = await sb.auth.getSession();
  if (!data.session) Login.mostrar();
  if (/type=invite/.test(location.hash)) setTimeout(modalNovaSenha, 1200);
})();

// Atualização automática: quando sair uma versão nova do site, a página recarrega sozinha (sem precisar de Ctrl+F5)
(() => {
  const versao = s => (s.match(/assisprint\.js\?v=(\d+)/) || [])[1];
  const atual = versao(document.querySelector('script[src*="assisprint.js"]')?.getAttribute('src') || '');
  if (!atual) return;
  let checando = false;
  const checar = async () => {
    if (checando || document.hidden) return; checando = true;
    try {
      const html = await (await fetch(location.pathname + '?nv=' + Date.now(), { cache: 'no-store' })).text(), nova = versao(html);
      // não recarrega no meio de um formulário aberto
      if (nova && nova !== atual) { if ($('#modal-fundo') && !$('#modal-fundo').classList.contains('hidden')) return; location.reload(); }
    } catch { /* sem internet: tenta depois */ } finally { checando = false; }
  };
  checar(); setInterval(checar, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', checar);
})();
