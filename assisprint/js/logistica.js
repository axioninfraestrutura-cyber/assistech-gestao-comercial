/* AssisPrint — Logística: entregas de toner
   Abas:
   - Pedidos de toner: todos os pedidos abertos e o total de toners; marca a prioridade de entrega; escolhe os pedidos e toca
     em "Colocar em rota": o endereço de cada empresa/filial vira ponto no mapa e o sistema mostra as duas opções de rota
     (1. mais rápida, 2. começando pela prioridade) para escolher o motorista e salvar.
   - Rotas: cada rota com o motorista, as paradas na ordem e o andamento; o mapa mostra o caminho e onde o motorista está.
   - Mapa ao vivo: onde estão os motoristas e os técnicos agora (localização mandada pelo aplicativo).
   Mapas e rotas pelo OpenStreetMap (js/mapa.js). O servidor confere as permissões (logistica.ver e logistica.rotas). */

// Onde a tela roda: no AssisPrint (padrão) ou dentro do sistema Assistech (portal), que define window.LG_CTX antes deste arquivo
const LG = Object.assign({
  db: () => sb, alvo: () => vista(), pode: k => pode(k), eu: () => Est.eu, topo: '',
  chamado: id => `href="#/chamado?id=${id}"`,
  equip: id => { location.hash = '#/equip?id=' + id; },
  motorista: papel => !!(perfilDe(papel)?.permissoes?.['entregas.fazer']) || papel === 'motorista',
  raiz: () => window.AP_APP ? '../../' : '../',
}, window.LG_CTX || {});

