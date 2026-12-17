// Sistema Quadros (estilo Trello): quadros, listas, cartões, etiquetas, membros, datas, checklists,
// anexos, comentários, capas, arquivamento, filtros, favoritos, atividades e atualização em tempo real.
const CORES_QUADRO = ['#4A1FE0', '#0C66E4', '#1F845A', '#B65C02', '#C9372C', '#AE2E92', '#5E4DB2', '#14125A', '#22A06B', '#626F86'];
const CORES_ETIQUETA = ['#4BCE97', '#F5CD47', '#FEA362', '#F87168', '#9F8FEF', '#579DFF', '#6CC3E0', '#94C748', '#E774BB', '#8590A2'];
const PASSO = 1024;

const Quadros = {
  q: null,            // quadro aberto
  listas: [], cartoes: [], etiquetas: [], membros: [],
  filtro: { texto: '', etiqueta: '', membro: '', prazo: '' },
  canal: null, cartaoAberto: null, arrastando: false,

  // ---------- utilidades ----------
  nome(id) { const p = Estado.equipe.find(x => x.id === id); return p ? p.nome : 'Ex-membro'; },
  pessoasDoQuadro() {
    if (this.q?.visibilidade !== 'privado') return Estado.equipe.filter(p => p.aprovado && (p.papel === 'admin' || (p.modulos || []).includes('quadros')));
    const ids = new Set([this.q.criado_por, ...this.membros]);
    return Estado.equipe.filter(p => ids.has(p.id));
  },
  avatar(id, extra = '') { const p = Estado.equipe.find(x => x.id === id) || { nome: this.nome(id) }; return `<span class="qd-av ${extra}" title="${esc(p.nome)}">${avatarConteudo(p)}</span>`; },
  async registrar(texto, cartao_id = null) {
    try { await sb.from('quadro_atividades').insert({ quadro_id: this.q.id, cartao_id, texto }); } catch { /* histórico é opcional */ }
  },
  statusPrazo(c) {
    if (!c.data_entrega) return '';
    if (c.concluido) return 'feito';
    const d = new Date(c.data_entrega), agora = new Date();
    if (d < agora) return 'atrasado';
    if (d - agora < 864e5) return 'proximo';
    return '';
  },
  fmtPrazo(d) { const x = new Date(d); return x.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) + (x.getHours() || x.getMinutes() ? ' ' + fmtHora(x) : ''); },
  posFinal(lista) { const cs = lista.filter(Boolean); return cs.length ? Math.max(...cs.map(x => x.posicao)) + PASSO : PASSO; },
  vista() { const v = $('#portal-vista'); v.classList.remove('qd-modo'); v.style.removeProperty('--qd-cor'); return v; },
  sairDoQuadro() { if (this.canal) { sb.removeChannel(this.canal); this.canal = null; } this.q = null; },

  // ---------- lista de quadros ----------
  async inicio() {
    this.sairDoQuadro();
    Portal.mostrar();
    const v = this.vista();
    v.innerHTML = '<div class="vazio">Carregando quadros…</div>';
    const [qs, favs] = await Promise.all([
      sb.from('quadros').select('*').order('created_at').then(chk),
      sb.from('quadro_favoritos').select('quadro_id').eq('perfil_id', Estado.usuario.id).then(chk)
    ]);
    const fav = new Set(favs.map(f => f.quadro_id));
    const ativos = qs.filter(q => !q.arquivado), arquivados = qs.filter(q => q.arquivado);
    const card = q => `<a class="qd-tile" href="#/quadro?id=${q.id}" style="--qd-cor:${esc(q.cor)}">
        <strong>${esc(q.nome)}</strong>
        <span class="qd-tile-info">${q.visibilidade === 'privado' ? '🔒 Privado' : '👥 Equipe'}</span>
        <button class="qd-estrela ${fav.has(q.id) ? 'on' : ''}" data-fav="${q.id}" title="${fav.has(q.id) ? 'Tirar dos favoritos' : 'Marcar como favorito'}">★</button></a>`;
    const favoritos = ativos.filter(q => fav.has(q.id));
    v.innerHTML = `
      <a href="#/inicio" class="voltar">← Todos os sistemas</a>
      <div class="portal-titulo"><div><h1>Quadros</h1><p class="muted">Organize tarefas e projetos em listas e cartões. Arraste os cartões entre as listas.</p></div>
        <button class="btn btn-primario" id="qd-novo">+ Criar quadro</button></div>
      ${favoritos.length ? `<h3 class="qd-secao">★ Favoritos</h3><div class="qd-grade">${favoritos.map(card).join('')}</div>` : ''}
      <h3 class="qd-secao">Seus quadros</h3>
      <div class="qd-grade">${ativos.map(card).join('')}<button class="qd-tile qd-tile-novo" id="qd-novo2">+ Criar novo quadro</button></div>
      ${arquivados.length ? `<details class="qd-arquivados"><summary>Quadros arquivados (${arquivados.length})</summary>
        <div class="qd-lista-simples">${arquivados.map(q => `<div><span>${esc(q.nome)}</span>
          <button class="btn btn-sm" data-restaurar="${q.id}">Restaurar</button>
          <button class="btn btn-sm btn-perigo" data-excluir="${q.id}">Excluir</button></div>`).join('')}</div></details>` : ''}`;
    $('#qd-novo').onclick = $('#qd-novo2').onclick = () => this.modalQuadro();
    $$('[data-fav]').forEach(b => b.onclick = async ev => {
      ev.preventDefault(); ev.stopPropagation();
      try { await this.alternarFavorito(+b.dataset.fav, b.classList.contains('on')); this.inicio(); } catch (e) { erro(e); }
    });
    $$('[data-restaurar]').forEach(b => b.onclick = async () => { try { chk(await sb.from('quadros').update({ arquivado: false }).eq('id', b.dataset.restaurar)); toast('Quadro restaurado'); this.inicio(); } catch (e) { erro(e); } });
    $$('[data-excluir]').forEach(b => b.onclick = async () => {
      if (!await confirmar('Excluir este quadro para sempre, com todas as listas e cartões? Não dá para desfazer.')) return;
      try { chk(await sb.from('quadros').delete().eq('id', b.dataset.excluir)); toast('Quadro excluído'); this.inicio(); } catch (e) { erro(e); }
    });
  },

  async alternarFavorito(id, tirar) {
    if (tirar) chk(await sb.from('quadro_favoritos').delete().eq('quadro_id', id).eq('perfil_id', Estado.usuario.id));
    else chk(await sb.from('quadro_favoritos').insert({ quadro_id: id, perfil_id: Estado.usuario.id }));
  },

  modalQuadro(q = null) {
    let cor = q?.cor || CORES_QUADRO[0];
    const m = abrirModal(q ? 'Configurações do quadro' : 'Criar quadro', `
      <div class="grid-form">
        <label class="campo full">Título do quadro *<input id="qf-nome" value="${esc(q?.nome || '')}" placeholder="Ex.: Projetos de TI, Implantações, Marketing"></label>
        <label class="campo full">Descrição<textarea id="qf-desc" placeholder="Para que serve este quadro (opcional)">${esc(q?.descricao || '')}</textarea></label>
        <div class="campo full">Cor de fundo<div class="qd-cores">${CORES_QUADRO.map(c => `<button type="button" class="qd-cor ${c === cor ? 'sel' : ''}" data-cor="${c}" style="background:${c}"></button>`).join('')}</div></div>
        <label class="campo full">Quem pode ver<select id="qf-vis">${opcoes([{ v: 'equipe', t: 'Equipe: todos com acesso ao sistema Quadros' }, { v: 'privado', t: 'Privado: só eu, os membros que eu adicionar e administradores' }], q?.visibilidade || 'equipe')}</select></label>
      </div>`, {
      salvar: q ? 'Salvar' : 'Criar quadro',
      onSalvar: async () => {
        const nome = $('#qf-nome').value.trim();
        if (!nome) { toast('Dê um título ao quadro', 'erro'); return false; }
        const campos = { nome, descricao: $('#qf-desc').value.trim() || null, cor, visibilidade: $('#qf-vis').value };
        if (q) {
          chk(await sb.from('quadros').update(campos).eq('id', q.id));
          toast('Quadro atualizado'); this.abrir(q.id);
        } else {
          const novo = chk(await sb.from('quadros').insert({ ...campos, criado_por: Estado.usuario.id }).select().single());
          // Listas iniciais, como no modelo básico do Trello
          chk(await sb.from('quadro_listas').insert(['A fazer', 'Em andamento', 'Concluído'].map((n, i) => ({ quadro_id: novo.id, nome: n, posicao: (i + 1) * PASSO }))));
          location.hash = '#/quadro?id=' + novo.id;
        }
      }
    });
    $$('.qd-cor', m).forEach(b => b.onclick = () => { cor = b.dataset.cor; $$('.qd-cor', m).forEach(x => x.classList.toggle('sel', x === b)); });
  },

  // ---------- quadro aberto ----------
  async rota(qs) {
    const id = +qs.get('id');
    if (!id) { location.hash = '#/quadros'; return; }
    if (this.q?.id !== id) await this.abrir(id); else this.desenhar();
    const c = +qs.get('c');
    if (c) this.abrirCartao(c); else if (this.cartaoAberto) this.fecharCartao(false);
  },

  async abrir(id) {
    Portal.mostrar();
    const v = $('#portal-vista');
    if (this.q?.id !== id) { this.sairDoQuadro(); v.innerHTML = '<div class="vazio">Carregando quadro…</div>'; }
    const q = chk(await sb.from('quadros').select('*').eq('id', id).maybeSingle());
    if (!q) { toast('Quadro não encontrado ou sem acesso', 'erro'); location.hash = '#/quadros'; return; }
    this.q = q;
    await this.carregar();
    this.desenhar();
    this.tempoReal();
  },

  async carregar() {
    this._recarregadoEm = Date.now(); // o aviso em tempo real desta mesma alteração é ignorado
    const id = this.q.id;
    const [listas, cartoes, etiquetas, membros, fav] = await Promise.all([
      sb.from('quadro_listas').select('*').eq('quadro_id', id).order('posicao').then(chk),
      sb.from('quadro_cartoes').select('*, cartao_etiquetas(etiqueta_id), cartao_membros(perfil_id), cartao_comentarios(count), cartao_anexos(count), cartao_checklists(checklist_itens(feito))')
        .eq('quadro_id', id).order('posicao').then(chk),
      sb.from('quadro_etiquetas').select('*').eq('quadro_id', id).order('id').then(chk),
      sb.from('quadro_membros').select('perfil_id').eq('quadro_id', id).then(chk),
      sb.from('quadro_favoritos').select('quadro_id').eq('quadro_id', id).eq('perfil_id', Estado.usuario.id).then(chk)
    ]);
    this.listas = listas; this.etiquetas = etiquetas; this.membros = membros.map(m => m.perfil_id); this.favorito = fav.length > 0;
    this.cartoes = cartoes.map(c => {
      const itens = (c.cartao_checklists || []).flatMap(k => k.checklist_itens || []);
      return { ...c, etq: (c.cartao_etiquetas || []).map(e => e.etiqueta_id), mbr: (c.cartao_membros || []).map(m => m.perfil_id),
        nComent: c.cartao_comentarios?.[0]?.count || 0, nAnexos: c.cartao_anexos?.[0]?.count || 0,
        chkTotal: itens.length, chkFeito: itens.filter(i => i.feito).length };
    });
  },

  tempoReal() {
    if (this.canal) sb.removeChannel(this.canal);
    const id = this.q.id;
    const recarregar = debounce(async () => {
      if (!this.q || this.q.id !== id || this.arrastando) return;
      if (Date.now() - (this._recarregadoEm || 0) < 1500) return; // eco da alteração que eu mesmo acabei de fazer
      await this.carregar(); this.desenhar();
      if (this.cartaoAberto) this.desenharCartao(true);
    }, 300);
    this.canal = sb.channel('quadro-' + id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quadro_cartoes', filter: 'quadro_id=eq.' + id }, recarregar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quadro_listas', filter: 'quadro_id=eq.' + id }, recarregar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cartao_etiquetas' }, recarregar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cartao_membros' }, recarregar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'checklist_itens' }, recarregar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cartao_comentarios' }, recarregar)
      .subscribe();
  },

  passaFiltro(c) {
    const f = this.filtro;
    if (f.texto) { const t = f.texto.toLowerCase(); if (!(c.titulo.toLowerCase().includes(t) || (c.descricao || '').toLowerCase().includes(t))) return false; }
    if (f.etiqueta && !c.etq.includes(+f.etiqueta)) return false;
    if (f.membro === 'eu' && !c.mbr.includes(Estado.usuario.id)) return false;
    if (f.membro === 'ninguem' && c.mbr.length) return false;
    if (f.membro && !['eu', 'ninguem'].includes(f.membro) && !c.mbr.includes(f.membro)) return false;
    if (f.prazo) {
      const s = this.statusPrazo(c);
      if (f.prazo === 'atrasado' && s !== 'atrasado') return false;
      if (f.prazo === 'proximo' && s !== 'proximo') return false;
      if (f.prazo === 'semana' && !(c.data_entrega && !c.concluido && new Date(c.data_entrega) - new Date() < 7 * 864e5 && new Date(c.data_entrega) >= inicioDoDia())) return false;
      if (f.prazo === 'sem' && c.data_entrega) return false;
      if (f.prazo === 'concluido' && !c.concluido) return false;
      if (f.prazo === 'aberto' && c.concluido) return false;
    }
    return true;
  },
  filtroAtivo() { const f = this.filtro; return !!(f.texto || f.etiqueta || f.membro || f.prazo); },

  htmlCartao(c) {
    const etqs = c.etq.map(id => this.etiquetas.find(e => e.id === id)).filter(Boolean);
    const sp = this.statusPrazo(c);
    return `<div class="qd-cartao ${c.capa ? 'com-capa' : ''}" draggable="true" data-cartao="${c.id}">
      ${c.capa ? `<div class="qd-capa" style="background:${esc(c.capa)}"></div>` : ''}
      <div class="qd-cartao-corpo">
        ${etqs.length ? `<div class="qd-etqs">${etqs.map(e => `<span class="qd-etq" style="background:${esc(e.cor)}" title="${esc(e.nome || 'Etiqueta')}">${esc(e.nome)}</span>`).join('')}</div>` : ''}
        <div class="qd-cartao-titulo">${esc(c.titulo)}</div>
        <div class="qd-badges">
          ${c.data_entrega ? `<span class="qd-badge prazo ${sp}" title="Data de entrega">${c.concluido ? '☑' : '◷'} ${esc(this.fmtPrazo(c.data_entrega))}</span>` : ''}
          ${c.descricao ? '<span class="qd-badge" title="Tem descrição">≡</span>' : ''}
          ${c.nComent ? `<span class="qd-badge" title="Comentários">💬 ${c.nComent}</span>` : ''}
          ${c.nAnexos ? `<span class="qd-badge" title="Anexos">📎 ${c.nAnexos}</span>` : ''}
          ${c.chkTotal ? `<span class="qd-badge ${c.chkFeito === c.chkTotal ? 'feito' : ''}" title="Checklist">☑ ${c.chkFeito}/${c.chkTotal}</span>` : ''}
          <span class="qd-mbrs">${c.mbr.map(id => this.avatar(id)).join('')}</span>
        </div>
      </div></div>`;
  },

  desenhar() {
    if (!this.q) return;
    const q = this.q, v = $('#portal-vista');
    v.classList.add('qd-modo'); v.style.setProperty('--qd-cor', q.cor);
    const visiveis = this.cartoes.filter(c => !c.arquivado);
    const listas = this.listas.filter(l => !l.arquivada);
    const pessoas = this.pessoasDoQuadro();
    const f = this.filtro;
    v.innerHTML = `
      <div class="qd-topo">
        <a href="#/quadros" class="qd-voltar" title="Todos os quadros">← Quadros</a>
        <input class="qd-nome" id="qd-nome" value="${esc(q.nome)}" title="Clique para renomear">
        <button class="qd-btn-topo qd-estrela ${this.favorito ? 'on' : ''}" id="qd-fav" title="Favorito">★</button>
        <span class="qd-btn-topo qd-vis" id="qd-vis" title="Quem pode ver">${q.visibilidade === 'privado' ? '🔒 Privado' : '👥 Equipe'}</span>
        <span class="qd-topo-esp"></span>
        <span class="qd-mbrs-topo">${(q.visibilidade === 'privado' ? [q.criado_por, ...this.membros] : pessoas.map(p => p.id)).slice(0, 8).map(id => this.avatar(id)).join('')}</span>
        ${q.visibilidade === 'privado' ? '<button class="qd-btn-topo" id="qd-membros">+ Compartilhar</button>' : ''}
        <button class="qd-btn-topo ${this.filtroAtivo() ? 'ativo' : ''}" id="qd-filtro-btn">⚲ Filtros${this.filtroAtivo() ? ' (' + visiveis.filter(c => this.passaFiltro(c)).length + ')' : ''}</button>
        <button class="qd-btn-topo" id="qd-menu">⋯ Menu</button>
      </div>
      <div class="qd-filtros ${this._filtrosAbertos ? '' : 'hidden'}" id="qd-filtros">
        <input id="qf-texto" placeholder="Buscar cartões…" value="${esc(f.texto)}">
        <select id="qf-etq">${opcoes(this.etiquetas.map(e => ({ v: e.id, t: '● ' + (e.nome || 'Etiqueta ' + e.cor) })), f.etiqueta, 'Todas as etiquetas')}</select>
        <select id="qf-mbr">${opcoes([{ v: 'eu', t: 'Cartões atribuídos a mim' }, { v: 'ninguem', t: 'Sem membros' }, ...pessoas.map(p => ({ v: p.id, t: p.nome }))], f.membro, 'Todos os membros')}</select>
        <select id="qf-prazo">${opcoes([{ v: 'atrasado', t: 'Atrasados' }, { v: 'proximo', t: 'Vencem em 24 h' }, { v: 'semana', t: 'Vencem nesta semana' }, { v: 'sem', t: 'Sem data' }, { v: 'aberto', t: 'Não concluídos' }, { v: 'concluido', t: 'Concluídos' }], f.prazo, 'Qualquer data')}</select>
        <button class="btn btn-sm" id="qf-limpar">Limpar filtros</button>
      </div>
      <div class="qd-quadro" id="qd-quadro">
        ${listas.map(l => {
          const cs = visiveis.filter(c => c.lista_id === l.id).sort((a, b) => a.posicao - b.posicao);
          const mostrados = cs.filter(c => this.passaFiltro(c));
          return `<section class="qd-lista" data-lista="${l.id}">
            <header class="qd-lista-topo" draggable="true" data-arrasta-lista="${l.id}">
              <input class="qd-lista-nome" data-renomear="${l.id}" value="${esc(l.nome)}">
              <span class="qd-lista-conta">${mostrados.length}${mostrados.length !== cs.length ? '/' + cs.length : ''}</span>
              <button class="btn-icone qd-lista-menu" data-menu-lista="${l.id}" title="Ações da lista">⋯</button>
            </header>
            <div class="qd-cartoes" data-soltar="${l.id}">${mostrados.map(c => this.htmlCartao(c)).join('')}</div>
            <div class="qd-add-cartao" data-add="${l.id}"><button class="qd-add-btn">+ Adicionar um cartão</button></div>
          </section>`;
        }).join('')}
        <section class="qd-lista qd-lista-nova"><button class="qd-add-btn" id="qd-nova-lista">+ Adicionar outra lista</button></section>
      </div>`;
    this.ligarQuadro();
  },

  ligarQuadro() {
    const q = this.q;
    $('#qd-nome').onchange = async ev => {
      const nome = ev.target.value.trim(); if (!nome) { ev.target.value = q.nome; return; }
      try { chk(await sb.from('quadros').update({ nome }).eq('id', q.id)); q.nome = nome; toast('Quadro renomeado'); } catch (e) { erro(e); }
    };
    $('#qd-nome').onkeydown = ev => { if (ev.key === 'Enter') ev.target.blur(); };
    $('#qd-fav').onclick = async () => { try { await this.alternarFavorito(q.id, this.favorito); this.favorito = !this.favorito; this.desenhar(); } catch (e) { erro(e); } };
    $('#qd-vis').onclick = () => this.modalQuadro(q);
    $('#qd-membros') && ($('#qd-membros').onclick = () => this.modalMembros());
    $('#qd-filtro-btn').onclick = () => { this._filtrosAbertos = !this._filtrosAbertos; $('#qd-filtros').classList.toggle('hidden', !this._filtrosAbertos); if (this._filtrosAbertos) $('#qf-texto').focus(); };
    const aplicar = () => { this.filtro = { texto: $('#qf-texto').value.trim(), etiqueta: $('#qf-etq').value, membro: $('#qf-mbr').value, prazo: $('#qf-prazo').value }; this.desenhar(); };
    $('#qf-texto').oninput = debounce(() => { aplicar(); const i = $('#qf-texto'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 400);
    ['#qf-etq', '#qf-mbr', '#qf-prazo'].forEach(s => $(s).onchange = aplicar);
    $('#qf-limpar').onclick = () => { this.filtro = { texto: '', etiqueta: '', membro: '', prazo: '' }; this.desenhar(); };
    $('#qd-menu').onclick = () => this.menuQuadro();
    $('#qd-nova-lista').onclick = ev => this.formNovaLista(ev.target.closest('.qd-lista-nova'));
    $$('[data-renomear]').forEach(i => {
      i.onkeydown = ev => { if (ev.key === 'Enter') i.blur(); };
      i.onchange = async () => {
        const l = this.listas.find(x => x.id === +i.dataset.renomear), nome = i.value.trim();
        if (!nome) { i.value = l.nome; return; }
        try { chk(await sb.from('quadro_listas').update({ nome }).eq('id', l.id)); l.nome = nome; } catch (e) { erro(e); }
      };
    });
    $$('[data-menu-lista]').forEach(b => b.onclick = () => this.menuLista(+b.dataset.menuLista));
    $$('[data-add]').forEach(d => $('.qd-add-btn', d).onclick = () => this.formNovoCartao(d));
    $$('.qd-cartao').forEach(el => el.onclick = () => { location.hash = `#/quadro?id=${q.id}&c=${el.dataset.cartao}`; });
    this.ligarArrastar();
  },

  formNovaLista(caixa) {
    caixa.innerHTML = `<input id="nl-nome" placeholder="Nome da lista"><div class="qd-form-acoes"><button class="btn btn-primario btn-sm" id="nl-ok">Adicionar lista</button><button class="btn-icone" id="nl-x">✕</button></div>`;
    const i = $('#nl-nome'); i.focus();
    const salvar = async () => {
      const nome = i.value.trim(); if (!nome) return;
      try {
        chk(await sb.from('quadro_listas').insert({ quadro_id: this.q.id, nome, posicao: this.posFinal(this.listas) }));
        await this.carregar(); this.desenhar(); this.formNovaLista($('.qd-lista-nova'));
      } catch (e) { erro(e); }
    };
    $('#nl-ok').onclick = salvar;
    i.onkeydown = ev => { if (ev.key === 'Enter') salvar(); if (ev.key === 'Escape') this.desenhar(); };
    $('#nl-x').onclick = () => this.desenhar();
  },

  formNovoCartao(caixa) {
    const listaId = +caixa.dataset.add;
    caixa.innerHTML = `<textarea class="qd-novo-txt" placeholder="Insira um título para este cartão…"></textarea>
      <div class="qd-form-acoes"><button class="btn btn-primario btn-sm">Adicionar cartão</button><button class="btn-icone" title="Cancelar">✕</button></div>`;
    const t = $('textarea', caixa); t.focus();
    caixa.scrollIntoView({ block: 'nearest' });
    const salvar = async () => {
      const titulo = t.value.trim(); if (!titulo) { t.focus(); return; }
      t.disabled = true;
      try {
        const novo = chk(await sb.from('quadro_cartoes').insert({ quadro_id: this.q.id, lista_id: listaId, titulo,
          posicao: this.posFinal(this.cartoes.filter(c => c.lista_id === listaId)) }).select().single());
        this.registrar(`adicionou o cartão “${titulo}” em ${this.listas.find(l => l.id === listaId)?.nome}`, novo.id);
        await this.carregar(); this.desenhar();
        this.formNovoCartao($(`[data-add="${listaId}"]`));
      } catch (e) { erro(e); t.disabled = false; }
    };
    $('.btn-primario', caixa).onclick = salvar;
    $('.btn-icone', caixa).onclick = () => this.desenhar();
    t.onkeydown = ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); salvar(); } if (ev.key === 'Escape') this.desenhar(); };
  },

  // ---------- arrastar e soltar ----------
  ligarArrastar() {
    let tipo = null, id = null;
    const marcador = document.createElement('div');
    const limpar = () => { marcador.remove(); $$('.arrastando').forEach(x => x.classList.remove('arrastando')); this.arrastando = false; tipo = null; };
    $$('.qd-cartao').forEach(el => {
      el.ondragstart = ev => { tipo = 'cartao'; id = +el.dataset.cartao; this.arrastando = true; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', 'c' + id);
        marcador.className = 'qd-marcador-cartao'; marcador.style.height = el.offsetHeight + 'px'; setTimeout(() => el.classList.add('arrastando'), 0); ev.stopPropagation(); };
      el.ondragend = limpar;
    });
    $$('[data-arrasta-lista]').forEach(h => {
      h.ondragstart = ev => { if (ev.target.closest('input')) { ev.preventDefault(); return; } tipo = 'lista'; id = +h.dataset.arrastaLista; this.arrastando = true;
        ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', 'l' + id);
        const sec = h.closest('.qd-lista'); marcador.className = 'qd-marcador-lista'; marcador.style.height = sec.offsetHeight + 'px'; setTimeout(() => sec.classList.add('arrastando'), 0); };
      h.ondragend = limpar;
    });
    $$('[data-soltar]').forEach(zona => {
      zona.ondragover = ev => {
        if (tipo !== 'cartao') return;
        ev.preventDefault();
        const depois = $$('.qd-cartao:not(.arrastando)', zona).find(c => ev.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
        if (depois) zona.insertBefore(marcador, depois); else zona.appendChild(marcador);
      };
      zona.ondrop = async ev => {
        if (tipo !== 'cartao') return;
        ev.preventDefault();
        const listaId = +zona.dataset.soltar;
        const irmaos = $$('.qd-cartao:not(.arrastando), .qd-marcador-cartao', zona);
        const idx = irmaos.indexOf(marcador);
        const antes = irmaos[idx - 1] ? this.cartoes.find(c => c.id === +irmaos[idx - 1].dataset.cartao) : null;
        const depois = irmaos[idx + 1] ? this.cartoes.find(c => c.id === +irmaos[idx + 1].dataset.cartao) : null;
        const cid = id; limpar();
        await this.moverCartao(cid, listaId, antes, depois);
      };
    });
    const quadro = $('#qd-quadro');
    quadro.ondragover = ev => {
      if (tipo === 'cartao') {
        // Soltar em qualquer parte da lista (cabeçalho ou rodapé) coloca no fim
        const sec = ev.target.closest('.qd-lista[data-lista]');
        if (sec && !ev.target.closest('[data-soltar]')) { ev.preventDefault(); $('[data-soltar]', sec).appendChild(marcador); }
        return;
      }
      if (tipo !== 'lista') return;
      ev.preventDefault();
      const depois = $$('.qd-lista[data-lista]:not(.arrastando)', quadro).find(s => ev.clientX < s.getBoundingClientRect().left + s.offsetWidth / 2);
      quadro.insertBefore(marcador, depois || $('.qd-lista-nova', quadro));
    };
    quadro.ondrop = async ev => {
      if (tipo === 'cartao' && marcador.parentElement?.dataset.soltar) { marcador.parentElement.ondrop(ev); return; }
      if (tipo !== 'lista') return;
      ev.preventDefault();
      const irmaos = $$('.qd-lista[data-lista]:not(.arrastando), .qd-marcador-lista', quadro);
      const idx = irmaos.indexOf(marcador);
      const antes = irmaos[idx - 1] ? this.listas.find(l => l.id === +irmaos[idx - 1].dataset.lista) : null;
      const depois = irmaos[idx + 1] ? this.listas.find(l => l.id === +irmaos[idx + 1].dataset.lista) : null;
      const lid = id; limpar();
      const pos = antes && depois ? (antes.posicao + depois.posicao) / 2 : antes ? antes.posicao + PASSO : depois ? depois.posicao - PASSO : PASSO;
      const l = this.listas.find(x => x.id === lid); l.posicao = pos; this.listas.sort((a, b) => a.posicao - b.posicao); this.desenhar();
      try { chk(await sb.from('quadro_listas').update({ posicao: pos }).eq('id', lid)); } catch (e) { erro(e); }
    };
  },

  async moverCartao(cid, listaId, antes, depois, quadroId = null) {
    const c = this.cartoes.find(x => x.id === cid);
    const pos = antes && depois ? (antes.posicao + depois.posicao) / 2 : antes ? antes.posicao + PASSO : depois ? depois.posicao - PASSO : PASSO;
    const mudouLista = c && c.lista_id !== listaId;
    if (c && !quadroId) { c.lista_id = listaId; c.posicao = pos; this.desenhar(); }
    try {
      chk(await sb.from('quadro_cartoes').update({ lista_id: listaId, posicao: pos, ...(quadroId ? { quadro_id: quadroId } : {}) }).eq('id', cid));
      if (mudouLista) this.registrar(`moveu “${c.titulo}” para ${this.listas.find(l => l.id === listaId)?.nome || 'outro quadro'}`, quadroId ? null : cid);
    } catch (e) { erro(e); await this.carregar(); this.desenhar(); }
  },

  // ---------- menus ----------
  menuLista(lid) {
    const l = this.listas.find(x => x.id === lid);
    const cs = this.cartoes.filter(c => c.lista_id === lid && !c.arquivado);
    const m = abrirModal('Ações da lista: ' + l.nome, `
      <div class="qd-menu-grade">
        <button class="btn" data-a="add">+ Adicionar cartão</button>
        <button class="btn" data-a="copiar">⧉ Copiar lista</button>
        <label class="campo">Mover todos os cartões para<select id="ml-destino">${opcoes(this.listas.filter(x => !x.arquivada && x.id !== lid).map(x => ({ v: x.id, t: x.nome })), '', 'Escolha a lista')}</select></label>
        <label class="campo">Ordenar cartões por<select id="ml-ordem">${opcoes([{ v: 'entrega', t: 'Data de entrega' }, { v: 'nome', t: 'Nome (A–Z)' }, { v: 'novo', t: 'Mais recentes primeiro' }, { v: 'antigo', t: 'Mais antigos primeiro' }], '', 'Escolha')}</select></label>
        <button class="btn" data-a="arq-cartoes">Arquivar todos os cartões desta lista (${cs.length})</button>
        <button class="btn btn-perigo" data-a="arquivar">Arquivar esta lista</button>
      </div>`);
    const fazer = async (fn, msg) => { try { await fn(); fecharModal(); toast(msg); await this.carregar(); this.desenhar(); } catch (e) { erro(e); } };
    $('[data-a="add"]', m).onclick = () => { fecharModal(); this.formNovoCartao($(`[data-add="${lid}"]`)); };
    $('[data-a="copiar"]', m).onclick = () => fazer(async () => {
      const nova = chk(await sb.from('quadro_listas').insert({ quadro_id: this.q.id, nome: l.nome + ' (cópia)', posicao: l.posicao + 1 }).select().single());
      if (cs.length) chk(await sb.from('quadro_cartoes').insert(cs.map(c => ({ quadro_id: this.q.id, lista_id: nova.id, titulo: c.titulo, descricao: c.descricao, posicao: c.posicao, capa: c.capa, data_inicio: c.data_inicio, data_entrega: c.data_entrega }))));
    }, 'Lista copiada');
    $('#ml-destino', m).onchange = ev => { const d = +ev.target.value; if (d) fazer(async () => {
      let p = this.posFinal(this.cartoes.filter(c => c.lista_id === d));
      for (const c of cs) { chk(await sb.from('quadro_cartoes').update({ lista_id: d, posicao: p }).eq('id', c.id)); p += PASSO; }
      this.registrar(`moveu todos os cartões de ${l.nome} para ${this.listas.find(x => x.id === d).nome}`);
    }, 'Cartões movidos'); };
    $('#ml-ordem', m).onchange = ev => { const o = ev.target.value; if (o) fazer(async () => {
      const ord = [...cs].sort((a, b) => o === 'nome' ? a.titulo.localeCompare(b.titulo, 'pt-BR') : o === 'novo' ? new Date(b.created_at) - new Date(a.created_at)
        : o === 'antigo' ? new Date(a.created_at) - new Date(b.created_at) : (a.data_entrega ? new Date(a.data_entrega) : Infinity) - (b.data_entrega ? new Date(b.data_entrega) : Infinity));
      for (let i = 0; i < ord.length; i++) chk(await sb.from('quadro_cartoes').update({ posicao: (i + 1) * PASSO }).eq('id', ord[i].id));
    }, 'Cartões ordenados'); };
    $('[data-a="arq-cartoes"]', m).onclick = async () => { if (cs.length && await confirmar(`Arquivar os ${cs.length} cartões desta lista?`)) fazer(async () => { chk(await sb.from('quadro_cartoes').update({ arquivado: true }).eq('lista_id', lid).eq('arquivado', false)); }, 'Cartões arquivados'); };
    $('[data-a="arquivar"]', m).onclick = () => fazer(async () => { chk(await sb.from('quadro_listas').update({ arquivada: true }).eq('id', lid)); this.registrar(`arquivou a lista ${l.nome}`); }, 'Lista arquivada (dá para restaurar no Menu → Itens arquivados)');
  },

  async menuQuadro() {
    const q = this.q;
    const m = abrirModal('Menu do quadro', `
      <div class="qd-menu-abas">
        <button class="btn btn-sm" data-aba="atividade">Atividades</button>
        <button class="btn btn-sm" data-aba="arquivados">Itens arquivados</button>
        <button class="btn btn-sm" data-aba="etiquetas">Etiquetas</button>
        <button class="btn btn-sm" data-aba="config">Configurações</button>
      </div>
      <div id="qm-corpo" class="qd-menu-corpo"></div>`);
    const abas = {
      atividade: async () => {
        const at = chk(await sb.from('quadro_atividades').select('*').eq('quadro_id', q.id).order('created_at', { ascending: false }).limit(80));
        return at.length ? `<div class="qd-atividades">${at.map(a => `<div class="qd-atv">${this.avatar(a.autor_id)}<div><strong>${esc(this.nome(a.autor_id))}</strong> ${esc(a.texto)}<br><span class="muted small">${esc(relativo(a.created_at))}</span></div></div>`).join('')}</div>` : '<p class="muted">Nenhuma atividade ainda.</p>';
      },
      arquivados: async () => {
        const cs = this.cartoes.filter(c => c.arquivado), ls = this.listas.filter(l => l.arquivada);
        return `<h4>Cartões</h4>${cs.length ? `<div class="qd-lista-simples">${cs.map(c => `<div><span>${esc(c.titulo)}</span><button class="btn btn-sm" data-rc="${c.id}">Restaurar</button><button class="btn btn-sm btn-perigo" data-xc="${c.id}">Excluir</button></div>`).join('')}</div>` : '<p class="muted small">Nenhum cartão arquivado.</p>'}
          <h4>Listas</h4>${ls.length ? `<div class="qd-lista-simples">${ls.map(l => `<div><span>${esc(l.nome)}</span><button class="btn btn-sm" data-rl="${l.id}">Restaurar</button><button class="btn btn-sm btn-perigo" data-xl="${l.id}">Excluir</button></div>`).join('')}</div>` : '<p class="muted small">Nenhuma lista arquivada.</p>'}`;
      },
      etiquetas: async () => `<p class="muted small">Dê nomes às cores para usar como categorias (ex.: Urgente, Cliente, Interno).</p>
        <div class="qd-etq-edit">${this.etiquetas.map(e => `<div><span class="qd-etq-cor" style="background:${esc(e.cor)}"></span><input data-etq-nome="${e.id}" value="${esc(e.nome)}" placeholder="Sem nome"><button class="btn-icone" data-etq-x="${e.id}" title="Excluir etiqueta">🗑</button></div>`).join('')}</div>
        <div class="qd-cores" style="margin-top:10px">${CORES_ETIQUETA.map(c => `<button type="button" class="qd-cor" data-etq-nova="${c}" style="background:${c}" title="Criar etiqueta desta cor"></button>`).join('')}</div>
        <p class="muted small">Clique numa cor acima para criar outra etiqueta.</p>`,
      config: async () => `<div class="qd-menu-grade">
        <button class="btn" data-cfg="editar">✎ Nome, descrição, cor e privacidade</button>
        <button class="btn" data-cfg="copiar">⧉ Copiar quadro (listas e cartões)</button>
        <button class="btn" data-cfg="arquivar">Arquivar quadro</button>
        ${q.criado_por === Estado.usuario.id || Portal.ehAdmin() ? '<button class="btn btn-perigo" data-cfg="excluir">Excluir quadro para sempre</button>' : ''}
        ${q.descricao ? `<p class="small"><strong>Sobre:</strong> ${esc(q.descricao)}</p>` : ''}
        <p class="muted small">Criado por ${esc(this.nome(q.criado_por))} em ${esc(fmtData(q.created_at))}.</p></div>`
    };
    const recarregarTudo = async () => { await this.carregar(); this.desenhar(); };
    const abrirAba = async nome => {
      $$('[data-aba]', m).forEach(b => b.classList.toggle('btn-primario', b.dataset.aba === nome));
      const corpo = $('#qm-corpo', m); corpo.innerHTML = '<p class="muted">Carregando…</p>';
      try { corpo.innerHTML = await abas[nome](); } catch (e) { erro(e); return; }
      const acao = async (fn, msg) => { try { await fn(); toast(msg); await recarregarTudo(); abrirAba(nome); } catch (e) { erro(e); } };
      $$('[data-rc]', corpo).forEach(b => b.onclick = () => acao(() => sb.from('quadro_cartoes').update({ arquivado: false }).eq('id', b.dataset.rc).then(chk), 'Cartão restaurado'));
      $$('[data-xc]', corpo).forEach(b => b.onclick = async () => (await confirmar('Excluir este cartão para sempre?')) && acao(() => sb.from('quadro_cartoes').delete().eq('id', b.dataset.xc).then(chk), 'Cartão excluído'));
      $$('[data-rl]', corpo).forEach(b => b.onclick = () => acao(() => sb.from('quadro_listas').update({ arquivada: false }).eq('id', b.dataset.rl).then(chk), 'Lista restaurada'));
      $$('[data-xl]', corpo).forEach(b => b.onclick = async () => (await confirmar('Excluir esta lista e todos os cartões dela para sempre?')) && acao(() => sb.from('quadro_listas').delete().eq('id', b.dataset.xl).then(chk), 'Lista excluída'));
      $$('[data-etq-nome]', corpo).forEach(i => i.onchange = () => acao(() => sb.from('quadro_etiquetas').update({ nome: i.value.trim() }).eq('id', i.dataset.etqNome).then(chk), 'Etiqueta renomeada'));
      $$('[data-etq-x]', corpo).forEach(b => b.onclick = async () => (await confirmar('Excluir esta etiqueta? Ela sai de todos os cartões.')) && acao(() => sb.from('quadro_etiquetas').delete().eq('id', b.dataset.etqX).then(chk), 'Etiqueta excluída'));
      $$('[data-etq-nova]', corpo).forEach(b => b.onclick = () => acao(() => sb.from('quadro_etiquetas').insert({ quadro_id: q.id, cor: b.dataset.etqNova, nome: '' }).then(chk), 'Etiqueta criada'));
      $$('[data-cfg]', corpo).forEach(b => b.onclick = async () => {
        const a = b.dataset.cfg;
        if (a === 'editar') { fecharModal(); this.modalQuadro(q); }
        if (a === 'arquivar' && await confirmar('Arquivar este quadro? Ele sai da lista, mas dá para restaurar depois.')) {
          try { chk(await sb.from('quadros').update({ arquivado: true }).eq('id', q.id)); fecharModal(); toast('Quadro arquivado'); location.hash = '#/quadros'; } catch (e) { erro(e); }
        }
        if (a === 'excluir' && await confirmar('Excluir este quadro para sempre, com todas as listas e cartões? Não dá para desfazer.')) {
          try { chk(await sb.from('quadros').delete().eq('id', q.id)); fecharModal(); toast('Quadro excluído'); location.hash = '#/quadros'; } catch (e) { erro(e); }
        }
        if (a === 'copiar') {
          try {
            const novo = chk(await sb.from('quadros').insert({ nome: q.nome + ' (cópia)', descricao: q.descricao, cor: q.cor, visibilidade: q.visibilidade, criado_por: Estado.usuario.id }).select().single());
            for (const l of this.listas.filter(x => !x.arquivada)) {
              const nl = chk(await sb.from('quadro_listas').insert({ quadro_id: novo.id, nome: l.nome, posicao: l.posicao }).select().single());
              const cs = this.cartoes.filter(c => c.lista_id === l.id && !c.arquivado);
              if (cs.length) chk(await sb.from('quadro_cartoes').insert(cs.map(c => ({ quadro_id: novo.id, lista_id: nl.id, titulo: c.titulo, descricao: c.descricao, posicao: c.posicao, capa: c.capa, data_inicio: c.data_inicio, data_entrega: c.data_entrega }))));
            }
            fecharModal(); toast('Quadro copiado'); location.hash = '#/quadro?id=' + novo.id;
          } catch (e) { erro(e); }
        }
      });
    };
    $$('[data-aba]', m).forEach(b => b.onclick = () => abrirAba(b.dataset.aba));
    abrirAba('atividade');
  },

  modalMembros() {
    const q = this.q;
    const candidatos = Estado.equipe.filter(p => p.aprovado && p.id !== q.criado_por && (p.papel === 'admin' || (p.modulos || []).includes('quadros')));
    const m = abrirModal('Compartilhar quadro privado', `
      <p class="muted small" style="margin-top:0">Quem estiver marcado pode ver e editar este quadro. Administradores sempre veem.</p>
      <div class="qd-escolha">${candidatos.map(p => `<label class="opcao-radio"><input type="checkbox" value="${p.id}" ${this.membros.includes(p.id) ? 'checked' : ''}> ${esc(p.nome)} <span class="muted small">${esc(p.email)}</span></label>`).join('') || '<p class="muted">Ninguém mais tem o sistema Quadros liberado. Libere em Administração.</p>'}</div>`, {
      onSalvar: async () => {
        const marcados = $$('.qd-escolha input:checked', m).map(i => i.value);
        const sair = this.membros.filter(id => !marcados.includes(id)), entrar = marcados.filter(id => !this.membros.includes(id));
        if (sair.length) chk(await sb.from('quadro_membros').delete().eq('quadro_id', q.id).in('perfil_id', sair));
        if (entrar.length) chk(await sb.from('quadro_membros').insert(entrar.map(perfil_id => ({ quadro_id: q.id, perfil_id }))));
        toast('Membros atualizados'); await this.carregar(); this.desenhar();
      }
    });
  },

  // ---------- detalhe do cartão ----------
  async abrirCartao(cid) {
    this.cartaoAberto = cid;
    await this.desenharCartao();
  },
  fecharCartao(mudarHash = true) {
    this.cartaoAberto = null;
    $('#qd-cartao-fundo')?.remove();
    if (mudarHash && this.q) history.replaceState(null, '', '#/quadro?id=' + this.q.id);
  },

  // Recarrega o quadro e o cartão aberto ao mesmo tempo (antes era um depois do outro)
  async recarregarTudo() {
    await Promise.all([this.carregar().then(() => this.desenhar()), this.cartaoAberto ? this.desenharCartao() : null]);
  },

  async desenharCartao(silencioso = false) {
    const cid = this.cartaoAberto;
    const [c, checklists, comentarios, anexos, atividades] = await Promise.all([
      sb.from('quadro_cartoes').select('*, cartao_etiquetas(etiqueta_id), cartao_membros(perfil_id)').eq('id', cid).maybeSingle().then(chk),
      sb.from('cartao_checklists').select('*, checklist_itens(*)').eq('cartao_id', cid).order('posicao').then(chk),
      sb.from('cartao_comentarios').select('*').eq('cartao_id', cid).order('created_at', { ascending: false }).then(chk),
      sb.from('cartao_anexos').select('*').eq('cartao_id', cid).order('created_at', { ascending: false }).then(chk),
      sb.from('quadro_atividades').select('*').eq('cartao_id', cid).order('created_at', { ascending: false }).limit(30).then(chk)
    ]);
    if (this.cartaoAberto !== cid) return;
    if (!c || c.quadro_id !== this.q.id) { this.fecharCartao(); if (!silencioso) toast('Cartão não encontrado', 'erro'); return; }
    // Se o usuário está digitando no cartão, não redesenha por causa de mudança de outra pessoa
    const ativo = document.activeElement;
    if (silencioso && ativo && ativo.closest?.('#qd-cartao') && /INPUT|TEXTAREA/.test(ativo.tagName)) return;
    const etq = c.cartao_etiquetas.map(e => e.etiqueta_id), mbr = c.cartao_membros.map(m => m.perfil_id);
    const lista = this.listas.find(l => l.id === c.lista_id);
    const sp = this.statusPrazo(c);
    let fundo = $('#qd-cartao-fundo');
    if (!fundo) {
      fundo = document.createElement('div'); fundo.id = 'qd-cartao-fundo'; fundo.className = 'modal-fundo qd-cartao-fundo';
      fundo.onclick = ev => { if (ev.target === fundo) this.fecharCartao(); };
      document.body.appendChild(fundo);
    }
    const scroll = $('#qd-cartao', fundo)?.parentElement?.scrollTop || fundo.scrollTop;
    fundo.innerHTML = `
      <div class="modal qd-cartao-modal" id="qd-cartao">
        ${c.capa ? `<div class="qd-capa-grande" style="background:${esc(c.capa)}"></div>` : ''}
        <div class="qd-cm-topo">
          <span class="qd-cm-ico">▭</span>
          <div style="flex:1;min-width:0"><textarea id="cm-titulo" class="qd-cm-titulo" rows="1">${esc(c.titulo)}</textarea>
            <p class="muted small" style="margin:2px 0 0">na lista <strong>${esc(lista?.nome || '')}</strong>${c.arquivado ? ' · <span class="selo vencido">Arquivado</span>' : ''}</p></div>
          <button class="btn-icone" id="cm-fechar" title="Fechar (Esc)">✕</button>
        </div>
        <div class="qd-cm-grade">
          <div class="qd-cm-principal">
            <div class="qd-cm-meta">
              ${mbr.length ? `<div><h5>Membros</h5><div class="qd-mbrs">${mbr.map(id => this.avatar(id, 'grande')).join('')}<button class="qd-mais" data-lado="membros">+</button></div></div>` : ''}
              ${etq.length ? `<div><h5>Etiquetas</h5><div class="qd-etqs">${etq.map(id => this.etiquetas.find(e => e.id === id)).filter(Boolean).map(e => `<span class="qd-etq grande" style="background:${esc(e.cor)}">${esc(e.nome)}</span>`).join('')}<button class="qd-mais" data-lado="etiquetas">+</button></div></div>` : ''}
              ${c.data_entrega || c.data_inicio ? `<div><h5>Datas</h5><label class="qd-prazo-box"><input type="checkbox" id="cm-concluido" ${c.concluido ? 'checked' : ''}>
                <span>${c.data_inicio ? esc(fmtData(c.data_inicio)) + ' – ' : ''}${c.data_entrega ? esc(this.fmtPrazo(c.data_entrega)) : ''}</span>
                ${c.concluido ? '<span class="qd-tag feito">Concluído</span>' : sp === 'atrasado' ? '<span class="qd-tag atrasado">Atrasado</span>' : sp === 'proximo' ? '<span class="qd-tag proximo">Vence em breve</span>' : ''}</label></div>` : ''}
            </div>

            <h4 class="qd-cm-sec">≡ Descrição</h4>
            <div id="cm-desc-ver" class="qd-desc ${c.descricao ? '' : 'vazia'}">${c.descricao ? esc(c.descricao).replace(/\n/g, '<br>') : 'Adicione uma descrição mais detalhada…'}</div>
            <div id="cm-desc-edit" class="hidden"><textarea id="cm-desc" rows="6">${esc(c.descricao || '')}</textarea>
              <div class="qd-form-acoes"><button class="btn btn-primario btn-sm" id="cm-desc-ok">Salvar</button><button class="btn btn-sm" id="cm-desc-x">Cancelar</button></div></div>

            ${anexos.length ? `<h4 class="qd-cm-sec">📎 Anexos</h4><div class="qd-anexos">${anexos.map(a => `<div class="qd-anexo">
                <span class="qd-anexo-ico">${a.caminho ? (/image/.test(a.tipo || '') ? '🖼' : '📄') : '🔗'}</span>
                <div><a href="#" data-abrir-anexo="${a.id}">${esc(a.nome)}</a><br><span class="muted small">${esc(relativo(a.created_at))} · ${esc(this.nome(a.criado_por))}${a.tamanho ? ' · ' + Math.max(1, Math.round(a.tamanho / 1024)) + ' KB' : ''}</span>
                ${/image/.test(a.tipo || '') ? ` · <a href="#" class="small" data-capa-anexo="${a.id}">Usar como capa</a>` : ''}</div>
                <button class="btn-icone" data-x-anexo="${a.id}" title="Excluir anexo">🗑</button></div>`).join('')}</div>` : ''}

            ${checklists.map(k => {
              const itens = (k.checklist_itens || []).sort((a, b) => a.posicao - b.posicao);
              const feitos = itens.filter(i => i.feito).length, pct = itens.length ? Math.round(feitos / itens.length * 100) : 0;
              return `<div class="qd-checklist">
                <div class="qd-chk-topo"><h4 class="qd-cm-sec">☑ <input class="qd-chk-titulo" data-chk-titulo="${k.id}" value="${esc(k.titulo)}"></h4>
                  <button class="btn btn-sm" data-chk-ocultar="${k.id}">${this._ocultos?.[k.id] ? 'Mostrar marcados' : 'Ocultar marcados'}</button>
                  <button class="btn btn-sm" data-chk-x="${k.id}">Excluir</button></div>
                <div class="qd-progresso"><span>${pct}%</span><div><i style="width:${pct}%" class="${pct === 100 ? 'ok' : ''}"></i></div></div>
                ${itens.filter(i => !(this._ocultos?.[k.id] && i.feito)).map(i => `<div class="qd-item ${i.feito ? 'feito' : ''}">
                  <input type="checkbox" data-item="${i.id}" ${i.feito ? 'checked' : ''}>
                  <input class="qd-item-txt" data-item-txt="${i.id}" value="${esc(i.texto)}">
                  <button class="btn-icone" data-item-x="${i.id}" title="Excluir item">✕</button></div>`).join('')}
                <div class="qd-item-novo"><input data-item-novo="${k.id}" placeholder="Adicionar um item (Enter)"></div>
              </div>`;
            }).join('')}

            <h4 class="qd-cm-sec">💬 Comentários e atividade</h4>
            <div class="qd-coment-novo">${this.avatar(Estado.usuario.id)}<div style="flex:1"><textarea id="cm-coment" rows="2" placeholder="Escreva um comentário…"></textarea>
              <button class="btn btn-primario btn-sm" id="cm-coment-ok" style="margin-top:6px">Comentar</button></div></div>
            <div class="qd-atividades">
              ${[...comentarios.map(x => ({ ...x, k: 'c' })), ...atividades.map(x => ({ ...x, k: 'a' }))].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map(x => x.k === 'c'
                ? `<div class="qd-atv">${this.avatar(x.autor_id)}<div style="flex:1"><strong>${esc(this.nome(x.autor_id))}</strong> <span class="muted small">${esc(relativo(x.created_at))}</span>
                    <div class="qd-coment">${esc(x.texto).replace(/\n/g, '<br>')}</div>
                    ${x.autor_id === Estado.usuario.id ? `<a href="#" class="small muted" data-x-coment="${x.id}">Excluir</a>` : ''}</div></div>`
                : `<div class="qd-atv qd-atv-log">${this.avatar(x.autor_id)}<div><strong>${esc(this.nome(x.autor_id))}</strong> ${esc(x.texto)}<br><span class="muted small">${esc(relativo(x.created_at))}</span></div></div>`).join('')}
            </div>
          </div>

          <aside class="qd-cm-lado">
            <h5>Adicionar ao cartão</h5>
            <button class="btn btn-sm" data-lado="membros">👤 Membros</button>
            <button class="btn btn-sm" data-lado="etiquetas">🏷 Etiquetas</button>
            <button class="btn btn-sm" data-lado="checklist">☑ Checklist</button>
            <button class="btn btn-sm" data-lado="datas">◷ Datas</button>
            <button class="btn btn-sm" data-lado="anexo">📎 Anexo</button>
            <button class="btn btn-sm" data-lado="capa">▬ Capa</button>
            <h5>Ações</h5>
            <button class="btn btn-sm" data-lado="mover">→ Mover</button>
            <button class="btn btn-sm" data-lado="copiar">⧉ Copiar</button>
            ${c.arquivado ? '<button class="btn btn-sm" data-lado="restaurar">↺ Restaurar</button><button class="btn btn-sm btn-perigo" data-lado="excluir">🗑 Excluir</button>'
              : '<button class="btn btn-sm" data-lado="arquivar">🗄 Arquivar</button>'}
            <div id="cm-popover" class="qd-popover hidden"></div>
          </aside>
        </div>
      </div>`;
    fundo.scrollTop = scroll;
    this.ligarCartao(c, etq, mbr, checklists, anexos);
  },

  ligarCartao(c, etq, mbr, checklists, anexos) {
    const fundo = $('#qd-cartao-fundo');
    const atualizar = async (campos, log) => {
      chk(await sb.from('quadro_cartoes').update(campos).eq('id', c.id));
      if (log) this.registrar(log, c.id);
      await this.recarregarTudo();
    };
    const tentar = fn => async (...a) => { try { await fn(...a); } catch (e) { erro(e); } };
    $('#cm-fechar', fundo).onclick = () => this.fecharCartao();
    const titulo = $('#cm-titulo', fundo);
    const ajustar = () => { titulo.style.height = 'auto'; titulo.style.height = titulo.scrollHeight + 'px'; }; ajustar();
    titulo.oninput = ajustar;
    titulo.onkeydown = ev => { if (ev.key === 'Enter') { ev.preventDefault(); titulo.blur(); } };
    titulo.onchange = tentar(async () => { const t = titulo.value.trim(); if (!t) { titulo.value = c.titulo; return; } if (t !== c.titulo) await atualizar({ titulo: t }); });
    $('#cm-concluido', fundo) && ($('#cm-concluido', fundo).onchange = tentar(async ev => atualizar({ concluido: ev.target.checked }, ev.target.checked ? `concluiu “${c.titulo}”` : `reabriu “${c.titulo}”`)));
    // Descrição
    const verDesc = $('#cm-desc-ver', fundo), editDesc = $('#cm-desc-edit', fundo);
    verDesc.onclick = () => { verDesc.classList.add('hidden'); editDesc.classList.remove('hidden'); $('#cm-desc', fundo).focus(); };
    $('#cm-desc-x', fundo).onclick = () => { verDesc.classList.remove('hidden'); editDesc.classList.add('hidden'); };
    $('#cm-desc-ok', fundo).onclick = tentar(async () => atualizar({ descricao: $('#cm-desc', fundo).value.trim() || null }));
    // Comentários
    $('#cm-coment-ok', fundo).onclick = tentar(async () => {
      const t = $('#cm-coment', fundo).value.trim(); if (!t) return;
      chk(await sb.from('cartao_comentarios').insert({ cartao_id: c.id, texto: t, autor_id: Estado.usuario.id }));
      await this.recarregarTudo();
    });
    $$('[data-x-coment]', fundo).forEach(a => a.onclick = tentar(async ev => { ev.preventDefault(); if (!await confirmar('Excluir este comentário?')) return;
      chk(await sb.from('cartao_comentarios').delete().eq('id', a.dataset.xComent)); await this.recarregarTudo(); }));
    // Checklists
    const recarregarCartao = async () => { await this.recarregarTudo(); };
    $$('[data-chk-titulo]', fundo).forEach(i => i.onchange = tentar(async () => { chk(await sb.from('cartao_checklists').update({ titulo: i.value.trim() || 'Checklist' }).eq('id', i.dataset.chkTitulo)); }));
    $$('[data-chk-x]', fundo).forEach(b => b.onclick = tentar(async () => { if (!await confirmar('Excluir este checklist?')) return; chk(await sb.from('cartao_checklists').delete().eq('id', b.dataset.chkX)); await recarregarCartao(); }));
    $$('[data-chk-ocultar]', fundo).forEach(b => b.onclick = () => { this._ocultos = { ...(this._ocultos || {}), [b.dataset.chkOcultar]: !this._ocultos?.[b.dataset.chkOcultar] }; this.desenharCartao(); });
    $$('[data-item]', fundo).forEach(i => i.onchange = tentar(async () => {
      // Mostra na hora (riscado e porcentagem) e grava em seguida, sem redesenhar o cartão inteiro
      const caixa = i.closest('.qd-checklist'), linha = i.closest('.qd-item');
      linha.classList.toggle('feito', i.checked);
      const todos = $$('[data-item]', caixa), pct = todos.length ? Math.round(todos.filter(x => x.checked).length / todos.length * 100) : 0;
      $('.qd-progresso span', caixa).textContent = pct + '%';
      const barra = $('.qd-progresso i', caixa); barra.style.width = pct + '%'; barra.classList.toggle('ok', pct === 100);
      try { chk(await sb.from('checklist_itens').update({ feito: i.checked }).eq('id', i.dataset.item)); }
      catch (e) { i.checked = !i.checked; linha.classList.toggle('feito', i.checked); throw e; }
      if (i.checked) this.registrar(`concluiu “${linha.querySelector('.qd-item-txt').value}” em ${c.titulo}`, c.id);
      this.carregar().then(() => this.desenhar()); // atualiza o contador ☑ no quadro
    }));
    $$('[data-item-txt]', fundo).forEach(i => {
      i.onkeydown = ev => { if (ev.key === 'Enter') i.blur(); };
      i.onchange = tentar(async () => { const t = i.value.trim(); if (t) chk(await sb.from('checklist_itens').update({ texto: t }).eq('id', i.dataset.itemTxt)); });
    });
    $$('[data-item-x]', fundo).forEach(b => b.onclick = tentar(async () => { chk(await sb.from('checklist_itens').delete().eq('id', b.dataset.itemX)); await recarregarCartao(); }));
    $$('[data-item-novo]', fundo).forEach(i => i.onkeydown = tentar(async ev => {
      if (ev.key !== 'Enter') return;
      const t = i.value.trim(); if (!t) return;
      const k = checklists.find(x => x.id === +i.dataset.itemNovo);
      const pos = this.posFinal((k.checklist_itens || []));
      i.value = ''; chk(await sb.from('checklist_itens').insert({ checklist_id: k.id, texto: t, posicao: pos }));
      await recarregarCartao();
      $(`[data-item-novo="${k.id}"]`)?.focus();
    }));
    // Anexos
    $$('[data-abrir-anexo]', fundo).forEach(a => a.onclick = tentar(async ev => {
      ev.preventDefault();
      const x = anexos.find(y => y.id === +a.dataset.abrirAnexo);
      if (!x.caminho) { window.open(x.url, '_blank', 'noopener'); return; }
      const { data, error } = await sb.storage.from('quadros-anexos').createSignedUrl(x.caminho, 300);
      if (error) throw error; window.open(data.signedUrl, '_blank', 'noopener');
    }));
    $$('[data-capa-anexo]', fundo).forEach(a => a.onclick = tentar(async ev => {
      ev.preventDefault();
      const x = anexos.find(y => y.id === +a.dataset.capaAnexo);
      const { data, error } = await sb.storage.from('quadros-anexos').createSignedUrl(x.caminho, 60 * 60 * 24 * 365);
      if (error) throw error; await atualizar({ capa: `center/cover no-repeat url("${data.signedUrl}")` });
    }));
    $$('[data-x-anexo]', fundo).forEach(b => b.onclick = tentar(async () => {
      if (!await confirmar('Excluir este anexo?')) return;
      const x = anexos.find(y => y.id === +b.dataset.xAnexo);
      if (x.caminho) await sb.storage.from('quadros-anexos').remove([x.caminho]);
      chk(await sb.from('cartao_anexos').delete().eq('id', x.id)); await recarregarCartao();
    }));
    // Barra lateral
    $$('[data-lado]', fundo).forEach(b => b.onclick = () => this.popover(b, b.dataset.lado, c, etq, mbr, atualizar, recarregarCartao));
  },

  popover(botao, tipo, c, etq, mbr, atualizar, recarregarCartao) {
    const pop = $('#cm-popover');
    const tentar = fn => async (...a) => { try { await fn(...a); } catch (e) { erro(e); } };
    const fechar = () => pop.classList.add('hidden');
    const abrir = (titulo, html) => {
      pop.innerHTML = `<div class="qd-pop-topo"><strong>${esc(titulo)}</strong><button class="btn-icone" data-pop-x>✕</button></div>${html}`;
      pop.classList.remove('hidden');
      const lado = botao.closest('.qd-cm-lado'), r = botao.getBoundingClientRect(), rl = lado.getBoundingClientRect();
      pop.style.top = (r.bottom - rl.top + 4) + 'px';
      $('[data-pop-x]', pop).onclick = fechar;
      const f = $('input:not([type=checkbox]),select', pop); if (f) { f.focus(); f.select?.(); }
    };
    const acoes = {
      membros: () => {
        const pessoas = this.pessoasDoQuadro();
        abrir('Membros', `<div class="qd-pop-lista">${pessoas.map(p => `<label class="qd-pop-item"><input type="checkbox" value="${p.id}" ${mbr.includes(p.id) ? 'checked' : ''}>${this.avatar(p.id)} ${esc(p.nome)}</label>`).join('') || '<p class="muted small">Ninguém com acesso a este quadro.</p>'}</div>`);
        $$('input', pop).forEach(i => i.onchange = tentar(async () => {
          if (i.checked) { chk(await sb.from('cartao_membros').insert({ cartao_id: c.id, perfil_id: i.value })); this.registrar(`adicionou ${this.nome(i.value)} ao cartão ${c.titulo}`, c.id); }
          else chk(await sb.from('cartao_membros').delete().eq('cartao_id', c.id).eq('perfil_id', i.value));
          await recarregarCartao(); this.popover($(`[data-lado="membros"]`, $('.qd-cm-lado')), 'membros', c, etq, (await this.cartaoAtual(c.id)).mbr, atualizar, recarregarCartao);
        }));
      },
      etiquetas: () => {
        abrir('Etiquetas', `<div class="qd-pop-lista">${this.etiquetas.map(e => `<label class="qd-pop-item"><input type="checkbox" value="${e.id}" ${etq.includes(e.id) ? 'checked' : ''}><span class="qd-etq grande" style="background:${esc(e.cor)};flex:1">${esc(e.nome)}</span></label>`).join('')}</div>
          <p class="muted small">Para dar nomes ou criar cores novas: Menu do quadro → Etiquetas.</p>`);
        $$('input', pop).forEach(i => i.onchange = tentar(async () => {
          if (i.checked) chk(await sb.from('cartao_etiquetas').insert({ cartao_id: c.id, etiqueta_id: +i.value }));
          else chk(await sb.from('cartao_etiquetas').delete().eq('cartao_id', c.id).eq('etiqueta_id', +i.value));
          await recarregarCartao(); this.popover($(`[data-lado="etiquetas"]`, $('.qd-cm-lado')), 'etiquetas', c, (await this.cartaoAtual(c.id)).etq, mbr, atualizar, recarregarCartao);
        }));
      },
      checklist: () => {
        abrir('Adicionar checklist', `<label class="campo">Título<input id="pp-chk" value="Checklist"></label><button class="btn btn-primario btn-sm" id="pp-ok" style="margin-top:8px">Adicionar</button>`);
        const ok = tentar(async () => { chk(await sb.from('cartao_checklists').insert({ cartao_id: c.id, titulo: $('#pp-chk').value.trim() || 'Checklist', posicao: Date.now() })); fechar(); await recarregarCartao(); });
        $('#pp-ok').onclick = ok; $('#pp-chk').onkeydown = ev => { if (ev.key === 'Enter') ok(); };
      },
      datas: () => {
        abrir('Datas', `<label class="campo">Data de início<input type="date" id="pp-ini" value="${c.data_inicio || ''}"></label>
          <label class="campo" style="margin-top:8px">Data de entrega<input type="datetime-local" id="pp-fim" value="${c.data_entrega ? paraInputDT(c.data_entrega) : ''}"></label>
          <div class="qd-form-acoes"><button class="btn btn-primario btn-sm" id="pp-ok">Salvar</button><button class="btn btn-sm" id="pp-rem">Remover datas</button></div>`);
        $('#pp-ok').onclick = tentar(async () => { const fim = deInputDT($('#pp-fim').value); fechar(); await atualizar({ data_inicio: $('#pp-ini').value || null, data_entrega: fim }, fim ? `definiu a entrega de “${c.titulo}” para ${this.fmtPrazo(fim)}` : null); });
        $('#pp-rem').onclick = tentar(async () => { fechar(); await atualizar({ data_inicio: null, data_entrega: null, concluido: false }); });
      },
      anexo: () => {
        abrir('Anexar', `<label class="campo">Arquivo do computador (até 25 MB)<input type="file" id="pp-arq" multiple></label>
          <p class="muted small" style="margin:10px 0 4px">ou cole um link</p>
          <input id="pp-url" placeholder="https://…"><input id="pp-url-nome" placeholder="Nome do link (opcional)" style="margin-top:6px">
          <button class="btn btn-primario btn-sm" id="pp-ok" style="margin-top:8px">Anexar</button>`);
        $('#pp-ok').onclick = tentar(async () => {
          const arqs = [...$('#pp-arq').files], url = $('#pp-url').value.trim();
          if (!arqs.length && !url) { toast('Escolha um arquivo ou cole um link', 'erro'); return; }
          if (url && !/^https?:\/\//i.test(url)) { toast('O link precisa começar com http:// ou https://', 'erro'); return; }
          $('#pp-ok').disabled = true; $('#pp-ok').textContent = 'Enviando…';
          try {
            for (const f of arqs) {
              if (f.size > 25 * 1024 * 1024) { toast(f.name + ' passa de 25 MB', 'erro'); continue; }
              const caminho = `${this.q.id}/${c.id}/${Date.now()}-${f.name.normalize('NFD').replace(/[^\w.-]+/g, '_')}`;
              const { error } = await sb.storage.from('quadros-anexos').upload(caminho, f, { contentType: f.type || undefined });
              if (error) throw error;
              chk(await sb.from('cartao_anexos').insert({ cartao_id: c.id, nome: f.name, caminho, tipo: f.type, tamanho: f.size }));
            }
            if (url) chk(await sb.from('cartao_anexos').insert({ cartao_id: c.id, nome: $('#pp-url-nome').value.trim() || url, url }));
            this.registrar(`anexou ${arqs.length ? arqs.map(f => f.name).join(', ') : 'um link'} em ${c.titulo}`, c.id);
            fechar(); await recarregarCartao();
          } finally { const b = $('#pp-ok'); if (b) { b.disabled = false; b.textContent = 'Anexar'; } }
        });
      },
      capa: () => {
        abrir('Capa', `<div class="qd-cores">${CORES_ETIQUETA.concat(CORES_QUADRO.slice(0, 5)).map(cor => `<button type="button" class="qd-cor ${c.capa === cor ? 'sel' : ''}" data-capa="${cor}" style="background:${cor}"></button>`).join('')}</div>
          <p class="muted small">Também dá para usar uma imagem anexada como capa.</p>
          ${c.capa ? '<button class="btn btn-sm" id="pp-sem">Remover capa</button>' : ''}`);
        $$('[data-capa]', pop).forEach(b => b.onclick = tentar(async () => { fechar(); await atualizar({ capa: b.dataset.capa }); }));
        $('#pp-sem') && ($('#pp-sem').onclick = tentar(async () => { fechar(); await atualizar({ capa: null }); }));
      },
      mover: async () => {
        const quadros = chk(await sb.from('quadros').select('id,nome').eq('arquivado', false).order('nome'));
        abrir('Mover cartão', `<label class="campo">Quadro<select id="pp-q">${opcoes(quadros.map(q => ({ v: q.id, t: q.nome })), this.q.id)}</select></label>
          <label class="campo" style="margin-top:8px">Lista<select id="pp-l"></select></label>
          <label class="campo" style="margin-top:8px">Posição<select id="pp-p"><option value="fim">No fim da lista</option><option value="inicio">No início da lista</option></select></label>
          <button class="btn btn-primario btn-sm" id="pp-ok" style="margin-top:10px">Mover</button>`);
        const carregarListas = async () => {
          const qid = +$('#pp-q').value;
          const ls = qid === this.q.id ? this.listas.filter(l => !l.arquivada) : chk(await sb.from('quadro_listas').select('id,nome,posicao').eq('quadro_id', qid).eq('arquivada', false).order('posicao'));
          $('#pp-l').innerHTML = opcoes(ls.map(l => ({ v: l.id, t: l.nome })), qid === this.q.id ? c.lista_id : '');
        };
        $('#pp-q').onchange = tentar(carregarListas); await carregarListas();
        $('#pp-ok').onclick = tentar(async () => {
          const qid = +$('#pp-q').value, lid = +$('#pp-l').value; if (!lid) { toast('Escolha a lista', 'erro'); return; }
          let irmaos = qid === this.q.id ? this.cartoes.filter(x => x.lista_id === lid && x.id !== c.id && !x.arquivado)
            : chk(await sb.from('quadro_cartoes').select('id,posicao').eq('lista_id', lid));
          irmaos = irmaos.sort((a, b) => a.posicao - b.posicao);
          const inicio = $('#pp-p').value === 'inicio';
          fechar();
          if (qid !== this.q.id) {
            // Etiquetas são de cada quadro: saem ao trocar de quadro
            chk(await sb.from('cartao_etiquetas').delete().eq('cartao_id', c.id));
            await this.moverCartao(c.id, lid, inicio ? null : irmaos[irmaos.length - 1], inicio ? irmaos[0] : null, qid);
            this.fecharCartao(); await this.carregar(); this.desenhar(); toast('Cartão movido para outro quadro');
          } else {
            await this.moverCartao(c.id, lid, inicio ? null : irmaos[irmaos.length - 1], inicio ? irmaos[0] : null);
            await this.desenharCartao(); toast('Cartão movido');
          }
        });
      },
      copiar: () => {
        abrir('Copiar cartão', `<label class="campo">Título<input id="pp-t" value="${esc(c.titulo)} (cópia)"></label>
          <label class="opcao-radio" style="margin-top:8px"><input type="checkbox" id="pp-chk" checked> Manter checklists</label>
          <label class="opcao-radio"><input type="checkbox" id="pp-etq" checked> Manter etiquetas e membros</label>
          <button class="btn btn-primario btn-sm" id="pp-ok" style="margin-top:8px">Criar cópia</button>`);
        $('#pp-ok').onclick = tentar(async () => {
          const novo = chk(await sb.from('quadro_cartoes').insert({ quadro_id: c.quadro_id, lista_id: c.lista_id, titulo: $('#pp-t').value.trim() || c.titulo, descricao: c.descricao,
            posicao: c.posicao + 1, capa: c.capa, data_inicio: c.data_inicio, data_entrega: c.data_entrega }).select().single());
          if ($('#pp-etq').checked) {
            if (etq.length) chk(await sb.from('cartao_etiquetas').insert(etq.map(etiqueta_id => ({ cartao_id: novo.id, etiqueta_id }))));
            if (mbr.length) chk(await sb.from('cartao_membros').insert(mbr.map(perfil_id => ({ cartao_id: novo.id, perfil_id }))));
          }
          if ($('#pp-chk').checked) {
            const ks = chk(await sb.from('cartao_checklists').select('*, checklist_itens(*)').eq('cartao_id', c.id));
            for (const k of ks) {
              const nk = chk(await sb.from('cartao_checklists').insert({ cartao_id: novo.id, titulo: k.titulo, posicao: k.posicao }).select().single());
              if (k.checklist_itens.length) chk(await sb.from('checklist_itens').insert(k.checklist_itens.map(i => ({ checklist_id: nk.id, texto: i.texto, feito: false, posicao: i.posicao }))));
            }
          }
          fechar(); toast('Cartão copiado'); await this.carregar(); this.desenhar();
        });
      },
      arquivar: () => tentar(async () => { await atualizar({ arquivado: true }, `arquivou “${c.titulo}”`); toast('Cartão arquivado'); })(),
      restaurar: () => tentar(async () => { await atualizar({ arquivado: false }, `restaurou “${c.titulo}”`); toast('Cartão restaurado'); })(),
      excluir: () => tentar(async () => {
        if (!await confirmar('Excluir este cartão para sempre? Não dá para desfazer.')) return;
        const anexos = chk(await sb.from('cartao_anexos').select('caminho').eq('cartao_id', c.id)).map(a => a.caminho).filter(Boolean);
        if (anexos.length) await sb.storage.from('quadros-anexos').remove(anexos);
        chk(await sb.from('quadro_cartoes').delete().eq('id', c.id));
        this.fecharCartao(); await this.carregar(); this.desenhar(); toast('Cartão excluído');
      })()
    };
    if (!pop.classList.contains('hidden') && pop.dataset.tipo === tipo && botao.closest('.qd-cm-lado')) { fechar(); return; }
    pop.dataset.tipo = tipo;
    // Botões "+" fora da barra lateral abrem o mesmo menu ancorado no botão da barra
    if (!botao.closest('.qd-cm-lado')) botao = $(`.qd-cm-lado [data-lado="${tipo}"]`);
    acoes[tipo]();
  },

  async cartaoAtual(id) { return this.cartoes.find(c => c.id === id) || { etq: [], mbr: [] }; },
};

document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && $('#qd-cartao-fundo') && $('#modal-fundo').classList.contains('hidden')) {
    const pop = $('#cm-popover');
    if (pop && !pop.classList.contains('hidden')) pop.classList.add('hidden'); else Quadros.fecharCartao();
  }
});
