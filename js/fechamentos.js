// Gestão Comercial › Fechamentos: fechamento de fornecedores (técnicos terceirizados do AssisPrint), feito todo dia 21.
// Lê o banco do AssisPrint (projeto separado) com o login do AssisPrint: aproveita a sessão já aberta neste navegador
// (mesmo endereço do site) ou pede o login do AssisPrint aqui mesmo. Só administradores do AssisPrint veem os valores.
const AP_URL = 'https://oixkzrwjpxxlhuymethx.supabase.co';
const AP_CHAVE = 'sb_publishable_2iPVrojpRWkB97-_XSMz1w_LeqOFOg1';   // chave "publishable" do AssisPrint (pública; o acesso é protegido pelo login e pelo RLS)
let apSb = null;
const apCliente = () => apSb ||= supabase.createClient(AP_URL, AP_CHAVE, { auth: { persistSession: true, autoRefreshToken: true } });
const apChk = r => { if (r.error) throw new Error(r.error.message); return r.data; };
// Entra no AssisPrint com o login do Sistema Assistech (ponte-sistema, no servidor do AssisPrint): sem outra senha.
// Usa o login do AssisPrint já aberto neste navegador se for do mesmo e-mail; se não, pede um código de entrada à ponte.
// Devolve { session } ou { erro, semAcesso }.
async function apEntrar(modulo) {
  const sbA = apCliente();
  const { data: { session: sis } } = await sb.auth.getSession();
  if (!sis) return { erro: 'Seu login do Sistema Assistech expirou. Entre de novo.' };
  const email = (sis.user?.email || '').toLowerCase();
  const { data: { session } } = await sbA.auth.getSession();
  if (session && (session.user?.email || '').toLowerCase() === email) return { session };
  if (session) await sbA.auth.signOut({ scope: 'local' });
  try {
    const r = await fetch(AP_URL + '/functions/v1/ponte-sistema', { method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: AP_CHAVE, Authorization: 'Bearer ' + sis.access_token }, body: JSON.stringify({ modulo }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token_hash) return { erro: j.erro || 'Não foi possível entrar no AssisPrint agora.', semAcesso: !!j.sem_acesso };
    const { data, error } = await sbA.auth.verifyOtp({ token_hash: j.token_hash, type: 'magiclink' });
    if (error || !data?.session) return { erro: 'Não foi possível entrar no AssisPrint agora. Tente de novo.' };
    return { session: data.session };
  } catch { return { erro: 'Sem conexão com o AssisPrint. Confira a internet e tente de novo.' }; }
}
// aviso quando a ponte não deixou entrar (sem acesso no AssisPrint, sem o módulo, sem internet)
const apAvisoHtml = (topo, e) => `${topo}<div class="card card-pad fe-aviso"><h3>${e.semAcesso ? 'Sem acesso no AssisPrint' : 'Não foi possível abrir'}</h3><p>${esc(e.erro)}</p>
  <button class="btn" onclick="App.navegar()">Tentar de novo</button></div>`;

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

// Relatórios e Fechamentos é um sistema próprio do portal: barra lateral à esquerda (como no Comercial, com o botão de
// ocultar) e as telas de relatório de chamados, técnicos e o fechamento de fornecedores.
const FE_NOME = 'Relatórios e Fechamentos';
const FE_TOPO = `<div class="fe-topo"><a href="#/inicio">← Todos os sistemas</a><h1>${FE_NOME}</h1></div>`;
function feVista() { const v = $('#portal-vista'); v.classList.remove('qd-modo'); v.style.removeProperty('--qd-cor'); return v; }
const FE_ABAS = [
  ['chamados', '▦', 'Atendimento por região', 'Mapa, cidades, estados e tipos'],
  ['tecnicos', '☺', 'Técnicos', 'Atendidos e tempo médio'],
  ['fornecedores', '▤', 'Fechamento de fornecedores', 'Terceirizados · dia 21'],
  ['emitidos', '⎙', 'Fechamentos emitidos', 'Histórico e reimpressão'],
];

const Fechamentos = {
  estado: { aba: 'chamados', tecnico: '', ...periodoPadrao() },

  async tela(p) {
    Portal.mostrar();
    if (p?.get('aba') && FE_ABAS.some(a => a[0] === p.get('aba'))) this.estado.aba = p.get('aba');
    const sbA = apCliente();
    const ent = await apEntrar('fechamentos');
    if (!ent.session) { feVista().innerHTML = apAvisoHtml(FE_TOPO, ent); return; }
    const session = ent.session;
    const eu = apChk(await sbA.from('usuarios').select('nome,papel,ativo').eq('user_id', session.user.id).maybeSingle());
    if (!eu?.ativo || eu.papel !== 'admin') {
      feVista().innerHTML = `${FE_TOPO}<div class="card card-pad fe-aviso"><h3>Sem permissão</h3><p>O seu acesso <b>${esc(session.user.email)}</b> no AssisPrint não é de administrador. Os relatórios e o fechamento de fornecedores são para o administrador do AssisPrint.</p></div>`;
      return;
    }
    this.eu = { ...eu, id: session.user.id };
    const aba = this.estado.aba, recolhida = localStorage.getItem('fe_recolhido') === '1';
    feVista().innerHTML = `<div class="fe-app${recolhida ? ' recolhida' : ''}" id="fe-app">
        <aside class="fe-side" aria-label="Menu de ${FE_NOME}">
          <div class="fe-side-cab"><span class="fe-side-nome">${FE_NOME}</span>
            <button type="button" class="fe-recolher" id="fe-recolher" aria-label="${recolhida ? 'Mostrar' : 'Ocultar'} o menu lateral" title="Ocultar / mostrar o menu lateral">${recolhida ? '⇥' : '⇤'}</button></div>
          <nav class="fe-menu">
            ${FE_ABAS.map(([id, ico, nome, sub]) => `<a href="#/fechamentos?aba=${id}" class="${aba === id ? 'ativo' : ''}" title="${nome}"${aba === id ? ' aria-current="page"' : ''}>
              <span class="ico">${ico}</span><span class="rotulo">${nome}<small>${sub}</small></span></a>`).join('')}
            <a href="#/inicio" class="fe-menu-voltar" title="Todos os sistemas"><span class="ico">⌂</span><span class="rotulo">Todos os sistemas</span></a>
          </nav>
          <div class="fe-side-pe"><span class="rotulo">${esc(eu.nome)} · Administrador</span></div>
        </aside>
        <section class="fe-conteudo" id="fe-conteudo"><div class="vazio">Carregando…</div></section></div>`;
    $('#fe-recolher').onclick = () => {
      const sim = !$('#fe-app').classList.contains('recolhida');
      $('#fe-app').classList.toggle('recolhida', sim); localStorage.setItem('fe_recolhido', sim ? '1' : '');
      const b = $('#fe-recolher'); b.textContent = sim ? '⇥' : '⇤'; b.setAttribute('aria-label', (sim ? 'Mostrar' : 'Ocultar') + ' o menu lateral');
    };
    try {
      if (aba === 'emitidos') await this.emitidos();
      else if (aba === 'fornecedores') await this.fornecedores();
      else if (aba === 'tecnicos') await FeRel.tecnicos();
      else await FeRel.chamados();
    } catch (e) { erro(e); $('#fe-conteudo').innerHTML = `<div class="vazio">Não foi possível carregar: ${esc(e.message)}</div>`; }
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

// ---------- Relatórios: chamados por região e desempenho dos técnicos ----------
// Lê os chamados abertos no período (de 1000 em 1000, sem corte) e o lugar de cada um: a filial da impressora ou do
// computador, quando tem endereço; se não, o endereço da empresa.
const FE_TIPOS = ['Toner', 'Defeito', 'Papel atolado', 'Manutenção', 'Suporte', 'Outro'];
const feTipoNome = t => t === 'Toner' ? 'Pedido de toner' : t;
const FE_AGRUPAR = [['uf', 'Estado'], ['cidade', 'Cidade'], ['filial', 'Filial'], ['empresa', 'Empresa']];
async function apTodas(mk) {
  const tudo = [];
  for (let i = 0; ; i += 1000) { const r = apChk(await mk().range(i, i + 999)) || []; tudo.push(...r); if (r.length < 1000) break; }
  return tudo;
}
// duração em texto curto: 45 min · 3 h 20 min · 2 d 4 h
function feDur(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '—';
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 48) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), hr = h % 24;
  return hr ? `${d} d ${hr} h` : `${d} d`;
}
const feMedia = l => { const v = l.filter(x => x != null && isFinite(x) && x >= 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const feMs = (a, b) => a && b ? new Date(b) - new Date(a) : null;
const fePct = (n, t) => t ? Math.round(n * 100 / t) + '%' : '—';

const FeRel = {
  f: { ...(() => { const h = new Date(); return { de: isoDia(new Date(h.getFullYear(), h.getMonth(), 1)), ate: isoDia(h) }; })(), tipo: '', situacao: '', uf: '', cidade: '', agrupar: 'cidade' },
  cache: null,

  async dados() {
    const { de, ate } = this.f, chave = de + '|' + ate;
    if (this.cache?.chave === chave && Date.now() - this.cache.em < 60000) return this.cache;
    const sbA = apCliente(), ini = new Date(de + 'T00:00:00').toISOString(), fim = new Date(ate + 'T23:59:59').toISOString();
    const [chs, clis, fils, eqs, ats, usus] = await Promise.all([
      apTodas(() => sbA.from('chamados').select('id,tipo,status,cliente_id,equipamento_id,ativo_id,created_at,atendimento_em,concluido_em,atendente_id,atendente_nome')
        .gte('created_at', ini).lte('created_at', fim).order('id')),
      // sem permissão para o ponto no mapa das empresas: lê sem ele (o mapa fica só com os pontos das filiais)
      apTodas(() => sbA.from('clientes').select('id,nome,cidade,uf,lat,lng').order('id')).catch(() => apTodas(() => sbA.from('clientes').select('id,nome,cidade,uf').order('id'))),
      apTodas(() => sbA.from('filiais').select('id,cliente_id,nome,cidade,uf,lat,lng').order('id')),
      apTodas(() => sbA.from('equipamentos').select('id,filial_id').order('id')),
      apTodas(() => sbA.from('ativos').select('id,filial_id').order('id')),
      apTodas(() => sbA.from('usuarios').select('user_id,nome,papel,ativo').in('papel', ['tecnico', 'terceirizado', 'suporte', 'admin']).order('nome'))]);
    const cli = new Map(clis.map(c => [c.id, c])), fil = new Map(fils.map(x => [x.id, x]));
    const eqF = new Map(eqs.map(e => [e.id, e.filial_id])), atF = new Map(ats.map(a => [a.id, a.filial_id]));
    const lugar = s => String(s || '').trim();
    chs.forEach(c => {
      const cl = cli.get(c.cliente_id) || {}, fl = fil.get(eqF.get(c.equipamento_id) || atF.get(c.ativo_id));
      const usaFil = fl && lugar(fl.cidade);
      c._empresa = cl.nome || 'Sem empresa';
      c._cidade = lugar(usaFil ? fl.cidade : cl.cidade) || 'Sem cidade';
      c._uf = (lugar(usaFil ? fl.uf : cl.uf) || 'Sem estado').toUpperCase();
      c._filial = `${c._empresa} · ${fl ? fl.nome : 'Matriz'}`;
      const pt = usaFil ? fl : cl; c._lat = pt.lat ?? null; c._lng = pt.lng ?? null;
      c._resolucao = c.status === 'Concluído' ? feMs(c.created_at, c.concluido_em) : null;
      c._espera = feMs(c.created_at, c.atendimento_em || (c.status === 'Concluído' ? c.concluido_em : null));
      c._execucao = c.status === 'Concluído' ? feMs(c.atendimento_em, c.concluido_em) : null;
    });
    return this.cache = { chave, em: Date.now(), chs, usus };
  },

  filtros(extra = '') {
    const f = this.f;
    return `<div class="card card-pad fe-filtros fe-rel-filtros">
      <label class="campo">De<input type="date" id="fr-de" value="${f.de}"></label>
      <label class="campo">Até<input type="date" id="fr-ate" value="${f.ate}"></label>
      <div class="fe-atalhos" role="group" aria-label="Períodos prontos">
        <button type="button" class="btn btn-sm" data-per="mes">Este mês</button><button type="button" class="btn btn-sm" data-per="30">Últimos 30 dias</button>
        <button type="button" class="btn btn-sm" data-per="ano">Este ano</button></div>
      <label class="campo">Tipo<select id="fr-tipo"><option value="">Todos os tipos</option>${FE_TIPOS.map(t => `<option value="${t}" ${f.tipo === t ? 'selected' : ''}>${feTipoNome(t)}</option>`).join('')}</select></label>
      ${extra}</div>`;
  },
  ligarFiltros(redesenhar) {
    const f = this.f;
    $('#fr-de').onchange = ev => { if (ev.target.value) { f.de = ev.target.value; redesenhar(); } };
    $('#fr-ate').onchange = ev => { if (ev.target.value) { f.ate = ev.target.value; redesenhar(); } };
    $('#fr-tipo').onchange = ev => { f.tipo = ev.target.value; redesenhar(); };
    $$('[data-per]').forEach(b => b.onclick = () => {
      const h = new Date(), p = b.dataset.per;
      f.ate = isoDia(h); f.de = isoDia(p === 'mes' ? new Date(h.getFullYear(), h.getMonth(), 1) : p === 'ano' ? new Date(h.getFullYear(), 0, 1) : new Date(h - 29 * 864e5));
      redesenhar();
    });
  },
  periodoTxt() { return `${dataBR(this.f.de)} a ${dataBR(this.f.ate)}`; },

  // ---------- Chamados por região ----------
  async chamados() {
    const alvo = $('#fe-conteudo');
    alvo.innerHTML = '<div class="vazio">Carregando os chamados…</div>';
    const { chs } = await this.dados(), f = this.f;
    const porTipo = chs.filter(c => !f.tipo || c.tipo === f.tipo);
    const ufs = [...new Set(porTipo.map(c => c._uf))].sort();
    if (f.uf && !ufs.includes(f.uf)) f.uf = '';
    const cidades = [...new Set(porTipo.filter(c => !f.uf || c._uf === f.uf).map(c => c._cidade))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    if (f.cidade && !cidades.includes(f.cidade)) f.cidade = '';
    const l = porTipo.filter(c => (!f.uf || c._uf === f.uf) && (!f.cidade || c._cidade === f.cidade)
      && (!f.situacao || (f.situacao === 'abertos' ? c.status !== 'Concluído' : c.status === 'Concluído')));
    const conta = st => l.filter(c => c.status === st).length;
    const chave = { uf: '_uf', cidade: '_cidade', filial: '_filial', empresa: '_empresa' }[f.agrupar];
    const grupos = {}; l.forEach(c => (grupos[c[chave]] ||= []).push(c));
    const linhas = Object.entries(grupos).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'pt-BR'));
    const tiposVis = FE_TIPOS.filter(t => l.some(c => c.tipo === t)), maior = linhas[0]?.[1].length || 1;
    const nomeGrupo = FE_AGRUPAR.find(a => a[0] === f.agrupar)[1];
    const tipoCont = FE_TIPOS.map(t => [t, porTipo.filter(c => c.tipo === t && (!f.uf || c._uf === f.uf) && (!f.cidade || c._cidade === f.cidade)).length]).filter(x => x[1]);
    alvo.innerHTML = `<div class="fe-cab"><div><h2>Atendimento por região</h2><p class="muted">Demanda de cada região: chamados abertos de <b>${this.periodoTxt()}</b>, pelo endereço da filial ou da empresa.</p></div>
        <div class="fe-acoes"><button class="btn" id="fr-csv">Baixar planilha</button></div></div>
      ${this.filtros(`
        <label class="campo">Situação<select id="fr-sit"><option value="">Todas</option><option value="abertos" ${f.situacao === 'abertos' ? 'selected' : ''}>Abertos e em atendimento</option><option value="concluidos" ${f.situacao === 'concluidos' ? 'selected' : ''}>Concluídos</option></select></label>
        <label class="campo">Estado<select id="fr-uf"><option value="">Todos</option>${ufs.map(u => `<option ${f.uf === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
        <label class="campo">Cidade<select id="fr-cid"><option value="">Todas</option>${cidades.map(c => `<option ${f.cidade === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="campo">Agrupar por<select id="fr-agr">${FE_AGRUPAR.map(([v, t]) => `<option value="${v}" ${f.agrupar === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`)}
      <div class="fe-kpis">
        <div class="card fe-kpi"><small>Chamados</small><strong>${fmtNum(l.length)}</strong><span>no período</span></div>
        <div class="card fe-kpi amarelo"><small>Abertos</small><strong>${fmtNum(conta('Aberto'))}</strong><span>esperando técnico</span></div>
        <div class="card fe-kpi"><small>Em atendimento</small><strong>${fmtNum(conta('Em atendimento'))}</strong></div>
        <div class="card fe-kpi verde"><small>Concluídos</small><strong>${fmtNum(conta('Concluído'))}</strong><span>${fePct(conta('Concluído'), l.length)} do total</span></div>
        <div class="card fe-kpi"><small>Tempo médio de solução</small><strong>${feDur(feMedia(l.map(c => c._resolucao)))}</strong><span>da abertura ao fim</span></div>
      </div>
      ${tipoCont.length ? `<div class="fe-tipos" role="group" aria-label="Filtrar por tipo"><button type="button" class="fe-tipo${f.tipo ? '' : ' ativo'}" data-tipo="">Todos <b>${fmtNum(tipoCont.reduce((s, x) => s + x[1], 0))}</b></button>
        ${tipoCont.map(([t, n]) => `<button type="button" class="fe-tipo${f.tipo === t ? ' ativo' : ''}" data-tipo="${t}">${feTipoNome(t)} <b>${fmtNum(n)}</b></button>`).join('')}</div>` : ''}
      ${FeMapa.html()}
      <div class="card">${linhas.length ? `<div class="tabela-wrap"><table class="tabela-compacta fe-rel"><thead><tr><th>${nomeGrupo}</th><th class="num">Chamados</th><th class="fe-barra-col">Demanda</th>
          ${tiposVis.map(t => `<th class="num">${feTipoNome(t)}</th>`).join('')}<th class="num">Em aberto</th><th class="num">Concluídos</th><th class="num">Tempo médio</th></tr></thead><tbody>
        ${linhas.map(([g, cs]) => `<tr><td><b>${esc(g)}</b>${f.agrupar === 'cidade' ? `<div class="sub">${esc(cs[0]._uf)}</div>` : ''}</td><td class="num"><b>${fmtNum(cs.length)}</b></td>
          <td class="fe-barra-col"><div class="fe-barra" title="${fePct(cs.length, l.length)} dos chamados"><span style="width:${Math.max(3, cs.length * 100 / maior)}%"></span></div><small>${fePct(cs.length, l.length)}</small></td>
          ${tiposVis.map(t => { const n = cs.filter(c => c.tipo === t).length; return `<td class="num">${n ? fmtNum(n) : '<span class="muted">—</span>'}</td>`; }).join('')}
          <td class="num">${fmtNum(cs.filter(c => c.status !== 'Concluído').length)}</td><td class="num">${fmtNum(cs.filter(c => c.status === 'Concluído').length)}</td>
          <td class="num">${feDur(feMedia(cs.map(c => c._resolucao)))}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="vazio">Nenhum chamado com esses filtros em ${this.periodoTxt()}.</div>`}</div>`;
    const re = () => this.chamados().catch(erro);
    FeMapa.desenhar(porTipo.filter(c => !f.situacao || (f.situacao === 'abertos' ? c.status !== 'Concluído' : c.status === 'Concluído')), f.uf, uf => { f.uf = uf; f.cidade = ''; re(); });
    this.ligarFiltros(re);
    $('#fr-sit').onchange = ev => { f.situacao = ev.target.value; re(); };
    $('#fr-uf').onchange = ev => { f.uf = ev.target.value; f.cidade = ''; re(); };
    $('#fr-cid').onchange = ev => { f.cidade = ev.target.value; re(); };
    $('#fr-agr').onchange = ev => { f.agrupar = ev.target.value; re(); };
    $$('[data-tipo]').forEach(b => b.onclick = () => { f.tipo = b.dataset.tipo; re(); });
    $('#fr-csv').onclick = () => baixarCSV(`chamados-por-${f.agrupar}-${f.de}-a-${f.ate}.csv`, l.map(c => ({
      Chamado: numChF(c.id), Tipo: feTipoNome(c.tipo), Situacao: c.status, Empresa: c._empresa, Filial: c._filial, Cidade: c._cidade, Estado: c._uf,
      Aberto: fmtDataHora(c.created_at), Concluido: c.concluido_em ? fmtDataHora(c.concluido_em) : '', Tecnico: c.atendente_nome || '', Tempo_de_solucao: c._resolucao != null ? feDur(c._resolucao) : '' })));
  },

  // ---------- Técnicos ----------
  async tecnicos() {
    const alvo = $('#fe-conteudo');
    alvo.innerHTML = '<div class="vazio">Carregando os chamados…</div>';
    const { chs, usus } = await this.dados(), f = this.f;
    const l = chs.filter(c => !f.tipo || c.tipo === f.tipo);
    const PAPEL = { tecnico: 'Técnico Assistech', terceirizado: 'Técnico terceirizado', suporte: 'Suporte técnico', admin: 'Administrador' };
    const tecs = new Map();
    usus.filter(u => u.papel !== 'admin').forEach(u => tecs.set(u.user_id, { id: u.user_id, nome: u.nome, papel: PAPEL[u.papel] || u.papel, ativo: u.ativo, cs: [] }));
    l.filter(c => c.atendente_id).forEach(c => {
      if (!tecs.has(c.atendente_id)) { const u = usus.find(x => x.user_id === c.atendente_id);
        tecs.set(c.atendente_id, { id: c.atendente_id, nome: u?.nome || c.atendente_nome || 'Sem nome', papel: PAPEL[u?.papel] || 'Removido', ativo: u?.ativo ?? false, cs: [] }); }
      tecs.get(c.atendente_id).cs.push(c);
    });
    const lista = [...tecs.values()].map(t => {
      const conc = t.cs.filter(c => c.status === 'Concluído');
      return { ...t, total: t.cs.length, conc: conc.length, andamento: t.cs.filter(c => c.status === 'Em atendimento').length,
        espera: feMedia(t.cs.map(c => c._espera)), execucao: feMedia(conc.map(c => c._execucao)), resolucao: feMedia(conc.map(c => c._resolucao)) };
    }).sort((a, b) => b.conc - a.conc || b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'));
    const semTec = l.filter(c => !c.atendente_id && c.status !== 'Concluído');
    const atendidos = l.filter(c => c.atendente_id), concl = atendidos.filter(c => c.status === 'Concluído');
    const maior = Math.max(1, ...lista.map(t => t.conc));
    this.tecLista = lista;
    alvo.innerHTML = `<div class="fe-cab"><div><h2>Técnicos</h2><p class="muted">Chamados abertos de <b>${this.periodoTxt()}</b> com cada técnico: quantos recebeu, concluiu e os tempos médios. Clique no técnico para ver os chamados dele.</p></div>
        <div class="fe-acoes"><button class="btn" id="fr-csv">Baixar planilha</button></div></div>
      ${this.filtros()}
      <div class="fe-kpis">
        <div class="card fe-kpi"><small>Com técnico</small><strong>${fmtNum(atendidos.length)}</strong><span>de ${fmtNum(l.length)} chamados</span></div>
        <div class="card fe-kpi verde"><small>Concluídos</small><strong>${fmtNum(concl.length)}</strong><span>${fePct(concl.length, atendidos.length)} dos atendidos</span></div>
        <div class="card fe-kpi amarelo"><small>Sem técnico</small><strong>${fmtNum(semTec.length)}</strong><span>abertos, esperando</span></div>
        <div class="card fe-kpi"><small>Tempo médio até começar</small><strong>${feDur(feMedia(atendidos.map(c => c._espera)))}</strong><span>da abertura ao atendimento</span></div>
        <div class="card fe-kpi"><small>Tempo médio de atendimento</small><strong>${feDur(feMedia(concl.map(c => c._execucao)))}</strong><span>do início ao fim</span></div>
      </div>
      <div class="card">${lista.length ? `<div class="tabela-wrap"><table class="tabela-compacta fe-rel fe-tecs"><thead><tr><th>Técnico</th><th class="num">Recebidos</th><th class="num">Concluídos</th><th class="fe-barra-col">Produção</th>
          <th class="num">Em atendimento</th><th class="num">Até começar</th><th class="num">Atendimento</th><th class="num">Solução total</th><th>Por tipo</th></tr></thead><tbody>
        ${lista.map((t, i) => `<tr><td><button type="button" class="fe-tec-link" data-tec="${i}"><b>${esc(t.nome)}</b></button><div class="sub">${esc(t.papel)}${t.ativo ? '' : ' · bloqueado'}</div></td>
          <td class="num">${fmtNum(t.total)}</td><td class="num"><b>${fmtNum(t.conc)}</b><div class="sub">${fePct(t.conc, t.total)}</div></td>
          <td class="fe-barra-col"><div class="fe-barra verde"><span style="width:${t.conc ? Math.max(3, t.conc * 100 / maior) : 0}%"></span></div></td>
          <td class="num">${fmtNum(t.andamento)}</td><td class="num">${feDur(t.espera)}</td><td class="num">${feDur(t.execucao)}</td><td class="num">${feDur(t.resolucao)}</td>
          <td class="fe-tipos-cel">${FE_TIPOS.map(tp => [tp, t.cs.filter(c => c.tipo === tp).length]).filter(x => x[1]).map(([tp, n]) => `<span class="fe-chip">${esc(feTipoNome(tp))} ${n}</span>`).join('') || '<span class="muted">—</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="vazio">Nenhum técnico cadastrado no AssisPrint.</div>'}</div>
      <p class="small muted fe-nota">Até começar: da abertura do chamado até o técnico iniciar o atendimento. Atendimento: do início até finalizar. Solução total: da abertura até finalizar.</p>`;
    this.ligarFiltros(() => this.tecnicos().catch(erro));
    $$('[data-tec]').forEach(b => b.onclick = () => this.verTecnico(lista[+b.dataset.tec]));
    $('#fr-csv').onclick = () => baixarCSV(`tecnicos-${f.de}-a-${f.ate}.csv`, lista.map(t => ({
      Tecnico: t.nome, Perfil: t.papel, Recebidos: t.total, Concluidos: t.conc, Em_atendimento: t.andamento,
      Ate_comecar: feDur(t.espera), Atendimento: feDur(t.execucao), Solucao_total: feDur(t.resolucao) })));
  },

  verTecnico(t) {
    if (!t) return;
    const cs = [...t.cs].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    abrirModal(`Chamados de ${t.nome} · ${this.periodoTxt()}`, cs.length ? `<div class="tabela-wrap"><table class="tabela-compacta fe-rel"><thead><tr><th>Chamado</th><th>Empresa</th><th>Aberto</th><th>Situação</th><th class="num">Solução</th></tr></thead><tbody>
      ${cs.map(c => `<tr><td><b>${numChF(c.id)}</b><div class="sub">${esc(feTipoNome(c.tipo))}</div></td><td>${esc(c._empresa)}<div class="sub">${esc(c._cidade)} / ${esc(c._uf)}</div></td>
        <td>${fmtDataHora(c.created_at)}</td><td>${esc(c.status)}</td><td class="num">${feDur(c._resolucao)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">Nenhum chamado com este técnico no período.</p>');
  },
};

// ---------- Mapa do Brasil (Atendimento por região) ----------
// Estados com o contorno oficial do IBGE (carregado uma vez e guardado no navegador), em azul pela quantidade de
// chamados, com relevo (sombra e borda grossa embaixo, como uma peça 3D). Cada cidade é um ponto no endereço das
// empresas e filiais dela, com o nome e a quantidade embaixo. Clicar num estado aproxima e mostra as cidades dele.
const FE_UF = { 11: 'RO', 12: 'AC', 13: 'AM', 14: 'RR', 15: 'PA', 16: 'AP', 17: 'TO', 21: 'MA', 22: 'PI', 23: 'CE', 24: 'RN', 25: 'PB', 26: 'PE', 27: 'AL',
  28: 'SE', 29: 'BA', 31: 'MG', 32: 'ES', 33: 'RJ', 35: 'SP', 41: 'PR', 42: 'SC', 43: 'RS', 50: 'MS', 51: 'MT', 52: 'GO', 53: 'DF' };
const FE_UF_NOME = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás',
  MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí',
  RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };
// azul de um tom só, do claro (pouca demanda) ao escuro (muita); estado sem chamado fica cinza-azulado
const FE_AZUIS = ['#B9CDEF', '#86A9E3', '#5383D2', '#2C5DB5', '#163C8C'];
const FE_SEM = '#D6DDEA';

const FeMapa = {
  malha: null, vb: null, uf: '',
  async carregar() {
    if (this.malha) return this.malha;
    const CH = 'fe_malha_uf_v1';
    let j = null;
    try { j = JSON.parse(localStorage.getItem(CH) || 'null'); } catch { j = null; }
    if (!j) {
      const r = await fetch('https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo+json&qualidade=intermediaria&intrarregiao=UF');
      if (!r.ok) throw new Error('mapa indisponível');
      j = await r.json();
      try { localStorage.setItem(CH, JSON.stringify(j)); } catch { /* sem espaço: carrega de novo da próxima vez */ }
    }
    const K = 10, COS = Math.cos(15 * Math.PI / 180);
    const pr = ([lng, lat]) => [(lng + 54) * COS * K, -lat * K];
    this.pr = (lng, lat) => pr([lng, lat]);
    const estados = j.features.map(f => {
      const uf = FE_UF[+f.properties.codarea]; if (!uf) return null;
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      let d = '', x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, melhor = null, maiorA = 0;
      polys.forEach(p => p.forEach((ring, ri) => {
        const pts = ring.map(pr);
        d += 'M' + pts.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join('L') + 'Z';
        pts.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
        if (ri === 0) { // centro do maior pedaço (para o nome do estado)
          let a = 0, cx = 0, cy = 0;
          for (let i = 0; i < pts.length - 1; i++) { const [xa, ya] = pts[i], [xb, yb] = pts[i + 1], c = xa * yb - xb * ya; a += c; cx += (xa + xb) * c; cy += (ya + yb) * c; }
          if (Math.abs(a) > maiorA) { maiorA = Math.abs(a); melhor = [cx / (3 * a), cy / (3 * a)]; }
        }
      }));
      return { uf, d, bb: [x0, y0, x1, y1], centro: melhor, area: maiorA / 2 };
    }).filter(Boolean);
    const bb = estados.reduce((b, e) => [Math.min(b[0], e.bb[0]), Math.min(b[1], e.bb[1]), Math.max(b[2], e.bb[2]), Math.max(b[3], e.bb[3])], [1e9, 1e9, -1e9, -1e9]);
    return this.malha = { estados, bb, tudo: estados.map(e => e.d).join('') };
  },

  // cidades com ponto no mapa: média dos endereços (empresa ou filial) com coordenada naquela cidade
  cidades(l) {
    const m = new Map();
    l.forEach(c => {
      const k = c._uf + '|' + c._cidade;
      const x = m.get(k) || { uf: c._uf, nome: c._cidade, cs: [], pts: new Map() };
      x.cs.push(c); if (c._lat != null && c._lng != null) x.pts.set(c._lat + ',' + c._lng, [c._lat, c._lng]);
      m.set(k, x);
    });
    return [...m.values()].map(x => {
      const p = [...x.pts.values()];
      return { ...x, n: x.cs.length, lat: p.length ? p.reduce((s, q) => s + q[0], 0) / p.length : null, lng: p.length ? p.reduce((s, q) => s + q[1], 0) / p.length : null };
    }).sort((a, b) => b.n - a.n);
  },

  cor(n, max) {
    if (!n) return FE_SEM;
    return FE_AZUIS[Math.min(FE_AZUIS.length - 1, Math.floor(Math.sqrt(n / max) * FE_AZUIS.length - 1e-9))];
  },

  html() {
    return `<div class="card fe-mapa-card"><div class="fe-mapa-cab"><div><h3 id="fm-tit">Brasil</h3><p class="muted small" id="fm-sub"></p></div>
        <button type="button" class="btn btn-sm hidden" id="fm-voltar">← Ver o Brasil todo</button></div>
      <div class="fe-mapa-corpo"><div class="fe-mapa" id="fm-mapa"><div class="vazio">Carregando o mapa…</div><div class="fe-mapa-dica" id="fm-dica" role="status" aria-live="polite"></div></div>
        <aside class="fe-mapa-lado" id="fm-lado"></aside></div>
      <div class="fe-mapa-legenda" id="fm-leg"></div></div>`;
  },

  async desenhar(l, uf, aoEscolher) {
    const caixa = $('#fm-mapa'); if (!caixa) return;
    let mm; try { mm = await this.carregar(); }
    catch { caixa.innerHTML = '<div class="vazio">Não foi possível carregar o mapa agora (sem internet ou o IBGE fora do ar). A tabela abaixo continua valendo.</div>'; return; }
    const porUf = {}; l.forEach(c => { porUf[c._uf] = (porUf[c._uf] || 0) + 1; });
    const maxUf = Math.max(1, ...Object.values(porUf));
    const cids = this.cidades(l), est = uf ? mm.estados.find(e => e.uf === uf) : null;
    const semPonto = cids.filter(c => c.lat == null && (!uf || c.uf === uf));
    // enquadramento: o Brasil ou o estado escolhido (com folga)
    const alvo = (() => {
      const [x0, y0, x1, y1] = est ? est.bb : mm.bb, w = x1 - x0, h = y1 - y0, f = est ? 0.18 : 0.04;
      return [x0 - w * f, y0 - h * (f + 0.05), w * (1 + 2 * f) + 6, h * (1 + 2 * f + 0.05) + 12];
    })();
    const esc_ = s => esc(String(s));
    const total = mm.bb[2] - mm.bb[0], sz = alvo[2] / total; // relevo e sombra acompanham o zoom
    caixa.innerHTML = `<svg class="fe-svg" role="img" aria-label="Mapa do Brasil com a quantidade de chamados por estado e cidade" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="fm-luz" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#001040" stop-opacity=".18"/></linearGradient>
        <linearGradient id="fm-lado-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0E2A66"/><stop offset="1" stop-color="#061536"/></linearGradient>
        <filter id="fm-sombra" x="-10%" y="-10%" width="120%" height="130%"><feGaussianBlur stdDeviation="${(9 * sz).toFixed(2)}"/></filter>
        <clipPath id="fm-clip"><path d="${mm.tudo}"/></clipPath>
      </defs>
      <g class="fm-base">
        <path d="${mm.tudo}" fill="#061536" opacity=".35" filter="url(#fm-sombra)" transform="translate(${(10 * sz).toFixed(2)},${(26 * sz).toFixed(2)})"/>
        ${[10, 8.5, 7, 5.5, 4, 2.5, 1.2].map(dy => `<path d="${mm.tudo}" fill="url(#fm-lado-g)" transform="translate(${(dy * 0.35 * sz).toFixed(2)},${(dy * sz).toFixed(2)})"/>`).join('')}
      </g>
      <g class="fm-estados">${mm.estados.map(e => `<path class="fm-uf${uf && e.uf !== uf ? ' apagado' : ''}${e.uf === uf ? ' ativo' : ''}" data-uf="${e.uf}" d="${e.d}" fill="${this.cor(porUf[e.uf] || 0, maxUf)}"/>`).join('')}</g>
      <path d="${mm.tudo}" fill="url(#fm-luz)" pointer-events="none"/>
      <g class="fm-siglas" pointer-events="none"></g>
      <g class="fm-cidades"></g>
    </svg><div class="fe-mapa-dica" id="fm-dica" role="status" aria-live="polite"></div>`;
    const svg = $('.fe-svg', caixa), dica = $('#fm-dica', caixa);
    // rótulos com tamanho fixo na tela: refeitos para o enquadramento final
    const rotulos = vb => {
      const s = vb[2] / total; // 1 no Brasil todo; menor quando aproxima
      $('.fm-siglas', svg).innerHTML = mm.estados.filter(e => !uf || e.uf === uf || porUf[e.uf]).map(e => {
        if (!e.centro) return '';
        const fs = (uf ? 15 : Math.max(8.5, Math.min(14, Math.sqrt(e.area) * 0.11))) * s;
        if (!uf && e.area < 60) return '';
        return `<text x="${e.centro[0].toFixed(1)}" y="${e.centro[1].toFixed(1)}" font-size="${fs.toFixed(2)}" class="fm-sigla${uf && e.uf !== uf ? ' apagado' : ''}">${e.uf}</text>`;
      }).join('');
      const visiveis = cids.filter(c => c.lat != null && (!uf || c.uf === uf)), maxC = Math.max(1, ...visiveis.map(c => c.n));
      const postos = []; // não deixa um nome em cima do outro: os de mais chamados primeiro
      $('.fm-cidades', svg).innerHTML = visiveis.map(c => {
        const [x, y] = this.pr(c.lng, c.lat), r = (4 + 10 * Math.sqrt(c.n / maxC)) * s;
        const fs = 11.5 * s, w = Math.max(c.nome.length, 11) * fs * 0.58 + 4 * s, hh = fs * 2.4;
        const livre = b0 => !postos.some(b => !(b0[2] < b[0] || b0[0] > b[2] || b0[3] < b[1] || b0[1] > b[3]));
        // lugar do nome: embaixo do ponto, em cima, à direita ou à esquerda (o primeiro que não cobre outro)
        const opcoes = [[x, y + r + fs * 1.15, 'middle', [x - w / 2, y + r, x + w / 2, y + r + hh]], [x, y - r - fs * 1.45, 'middle', [x - w / 2, y - r - hh, x + w / 2, y - r]],
          [x + r + 3 * s, y - fs * 0.25, 'start', [x + r, y - hh / 2, x + r + w, y + hh / 2]], [x - r - 3 * s, y - fs * 0.25, 'end', [x - r - w, y - hh / 2, x - r, y + hh / 2]]];
        const lugar = opcoes.find(o => livre(o[3]));
        postos.push([x - r, y - r, x + r, y + r]);
        if (lugar) postos.push(lugar[3]);
        const cabe = !!lugar, [lx, ly, la] = lugar || [];
        return `<g class="fm-cid" data-cid="${esc_(c.uf + '|' + c.nome)}" tabindex="-1">
          <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 1.9).toFixed(2)}" class="fm-halo"/>
          <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" stroke-width="${(2 * s).toFixed(2)}" class="fm-ponto"/>
          ${cabe ? `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${la}" font-size="${fs.toFixed(2)}" stroke-width="${(3.2 * s).toFixed(2)}" class="fm-cnome">${esc_(c.nome)}</text>
          <text x="${lx.toFixed(1)}" y="${(ly + fs * 1.15).toFixed(1)}" text-anchor="${la}" font-size="${(fs * 0.95).toFixed(2)}" stroke-width="${(3.2 * s).toFixed(2)}" class="fm-cqtd">${fmtNum(c.n)} chamado${c.n === 1 ? '' : 's'}</text>` : ''}</g>`;
      }).join('');
    };
    // anima do enquadramento anterior até o novo
    const de = this.vb || alvo, t0 = performance.now(), dur = this.vb && this.vb.join() !== alvo.join() ? 650 : 0;
    const aplicar = vb => svg.setAttribute('viewBox', vb.map(v => v.toFixed(1)).join(' '));
    rotulos(alvo); aplicar(de);
    const passo = t => {
      const k = dur ? Math.min(1, (t - t0) / dur) : 1, e = 1 - Math.pow(1 - k, 3);
      aplicar(de.map((v, i) => v + (alvo[i] - v) * e));
      if (k < 1) requestAnimationFrame(passo); else this.vb = alvo;
    };
    requestAnimationFrame(passo);
    // dica ao passar o mouse
    const mostrar = (ev, html) => { const r = caixa.getBoundingClientRect(); dica.innerHTML = html; dica.classList.add('aberta');
      const x = Math.min(ev.clientX - r.left + 14, r.width - dica.offsetWidth - 8), y = Math.max(8, ev.clientY - r.top - dica.offsetHeight - 12);
      dica.style.left = Math.max(8, x) + 'px'; dica.style.top = y + 'px'; };
    const porTipo = cs => FE_TIPOS.map(t => [t, cs.filter(c => c.tipo === t).length]).filter(x => x[1]).map(([t, n]) => `${esc(feTipoNome(t))}: <b>${n}</b>`).join('<br>');
    svg.onmousemove = ev => {
      const g = ev.target.closest('.fm-cid'), p = ev.target.closest('.fm-uf');
      if (g) { const c = cids.find(x => x.uf + '|' + x.nome === g.dataset.cid);
        return mostrar(ev, `<b>${esc(c.nome)} · ${esc(c.uf)}</b><div class="fm-dn">${fmtNum(c.n)} chamado${c.n === 1 ? '' : 's'}</div>${porTipo(c.cs)}`); }
      if (p) { const u = p.dataset.uf, n = porUf[u] || 0;
        return mostrar(ev, `<b>${esc(FE_UF_NOME[u] || u)}</b><div class="fm-dn">${n ? fmtNum(n) + ' chamado' + (n === 1 ? '' : 's') : 'Nenhum chamado'}</div>${n ? porTipo(l.filter(c => c._uf === u)) : ''}${uf === u ? '' : '<div class="fm-dc">Clique para aproximar</div>'}`); }
      dica.classList.remove('aberta');
    };
    svg.onmouseleave = () => dica.classList.remove('aberta');
    svg.onclick = ev => { const p = ev.target.closest('.fm-uf'); if (p) aoEscolher(p.dataset.uf === uf ? '' : p.dataset.uf); };
    // título, lista ao lado e legenda
    const nUf = uf ? (porUf[uf] || 0) : l.length;
    $('#fm-tit').textContent = uf ? `${FE_UF_NOME[uf] || uf} (${uf})` : 'Brasil';
    $('#fm-sub').textContent = `${fmtNum(nUf)} chamado${nUf === 1 ? '' : 's'}${uf ? ` em ${cids.filter(c => c.uf === uf).length} cidade(s)` : ` em ${Object.keys(porUf).length} estado(s)`}${semPonto.length ? ` · ${semPonto.length} cidade(s) sem ponto no mapa` : ''}`;
    $('#fm-voltar').classList.toggle('hidden', !uf);
    $('#fm-voltar').onclick = () => aoEscolher('');
    const lista = uf ? cids.filter(c => c.uf === uf).map(c => ({ k: c.nome, n: c.n, sub: c.lat == null ? 'sem ponto no mapa' : '' }))
      : Object.entries(porUf).sort((a, b) => b[1] - a[1]).map(([u, n]) => ({ k: u, nome: FE_UF_NOME[u] || u, n, uf: u }));
    const maxL = Math.max(1, ...lista.map(x => x.n));
    $('#fm-lado').innerHTML = `<div class="fe-mapa-lado-tit">${uf ? 'Cidades' : 'Estados'}</div>${lista.length ? lista.map(x => `<${x.uf ? `button type="button" data-luf="${x.uf}"` : 'div'} class="fm-item">
        <span class="fm-item-nome">${x.uf ? `<b>${x.uf}</b> ${esc(x.nome)}` : `<b>${esc(x.k)}</b>`}${x.sub ? `<small>${x.sub}</small>` : ''}</span><span class="fm-item-n">${fmtNum(x.n)}</span>
        <span class="fm-item-barra"><span style="width:${Math.max(4, x.n * 100 / maxL)}%"></span></span></${x.uf ? 'button' : 'div'}>`).join('') : '<p class="muted small">Nenhum chamado.</p>'}`;
    $$('[data-luf]', $('#fm-lado')).forEach(b => b.onclick = () => aoEscolher(b.dataset.luf));
    const faixas = []; // faixas exatas: as quantidades de 1 até o maior que caem em cada tom
    for (let n = 1; n <= maxUf; n++) { const c = this.cor(n, maxUf), u = faixas[faixas.length - 1]; if (u && u[0] === c) u[2] = n; else faixas.push([c, n, n]); }
    $('#fm-leg').innerHTML = `<span class="muted small">Chamados por estado:</span><span class="fm-leg-i"><i style="background:${FE_SEM}"></i>nenhum</span>
      ${faixas.map(([c, a, b]) => `<span class="fm-leg-i"><i style="background:${c}"></i>${a === b ? fmtNum(a) : fmtNum(a) + '–' + fmtNum(b)}</span>`).join('')}
      <span class="fm-leg-i"><i class="fm-leg-ponto"></i>cidade (o tamanho mostra a quantidade)</span>`;
  },
};