const Logistica = {
  // foto do perfil de quem leva a entrega (ou as iniciais do nome quando a pessoa não pôs foto)
  avatar(foto, tipo = 'mot', grande = false, nome = '') {
    const sigla = esc(Mapa.iniciais(nome));
    return `<span class="lg-av lg-av-${tipo}${grande ? ' grande' : ''}">${foto ? `<img src="${esc(foto)}" alt="" onerror="this.outerHTML='<b>${sigla}</b>'">` : `<b>${sigla}</b>`}</span>`;
  },
  timer: null,
  parar() { if (this.timer) { clearInterval(this.timer); this.timer = null; } },

  // abas da Logística: as de entrega (logistica.ver / logistica.rotas) e as de toner (toner.ver / estoque)
  abas() {
    const ent = LG.pode('logistica.ver') || LG.pode('logistica.rotas');
    return [['pedidos', 'Pedidos de toner', ent], ['rotas', 'Rotas', ent], ['mapa', 'Mapa ao vivo', ent],
      ['toner', 'Níveis de toner', LG.pode('toner.ver')], ['estoque', 'Estoque', LG.pode('estoque.ver') || LG.pode('estoque.editar')]].filter(a => a[2]);
  },
  cabecalho(aba, acoes = '') {
    return `${LG.topo}
      <div class="ap-titulo"><div><h1>Logística</h1><p class="muted">Entregas e toner: pedidos abertos, rotas dos motoristas, onde cada um está agora, níveis de toner das impressoras e estoque.</p></div>${acoes ? `<div class="ap-acoes">${acoes}</div>` : ''}</div>
      <div class="ap-abas">${this.abas().map(([k, t]) => `<a href="#/logistica?aba=${k}" class="${aba === k ? 'ativo' : ''}">${t}</a>`).join('')}</div>`;
  },

  async tela(aba = 'pedidos') {
    this.parar();
    const edita = LG.pode('logistica.rotas'), abas = this.abas().map(a => a[0]);
    if (!abas.includes(aba)) aba = abas[0] || 'pedidos';
    if (aba === 'toner') return Toner.tela();
    if (aba === 'estoque') return Estoque.tela();
    LG.alvo().innerHTML = `${this.cabecalho(aba)}
      <div id="lg-corpo"><div class="vazio">Carregando…</div></div>`;
    // sai da tela: para de atualizar o mapa
    const h = location.hash; const sair = () => { if (location.hash.split('?')[0] !== h.split('?')[0]) { this.parar(); window.removeEventListener('hashchange', sair); } };
    window.addEventListener('hashchange', sair);
    // Rotas e Mapa ao vivo cabem na altura da tela (sem barra de rolagem)
    if (!this._encaixe) { this._encaixe = true; window.addEventListener('resize', () => this.encaixar()); }
    this.encaixar(); setTimeout(() => this.encaixar(), 350); setTimeout(() => this.encaixar(), 1200);
    if (aba === 'pedidos') return this.pedidos(edita);
    if (aba === 'rotas') return this.rotas(edita);
    return this.aoVivo();
  },

  // mede onde a área de baixo começa e o que sobra embaixo, para Rotas e Mapa ao vivo ocuparem só o que cabe na tela
  encaixar() {
    const c = document.getElementById('lg-corpo'), raiz = document.documentElement; if (!c) return;
    raiz.style.setProperty('--lg-topo', Math.round(c.getBoundingClientRect().top + window.scrollY) + 'px');
    raiz.style.setProperty('--lg-sobra', '0px');
    const passa = raiz.scrollHeight - window.innerHeight;
    if (passa > 0 && c.querySelector('.lg-vivo, .lg-rotas')) raiz.style.setProperty('--lg-sobra', passa + 'px');
    document.querySelectorAll('.mp-mapa').forEach(el => el._mapa?.invalidateSize());
  },

  // ============================== Pedidos de toner ==============================
  async pedidos(edita) {
    const lista = chk(await LG.db().rpc('logistica_pedidos')) || [];
    const st = { sel: new Set(), busca: '', so: sessionStorage.getItem('lg_so') || 'livres' };
    const trocaModelo = LG.pode('logistica.rotas') || LG.pode('chamados.editar');
    const corpo = $('#lg-corpo');
    const totalToner = l => l.reduce((s, p) => s + (tonersDo({ tipo: 'Toner', toner: p.toner })?.total || 0), 0);
    corpo.innerHTML = `
      <div class="kpis ap-kpis" id="lg-kpis"></div>
      <div class="card cl-barra lg-barra">
        ${campoBusca({ id: 'lg-busca', placeholder: 'Buscar por empresa, filial, impressora ou nº do pedido' })}
        <div class="cl-chips" id="lg-chips"></div>
        ${edita ? `<div class="lg-acoes"><button class="btn" id="lg-pri" disabled>★ Prioridade</button>
          <button class="btn btn-primario" id="lg-rota" disabled>Colocar em rota</button></div>` : ''}
      </div>
      <div id="lg-lista"></div>`;
    const filtrados = () => {
      const t = st.busca.trim().toLowerCase();
      return lista.filter(p => (st.so === 'todos' || (st.so === 'livres' ? !p.rota : st.so === 'rota' ? !!p.rota : p.prioridade))
        && (!t || [p.empresa, p.destino, p.impressora, p.setor, numCh(p.id), Mapa.textoEndereco(p.end)].join(' ').toLowerCase().includes(t)));
    };
    const desenhar = () => {
      const l = filtrados(), livres = lista.filter(p => !p.rota);
      $('#lg-kpis').innerHTML = `<div class="card kpi"><small>Pedidos de toner abertos</small><strong>${fmtNum(lista.length)}</strong><span>${fmtNum(totalToner(lista))} toner(s) no total</span></div>
        <div class="card kpi amarelo"><small>Aguardando rota</small><strong>${fmtNum(livres.length)}</strong><span>${fmtNum(totalToner(livres))} toner(s)</span></div>
        <div class="card kpi"><small>Em rota</small><strong>${fmtNum(lista.length - livres.length)}</strong></div>
        <div class="card kpi vermelho"><small>Prioridade de entrega</small><strong>${fmtNum(lista.filter(p => p.prioridade).length)}</strong></div>`;
      $('#lg-chips').innerHTML = [['livres', 'Aguardando rota'], ['prioridade', 'Prioridade'], ['rota', 'Em rota'], ['todos', 'Todos']]
        .map(([v, t]) => `<button type="button" data-so="${v}" class="${st.so === v ? 'ativo' : ''}">${t}</button>`).join('');
      [...st.sel].forEach(id => { if (!l.some(p => p.id === id && !p.rota)) st.sel.delete(id); });
      if (edita) {
        $('#lg-rota').disabled = !st.sel.size; $('#lg-pri').disabled = !st.sel.size;
        $('#lg-rota').textContent = st.sel.size ? `Colocar em rota (${st.sel.size})` : 'Colocar em rota';
      }
      const el = $('#lg-lista');
      if (!l.length) { el.innerHTML = `<div class="card vazio">${lista.length ? 'Nenhum pedido com esse filtro.' : 'Nenhum pedido de toner aberto.'}</div>`; return; }
      const livresL = l.filter(p => !p.rota);
      el.innerHTML = `<div class="card cl-tabela-card"><table class="tabela lg-tabela"><thead><tr>
        ${edita ? `<th class="lg-ck"><input type="checkbox" id="lg-todos" ${livresL.length && livresL.every(p => st.sel.has(p.id)) ? 'checked' : ''} aria-label="Selecionar todos"></th>` : ''}
        <th>Pedido</th><th>Entregar em</th><th>Toner</th><th>Situação</th></tr></thead><tbody>
        ${l.map(p => { const t = tonersDo({ tipo: 'Toner', toner: p.toner }); return `<tr data-lg="${p.id}" class="${p.prioridade ? 'lg-pri' : ''}">
          ${edita ? `<td class="lg-ck">${p.rota ? '' : `<input type="checkbox" data-sel="${p.id}" ${st.sel.has(p.id) ? 'checked' : ''} aria-label="Selecionar ${numCh(p.id)}">`}</td>` : ''}
          <td><a class="link" ${LG.chamado(p.id)}><b>${numCh(p.id)}</b></a><button type="button" class="lg-info" data-info="${p.id}" aria-label="Ver detalhes do pedido ${numCh(p.id)}" aria-expanded="false" title="Ver detalhes do pedido">i</button>${p.prioridade ? ' <span class="lg-estrela" title="Prioridade de entrega">★ Prioridade</span>' : ''}
            <div class="sub">aberto ${relativo(p.created_at)}${p.impressora ? ' · ' + esc(p.impressora) : ''}${p.setor ? ' · ' + esc(p.setor) : ''}</div></td>
          <td><b>${esc(p.destino)}</b><div class="sub">${esc(Mapa.textoEndereco(p.end) || 'Sem endereço cadastrado')}${p.end?.lat ? '' : ' <span class="lg-semgeo" title="Ainda sem ponto no mapa">· sem ponto no mapa</span>'}</div></td>
          <td>${t ? pilulasToner(t) : ''}${ModeloLg.celula(p, trocaModelo)}</td>
          <td>${p.rota ? `<span class="lg-st lg-st-${p.rota.status}">${p.rota.status === 'em_andamento' ? 'Saiu para entrega' : 'Em rota'}</span><div class="sub">${esc(p.rota.motorista || '')}</div>`
            : '<span class="muted">Aguardando rota</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
      Balao.ligar(el, id => lista.find(p => p.id === +id));
      $$('[data-modelo]', el).forEach(b => b.onclick = () => ModeloLg.alterar(lista.find(p => p.id === +b.dataset.modelo), desenhar));
      if (!edita) return;
      $$('[data-sel]', el).forEach(c => c.onchange = () => { c.checked ? st.sel.add(+c.dataset.sel) : st.sel.delete(+c.dataset.sel); desenhar(); });
      if ($('#lg-todos')) $('#lg-todos').onchange = ev => { livresL.forEach(p => ev.target.checked ? st.sel.add(p.id) : st.sel.delete(p.id)); desenhar(); };
    };
    let q = 0;
    $('#lg-busca').oninput = ev => { cancelAnimationFrame(q); q = requestAnimationFrame(() => { st.busca = ev.target.value; desenhar(); }); };
    $('#lg-chips').onclick = ev => { const b = ev.target.closest('[data-so]'); if (!b) return; st.so = b.dataset.so; sessionStorage.setItem('lg_so', st.so); desenhar(); };
    if (edita) {
      $('#lg-pri').onclick = async () => {
        const ids = [...st.sel], ligar = !ids.every(id => lista.find(p => p.id === id)?.prioridade);
        try { chk(await LG.db().rpc('logistica_prioridade', { p_ids: ids, p_ligar: ligar }));
          ids.forEach(id => { const p = lista.find(x => x.id === id); if (p) p.prioridade = ligar; });
          toast(ligar ? `Prioridade de entrega marcada em ${ids.length} pedido(s)` : 'Prioridade de entrega tirada'); desenhar(); } catch (e) { erro(e); }
      };
      $('#lg-rota').onclick = () => this.planejar(lista.filter(p => st.sel.has(p.id)), () => this.tela('pedidos'));
    }
    desenhar();
  },

  // ---------- Colocar em rota: pontos no mapa, as duas opções de rota, motorista e salvar ----------
  // rota = null: nova rota com os pedidos escolhidos. rota = {...}: alterar a rota (os pedidos dela + os que estão aguardando rota, para incluir)
  async planejar(pedidos, depois, rota = null, extras = []) {
    const motoristas = chk(await LG.db().rpc('logistica_motoristas')) || [];
    if (!motoristas.length) return toast('Ninguém pode levar entregas ainda. Em Acessos, crie a pessoa com o perfil "Motorista" ou "Técnico Assistech".', 'erro');
    const locs = chk(await LG.db().rpc('logistica_localizacoes')) || [];
    const saiu = rota?.status === 'em_andamento';
    const todos = [...pedidos, ...extras], dentro = new Set(pedidos.map(p => p.id));
    abrirModal(rota ? `Alterar a rota de ${esc(rota.motorista_nome || 'Motorista')}` : `Colocar ${pedidos.length} pedido(s) em rota`, `
      <div class="lg-plan">
        <div class="lg-plan-lado">
          <label class="campo">Quem vai levar<select id="lp-mot"${saiu ? ' disabled' : ''}><option value="">Escolha o motorista ou o técnico</option>${[['Motoristas', motoristas.filter(m => m.papel === 'motorista')], ['Técnicos da Assistech', motoristas.filter(m => m.papel !== 'motorista')]].filter(g => g[1].length).map(([g, l]) => `<optgroup label="${g}">${l.map(m => `<option value="${esc(m.user_id)}"${rota?.motorista_id === m.user_id ? ' selected' : ''}>${esc(m.nome)}</option>`).join('')}</optgroup>`).join('')}</select></label>
          ${saiu ? '<p class="small lg-aviso-rota">A rota já saiu para entrega: as entregas feitas ficam como estão e o caminho é refeito a partir de onde o motorista está agora.</p>' : ''}
          <p class="small muted" id="lp-partida">A rota sai de onde o motorista estiver. Escolha o motorista para usar a localização dele agora.</p>
          <div id="lp-opcoes" class="lg-opcoes"><div class="muted small">Calculando os pontos no mapa…</div></div>
          <h4 class="lg-rd-sub">Pedidos da rota <span class="small muted">· marque, desmarque ou ★ prioridade e a rota é refeita</span></h4>
          <div id="lp-pedidos" class="lg-escolha"></div>
          <h4 class="lg-rd-sub">Ordem das paradas</h4>
          <ol class="lg-ordem" id="lp-ordem"></ol>
        </div>
        <div class="lg-plan-mapa" id="lp-mapa"></div>
      </div>`, {
      salvar: rota ? 'Salvar alteração' : 'Salvar rota',
      onSalvar: async () => {
        const mot = motoristas.find(m => m.user_id === $('#lp-mot').value);
        if (!mot) { $('#lp-mot').focus(); throw new Error('Escolha quem vai levar: um motorista ou um técnico da Assistech.'); }
        const plano = planos[escolhido];
        if (!plano || calculando) throw new Error('Espere o cálculo da rota terminar.');
        const linhas = plano.ordem.map(i => { const p = comPonto[i]; return { chamado_id: p.id, cliente_id: p.cliente_id, filial_id: p.filial_id || null, destino: p.destino,
          endereco: Mapa.textoEndereco(p.end), lat: p.lat, lng: p.lng, prioridade: !!p.prioridade }; });
        if (!linhas.length) throw new Error(rota ? 'Deixe pelo menos um pedido na rota. Para tirar todos, cancele a rota.' : 'Escolha pelo menos um pedido.');
        if (rota) {
          chk(await LG.db().rpc('rota_editar', { p_rota: rota.id, p_motorista: mot.user_id, p_modo: escolhido, p_distancia: plano.distancia, p_duracao: plano.duracao, p_geometria: plano.geometria, p_paradas: linhas }));
          toast(saiu ? 'Rota alterada. O aplicativo do motorista recebe as paradas novas.' : `Rota de ${mot.nome} alterada.`);
        } else {
          const r = chk(await LG.db().from('rotas').insert({ motorista_id: mot.user_id, motorista_nome: mot.nome, modo: escolhido, distancia_m: plano.distancia, duracao_s: plano.duracao,
            geometria: plano.geometria, criado_por_nome: LG.eu()?.nome || null }).select('id').single());
          try { chk(await LG.db().from('rota_paradas').insert(linhas.map((l, n) => ({ ...l, rota_id: r.id, ordem: n + 1 })))); }
          catch (e) { await LG.db().from('rotas').delete().eq('id', r.id); throw e; }
          toast(`Rota salva para ${mot.nome}. Ela aparece no aplicativo do motorista.`);
        }
        depois && depois();
      },
    });
    $('#modal')?.classList.add('modal-largo');
    let mapa, camada, planos = {}, escolhido = rota?.modo || (pedidos.some(p => p.prioridade) ? 'prioridade' : 'rapida'), comPonto = [], calculando = false, vez = 0;
    const L = await Mapa.carregar().catch(e => { erro(e); return null; }); if (!L) return;
    mapa = await Mapa.criar($('#lp-mapa'));
    // 1) endereço -> ponto (só os que ainda não têm; guarda para as próximas vezes)
    const semPonto = todos.filter(p => !(p.end?.lat && p.end?.lng && p.end.geo_endereco === Mapa.textoEndereco(p.end)) && !(p.end?.lat && p.end?.lng && extras.includes(p)));
    let n = 0;
    for (const p of semPonto) {
      $('#lp-opcoes').innerHTML = `<div class="muted small">Encontrando os endereços no mapa… ${++n} de ${semPonto.length}</div>`;
      const g = await Mapa.geocodificar(p.end || {});
      if (g) {
        p.end = { ...(p.end || {}), lat: g.lat, lng: g.lng, geo_endereco: Mapa.textoEndereco(p.end) };
        LG.db().rpc('geo_guardar', { p_tipo: p.filial_id ? 'filial' : 'cliente', p_id: p.filial_id || p.cliente_id, p_lat: g.lat, p_lng: g.lng, p_endereco: Mapa.textoEndereco(p.end) }).then(() => {}, () => {});
      }
    }
    const temPonto = p => p.end?.lat && p.end?.lng;
    // lista para marcar/desmarcar e ★ prioridade
    const listaPedidos = () => {
      $('#lp-pedidos').innerHTML = todos.map(p => `<label class="lg-esc ${dentro.has(p.id) ? 'on' : ''} ${temPonto(p) ? '' : 'sem'}"><input type="checkbox" data-in="${p.id}"${dentro.has(p.id) ? ' checked' : ''}${temPonto(p) ? '' : ' disabled'}>
        <div><b>${esc(p.destino)}</b><small>${numCh(p.id)} · ${temPonto(p) ? esc(p.end?.bairro || Mapa.textoEndereco(p.end)) : 'endereço não encontrado no mapa'}${extras.includes(p) && !dentro.has(p.id) ? ' · aguardando rota' : ''}</small></div>
        <button type="button" class="lg-pri-bt ${p.prioridade ? 'on' : ''}" data-pri="${p.id}" title="${p.prioridade ? 'Tirar a prioridade' : 'Marcar como prioridade'}">★</button></label>`).join('');
      $$('[data-in]', $('#lp-pedidos')).forEach(c => c.onchange = () => { const id = +c.dataset.in; c.checked ? dentro.add(id) : dentro.delete(id); listaPedidos(); calcular(); });
      $$('[data-pri]', $('#lp-pedidos')).forEach(b => b.onclick = async ev => {
        ev.preventDefault(); const p = todos.find(x => x.id === +b.dataset.pri); b.disabled = true;
        try { chk(await LG.db().rpc('logistica_prioridade', { p_ids: [p.id], p_ligar: !p.prioridade })); p.prioridade = !p.prioridade; if (p.prioridade && dentro.has(p.id)) escolhido = 'prioridade'; listaPedidos(); calcular(); }
        catch (e) { erro(e); b.disabled = false; }
      });
    };
    const calcular = async () => {
      const minha = ++vez; calculando = true;
      comPonto = todos.filter(p => dentro.has(p.id) && temPonto(p)).map(p => ({ ...p, lat: p.end.lat, lng: p.end.lng }));
      const mot = $('#lp-mot').value, loc = locs.find(l => l.user_id === mot && Date.now() - new Date(l.atualizado_em) < 2 * 36e5);
      const inicio = loc ? { lat: loc.lat, lng: loc.lng } : null;
      $('#lp-partida').innerHTML = inicio ? `Saída: <b>onde o motorista está agora</b> (atualizado ${relativo(loc.atualizado_em)}).${saiu ? '' : ' Quando ele tocar em Começar entrega, a ordem é refeita a partir de onde ele estiver.'}`
        : `Sem a localização do motorista agora: a rota começa pela primeira parada.${saiu ? '' : ' Quando ele tocar em Começar entrega, a ordem é refeita a partir de onde ele estiver.'}`;
      if (!comPonto.length) { calculando = false; planos = {}; $('#lp-opcoes').innerHTML = '<div class="fi-erro">Marque pelo menos um pedido com endereço no mapa.</div>'; $('#lp-ordem').innerHTML = ''; if (camada) camada.remove(); return; }
      $('#lp-opcoes').innerHTML = '<div class="muted small">Calculando as rotas…</div>';
      try {
        const temPri = comPonto.some(p => p.prioridade);
        const novos = { rapida: await Mapa.planejar(comPonto, inicio, 'rapida') };
        novos.prioridade = temPri ? await Mapa.planejar(comPonto, inicio, 'prioridade') : novos.rapida;
        novos.inicio = inicio;
        if (minha !== vez) return;
        planos = novos;
      } catch (e) { if (minha === vez) { calculando = false; $('#lp-opcoes').innerHTML = `<div class="fi-erro">${esc(e.message)}</div>`; } return; }
      calculando = false;
      if (!comPonto.some(p => p.prioridade)) escolhido = 'rapida';
      mostrar();
    };
    const mostrar = () => {
      const op = (k, n, t, d) => `<button type="button" class="lg-opcao ${escolhido === k ? 'ativa' : ''}" data-op="${k}"><span class="lg-op-n">${n}</span><div><b>${t}</b><small>${d}</small>
        <span class="lg-op-num">${Mapa.km(planos[k].distancia)} · ${Mapa.tempo(planos[k].duracao)}</span></div></button>`;
      $('#lp-opcoes').innerHTML = op('rapida', 1, 'Rota mais rápida', 'A melhor ordem para fazer todas as entregas no menor tempo.')
        + (comPonto.some(p => p.prioridade) ? op('prioridade', 2, 'Começar pela prioridade', 'Primeiro os pedidos com ★ prioridade, depois os outros na melhor ordem.')
          : '<p class="small muted">Nenhum pedido marcado como ★ prioridade: só há a rota mais rápida.</p>');
      $$('[data-op]', $('#lp-opcoes')).forEach(b => b.onclick = () => { escolhido = b.dataset.op; mostrar(); });
      const pl = planos[escolhido];
      $('#lp-ordem').innerHTML = pl.ordem.map((i, k) => { const p = comPonto[i]; return `<li class="${p.prioridade ? 'lg-pri' : ''}"><span class="lg-num">${k + 1}</span><div><b>${esc(p.destino)}</b>${p.prioridade ? ' <span class="lg-estrela">★</span>' : ''}
        <small>${numCh(p.id)} · ${esc(Mapa.textoEndereco(p.end))}</small></div></li>`; }).join('');
      if (camada) camada.remove();
      camada = L.layerGroup().addTo(mapa);
      if (pl.geometria?.length) Mapa.caminho(pl.geometria, escolhido === 'prioridade' ? '#d97706' : '#2B1FB0').addTo(camada);
      pl.ordem.forEach((i, k) => { const p = comPonto[i]; L.marker([p.lat, p.lng], { icon: Mapa.icone(String(k + 1), p.prioridade ? '#d97706' : '#2B1FB0') }).bindTooltip(`${k + 1}. ${esc(p.destino)}`).addTo(camada); });
      const m = motoristas.find(x => x.user_id === $('#lp-mot').value) || {};
      if (planos.inicio) L.marker([planos.inicio.lat, planos.inicio.lng], { icon: Mapa.pessoa({ nome: m.nome, foto: m.foto_url, tipo: m.papel === 'motorista' ? 'motorista' : 'tecnico', andando: saiu }), zIndexOffset: 1000 }).bindTooltip('Está aqui agora').addTo(camada);
      Mapa.enquadrar(mapa, [...comPonto.map(p => [p.lat, p.lng]), ...(planos.inicio ? [[planos.inicio.lat, planos.inicio.lng]] : [])]);
    };
    $('#lp-mot').onchange = calcular;
    listaPedidos();
    calcular();
  },

  // ============================== Rotas ==============================
  async rotas(edita) {
    const [rotas, paradas, locs] = await Promise.all([
      LG.db().from('rotas').select('*').order('criado_em', { ascending: false }).limit(60).then(chk),
      LG.db().from('rota_paradas').select('*').order('ordem').then(chk),
      LG.db().rpc('logistica_localizacoes').then(r => chk(r) || [])]);
    const pessoas = await LG.db().rpc('logistica_motoristas').then(r => chk(r) || []).catch(() => []);
    const quem = id => pessoas.find(m => m.user_id === id) || locs.find(l => l.user_id === id) || {};
    const fotoDe = id => quem(id).foto_url, tipoDe = id => quem(id).papel && quem(id).papel !== 'motorista' ? 'tecnico' : 'motorista';
    const porRota = paradas.reduce((m, p) => ((m[p.rota_id] ||= []).push(p), m), {});
    const ROT = { planejada: 'Planejada', em_andamento: 'Em andamento', concluida: 'Concluída', cancelada: 'Cancelada' };
    const corpo = $('#lg-corpo');
    if (!rotas.length) { corpo.innerHTML = '<div class="card vazio">Nenhuma rota ainda. Em <b>Pedidos de toner</b>, escolha os pedidos e toque em <b>Colocar em rota</b>.</div>'; return; }
    let sel = +(sessionStorage.getItem('lg_rota') || 0); if (!rotas.some(r => r.id === sel)) sel = (rotas.find(r => r.status === 'em_andamento') || rotas[0]).id;
    corpo.innerHTML = `<div class="lg-rotas"><div class="lg-rotas-lista" id="lg-rl"></div><div class="lg-rota-det card"><div id="lg-rd"></div><div class="lg-mapa" id="lg-rmapa"></div></div></div>`;
    const lista = () => {
      $('#lg-rl').innerHTML = rotas.map(r => { const ps = porRota[r.id] || [], ok = ps.filter(p => p.status === 'entregue').length; return `<button type="button" class="card lg-rota ${r.id === sel ? 'ativa' : ''}" data-rota="${r.id}">
        <div class="lg-rota-topo">${Logistica.avatar(fotoDe(r.motorista_id), tipoDe(r.motorista_id) === 'motorista' ? 'mot' : 'tec', false, r.motorista_nome)}<div class="lg-rota-nome"><b>${esc(r.motorista_nome || 'Motorista')}</b><small class="muted">${fmtDataHora(r.iniciada_em || r.criado_em)}</small></div><span class="lg-st lg-st-${r.status}">${ROT[r.status]}</span></div>
        <div class="lg-prog" title="${ok} de ${ps.length} entrega(s)"><span style="width:${ps.length ? Math.round(ok / ps.length * 100) : 0}%"></span></div>
        <small>${ok} de ${ps.length} entrega(s) · ${Mapa.km(r.distancia_m)} · ${Mapa.tempo(r.duracao_s)}</small></button>`; }).join('');
      $$('[data-rota]', $('#lg-rl')).forEach(b => b.onclick = () => { sel = +b.dataset.rota; sessionStorage.setItem('lg_rota', sel); lista(); detalhe(); });
    };
    let mapa = null, camada = null, marc = null, enquadrada = null;
    const ativa = r => ['planejada', 'em_andamento'].includes(r.status);
    // onde o motorista da rota está agora (atualiza sozinho)
    const moverMotorista = () => {
      const r = rotas.find(x => x.id === sel), loc = locs.find(l => l.user_id === r.motorista_id);
      if (!camada || !window.L) return;
      if (!loc || !ativa(r)) { if (marc) { marc.remove(); marc = null; } return; }
      const dica = `${esc(r.motorista_nome)} · ${relativo(loc.atualizado_em)}`;
      if (!marc) marc = window.L.marker([loc.lat, loc.lng], { icon: Mapa.pessoa({ nome: r.motorista_nome, foto: fotoDe(r.motorista_id), tipo: tipoDe(r.motorista_id), andando: r.status === 'em_andamento' }), zIndexOffset: 1000 }).bindTooltip(dica).addTo(camada);
      else { marc.setLatLng([loc.lat, loc.lng]); marc.setTooltipContent(dica); }
      const t = document.getElementById('lg-rd-loc'); if (t) t.textContent = `📍 ${r.status === 'em_andamento' ? 'Em rota agora' : 'Onde está agora'} · localização ${relativo(loc.atualizado_em)}`;
    };
    const detalhe = async () => {
      const r = rotas.find(x => x.id === sel), ps = porRota[r.id] || [], loc = locs.find(l => l.user_id === r.motorista_id);
      const okN = ps.filter(p => p.status === 'entregue').length, hora = d => d ? new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
      $('#lg-rd').innerHTML = `<div class="lg-rd-topo"><div class="lg-rd-quem">${Logistica.avatar(fotoDe(r.motorista_id), tipoDe(r.motorista_id) === 'motorista' ? 'mot' : 'tec', true, r.motorista_nome)}<div><h3>${esc(r.motorista_nome || 'Motorista')}</h3>
        <span class="lg-st lg-st-${r.status}">${ROT[r.status]}</span> <span class="small muted">${tipoDe(r.motorista_id) === 'motorista' ? 'Motorista' : 'Técnico da Assistech'} · ${r.modo === 'prioridade' ? 'começando pela prioridade' : 'rota mais rápida'}</span></div></div>
        ${edita && ['planejada', 'em_andamento'].includes(r.status) ? `<div class="lg-rd-bts"><button class="btn btn-sm btn-primario" id="lg-alterar">Alterar rota</button>${r.status === 'planejada' ? '<button class="btn btn-sm" id="lg-cancelar">Cancelar rota</button>' : ''}</div>` : ''}</div>
        <div class="lg-rd-num"><div><small>Entregas</small><b>${okN} de ${ps.length}</b></div><div><small>Distância</small><b>${Mapa.km(r.distancia_m)}</b></div>
          <div><small>Tempo previsto</small><b>${Mapa.tempo(r.duracao_s)}</b></div><div><small>${r.concluida_em ? 'Saiu · terminou' : 'Saiu'}</small><b>${r.iniciada_em ? hora(r.iniciada_em) : 'Ainda não'}${r.concluida_em ? ' · ' + hora(r.concluida_em) : ''}</b></div></div>
        ${ativa(r) ? `<p class="small lg-rd-loc" id="lg-rd-loc">${loc ? `📍 ${r.status === 'em_andamento' ? 'Em rota agora' : 'Onde está agora'} · localização ${relativo(loc.atualizado_em)}` : '📍 Aguardando a localização do aplicativo'}</p>` : ''}
        <h4 class="lg-rd-sub">Paradas</h4>
        <ol class="lg-ordem lg-linha">${ps.map(p => `<li class="${p.status === 'entregue' ? 'lg-ok' : ''}${p.prioridade ? ' lg-pri' : ''}"><span class="lg-num">${p.status === 'entregue' ? '✔' : p.ordem}</span><div>
          <b>${esc(p.destino || '')}</b>${p.prioridade ? ' <span class="lg-estrela">★</span>' : ''} <a class="link small" ${LG.chamado(p.chamado_id)}>${numCh(p.chamado_id)}</a>
          <small>${esc(p.endereco || '')}</small>${p.status === 'entregue' ? `<small>Entregue a <b>${esc(p.recebedor || '')}</b> ${fmtDataHora(p.entregue_em)} · <a class="link" href="#/entrega-comprovante?id=${p.id}">comprovante</a></small>` : ''}</div></li>`).join('')}</ol>`;
      if ($('#lg-alterar')) $('#lg-alterar').onclick = async ev => {
        const b = ev.currentTarget; b.disabled = true;
        try {
          const todos = chk(await LG.db().rpc('logistica_pedidos')) || [];
          const daRota = todos.filter(p => p.rota?.id === r.id), livres = todos.filter(p => !p.rota);
          if (!daRota.length && !livres.length) { b.disabled = false; return toast('Não há pedidos para esta rota.', 'erro'); }
          await this.planejar(daRota, () => this.tela('rotas'), r, livres);
        } catch (e) { erro(e); }
        b.disabled = false;
      };
      if ($('#lg-cancelar')) $('#lg-cancelar').onclick = async () => {
        if (!await confirmar('Cancelar esta rota? Os pedidos voltam para "Aguardando rota".', { titulo: 'Cancelar rota', botao: 'Cancelar rota' })) return;
        try { chk(await LG.db().from('rotas').update({ status: 'cancelada' }).eq('id', r.id)); toast('Rota cancelada'); this.tela('rotas'); } catch (e) { erro(e); }
      };
      try {
        const L = await Mapa.carregar(); if (!mapa) mapa = await Mapa.criar($('#lg-rmapa'));
        if (camada) camada.remove(); camada = L.layerGroup().addTo(mapa);
        if (r.geometria?.length) Mapa.caminho(r.geometria).addTo(camada);
        ps.filter(p => p.lat).forEach(p => L.marker([p.lat, p.lng], { icon: Mapa.icone(p.status === 'entregue' ? '✔' : String(p.ordem), p.status === 'entregue' ? '#059669' : p.prioridade ? '#d97706' : '#2B1FB0') }).bindTooltip(`${p.ordem}. ${esc(p.destino || '')}`).addTo(camada));
        marc = null; moverMotorista();
        if (enquadrada !== r.id) { enquadrada = r.id; Mapa.enquadrar(mapa, [...ps.filter(p => p.lat).map(p => [p.lat, p.lng]), ...(loc && ativa(r) ? [[loc.lat, loc.lng]] : [])]); }
      } catch (e) { $('#lg-rmapa').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; }
    };
    lista(); detalhe();
    // tempo real: a cada 10 s a posição do motorista anda no mapa; se uma entrega foi feita, a rota é redesenhada
    this.timer = setInterval(async () => {
      try {
        const r = rotas.find(x => x.id === sel);
        const [n, ps] = await Promise.all([LG.db().rpc('logistica_localizacoes').then(x => chk(x) || []),
          ativa(r) ? LG.db().from('rota_paradas').select('*').eq('rota_id', r.id).order('ordem').then(chk) : Promise.resolve(null)]);
        locs.splice(0, locs.length, ...n);
        const antes = (porRota[r.id] || []).map(p => p.id + p.status).join();
        if (ps && ps.map(p => p.id + p.status).join() !== antes) { porRota[r.id] = ps; lista(); detalhe(); } else moverMotorista();
      } catch { }
    }, 10000);
  },

  // ============================== Mapa ao vivo ==============================
  async aoVivo() {
    const corpo = $('#lg-corpo');
    corpo.innerHTML = `<div class="lg-vivo"><div class="card lg-vivo-lista" id="lg-vl"></div><div class="card lg-mapa lg-mapa-alto" id="lg-vmapa"></div></div>`;
    let mapa, camada, primeira = true;
    try { mapa = await Mapa.criar($('#lg-vmapa')); } catch (e) { $('#lg-vmapa').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
    const desenhar = async () => {
      const locs = chk(await LG.db().rpc('logistica_localizacoes')) || [];
      const tipo = l => l.papel === 'motorista' ? 'Motorista' : 'Técnico';
      $('#lg-vl').innerHTML = `<h3>Agora</h3>${locs.length ? locs.map(l => `<button type="button" class="lg-pessoa" data-lat="${l.lat}" data-lng="${l.lng}">
        ${Logistica.avatar(l.foto_url, tipo(l) === 'Motorista' ? 'mot' : 'tec', false, l.nome)}<div><b>${esc(l.nome)}</b>
        <small>${tipo(l)}${l.rota_status === 'em_andamento' ? ' · em entrega' : ''} · ${relativo(l.atualizado_em)}</small></div></button>`).join('')
        : '<p class="small muted">Ninguém mandou a localização nas últimas 12 horas. Ela chega quando o técnico ou o motorista está com o aplicativo aberto (ou com a localização ligada no celular).</p>'}`;
      $$('[data-lat]', $('#lg-vl')).forEach(b => b.onclick = () => mapa.setView([+b.dataset.lat, +b.dataset.lng], 16));
      if (camada) camada.remove(); camada = window.L.layerGroup().addTo(mapa);
      locs.forEach(l => window.L.marker([l.lat, l.lng], { icon: Mapa.pessoa({ nome: l.nome, foto: l.foto_url, tipo: tipo(l) === 'Motorista' ? 'motorista' : 'tecnico', andando: l.rota_status === 'em_andamento' }) })
        .bindTooltip(`${esc(l.nome)} · ${relativo(l.atualizado_em)}`).addTo(camada));
      if (primeira && locs.length) { Mapa.enquadrar(mapa, locs.map(l => [l.lat, l.lng])); primeira = false; }
    };
    await desenhar().catch(erro);
    this.timer = setInterval(() => desenhar().catch(() => {}), 20000);
  },

  // ============================== Comprovante de entrega ==============================
  async comprovante(id) {
    const c = chk(await LG.db().rpc('entrega_comprovante', { p_parada: id }));
    if (!c) { LG.alvo().innerHTML = '<div class="vazio">Comprovante não encontrado.</div>'; return; }
    const r = await LG.db().storage.from('chamados').createSignedUrls([c.foto, c.assinatura].filter(Boolean), 3600);
    const url = Object.fromEntries((r.data || []).map(x => [x.path, x.signedUrl]));
    const t = tonersDo({ tipo: 'Toner', toner: c.toner });
    LG.alvo().innerHTML = `
      <div class="ap-titulo nao-imprimir"><div><a class="link small" ${LG.chamado(c.chamado_id)}>← Chamado ${numCh(c.chamado_id)}</a><h1>Comprovante de entrega</h1></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="ce-imprimir">Imprimir ou salvar PDF</button></div></div>
      <div class="card card-pad ce-doc">
        <div class="ce-cab"><img src="${LG.raiz()}assets/simbolo.svg" alt="Assistech" onerror="this.remove()"><div><h2>Comprovante de entrega</h2><p class="muted">Pedido ${numCh(c.chamado_id)} · entrega nº ${c.parada_id}</p></div></div>
        <dl class="ch-dl">
          <div><dt>Empresa</dt><dd><b>${esc(c.empresa || '')}</b>${c.cnpj ? `<div class="sub">CNPJ ${esc(c.cnpj)}</div>` : ''}</dd></div>
          <div><dt>Entregue em</dt><dd>${esc(c.destino || '')}<div class="sub">${esc(c.endereco || '')}</div></dd></div>
          <div><dt>Itens</dt><dd>${t ? pilulasToner(t) : 'Toner'}</dd></div>
          <div><dt>Data e hora</dt><dd>${fmtDataHora(c.entregue_em)}</dd></div>
          <div><dt>Motorista</dt><dd>${esc(c.motorista || '')}</dd></div>
          <div><dt>Recebido por</dt><dd><b>${esc(c.recebedor || '')}</b></dd></div>
          ${c.observacao ? `<div><dt>Observação</dt><dd>${esc(c.observacao)}</dd></div>` : ''}
        </dl>
        <p class="ce-decl">Declaro que recebi os itens acima em perfeito estado.</p>
        <div class="ce-assina">${url[c.assinatura] ? `<img src="${url[c.assinatura]}" alt="Assinatura de quem recebeu">` : ''}<span>${esc(c.recebedor || '')}</span></div>
        ${url[c.foto] ? `<h3>Foto da entrega</h3><img class="ce-foto" src="${url[c.foto]}" alt="Foto da entrega">` : ''}
      </div>`;
    $('#ce-imprimir').onclick = () => { const nat = window.AssisPrintNativo; if (window.AP_APP && nat?.imprimir) nat.imprimir(`Comprovante de entrega ${numCh(c.chamado_id)}`); else window.print(); };
  },

  // ============================== Chamado: entrega a caminho (cliente e equipe) ==============================
  // no chamado de Toner do cliente: o andamento da entrega em etapas; o mapa com o motorista só aparece quando é a vez do cliente
  async noChamado(ch, el) {
    if (!el || ch.tipo !== 'Toner') return;
    let e; try { e = chk(await LG.db().rpc('entrega_do_chamado', { p_chamado: ch.id })); } catch { return; }
    if (!e) return;
    const etapa = e.status === 'entregue' ? 4 : e.status === 'a_caminho' ? (e.antes ? 2 : 3) : 1;
    const passos = ['Pedido recebido', 'Entrega programada', 'Saiu para entrega', 'A caminho de você', 'Entregue'];
    const trilha = `<ol class="lg-trilha">${passos.map((t, i) => `<li class="${i < etapa ? 'feito' : i === etapa ? 'agora' : ''}"><i>${i < etapa || (i === 4 && etapa === 4) ? '✔' : i + 1}</i><span>${t}</span></li>`).join('')}</ol>`;
    const quando = d => { if (!d) return 'ainda hoje'; const x = new Date(d), h = new Date(); return x.toDateString() === h.toDateString() ? 'ainda hoje' : 'em ' + x.toLocaleDateString('pt-BR'); };
    if (e.status === 'entregue') { el.innerHTML = `<div class="card card-pad lg-cartao ok">${trilha}<b>✔ Entregue</b><span class="small">Recebido por <b>${esc(e.recebedor || '')}</b> em ${fmtDataHora(e.entregue_em)} · <a class="link" href="#/entrega-comprovante?id=${e.parada_id}">ver comprovante de entrega</a></span></div>`; return; }
    if (e.status === 'planejada') {
      el.innerHTML = `<div class="card card-pad lg-cartao">${trilha}<b>📅 Entrega programada · previsão: ${quando(e.previsao)}</b><span class="small muted">Seu toner já está na rota de entrega${e.motorista ? ' de ' + esc(e.motorista) : ''}. Avisamos quando o motorista sair e quando ele estiver a caminho de você.</span></div>`;
    } else if (e.antes) {
      el.innerHTML = `<div class="card card-pad lg-cartao andando">${trilha}<b>🚚 Saiu para entrega</b><span class="small">${esc(e.motorista || 'O motorista')} está fazendo as entregas da rota: <b>${e.antes} entrega(s) antes da sua</b>. Previsão: ainda hoje. Quando for a sua vez, você recebe um aviso e o mapa com o motorista aparece aqui.</span></div>`;
    } else {
      el.innerHTML = `<div class="card card-pad lg-cartao andando">${trilha}<div class="lg-cartao-topo"><b>📍 ${esc(e.motorista || 'O motorista')} está a caminho de você</b><span class="small" id="lgc-txt"></span></div><div class="lg-mapa lg-mapa-cli" id="lgc-mapa"></div></div>`;
    }
    let mapa, marc, destino, ultimo = e.status + e.antes;
    const atualizar = async () => {
      try { e = chk(await LG.db().rpc('entrega_do_chamado', { p_chamado: ch.id })); } catch { return; }
      if (!e || e.status + e.antes !== ultimo) { this.parar(); return Logistica.noChamado(ch, el); }
      if (e.status !== 'a_caminho' || e.antes) return;
      const L = await Mapa.carregar();
      if (!mapa) mapa = await Mapa.criar($('#lgc-mapa'));
      if (!destino && e.destino?.lat) destino = L.marker([e.destino.lat, e.destino.lng], { icon: Mapa.destino() }).bindTooltip('Entrega aqui').addTo(mapa);
      let txt = 'a sua entrega é a próxima';
      if (e.local) {
        if (!marc) { marc = L.marker([e.local.lat, e.local.lng], { icon: Mapa.pessoa({ nome: e.motorista, foto: e.foto_motorista, andando: true }), zIndexOffset: 1000 }).addTo(mapa); Mapa.enquadrar(mapa, [[e.local.lat, e.local.lng], ...(e.destino?.lat ? [[e.destino.lat, e.destino.lng]] : [])]); }
        else marc.setLatLng([e.local.lat, e.local.lng]);
        marc.bindTooltip(`${esc(e.motorista || 'Motorista')} · ${relativo(e.local.atualizado_em)}`);
        if (e.destino?.lat) { try { const rt = await Mapa.rota([e.local, e.destino]); txt += ` · chega em cerca de <b>${Mapa.tempo(rt.duracao)}</b>`; } catch { } }
        txt += ` · localização ${relativo(e.local.atualizado_em)}`;
      } else txt += ' · aguardando a localização do motorista';
      $('#lgc-txt') && ($('#lgc-txt').innerHTML = txt);
    };
    await atualizar();
    this.parar();
    this.timer = setInterval(() => { if (!document.body.contains(el)) return this.parar(); atualizar(); }, 15000);
  },
};

// Balão com os detalhes de um pedido de toner (lista de Pedidos da Logística).
// Passar o mouse no botão "i" mostra; clicar (ou tocar, no celular) deixa aberto até clicar fora, apertar Esc ou rolar a tela.
const Balao = {
  el: null, botao: null, fixo: false, timer: 0,
  ligar(lista, achar) {
    const abrir = (b, fixo) => { const p = achar(b.dataset.info); if (p) this.abrir(b, p, fixo); };
    lista.onclick = ev => {
      const b = ev.target.closest('[data-info]'); if (!b) return;
      ev.preventDefault(); ev.stopPropagation();
      if (this.botao === b && this.fixo) return this.fechar();
      abrir(b, true);
    };
    if (!matchMedia('(hover: hover)').matches) return;
    lista.onmouseover = ev => {
      const b = ev.target.closest('[data-info]'); if (!b || this.fixo) return;
      clearTimeout(this.timer); this.timer = setTimeout(() => abrir(b, false), 180);
    };
    lista.onmouseout = ev => {
      const b = ev.target.closest('[data-info]'); if (!b || this.fixo) return;
      clearTimeout(this.timer); this.timer = setTimeout(() => { if (!this.fixo && !this.el?.matches(':hover')) this.fechar(); }, 200);
    };
  },
  conteudo(p) {
    const t = tonersDo({ tipo: 'Toner', toner: p.toner });
    const tel = p.telefone ? esc(p.telefone) : '';
    const whats = p.telefone ? linkWhats(p.telefone) : null;
    const linha = (rotulo, valor) => valor ? `<div class="lg-b-linha"><span>${rotulo}</span><div>${valor}</div></div>` : '';
    const situacao = p.rota ? `${p.rota.status === 'em_andamento' ? 'Saiu para entrega' : 'Em rota'}${p.rota.motorista ? ' · ' + esc(p.rota.motorista) : ''}` : 'Aguardando rota';
    return `<div class="lg-b-topo"><b>Pedido ${numCh(p.id)}</b>${p.prioridade ? '<span class="lg-estrela">★ Prioridade</span>' : ''}
        <button type="button" class="btn-icone lg-b-x" data-fechar-balao aria-label="Fechar">✕</button></div>
      <div class="lg-b-desc">${p.descricao ? esc(p.descricao) : '<span class="muted">Sem descrição.</span>'}</div>
      ${linha('Toner', t ? pilulasToner(t) : '')}
      ${linha('Modelo', ModeloLg.texto(p))}
      ${linha('Empresa', esc(p.destino || p.empresa || ''))}
      ${linha('Endereço', esc(Mapa.textoEndereco(p.end) || ''))}
      ${linha('Impressora', esc([p.impressora, p.setor].filter(Boolean).join(' · ')))}
      ${linha('Contato', esc(p.contato || ''))}
      ${linha('Telefone', tel ? `<a class="link" href="tel:${esc(String(p.telefone).replace(/[^\d+]/g, ''))}">${tel}</a>${whats ? ` · <a class="link" href="${whats}" target="_blank" rel="noopener">WhatsApp</a>` : ''}` : '')}
      ${linha('Aberto em', `${fmtDataHora(p.created_at)} <span class="muted">(${relativo(p.created_at)})</span>`)}
      ${linha('Atendente', esc(p.atendente || ''))}
      ${linha('Situação', situacao)}
      <div class="lg-b-pe"><a class="btn btn-sm" ${LG.chamado(p.id)}>Abrir o chamado</a></div>`;
  },
  abrir(botao, p, fixo) {
    if (!this.el) {
      this.el = document.createElement('div');
      this.el.className = 'lg-balao'; this.el.setAttribute('role', 'dialog');
      this.el.onclick = ev => { if (ev.target.closest('[data-fechar-balao]')) this.fechar(); };
      this.el.onmouseleave = () => { if (!this.fixo) this.fechar(); };
      document.addEventListener('click', ev => { if (this.el?.classList.contains('aberto') && !this.el.contains(ev.target) && !ev.target.closest('[data-info]')) this.fechar(); });
      document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && this.el?.classList.contains('aberto')) { const b = this.botao; this.fechar(); b?.focus(); } });
      addEventListener('scroll', ev => { if (!this.el.contains(ev.target)) this.fechar(); }, { passive: true, capture: true });
      addEventListener('resize', () => this.fechar());
      addEventListener('hashchange', () => this.fechar());
      document.body.appendChild(this.el);
    }
    if (this.botao && this.botao !== botao) this.botao.setAttribute('aria-expanded', 'false');
    this.botao = botao; this.fixo = fixo;
    this.el.setAttribute('aria-label', 'Detalhes do pedido ' + numCh(p.id));
    this.el.innerHTML = this.conteudo(p);
    this.el.classList.add('aberto'); botao.setAttribute('aria-expanded', 'true');
    // posiciona embaixo do botão; se não couber, em cima; nunca sai da tela
    const r = botao.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight, w = Math.min(360, vw - 24);
    this.el.style.width = w + 'px';
    const h = this.el.offsetHeight;
    const left = Math.max(12, Math.min(r.left - 16, vw - w - 12));
    const embaixo = r.bottom + 8 + h <= vh - 8 || r.top < h + 16;
    this.el.style.left = left + 'px';
    this.el.style.top = Math.max(8, embaixo ? r.bottom + 8 : r.top - h - 8) + 'px';
    this.el.classList.toggle('em-cima', !embaixo);
    if (fixo) this.el.querySelector('[data-fechar-balao]')?.focus({ preventScroll: true });
  },
  fechar() {
    clearTimeout(this.timer);
    if (!this.el?.classList.contains('aberto')) return;
    this.el.classList.remove('aberto'); this.botao?.setAttribute('aria-expanded', 'false');
    this.botao = null; this.fixo = false;
  },
};

