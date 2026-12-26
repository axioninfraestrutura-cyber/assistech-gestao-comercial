/* AssisPrint — Estoque de suprimentos e peças (tela Toner > Estoque)
   Todos os itens: tipo, cor, marca, modelo do suprimento e quantidade. Adicionar, alterar e excluir pelo "Detalhes do item":
   tipo, código, marca, modelo, quantidade, cor, vida útil padrão (páginas), preço de custo e de venda, observação e a
   compatibilidade (modelos de impressora com a vida útil em cada um). A vida útil do toner é usada no chamado automático
   de manutenção, quando o toner rende bem menos que o esperado. O servidor confere as permissões (estoque.ver e estoque.editar). */

const EST_TIPOS = ['Toner', 'Cilindro', 'Unidade de imagem', 'Fusor', 'Peça', 'Outro'];
const EST_CORES = [['nao_aplica', 'Não se aplica'], ['preto', 'Preto'], ['ciano', 'Ciano'], ['magenta', 'Magenta'], ['amarelo', 'Amarelo']];
const corEst = c => (EST_CORES.find(x => x[0] === c) || EST_CORES[0])[1];

// abas da tela Toner: níveis das impressoras e estoque
function abasToner(atual) {
  const abas = [['niveis', 'Níveis de toner', pode('toner.ver')], ['estoque', 'Estoque', podeAlgum('estoque.ver', 'estoque.editar')]].filter(a => a[2]);
  return abas.length > 1 ? `<div class="ap-abas">${abas.map(([k, t]) => `<a href="#/toner?aba=${k}" class="${atual === k ? 'ativo' : ''}">${t}</a>`).join('')}</div>` : '';
}

