// Portal › Central de Segurança (só administradores): verificações reais nos dois bancos.
// Sistema Assistech (banco principal) pela sessão do portal; AssisPrint (banco separado) pelo login de administrador
// do AssisPrint aberto neste navegador (o mesmo do Fechamentos). Nada aqui é simulado: o que o sistema não consegue
// verificar sozinho aparece como "conferir no painel".
const SG_TOPO = `<div class="fe-topo"><a href="#/inicio">← Todos os sistemas</a><h1>Central de Segurança</h1></div>`;
const SG_PROJ = { sistema: 'obhheycovxuejftuiwpx', assisprint: 'oixkzrwjpxxlhuymethx' };
const SG_PAINEL = (p, caminho) => `https://supabase.com/dashboard/project/${SG_PROJ[p]}/${caminho}`;
const SG_NOME = { sistema: 'Sistema Assistech', assisprint: 'AssisPrint' };
// funções do AssisPrint liberadas de propósito para quem não entrou (primeiro acesso e aplicativo Android)
const SG_PUBLICAS_OK = ['notificacoes_pendentes', 'remover_dispositivo', 'tem_admin'];
const SG_NIVEIS = { critico: { nome: 'Crítico', peso: 25 }, alto: { nome: 'Alto', peso: 10 }, medio: { nome: 'Médio', peso: 4 }, info: { nome: 'Informativo', peso: 0 } };
const SG_ABAS = [
  ['geral', 'Visão geral', 'Pontuação e o que resolver'],
  ['banco', 'Banco de dados', 'Proteção das tabelas e funções'],
  ['acessos', 'Acessos e MFA', 'Contas, logins e sessões'],
  ['agentes', 'Agentes e integridade', 'Computadores, versões e recusas'],
  ['backups', 'Backups', 'Cópias do banco, código e chaves'],
  ['eventos', 'Eventos', 'Linha do tempo de segurança'],
];
const sgData = s => s ? new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
const sgHa = s => {
  if (!s) return 'nunca';
  const m = Math.round((Date.now() - new Date(s)) / 60000);
  return m < 60 ? `há ${Math.max(m, 0)} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} dias`;
};
const sgNav = ua => !ua ? '—' : /PowerShell/i.test(ua) ? 'Agente (PowerShell)' : /okhttp|Android/i.test(ua) ? 'Android' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : /curl/i.test(ua) ? 'curl' : ua.slice(0, 40);
const sgLista = a => a.map(x => `<code>${esc(x)}</code>`).join(', ');