// Modelo do toner nos pedidos da Logística: aparece embaixo da quantidade; "Alterar modelo" troca por um toner que tem no estoque.
// O servidor confere a permissão (montar rotas ou alterar chamados), a cor e se o toner tem no estoque.
const ModeloLg = {
  cores(p) { const t = tonersDo({ tipo: 'Toner', toner: p.toner }); return t ? Object.keys(t.porCor).filter(k => k !== 'nao_informado') : []; },
  texto(p) {
    const m = p.toner?.modelos || {}, cs = this.cores(p);
    return cs.map(k => `${cs.length > 1 ? nomeCor(k) + ': ' : ''}${m[k] ? esc(m[k]) : '<span class="muted">não informado</span>'}`).join(' · ');
  },
  celula(p, troca) {
    if (!this.cores(p).length) return '';
    return `<div class="lg-mod">Modelo: <b>${this.texto(p)}</b></div>${troca && p.status !== 'Concluído'
      ? `<button type="button" class="btn btn-sm lg-mod-btn" data-modelo="${p.id}">Alterar modelo</button>` : ''}`;
  },
  // o toner serve na impressora? (as partes com número de um dos modelos cadastrados aparecem no nome da impressora)
  serve(compat, impressora) {
    const k = String(impressora || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (k.length < 3) return false;
    return (compat || []).some(c => String(c).toUpperCase().split(/[/,;]/).some(alt => {
      const t = alt.split(/[^A-Z0-9]+/).filter(x => /\d/.test(x)); return t.length && t.every(x => k.includes(x)); }));
  },
  async alterar(p, depois) {
    if (!p) return;
    let itens; try { itens = chk(await LG.db().rpc('logistica_toners_estoque')) || []; } catch (e) { return erro(e); }
    const atual = p.toner?.modelos || {};
    const blocos = this.cores(p).map(k => {
      const op = itens.filter(i => i.cor === k || i.cor === 'nao_aplica')
        .map(i => ({ ...i, ok: this.serve(i.compat, p.impressora) })).sort((a, b) => b.ok - a.ok);
      const lista = op.length ? op.map(i => { const cod = i.codigo || i.modelo; return `<label class="lg-mod-op${i.ok ? ' serve' : ''}">
          <input type="radio" name="lm-${k}" value="${i.id}" ${atual[k] && atual[k] === cod ? 'checked' : ''}>
          <span><b>${esc(cod)}</b> ${esc([i.marca, i.modelo !== cod ? i.modelo : ''].filter(Boolean).join(' · '))}
            <small>${fmtNum(i.quantidade)} no estoque${i.ok ? ' · <b class="lg-mod-serve">serve nesta impressora</b>' : ''}</small></span></label>`; }).join('')
        : '<p class="muted small">Nenhum toner dessa cor no estoque.</p>';
      return `<fieldset class="lg-mod-grupo"><legend>Toner ${esc(nomeCor(k).toLowerCase())} · agora: <b>${atual[k] ? esc(atual[k]) : 'não informado'}</b></legend>${lista}</fieldset>`;
    }).join('');
    abrirModal(`Modelo do toner · Pedido ${numCh(p.id)}`, `
      <p class="small muted">${esc(p.destino || '')}${p.impressora ? ' · ' + esc(p.impressora) : ''}. Só aparecem os toners que têm no estoque.</p>${blocos}`, {
      salvar: 'Salvar modelo',
      onSalvar: async m => {
        let mudou = false;
        for (const k of this.cores(p)) {
          const v = $(`input[name="lm-${k}"]:checked`, m)?.value; if (!v) continue;
          const it = itens.find(i => i.id === +v); if (!it || (it.codigo || it.modelo) === atual[k]) continue;
          p.toner = chk(await LG.db().rpc('logistica_toner_modelo', { p_chamado: p.id, p_cor: k, p_item: +v })) || p.toner; mudou = true;
        }
        toast(mudou ? `Modelo do toner alterado no pedido ${numCh(p.id)}` : 'Nada mudou');
        depois?.();
      },
    });
  },
};
