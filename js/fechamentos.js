// Gestão Comercial › Fechamentos: fechamento de fornecedores (técnicos terceirizados do AssisPrint), feito todo dia 21.
// Lê o banco do AssisPrint (projeto separado) com o login do AssisPrint: aproveita a sessão já aberta neste navegador
// (mesmo endereço do site) ou pede o login do AssisPrint aqui mesmo. Só administradores do AssisPrint veem os valores.
const AP_URL = 'https://oixkzrwjpxxlhuymethx.supabase.co';
const AP_CHAVE = 'sb_publishable_2iPVrojpRWkB97-_XSMz1w_LeqOFOg1';   // chave "publishable" do AssisPrint (pública; o acesso é protegido pelo login e pelo RLS)
let apSb = null;
const apCliente = () => apSb ||= supabase.createClient(AP_URL, AP_CHAVE, { auth: { persistSession: true, autoRefreshToken: true } });
const apChk = r => { if (r.error) throw new Error(r.error.message); return r.data; };
const numChF = id => 'Nº ' + String(id).padStart(4, '0');
const isoDia = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dataBR = s => s ? s.split('-').reverse().join('/') : '';
const valorBR = s => { const v = Number(String(s || '').trim().replace(/\./g, '').replace(',', '.')); return isFinite(v) ? Math.round(v * 100) / 100 : NaN; };

// Período padrão: do dia 21 do mês anterior ao dia 20 deste mês (antes do dia 21, o ciclo que está correndo)
function periodoPadrao(hoje = new Date()) {
  const ate = new Date(hoje.getFullYear(), hoje.getMonth() + (hoje.getDate() >= 21 ? 0 : -1), 20);
  const de = new Date(ate.getFullYear(), ate.getMonth() - 1, 21);
  return { de: isoDia(de), ate: isoDia(ate) };
}

// Fechamentos é um sistema próprio do portal (como Quadros): desenha dentro da área do portal
const FE_TOPO = `<div class="fe-topo"><a href="#/inicio">← Todos os sistemas</a><h1>Fechamentos</h1></div>`;
function feVista() { const v = $('#portal-vista'); v.classList.remove('qd-modo'); v.style.removeProperty('--qd-cor'); return v; }