const Estoque = {
  async tela() {
    const edita = pode('estoque.editar');
    const st = { busca: sessionStorage.getItem('ap_est') || '', zerados: sessionStorage.getItem('ap_est_z') === '1', sel: null };
    let itens = [], compat = [];
    const carregar = async () => {
      [itens, compat] = await Promise.all([
        sb.from('estoque_itens').select('*').order('tipo').order('modelo').then(chk),
        sb.from('estoque_compat').select('*').order('id').then(chk)]);
    };
    await carregar();
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Toner</h1><p class="muted">Estoque de toners, cilindros e peças. A vida útil cadastrada em cada modelo de impressora
        é usada para abrir sozinho um chamado de manutenção quando um toner acaba bem antes do esperado.</p></div></div>
      ${abasToner('estoque')}
      <div class="card cl-barra est-barra">
        ${edita ? `<button class="btn btn-primario" id="est-novo">${ic('+ ')}Adicionar item</button>
          <button class="btn" id="est-alterar" disabled>${ic('✎ ')}Alterar item</button>
          <button class="btn" id="est-excluir" disabled>Excluir item</button>` : ''}
        <label class="est-zerados"><input type="checkbox" id="est-zerados" ${st.zerados ? 'checked' : ''}> Ocultar itens de estoque zerados</label>
        ${campoBusca({ id: 'est-busca', valor: st.busca, placeholder: 'Filtrar itens', classe: 'est-busca' })}
      </div>
      <div id="est-lista"></div>`;
    const compatDe = id => compat.filter(c => c.item_id === id);
    const desenhar = () => {
      const termo = st.busca.trim().toLowerCase();
      const lista = itens.filter(i => (!st.zerados || i.quantidade > 0)
        && (!termo || [i.tipo, i.codigo, i.marca, i.modelo, corEst(i.cor), i.observacao, ...compatDe(i.id).map(c => c.modelo_impressora)].join(' ').toLowerCase().includes(termo)));
      if (st.sel && !lista.some(i => i.id === st.sel)) st.sel = null;
      if (edita) { $('#est-alterar').disabled = !st.sel; $('#est-excluir').disabled = !st.sel; }
      const el = $('#est-lista');
      if (!lista.length) { el.innerHTML = `<div class="card vazio">${itens.length ? 'Nenhum item com esse filtro.' : 'Nenhum item no estoque ainda.' + (edita ? ' Toque em <b>Adicionar item</b> para começar.' : '')}</div>`; return; }
      el.innerHTML = `<div class="card cl-tabela-card"><table class="tabela est-tabela"><thead><tr><th class="est-ck"></th><th>Tipo</th><th>Cor</th><th>Marca</th><th>Modelo do suprimento</th>
        <th>Serve em</th><th class="num">Vida útil</th><th class="num">Quantidade</th></tr></thead><tbody>
        ${lista.map(i => { const cp = compatDe(i.id); return `<tr data-est="${i.id}" class="${st.sel === i.id ? 'est-sel' : ''}${i.quantidade ? '' : ' est-zero'}">
          <td class="est-ck"><input type="radio" name="est-sel" ${st.sel === i.id ? 'checked' : ''} aria-label="Selecionar ${esc(i.modelo)}"></td>
          <td><b>${esc(i.tipo)}</b>${i.codigo ? `<div class="sub">${esc(i.codigo)}</div>` : ''}</td><td>${i.cor === 'nao_aplica' ? '' : esc(corEst(i.cor))}</td>
          <td>${esc(i.marca || '')}</td><td>${esc(i.modelo)}</td>
          <td class="small">${cp.length ? esc(cp.map(c => c.modelo_impressora).join(' · ')) : '<span class="muted">—</span>'}</td>
          <td class="num">${i.vida_util ? fmtNum(i.vida_util) + ' pág.' : '<span class="muted">—</span>'}</td>
          <td class="num"><b>${fmtNum(i.quantidade)}</b></td></tr>`; }).join('')}</tbody></table></div>`;
      $$('tr[data-est]', el).forEach(tr => {
        tr.onclick = () => { st.sel = +tr.dataset.est; desenhar(); };
        if (edita) tr.ondblclick = () => this.detalhes(itens.find(i => i.id === +tr.dataset.est), compatDe(+tr.dataset.est), recarregar);
      });
    };
    const recarregar = async () => { await carregar(); desenhar(); };
    let quadro = 0;
    $('#est-busca').oninput = ev => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = ev.target.value; sessionStorage.setItem('ap_est', st.busca); desenhar(); }); };
    $('#est-zerados').onchange = ev => { st.zerados = ev.target.checked; sessionStorage.setItem('ap_est_z', st.zerados ? '1' : ''); desenhar(); };
    if (edita) {
      $('#est-novo').onclick = () => this.detalhes(null, [], recarregar);
      $('#est-alterar').onclick = () => { const i = itens.find(x => x.id === st.sel); if (i) this.detalhes(i, compatDe(i.id), recarregar); };
      $('#est-excluir').onclick = async () => {
        const i = itens.find(x => x.id === st.sel); if (!i) return;
        if (!await confirmar(`Excluir "${i.tipo} ${i.modelo}" do estoque? A compatibilidade dele também sai.`, { titulo: 'Excluir item', botao: 'Excluir' })) return;
        try { chk(await sb.from('estoque_itens').delete().eq('id', i.id)); st.sel = null; toast('Item excluído'); await recarregar(); } catch (e) { erro(e); }
      };
    }
    desenhar();
  },

  // Detalhes do item: dados gerais e compatibilidade (modelo da impressora + vida útil nele)
  detalhes(item, compat, depois) {
    const i = item || { tipo: '', codigo: '', marca: '', modelo: '', quantidade: 0, cor: 'nao_aplica', vida_util: null, preco_custo: 0, preco_venda: 0, observacao: '' };
    let linhas = compat.map(c => ({ modelo_impressora: c.modelo_impressora, vida_util: c.vida_util }));
    const dinheiro = v => (Number(v) || 0).toFixed(2).replace('.', ',');
    const lerDinheiro = s => Number(String(s || '0').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
    abrirModal(item ? 'Detalhes do item' : 'Adicionar item', `
      <div class="est-form">
        <label class="campo">Tipo<select id="ei-tipo">${opcoes(EST_TIPOS.map(t => ({ v: t, t })), i.tipo, 'Selecione o tipo de suprimento/peça')}</select></label>
        <label class="campo">Código do suprimento<input id="ei-codigo" value="${esc(i.codigo || '')}" maxlength="60" placeholder="Código interno ou do fabricante"></label>
        <label class="campo">Marca<input id="ei-marca" value="${esc(i.marca || '')}" maxlength="60" placeholder="Ex.: HP, KYOCERA, BROTHER" list="ei-marcas"></label>
        <datalist id="ei-marcas">${['HP', 'KYOCERA', 'BROTHER', 'SAMSUNG', 'LEXMARK', 'RICOH', 'CANON', 'EPSON', 'OKIDATA', 'XEROX'].map(m => `<option value="${m}">`).join('')}</datalist>
        <label class="campo">Modelo do suprimento<input id="ei-modelo" value="${esc(i.modelo || '')}" maxlength="120" placeholder="Ex.: TN650"></label>
        <label class="campo">Quantidade no estoque<input id="ei-qtd" type="number" min="0" step="1" value="${i.quantidade ?? 0}"></label>
        <label class="campo">Cor<select id="ei-cor">${opcoes(EST_CORES.map(([v, t]) => ({ v, t })), i.cor)}</select></label>
        <label class="campo">Vida útil padrão (páginas)<input id="ei-vida" type="number" min="1" step="1" value="${i.vida_util ?? ''}" placeholder="Ex.: 10000"></label>
        <label class="campo">Preço de custo (R$)<input id="ei-custo" inputmode="decimal" value="${dinheiro(i.preco_custo)}"></label>
        <label class="campo">Preço de venda (R$)<input id="ei-venda" inputmode="decimal" value="${dinheiro(i.preco_venda)}"></label>
        <label class="campo est-obs">Observação<textarea id="ei-obs" rows="2" maxlength="500" placeholder="Insira aqui sua observação.">${esc(i.observacao || '')}</textarea></label>
      </div>
      <div class="est-compat"><h4>Compatibilidade</h4>
        <p class="small muted">Modelos de impressora em que este item serve. A vida útil em branco usa a padrão. Vários modelos parecidos podem ir na mesma linha, separados por "/" (ex.: KYOCERA FS1060 / FS1125).</p>
        <table class="tabela"><thead><tr><th>Modelo da impressora</th><th>Vida útil (páginas)</th><th></th></tr></thead><tbody id="ei-compat"></tbody></table>
        <button type="button" class="btn btn-sm" id="ei-add">${ic('+ ')}Adicionar modelo</button></div>`, {
      salvar: 'Salvar',
      onSalvar: async m => {
        const v = id => $(id, m).value.trim();
        if (!v('#ei-tipo')) { $('#ei-tipo', m).focus(); throw new Error('Selecione o tipo do item.'); }
        if (!v('#ei-modelo')) { $('#ei-modelo', m).focus(); throw new Error('Informe o modelo do suprimento.'); }
        const qtd = Math.round(+v('#ei-qtd')), vida = v('#ei-vida') ? Math.round(+v('#ei-vida')) : null;
        if (!(qtd >= 0)) { $('#ei-qtd', m).focus(); throw new Error('A quantidade não pode ser negativa.'); }
        if (vida !== null && !(vida >= 1)) { $('#ei-vida', m).focus(); throw new Error('A vida útil é em páginas (número maior que zero).'); }
        const cp = linhas.map(l => ({ modelo_impressora: (l.modelo_impressora || '').trim(), vida_util: l.vida_util ? Math.round(+l.vida_util) : null })).filter(l => l.modelo_impressora);
        if (cp.some(l => l.vida_util !== null && !(l.vida_util >= 1))) throw new Error('A vida útil da compatibilidade é em páginas (número maior que zero).');
        const dados = { tipo: v('#ei-tipo'), codigo: v('#ei-codigo') || null, marca: v('#ei-marca').toUpperCase() || null, modelo: v('#ei-modelo'), quantidade: qtd,
          cor: v('#ei-cor'), vida_util: vida, preco_custo: lerDinheiro(v('#ei-custo')), preco_venda: lerDinheiro(v('#ei-venda')), observacao: v('#ei-obs') || null };
        const salvo = item ? chk(await sb.from('estoque_itens').update(dados).eq('id', item.id).select('id').single())
          : chk(await sb.from('estoque_itens').insert(dados).select('id').single());
        if (item) chk(await sb.from('estoque_compat').delete().eq('item_id', item.id));
        if (cp.length) chk(await sb.from('estoque_compat').insert(cp.map(l => ({ ...l, item_id: salvo.id }))));
        toast(item ? 'Item atualizado' : 'Item adicionado ao estoque');
        await depois();
      },
    });
    const corpo = $('#ei-compat');
    const desenhar = () => {
      corpo.innerHTML = linhas.map((l, n) => `<tr><td><input data-cm="${n}" value="${esc(l.modelo_impressora || '')}" maxlength="120" placeholder="Ex.: HP M428"></td>
        <td><input data-cv="${n}" type="number" min="1" step="1" value="${l.vida_util ?? ''}" placeholder="Padrão"></td>
        <td><button type="button" class="btn btn-sm" data-cx="${n}" title="Tirar este modelo" aria-label="Tirar este modelo">✕</button></td></tr>`).join('')
        || '<tr><td colspan="3" class="muted small">Nenhum modelo ainda.</td></tr>';
      $$('[data-cm]', corpo).forEach(x => x.oninput = () => { linhas[+x.dataset.cm].modelo_impressora = x.value; });
      $$('[data-cv]', corpo).forEach(x => x.oninput = () => { linhas[+x.dataset.cv].vida_util = x.value; });
      $$('[data-cx]', corpo).forEach(x => x.onclick = () => { linhas.splice(+x.dataset.cx, 1); desenhar(); });
    };
    $('#ei-add').onclick = () => { linhas.push({ modelo_impressora: '', vida_util: null }); desenhar(); $(`[data-cm="${linhas.length - 1}"]`)?.focus(); };
    desenhar();
    setTimeout(() => $('#ei-tipo')?.focus(), 60);
  },
};