const Seguranca = {
  aba: 'geral', dados: null,

  async tela(p) {
    Portal.mostrar();
    const v = $('#portal-vista'); v.classList.remove('qd-modo'); v.style.removeProperty('--qd-cor');
    if (!Portal.ehAdmin()) { v.innerHTML = `${SG_TOPO}<div class="card card-pad fe-aviso"><h3>Sem permissão</h3><p>A Central de Segurança é só para administradores.</p></div>`; return; }
    if (p?.get('aba')) this.aba = p.get('aba');
    if (!SG_ABAS.some(a => a[0] === this.aba)) this.aba = 'geral';
    v.innerHTML = `${SG_TOPO}<div class="fe-layout">
        <aside class="card fe-lado">
          <div class="fe-lado-tit">Central de Segurança</div>
          ${SG_ABAS.map(([id, nome, sub]) => `<a href="#/seguranca?aba=${id}" class="${this.aba === id ? 'ativo' : ''}">${nome}<small>${sub}</small></a>`).join('')}
          <div class="fe-lado-rodape" id="sg-rodape">Verificando…</div>
        </aside>
        <section class="fe-conteudo" id="sg-conteudo"><div class="vazio">Verificando os dois bancos…</div></section></div>`;
    try {
      if (!this.dados || p?.get('novo')) this.dados = await this.carregar();
      this.rodape();
      this[this.aba]();
    } catch (e) { erro(e); $('#sg-conteudo').innerHTML = `<div class="vazio">Não foi possível verificar: ${esc(e.message)}</div>`; }
  },

  async carregar() {
    const d = { em: new Date(), sistema: null, assisprint: null, apErro: null, apLogin: null };
    const r = await sb.rpc('seguranca_resumo');
    if (r.error) throw new Error(r.error.message);
    d.sistema = r.data;
    const sbA = apCliente();
    const { data: { session } } = await sbA.auth.getSession();
    if (!session) d.apErro = 'login';
    else {
      d.apLogin = session.user.email;
      const a = await sbA.rpc('seguranca_resumo');
      if (a.error) d.apErro = /administradores/i.test(a.error.message) ? 'admin' : a.error.message; else d.assisprint = a.data;
    }
    d.achados = this.achados(d);
    return d;
  },

  rodape() {
    const d = this.dados;
    $('#sg-rodape').innerHTML = `Verificado ${d.em.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
      <button class="btn-link" id="sg-novo">verificar de novo</button>
      ${d.apLogin ? `<span>AssisPrint: ${esc(d.apLogin)}</span><button class="btn-link" id="sg-trocar">trocar login</button>` : ''}`;
    $('#sg-novo').onclick = () => { this.dados = null; App.navegar(); };
    $('#sg-trocar') && ($('#sg-trocar').onclick = async () => { await apCliente().auth.signOut({ scope: 'local' }); this.dados = null; App.navegar(); });
  },

  // ---------- regras: o que cada verificação significa ----------
  achados(d) {
    const out = [], add = (nivel, area, banco, titulo, detalhe, acao) => out.push({ nivel, area, banco, titulo, detalhe, acao });
    for (const b of ['sistema', 'assisprint']) {
      const r = d[b]; if (!r) continue;
      const nome = SG_NOME[b];
      if (r.banco.sem_rls.length) add('critico', 'Banco de dados', b, `Tabelas sem proteção (RLS) no ${nome}`, `Qualquer pessoa com a chave pública pode ler ou alterar: ${sgLista(r.banco.sem_rls)}.`, 'Ligar o RLS e criar as regras de acesso dessas tabelas.');
      const pub = r.funcoes.publicas.filter(f => b !== 'assisprint' || !SG_PUBLICAS_OK.includes(f));
      if (pub.length) add('alto', 'Banco de dados', b, `Funções que rodam sem login no ${nome}`, `Podem ser chamadas por quem não entrou no sistema: ${sgLista(pub)}.`, 'Fechar para quem não fez login (revoke execute from anon).');
      if (r.funcoes.gatilhos_expostos.length) add('medio', 'Banco de dados', b, `Funções internas chamáveis pela internet no ${nome}`, sgLista(r.funcoes.gatilhos_expostos), 'Fechar a execução direta (só devem rodar como gatilho).');
      if (r.funcoes.sem_search_path.length) add('medio', 'Banco de dados', b, `Funções privilegiadas sem caminho fixo no ${nome}`, sgLista(r.funcoes.sem_search_path), 'Definir search_path nessas funções.');
      if ((r.visoes_sem_invoker || []).length) add('alto', 'Banco de dados', b, `Visões que ignoram as regras de acesso no ${nome}`, sgLista(r.visoes_sem_invoker), 'Criar as visões com security_invoker.');
      const ac = r.acessos;
      if (ac.admins && ac.com_mfa < ac.admins) add('medio', 'Acessos', b, `Administradores sem verificação em duas etapas no ${nome}`, `${ac.com_mfa} de ${ac.admins} administrador(es) com MFA. Hoje o login é só e-mail e senha.`, 'Ligar MFA (aplicativo autenticador) no login dos administradores.');
      if (ac.sem_entrar_90d) add('medio', 'Acessos', b, `Contas ativas sem uso no ${nome}`, `${ac.sem_entrar_90d} conta(s) liberada(s) sem entrar há mais de 90 dias (ou nunca).`, 'Desativar quem não usa mais o sistema.');
      if (ac.contas - ac.confirmadas) add('info', 'Acessos', b, `Convites não aceitos no ${nome}`, `${ac.contas - ac.confirmadas} conta(s) ainda sem e-mail confirmado.`, 'Reenviar o convite ou excluir.');
      if (!this.feito(b, 'senhas')) add('medio', 'Acessos', b, `Proteção contra senhas vazadas desligada no ${nome}`, 'O Supabase pode recusar senhas que já vazaram na internet (lista HaveIBeenPwned). Não dá para ligar pelo sistema.', `<a href="${SG_PAINEL(b, 'auth/protection')}" target="_blank" rel="noopener">Abrir Authentication › Attack Protection</a> e ligar "Leaked password protection". <button class="btn-link" data-feito="${b}:senhas">Já liguei</button>`);
      if (r.buckets_publicos.length) add('info', 'Banco de dados', b, `Arquivos públicos no ${nome}`, `Pastas abertas por link: ${sgLista(r.buckets_publicos)} (fotos).`, 'Normal para fotos; os anexos dos chamados ficam numa pasta privada. Não guardar documentos nessas pastas.');
    }
    const ag = d.assisprint?.agentes;
    if (ag) {
      if (ag.recusas_24h) add('alto', 'Agentes', 'assisprint', 'Computadores tentando enviar dados com token recusado', `${ag.recusas_24h} tentativa(s) recusada(s) nas últimas 24 h. Veja os IPs em Agentes e integridade.`, 'Reinstalar o agente nesses computadores ou bloquear o IP se não for de um cliente.');
      if (ag.desatualizados) add('medio', 'Agentes', 'assisprint', 'Agentes desatualizados', `${ag.desatualizados} computador(es) abaixo da versão ${esc(ag.versao_publicada || '')}.`, 'Eles atualizam sozinhos na próxima hora em que estiverem ligados; se continuar, reinstalar.');
      if (ag.parados_3d) add('medio', 'Agentes', 'assisprint', 'Agentes sem contato há mais de 3 dias', `${ag.parados_3d} computador(es).`, 'Conferir se o computador foi desligado, formatado ou trocado.');
      const v = d.assisprint.versoes[0];
      if (v && !v.assinada) add('critico', 'Agentes', 'assisprint', 'Versão do agente sem assinatura', `A versão ${esc(v.versao)} não tem assinatura válida.`, 'Publicar de novo com o publicar-atualizacao.ps1.');
    }
    if (!this.feito('geral', 'chaves')) add('medio', 'Backups', 'assisprint', 'Chaves de assinatura do agente só neste computador', 'As chaves que assinam as atualizações do agente ficam na pasta Documentos\\assisprint deste computador. Se o computador estragar, não dá para publicar novas versões.', 'Guardar uma cópia num pendrive ou cofre de senhas (nunca no GitHub). <button class="btn-link" data-feito="geral:chaves">Já tenho cópia</button>');
    const ordem = Object.keys(SG_NIVEIS);
    return out.sort((a, b) => ordem.indexOf(a.nivel) - ordem.indexOf(b.nivel));
  },
  feito(b, k) { return localStorage.getItem(`sg-feito:${b}:${k}`) === '1'; },
  ligarFeito(raiz) {
    raiz.querySelectorAll('[data-feito]').forEach(bt => bt.onclick = () => { localStorage.setItem('sg-feito:' + bt.dataset.feito, '1'); this.dados.achados = this.achados(this.dados); this[this.aba](); toast('Marcado como resolvido.'); });
  },

  cab(titulo, sub) { return `<div class="fe-cab"><div><h2>${titulo}</h2><p class="muted">${sub}</p></div></div>`; },
  semAp() {
    const e = this.dados.apErro; if (!e) return '';
    if (e === 'login' || e === 'admin') return `<div class="card card-pad sg-ap">
        <b>${e === 'login' ? 'Entre no AssisPrint para incluir o banco dele' : 'O login aberto não é administrador do AssisPrint'}</b>
        <p class="muted">O AssisPrint é um banco separado. Use o seu login de administrador do AssisPrint.</p>
        <form id="sg-ap-form" class="sg-ap-form"><input id="sg-ap-email" type="email" placeholder="E-mail" autocomplete="username" required>
        <input id="sg-ap-senha" type="password" placeholder="Senha" autocomplete="current-password" required><button class="btn btn-primario">Entrar</button></form></div>`;
    return `<div class="card card-pad sg-ap"><b>AssisPrint não verificado</b><p class="muted">${esc(e)}</p></div>`;
  },
  ligarAp() {
    const f = $('#sg-ap-form'); if (!f) return;
    f.onsubmit = async ev => {
      ev.preventDefault(); const bt = ev.submitter; bt.disabled = true;
      try {
        const sbA = apCliente();
        if (this.dados.apErro === 'admin') await sbA.auth.signOut({ scope: 'local' });
        const { error } = await sbA.auth.signInWithPassword({ email: $('#sg-ap-email').value.trim(), password: $('#sg-ap-senha').value });
        if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message);
        this.dados = null; App.navegar();
      } catch (e) { erro(e); bt.disabled = false; }
    };
  },
  pinta(html) { const c = $('#sg-conteudo'); c.innerHTML = html; this.ligarAp(); this.ligarFeito(c); },
  achadoHtml(a) {
    return `<div class="sg-achado sg-${a.nivel}"><span class="sg-nivel">${SG_NIVEIS[a.nivel].nome}</span>
      <div><b>${esc(a.titulo)}</b><p>${a.detalhe}</p>${a.acao ? `<p class="sg-acao">→ ${a.acao}</p>` : ''}</div></div>`;
  },
  okHtml(t) { return `<div class="sg-achado sg-ok"><span class="sg-nivel">OK</span><div><b>${t}</b></div></div>`; },

  // ---------- Visão geral ----------
  geral() {
    const d = this.dados, ach = d.achados;
    const n = k => ach.filter(a => a.nivel === k).length;
    const pont = Math.max(0, 100 - ach.reduce((s, a) => s + SG_NIVEIS[a.nivel].peso, 0));
    const cor = pont >= 80 ? 'var(--verde)' : pont >= 60 ? 'var(--amarelo)' : 'var(--vermelho)';
    const contas = ['sistema', 'assisprint'].map(b => d[b]?.acessos).filter(Boolean);
    const tot = contas.reduce((s, a) => s + a.contas, 0), mfa = contas.reduce((s, a) => s + a.com_mfa, 0);
    const ag = d.assisprint?.agentes;
    const areas = ['Banco de dados', 'Acessos', 'Agentes', 'Backups'];
    const porArea = areas.map(ar => ({ ar, q: ach.filter(a => a.area === ar && a.nivel !== 'info').length }));
    const max = Math.max(1, ...porArea.map(x => x.q));
    const fatias = ['critico', 'alto', 'medio', 'info'].map(k => ({ k, q: n(k) })).filter(x => x.q);
    const totF = fatias.reduce((s, x) => s + x.q, 0);
    let acc = 0;
    const grad = totF ? fatias.map(x => { const ini = acc; acc += x.q / totF * 360; return `var(--sg-${x.k}) ${ini}deg ${acc}deg`; }).join(', ') : 'var(--verde) 0deg 360deg';
    this.pinta(`${this.cab('Visão geral', 'Verificações reais feitas agora no banco do Sistema Assistech e no do AssisPrint.')}
      ${this.semAp()}
      <div class="sg-kpis">
        <div class="card sg-kpi sg-pont"><div class="sg-anel" style="--p:${pont};--c:${cor}"><span>${pont}</span></div><div><b>Pontuação</b><small>100 = nada pendente</small></div></div>
        <div class="card sg-kpi"><span class="sg-num" style="color:var(--sg-critico)">${n('critico')}</span><small>Críticos</small></div>
        <div class="card sg-kpi"><span class="sg-num" style="color:var(--sg-alto)">${n('alto')}</span><small>Altos</small></div>
        <div class="card sg-kpi"><span class="sg-num" style="color:var(--sg-medio)">${n('medio')}</span><small>Médios</small></div>
        <div class="card sg-kpi"><span class="sg-num">${mfa}/${tot}</span><small>Contas com MFA</small></div>
        <div class="card sg-kpi"><span class="sg-num">${ag ? ag.ativos_24h + '/' + ag.computadores : '—'}</span><small>Agentes ativos (24 h)</small></div>
        <div class="card sg-kpi"><span class="sg-num" style="${ag?.recusas_24h ? 'color:var(--sg-alto)' : ''}">${ag ? ag.recusas_24h : '—'}</span><small>Tentativas recusadas (24 h)</small></div>
      </div>
      <div class="sg-graficos">
        <div class="card card-pad"><h3 class="sg-h3">Pendências por área</h3>
          ${porArea.map(x => `<div class="sg-barra"><span>${x.ar}</span><div><i style="width:${x.q / max * 100}%"></i></div><b>${x.q}</b></div>`).join('')}</div>
        <div class="card card-pad"><h3 class="sg-h3">Distribuição por gravidade</h3>
          <div class="sg-rosca-wrap"><div class="sg-rosca" style="background:conic-gradient(${grad})"><span>${ach.length}</span></div>
          <ul class="sg-legenda">${['critico', 'alto', 'medio', 'info'].map(k => `<li><i style="background:var(--sg-${k})"></i>${SG_NIVEIS[k].nome}<b>${n(k)}</b></li>`).join('')}</ul></div></div>
      </div>
      <h3 class="sg-h3 sg-mt">O que resolver</h3>
      ${ach.length ? ach.map(a => this.achadoHtml(a)).join('') : this.okHtml('Nenhuma pendência encontrada.')}`);
  },

  // ---------- Banco de dados ----------
  banco() {
    const d = this.dados;
    const bloco = b => {
      const r = d[b]; if (!r) return '';
      const pub = r.funcoes.publicas;
      const lin = (ok, t, det) => `<tr><td>${ok ? '<span class="sg-tag sg-tag-ok">OK</span>' : '<span class="sg-tag sg-tag-ruim">Atenção</span>'}</td><td>${t}</td><td class="muted">${det}</td></tr>`;
      return `<div class="card card-pad sg-mb"><h3 class="sg-h3">${SG_NOME[b]}</h3><div class="tabela-wrap"><table class="tabela"><tbody>
        ${lin(!r.banco.sem_rls.length, `Tabelas com RLS (regras de acesso por linha)`, r.banco.sem_rls.length ? 'Sem RLS: ' + sgLista(r.banco.sem_rls) : `Todas as ${r.banco.tabelas} tabelas protegidas`)}
        ${lin(true, 'Tabelas fechadas para o navegador', r.banco.rls_sem_politica.length ? 'Só o servidor acessa: ' + sgLista(r.banco.rls_sem_politica) : 'Nenhuma')}
        ${b === 'sistema' ? lin(!r.visoes_sem_invoker.length, 'Visões respeitam as regras de acesso', r.visoes_sem_invoker.length ? sgLista(r.visoes_sem_invoker) : 'Todas') : ''}
        ${lin(pub.every(f => b === 'assisprint' && SG_PUBLICAS_OK.includes(f)), 'Funções que rodam sem login', pub.length ? sgLista(pub) + (b === 'assisprint' ? ' (de propósito: primeiro acesso e aplicativo Android)' : '') : 'Nenhuma')}
        ${lin(!r.funcoes.gatilhos_expostos.length, 'Funções internas (gatilhos) fechadas', r.funcoes.gatilhos_expostos.length ? sgLista(r.funcoes.gatilhos_expostos) : `Todas fechadas`)}
        ${lin(!r.funcoes.sem_search_path.length, 'Funções privilegiadas com caminho fixo', `${r.funcoes.definer} função(ões) privilegiada(s)` + (r.funcoes.sem_search_path.length ? ' · sem: ' + sgLista(r.funcoes.sem_search_path) : ', todas com caminho fixo'))}
        ${lin(true, 'Arquivos públicos', r.buckets_publicos.length ? sgLista(r.buckets_publicos) : 'Nenhum')}
      </tbody></table></div></div>`;
    };
    const ach = d.achados.filter(a => a.area === 'Banco de dados' && a.nivel !== 'info');
    this.pinta(`${this.cab('Banco de dados', 'Equivale à análise de vulnerabilidades: o que alguém de fora conseguiria acessar com a chave pública do site.')}
      ${ach.map(a => this.achadoHtml(a)).join('')}${bloco('sistema')}${this.semAp()}${bloco('assisprint')}
      <p class="muted sg-nota">O site fica no GitHub Pages (só arquivos, sem servidor próprio) e os dados no Supabase. Por isso não há firewall nem antivírus de servidor para controlar aqui: a proteção é feita pelas regras acima e pelo login.</p>`);
  },

  // ---------- Acessos e MFA ----------
  acessos() {
    const d = this.dados;
    const bloco = b => {
      const r = d[b]; if (!r) return '';
      const a = r.acessos;
      const lista = [...a.lista].sort((x, y) => new Date(y.ultimo_login || 0) - new Date(x.ultimo_login || 0));
      return `<div class="card card-pad sg-mb"><h3 class="sg-h3">${SG_NOME[b]} <small class="muted">${a.contas} conta(s) · ${a.admins} administrador(es) · ${a.com_mfa} com MFA</small></h3>
        <div class="tabela-wrap"><table class="tabela"><thead><tr><th>Pessoa</th><th>Perfil</th><th>Último login</th><th>MFA</th><th class="num">Sessões abertas</th><th>Situação</th></tr></thead><tbody>
        ${lista.map(u => `<tr><td><b>${esc(u.nome || '—')}</b><br><small class="muted">${esc(u.email || '')}</small></td><td>${esc(u.papel || '—')}</td>
          <td title="${sgData(u.ultimo_login)}">${sgHa(u.ultimo_login)}</td><td>${u.mfa ? '<span class="sg-tag sg-tag-ok">Sim</span>' : '<span class="sg-tag">Não</span>'}</td>
          <td class="num">${u.sessoes}</td><td>${u.ativo ? 'Ativo' : '<span class="muted">Bloqueado / pendente</span>'}</td></tr>`).join('')}
        </tbody></table></div></div>`;
    };
    const ach = d.achados.filter(a => a.area === 'Acessos');
    this.pinta(`${this.cab('Acessos e MFA', 'Quem pode entrar, quando entrou por último e quem tem verificação em duas etapas.')}
      ${ach.map(a => this.achadoHtml(a)).join('')}${bloco('sistema')}${this.semAp()}${bloco('assisprint')}`);
  },

  // ---------- Agentes e integridade ----------
  agentes() {
    const d = this.dados, r = d.assisprint;
    if (!r) { this.pinta(`${this.cab('Agentes e integridade', 'Os agentes instalados nos computadores dos clientes enviam dados para o AssisPrint.')}${this.semAp()}`); return; }
    const ag = r.agentes;
    const ach = d.achados.filter(a => a.area === 'Agentes');
    this.pinta(`${this.cab('Agentes e integridade', 'Cada computador tem um token próprio; as atualizações do agente são criptografadas e assinadas.')}
      ${ach.length ? ach.map(a => this.achadoHtml(a)).join('') : this.okHtml('Agentes em dia e nenhuma tentativa recusada.')}
      <div class="sg-kpis sg-mb">
        <div class="card sg-kpi"><span class="sg-num">${ag.computadores}</span><small>Computadores com agente</small></div>
        <div class="card sg-kpi"><span class="sg-num">${ag.ativos_24h}</span><small>Ativos nas últimas 24 h</small></div>
        <div class="card sg-kpi"><span class="sg-num">${ag.parados_3d}</span><small>Sem contato há 3+ dias</small></div>
        <div class="card sg-kpi"><span class="sg-num">${ag.bloqueados}</span><small>Bloqueados</small></div>
        <div class="card sg-kpi"><span class="sg-num">${esc(ag.versao_publicada || '—')}</span><small>Versão publicada</small></div>
      </div>
      <div class="sg-graficos">
        <div class="card card-pad"><h3 class="sg-h3">Computadores por versão</h3>
          ${Object.entries(ag.por_versao).map(([v, q]) => `<div class="sg-barra"><span>${esc(v)}</span><div><i style="width:${q / Math.max(1, ag.computadores) * 100}%"></i></div><b>${q}</b></div>`).join('') || '<p class="muted">Nenhum.</p>'}</div>
        <div class="card card-pad"><h3 class="sg-h3">Versões publicadas</h3><div class="tabela-wrap"><table class="tabela"><thead><tr><th>Versão</th><th class="num">Liberada</th><th>Assinatura</th><th>Publicada</th></tr></thead><tbody>
          ${r.versoes.slice(0, 6).map(v => `<tr><td><b>${esc(v.versao)}</b></td><td class="num">${v.percentual}%</td><td>${v.assinada ? '<span class="sg-tag sg-tag-ok">Válida</span>' : '<span class="sg-tag sg-tag-ruim">Ausente</span>'} <small class="muted" title="${esc(v.sha256 || '')}">${esc((v.sha256 || '').slice(0, 10))}…</small></td><td>${sgData(v.publicado_em)}</td></tr>`).join('')}
          </tbody></table></div></div>
      </div>
      <div class="card card-pad sg-mt"><h3 class="sg-h3">Tentativas recusadas (7 dias)</h3>
        ${ag.recusas.length ? `<div class="tabela-wrap"><table class="tabela"><thead><tr><th>IP</th><th>Motivo</th><th class="num">Vezes</th><th>Primeira</th><th>Última</th><th>Origem</th></tr></thead><tbody>
          ${ag.recusas.map(x => `<tr><td><code>${esc(x.ip || '—')}</code></td><td>${esc(x.motivo || '')}</td><td class="num">${x.vezes}</td><td>${sgData(x.primeira)}</td><td>${sgData(x.ultima)}</td><td>${esc(sgNav(x.user_agent))}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="muted">Nenhuma. (O registro das recusas começou em 22/12/2026.)</p>'}</div>`);
  },

  // ---------- Backups ----------
  backups() {
    const d = this.dados;
    const card = (ok, t, det, link) => `<div class="card card-pad sg-bk"><span class="sg-tag ${ok === true ? 'sg-tag-ok' : ok === false ? 'sg-tag-ruim' : ''}">${ok === true ? 'OK' : ok === false ? 'Atenção' : 'Conferir'}</span><div><b>${t}</b><p class="muted">${det}</p>${link || ''}</div></div>`;
    const ach = d.achados.filter(a => a.area === 'Backups');
    this.pinta(`${this.cab('Backups', 'O que tem cópia e onde. O sistema não consegue ler as configurações de backup do Supabase, então esses itens ficam para conferir.')}
      ${ach.map(a => this.achadoHtml(a)).join('')}
      ${card(null, 'Banco do Sistema Assistech (Supabase)', 'As cópias automáticas dependem do plano do Supabase (no plano gratuito não há cópia para baixar).', `<a href="${SG_PAINEL('sistema', 'database/backups/scheduled')}" target="_blank" rel="noopener">Abrir Database › Backups</a>`)}
      ${card(null, 'Banco do AssisPrint (Supabase)', 'Chamados, impressoras, leituras, clientes e agentes. Mesma regra do plano.', `<a href="${SG_PAINEL('assisprint', 'database/backups/scheduled')}" target="_blank" rel="noopener">Abrir Database › Backups</a>`)}
      ${card(true, 'Código do site e do agente (GitHub)', 'Todo o código, as telas e as mudanças do banco (migrações) ficam no GitHub com o histórico de cada versão.', '')}
      ${d.assisprint ? card(true, 'Pacotes do agente', `${d.assisprint.versoes.length} versão(ões) guardada(s) no banco, criptografadas e assinadas.`, '') : ''}
      ${card(this.feito('geral', 'chaves') || null, 'Chaves de assinatura do agente', 'Ficam só neste computador (Documentos\\assisprint). Mantenha uma cópia fora dele, nunca no GitHub.', '')}`);
  },

  // ---------- Eventos ----------
  eventos() {
    const d = this.dados, ev = [];
    for (const b of ['sistema', 'assisprint']) for (const s of d[b]?.sessoes || [])
      ev.push({ em: s.em, tipo: 'Login', sis: SG_NOME[b], quem: s.nome || s.email, det: `${sgNav(s.user_agent)} · IP ${s.ip || '—'} · último uso ${sgHa(s.uso)}` });
    for (const e of d.assisprint?.agentes.eventos || [])
      ev.push({ em: e.em, tipo: { instalado: 'Agente instalado', removido: 'Agente removido', recusado: 'Chave recusada' }[e.acao] || e.acao, sis: 'AssisPrint', quem: e.maquina, det: `${e.cliente || ''} · IP ${e.ip || '—'}`, ruim: e.acao === 'recusado' });
    for (const r of d.assisprint?.agentes.recusas || [])
      ev.push({ em: r.ultima, tipo: 'Token recusado', sis: 'AssisPrint', quem: r.ip, det: `${r.motivo} · ${r.vezes}× desde ${sgData(r.primeira)}`, ruim: true });
    ev.sort((a, b) => new Date(b.em) - new Date(a.em));
    this.pinta(`${this.cab('Eventos', 'Logins, instalações do agente e tentativas recusadas, do mais novo para o mais antigo.')}${this.semAp()}
      <div class="card"><div class="tabela-wrap"><table class="tabela"><thead><tr><th>Quando</th><th>Evento</th><th>Sistema</th><th>Quem / onde</th><th>Detalhe</th></tr></thead><tbody>
      ${ev.slice(0, 120).map(e => `<tr><td>${sgData(e.em)}</td><td>${e.ruim ? `<span class="sg-tag sg-tag-ruim">${esc(e.tipo)}</span>` : esc(e.tipo)}</td><td>${e.sis}</td><td>${esc(e.quem || '—')}</td><td class="muted">${esc(e.det)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum evento.</td></tr>'}
      </tbody></table></div></div>`);
  },
};