const Fechamentos = {
  estado: { aba: 'fornecedores', tecnico: '', ...periodoPadrao() },

  async tela(p) {
    Portal.mostrar();
    if (p?.get('aba')) this.estado.aba = p.get('aba');
    const sbA = apCliente();
    const { data: { session } } = await sbA.auth.getSession();
    if (!session) return this.login();
    const eu = apChk(await sbA.from('usuarios').select('nome,papel,ativo').eq('user_id', session.user.id).maybeSingle());
    if (!eu?.ativo || eu.papel !== 'admin') {
      feVista().innerHTML = `${FE_TOPO}<div class="card card-pad fe-aviso"><h3>Sem permissão</h3><p>O login <b>${esc(session.user.email)}</b> não é administrador do AssisPrint. O fechamento de fornecedores é feito pelo responsável pelos técnicos.</p>
        <button class="btn" id="fe-sair">Entrar com outro login do AssisPrint</button></div>`;
      $('#fe-sair').onclick = async () => { await sbA.auth.signOut({ scope: 'local' }); App.navegar(); };
      return;
    }
    this.eu = { ...eu, id: session.user.id };
    feVista().innerHTML = `${FE_TOPO}<div class="fe-layout">
        <aside class="card fe-lado">
          <div class="fe-lado-tit">Fechamentos</div>
          <a href="#/fechamentos?aba=fornecedores" class="${this.estado.aba === 'fornecedores' ? 'ativo' : ''}">Fechamento de fornecedores<small>Técnicos terceirizados · dia 21</small></a>
          <a href="#/fechamentos?aba=emitidos" class="${this.estado.aba === 'emitidos' ? 'ativo' : ''}">Fechamentos emitidos<small>Histórico e reimpressão</small></a>
          <div class="fe-lado-rodape">AssisPrint · ${esc(eu.nome)}<button class="btn-link" id="fe-trocar">trocar login</button></div>
        </aside>
        <section class="fe-conteudo" id="fe-conteudo"><div class="vazio">Carregando…</div></section></div>`;
    $('#fe-trocar').onclick = async () => { await sbA.auth.signOut({ scope: 'local' }); App.navegar(); };
    try { if (this.estado.aba === 'emitidos') await this.emitidos(); else await this.fornecedores(); }
    catch (e) { erro(e); $('#fe-conteudo').innerHTML = `<div class="vazio">Não foi possível carregar: ${esc(e.message)}</div>`; }
  },

  login() {
    feVista().innerHTML = `${FE_TOPO}<div class="card card-pad fe-login"><h3>Entrar no AssisPrint</h3>
      <p class="muted">Os chamados e os valores dos técnicos terceirizados ficam no AssisPrint. Entre com o seu login de administrador do AssisPrint.</p>
      <form id="fe-form"><label class="campo">E-mail<input id="fe-email" type="email" autocomplete="username" required></label>
      <label class="campo">Senha<input id="fe-senha" type="password" autocomplete="current-password" required></label>
      <button class="btn btn-primario" type="submit">Entrar</button></form></div>`;
    $('#fe-form').onsubmit = async ev => {
      ev.preventDefault(); const b = ev.submitter; b.disabled = true;
      try {
        const { error } = await apCliente().auth.signInWithPassword({ email: $('#fe-email').value.trim(), password: $('#fe-senha').value });
        if (error) throw new Error(/invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message);
        App.navegar();
      } catch (e) { erro(e); b.disabled = false; }
    };
  },

  // ---------- Fechamento de fornecedores ----------
  async fornecedores() {
    const sbA = apCliente(), st = this.estado;
    const tecs = apChk(await sbA.from('usuarios').select('user_id,nome,ativo').eq('papel', 'terceirizado').order('nome'));
    if (!st.tecnico && tecs.length) st.tecnico = tecs[0].user_id;
    const alvo = $('#fe-conteudo');
    const filtros = `<div class="card card-pad fe-filtros">
        <label class="campo">Técnico terceirizado<select id="fe-tec">${tecs.map(t => `<option value="${t.user_id}" ${t.user_id === st.tecnico ? 'selected' : ''}>${esc(t.nome)}${t.ativo ? '' : ' (bloqueado)'}</option>`).join('') || '<option value="">Nenhum terceirizado cadastrado</option>'}</select></label>
        <label class="campo">De<input type="date" id="fe-de" value="${st.de}"></label>
        <label class="campo">Até<input type="date" id="fe-ate" value="${st.ate}"></label>
        <button class="btn" id="fe-padrao" title="Do dia 21 do mês anterior ao dia 20">Ciclo do dia 21</button></div>`;
    if (!tecs.length) { alvo.innerHTML = `<div class="fe-cab"><h2>Fechamento de fornecedores</h2></div>${filtros}<div class="card vazio">Nenhum técnico terceirizado no AssisPrint. Cadastre em AssisPrint › Acessos (papel "Técnico terceirizado").</div>`; return; }
    const fim = new Date(st.ate + 'T23:59:59'), ini = new Date(st.de + 'T00:00:00');
    const [chs, fechs] = await Promise.all([
      sbA.from('chamados').select('id,tipo,descricao,cliente_id,concluido_em,servico_desc,servico_valor,atendente_nome')
        .eq('atendente_id', st.tecnico).eq('status', 'Concluído').gte('concluido_em', ini.toISOString()).lte('concluido_em', fim.toISOString()).order('concluido_em').then(apChk),
      sbA.from('fechamentos').select('id,de,ate,created_at,itens').eq('tecnico_id', st.tecnico).then(apChk)]);
    const ids = chs.map(c => c.id);
    const [adics, clis] = await Promise.all([
      ids.length ? sbA.from('chamado_adicionais').select('*').in('chamado_id', ids).order('id').then(apChk) : [],
      sbA.from('clientes').select('id,nome').then(apChk)]);
    const cliMap = Object.fromEntries(clis.map(c => [c.id, c.nome]));
    const jaFechado = {}; fechs.forEach(f => (f.itens || []).forEach(i => { jaFechado[i.chamado_id] = f; }));
    const adMap = {}; adics.forEach(a => (adMap[a.chamado_id] ||= []).push(a));
    this.dados = { chs, adMap, cliMap, jaFechado, tec: tecs.find(t => t.user_id === st.tecnico) };
    const totalLinha = c => (+c.servico_valor || 0) + (adMap[c.id] || []).reduce((s, a) => s + +a.valor, 0);
    alvo.innerHTML = `<div class="fe-cab"><div><h2>Fechamento de fornecedores</h2><p class="muted">Chamados <b>finalizados</b> pelo técnico no período, com o valor do serviço e os serviços adicionais.</p></div>
        <div class="fe-acoes"><button class="btn" id="fe-emitir">Emitir relatório</button><button class="btn btn-primario" id="fe-salvar">Salvar fechamento</button></div></div>
      ${filtros}
      <div class="card">${chs.length ? `<div class="tabela-wrap"><table class="tabela-compacta fe-tabela"><thead><tr><th class="fe-chk"><input type="checkbox" id="fe-todos" checked title="Incluir todos"></th><th>Chamado</th><th>Título</th><th>Finalizado</th><th>Serviço</th><th class="num">Valor</th><th>Serviços adicionais</th><th class="num">Total</th></tr></thead><tbody>
        ${chs.map(c => { const fx = jaFechado[c.id]; return `<tr data-ch="${c.id}" class="${fx ? 'fe-ja' : ''}">
          <td class="fe-chk"><input type="checkbox" class="fe-inc" ${fx ? '' : 'checked'}></td>
          <td><b>${numChF(c.id)}</b></td>
          <td><b>${esc(c.tipo)}</b>${c.descricao ? ` · ${esc(c.descricao.slice(0, 90))}` : ''}<div class="sub">${esc(cliMap[c.cliente_id] || '')}</div>${fx ? `<div class="sub fe-ja-txt">Já incluído no fechamento de ${dataBR(fx.de)} a ${dataBR(fx.ate)}</div>` : ''}</td>
          <td>${fmtData(c.concluido_em)}</td>
          <td>${esc(c.servico_desc || '—')}</td>
          <td class="num">${c.servico_valor != null ? fmtMoeda(c.servico_valor) : '<span class="muted">—</span>'}</td>
          <td class="fe-adic">${(adMap[c.id] || []).map(a => `<div class="fe-ad"><span>${esc(a.descricao)}</span><b>${fmtMoeda(a.valor)}</b><button class="btn-icone" data-x-ad="${a.id}" title="Remover">✕</button></div>`).join('')}
            <button class="btn-link" data-add-ad="${c.id}">+ adicional</button></td>
          <td class="num"><b>${fmtMoeda(totalLinha(c))}</b></td></tr>`; }).join('')}
      </tbody><tfoot><tr><td colspan="7" class="num">Total do período (<span id="fe-qtd"></span> chamados)</td><td class="num"><b id="fe-total"></b></td></tr></tfoot></table></div>`
        : `<div class="vazio">Nenhum chamado finalizado por ${esc(this.dados.tec?.nome || '')} entre ${dataBR(st.de)} e ${dataBR(st.ate)}.</div>`}</div>`;
    const mudar = alt => { Object.assign(st, alt); this.fornecedores().catch(erro); };
    $('#fe-tec').onchange = ev => mudar({ tecnico: ev.target.value });
    $('#fe-de').onchange = ev => ev.target.value && mudar({ de: ev.target.value });
    $('#fe-ate').onchange = ev => ev.target.value && mudar({ ate: ev.target.value });
    $('#fe-padrao').onclick = () => mudar(periodoPadrao());
    const somar = () => {
      const sel = this.selecionados();
      if ($('#fe-total')) { $('#fe-total').textContent = fmtMoeda(sel.reduce((s, c) => s + totalLinha(c), 0)); $('#fe-qtd').textContent = sel.length; }
    };
    $$('.fe-inc').forEach(i => i.onchange = somar);
    if ($('#fe-todos')) $('#fe-todos').onchange = ev => { $$('.fe-inc').forEach(i => { i.checked = ev.target.checked; }); somar(); };
    $$('[data-add-ad]').forEach(b => b.onclick = () => this.adicional(+b.dataset.addAd));
    $$('[data-x-ad]').forEach(b => b.onclick = async () => {
      if (!await confirmar('Remover este serviço adicional?')) return;
      try { apChk(await sbA.from('chamado_adicionais').delete().eq('id', +b.dataset.xAd)); toast('Adicional removido'); this.fornecedores(); } catch (e) { erro(e); }
    });
    $('#fe-emitir').onclick = () => { const sel = this.selecionados(); if (!sel.length) return toast('Marque ao menos um chamado', 'erro'); this.imprimir(this.montar(sel)); };
    $('#fe-salvar').onclick = () => this.salvar();
    somar();
  },

  selecionados() {
    const marcados = new Set($$('tr[data-ch]').filter(tr => $('.fe-inc', tr).checked).map(tr => +tr.dataset.ch));
    return (this.dados?.chs || []).filter(c => marcados.has(c.id));
  },

  // Itens do fechamento (fotografia dos valores no momento da emissão)
  montar(sel) {
    const { adMap, cliMap, tec } = this.dados, st = this.estado;
    const itens = sel.map(c => {
      const adicionais = (adMap[c.id] || []).map(a => ({ descricao: a.descricao, valor: +a.valor }));
      const valor = +c.servico_valor || 0, total = valor + adicionais.reduce((s, a) => s + a.valor, 0);
      return { chamado_id: c.id, numero: numChF(c.id), titulo: [c.tipo, c.descricao].filter(Boolean).join(' · ').slice(0, 160), empresa: cliMap[c.cliente_id] || '',
        concluido_em: c.concluido_em, servico: c.servico_desc || '', valor, adicionais, total: Math.round(total * 100) / 100 };
    });
    return { tecnico_id: st.tecnico, tecnico_nome: tec?.nome || '', de: st.de, ate: st.ate, qtd: itens.length,
      total: Math.round(itens.reduce((s, i) => s + i.total, 0) * 100) / 100, itens, criado_por_nome: this.eu?.nome || '' };
  },

  adicional(chId) {
    abrirModal(`Serviço adicional · chamado ${numChF(chId)}`, `<p class="muted small" style="margin:0 0 10px">Ex.: o chamado tem o valor fixo do serviço, mas o técnico também vendeu uma peça.</p>
      <div class="grid-form"><label class="campo full">Descrição<input id="ad-desc" placeholder="Ex.: Peça — rolete de tração"></label>
      <label class="campo">Valor (R$)<input id="ad-valor" inputmode="decimal" placeholder="100,00"></label></div>`, {
      salvar: 'Adicionar',
      onSalvar: async () => {
        const descricao = $('#ad-desc').value.trim(), valor = valorBR($('#ad-valor').value);
        if (!descricao) throw new Error('Descreva o serviço adicional.');
        if (!$('#ad-valor').value.trim() || isNaN(valor)) throw new Error('Informe o valor.');
        apChk(await apCliente().from('chamado_adicionais').insert({ chamado_id: chId, descricao, valor }));
        toast('Adicional incluído'); this.fornecedores().catch(erro);
      },
    });
  },

  async salvar() {
    const sel = this.selecionados();
    if (!sel.length) return toast('Marque ao menos um chamado', 'erro');
    const f = this.montar(sel), repetidos = sel.filter(c => this.dados.jaFechado[c.id]);
    if (!await confirmar(`Salvar o fechamento de ${f.tecnico_nome} (${dataBR(f.de)} a ${dataBR(f.ate)}): ${f.qtd} chamado(s), total ${fmtMoeda(f.total)}?${repetidos.length ? `\n\nAtenção: ${repetidos.length} chamado(s) já estavam em outro fechamento.` : ''}`, { titulo: 'Salvar fechamento', botao: 'Salvar' })) return;
    try {
      const novo = apChk(await apCliente().from('fechamentos').insert(f).select('*').single());
      toast('Fechamento salvo'); this.imprimir(novo); this.fornecedores().catch(erro);
    } catch (e) { erro(e); }
  },

  // ---------- Histórico ----------
  async emitidos() {
    const lista = apChk(await apCliente().from('fechamentos').select('*').order('created_at', { ascending: false }).limit(200));
    $('#fe-conteudo').innerHTML = `<div class="fe-cab"><div><h2>Fechamentos emitidos</h2><p class="muted">Fechamentos salvos dos técnicos terceirizados.</p></div></div>
      <div class="card">${lista.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Técnico</th><th>Período</th><th class="num">Chamados</th><th class="num">Total</th><th>Emitido</th><th></th></tr></thead><tbody>
        ${lista.map(f => `<tr><td><b>${esc(f.tecnico_nome)}</b></td><td>${dataBR(f.de)} a ${dataBR(f.ate)}</td><td class="num">${f.qtd}</td><td class="num"><b>${fmtMoeda(f.total)}</b></td>
          <td>${fmtDataHora(f.created_at)}${f.criado_por_nome ? `<div class="sub">por ${esc(f.criado_por_nome)}</div>` : ''}</td>
          <td class="fe-acoes-linha"><button class="btn btn-sm" data-ver="${f.id}">Imprimir</button><button class="btn btn-sm btn-link-perigo" data-x="${f.id}">Excluir</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="vazio">Nenhum fechamento salvo ainda.</div>'}</div>`;
    $$('[data-ver]').forEach(b => b.onclick = () => this.imprimir(lista.find(f => f.id === +b.dataset.ver)));
    $$('[data-x]').forEach(b => b.onclick = async () => {
      if (!await confirmar('Excluir este fechamento? Os chamados voltam a ficar livres para outro fechamento.', { titulo: 'Excluir fechamento', botao: 'Excluir' })) return;
      try { apChk(await apCliente().from('fechamentos').delete().eq('id', +b.dataset.x)); toast('Fechamento excluído'); this.emitidos(); } catch (e) { erro(e); }
    });
  },

  // Relatório para imprimir / salvar em PDF (abre em uma janela própria)
  imprimir(f) {
    const w = window.open('', '_blank');
    if (!w) return toast('Libere as janelas (pop-up) deste site para imprimir o relatório', 'erro');
    const linhas = f.itens.map(i => `<tr><td><b>${esc(i.numero)}</b></td><td>${esc(i.titulo)}<div class="sub">${esc(i.empresa)}</div></td><td>${fmtData(i.concluido_em)}</td>
        <td>${esc(i.servico || '—')}</td><td class="num">${fmtMoeda(i.valor)}</td>
        <td>${(i.adicionais || []).map(a => `<div>${esc(a.descricao)}: <b>${fmtMoeda(a.valor)}</b></div>`).join('') || '—'}</td><td class="num"><b>${fmtMoeda(i.total)}</b></td></tr>`).join('');
    w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fechamento ${esc(f.tecnico_nome)} ${dataBR(f.de)} a ${dataBR(f.ate)}</title>
      <style>body{font-family:Montserrat,'Segoe UI',Arial,sans-serif;color:#14125a;margin:24px}h1{font-size:20px;margin:0}p{margin:4px 0;color:#555}
      table{width:100%;border-collapse:collapse;margin-top:18px;font-size:12.5px}th,td{border-bottom:1px solid #ddd;padding:7px 6px;text-align:left;vertical-align:top}
      th{background:#f2f2fa;font-size:11px;text-transform:uppercase;letter-spacing:.04em}.num{text-align:right;white-space:nowrap}.sub{color:#777;font-size:11px}
      tfoot td{font-size:14px;border-top:2px solid #14125a}.cab{border-bottom:3px solid #00aeef;padding-bottom:10px}.ass{display:flex;gap:60px;margin-top:60px}
      .ass div{flex:1;border-top:1px solid #14125a;padding-top:6px;text-align:center;font-size:12px}@page{size:A4;margin:12mm}</style></head><body>
      <div class="cab"><h1>Fechamento de fornecedor — ${esc(f.tecnico_nome)}</h1><p>Período: <b>${dataBR(f.de)} a ${dataBR(f.ate)}</b> · ${f.qtd} chamado(s) finalizado(s)</p>
        <p>Assistech · emitido em ${new Date(f.created_at || Date.now()).toLocaleString('pt-BR')}${f.criado_por_nome ? ' por ' + esc(f.criado_por_nome) : ''}</p></div>
      <table><thead><tr><th>Chamado</th><th>Título</th><th>Finalizado</th><th>Serviço</th><th class="num">Valor</th><th>Adicionais</th><th class="num">Total</th></tr></thead>
      <tbody>${linhas}</tbody><tfoot><tr><td colspan="6" class="num">Total a pagar</td><td class="num"><b>${fmtMoeda(f.total)}</b></td></tr></tfoot></table>
      <div class="ass"><div>Responsável pelos técnicos — Assistech</div><div>${esc(f.tecnico_nome)}</div></div>
      <script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
    w.document.close();
  },
};
