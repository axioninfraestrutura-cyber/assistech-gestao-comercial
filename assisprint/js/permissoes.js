/* AssisPrint — perfis de acesso e permissões
   • Catálogo das permissões (o que cada uma libera)
   • Matriz de perfis × permissões (Acessos → Perfis e permissões)
   • Ajustes individuais no acesso de uma pessoa
   • Acessos da empresa, para o gestor do cliente (portal)
   O servidor confere tudo de novo (regras do banco e função "usuarios"); aqui só se escolhe o que mostrar. */

const PERMISSOES = {
  equipe: [
    ['Painel', [['painel.ver', 'Ver o painel', 'Resumo geral, alertas, trocas de impressora e agentes parados']]],
    ['Clientes', [
      ['clientes.ver', 'Ver clientes', 'Lista, dados e filiais dos clientes'],
      ['clientes.criar', 'Cadastrar clientes', ''],
      ['clientes.editar', 'Editar dados e filiais', 'Nome, CNPJ, contato, endereço e filiais'],
      ['clientes.excluir', 'Excluir clientes', 'Apaga o cliente com impressoras, leituras e chamados']]],
    ['Contratos e valores', [
      ['contratos.ver', 'Ver valores de contrato e preços', 'Franquias, preços por página, valor mensal das impressoras'],
      ['contratos.editar', 'Alterar contrato e preços', 'Tipo de cobrança, franquias, preços (inclusive A3) e dia do fechamento']]],
    ['Impressoras', [
      ['equipamentos.ver', 'Ver impressoras', 'Status, toner, contadores e histórico'],
      ['equipamentos.editar', 'Cadastrar e editar impressoras', 'Inclui confirmar impressoras novas e trocas encontradas pelo agente'],
      ['equipamentos.excluir', 'Excluir impressoras', ''],
      ['leituras.lancar', 'Lançar leituras manuais', 'Lançar e excluir leituras de contador']]],
    ['Controle de toner', [
      ['toner.ver', 'Ver a tela de toner', 'Nível de toner de todas as impressoras'],
      ['toner.alertas', 'Configurar e disparar avisos de toner', 'Limite (%) e aviso ligado/desligado de cada impressora; botão "Avisar toner baixo agora"'],
      ['estoque.ver', 'Ver o estoque', 'Toners, cilindros e peças, com quantidade e vida útil'],
      ['estoque.editar', 'Cadastrar e alterar o estoque', 'Adicionar, alterar e excluir itens, quantidades, preços e compatibilidade']]],
    ['Logística', [
      ['logistica.ver', 'Ver a logística', 'Pedidos de toner para entrega, rotas e o mapa com motoristas e técnicos'],
      ['logistica.rotas', 'Montar rotas de entrega', 'Marcar prioridade de entrega, colocar pedidos em rota e cancelar rotas'],
      ['entregas.fazer', 'Fazer entregas (motorista)', 'Receber rotas no aplicativo e finalizar entregas com foto e assinatura']]],
    ['Parque de TI', [
      ['ti.ver', 'Ver equipamentos de TI', 'Computadores, notebooks e demais equipamentos'],
      ['ti.editar', 'Cadastrar e editar equipamentos de TI', ''],
      ['ti.excluir', 'Excluir equipamentos de TI', '']]],
    ['Chamados', [
      ['chamados.ver', 'Ver todos os chamados', ''],
      ['chamados.ver_toner', 'Ver os pedidos de toner', 'Para quem cuida só de suprimentos (compras)'],
      ['chamados.abrir', 'Abrir chamados', 'Em nome do cliente'],
      ['chamados.atender', 'Atender chamados', 'Assumir o chamado e colocar em atendimento'],
      ['chamados.direcionar', 'Direcionar para técnicos', 'Escolher o técnico ou terceirizado e o serviço'],
      ['chamados.finalizar', 'Finalizar chamados', ''],
      ['chamados.dispensar_relatorio', 'Finalizar sem relatório', 'Dispensar fotos, vídeo e assinatura ao finalizar'],
      ['chamados.reabrir', 'Reabrir chamados', 'Inclusive pela garantia de 30 dias'],
      ['chamados.liberar', 'Liberar finalização de chamado reaberto', 'O técnico só finaliza o reaberto pela garantia depois que o cliente confirma e alguém com esta permissão libera'],
      ['chamados.editar', 'Editar chamados', 'Tipo, equipamento, contatos e serviços adicionais'],
      ['chamados.excluir', 'Excluir chamados', '']]],
    ['Faturamento', [
      ['faturamento.ver', 'Ver faturamento', 'Faturas do mês de cada cliente'],
      ['faturamento.fechar', 'Fechar o mês', 'Fechamentos e adicionais cobrados'],
      ['fornecedores.ver', 'Ver fechamento dos terceirizados', 'Serviços dos técnicos terceirizados (dia 21)']]],
    ['Relatórios', [
      ['relatorios.ver', 'Ver relatórios', ''],
      ['relatorios.exportar', 'Exportar relatórios', 'Baixar CSV e imprimir PDF']]],
    ['Documentos', [
      ['documentos.ver', 'Ver documentos dos clientes', ''],
      ['documentos.editar', 'Enviar e excluir documentos', '']]],
    ['Agente coletor', [['agente.gerenciar', 'Gerenciar o agente', 'Chave de instalação, faixas de IP e bloqueio de computadores']]],
    ['Auditech', [['auditech.ver', 'Ver o Auditech', 'Impressões de cada cliente: quem imprimiu, computador, setor, documento e páginas'],
      ['auditech.cotas', 'Ligar e dividir as cotas', 'Liga as cotas por setor de um cliente e define o limite de páginas de cada setor'],
      ['auditech.liberar', 'Liberar páginas extras', 'Libera páginas a mais para um setor que esgotou a cota no mês (fica registrado)']]],
    ['Acessos', [
      ['acessos.ver', 'Ver acessos', 'Quem entra no AssisPrint'],
      ['acessos.editar', 'Criar e editar acessos', 'Só dá perfis e permissões que a própria pessoa tem'],
      ['perfis.editar', 'Editar perfis e permissões', 'Esta tela']]],
  ],
  cliente: [
    ['Portal do cliente', [
      ['portal.equipamentos', 'Ver impressoras', 'Status, toner e páginas impressas'],
      ['portal.parque', 'Ver parque de TI', 'Computadores e equipamentos da empresa'],
      ['portal.consumo', 'Ver consumo e fatura', ''],
      ['portal.valores', 'Ver valores (R$)', 'Sem esta permissão, vê só as quantidades de páginas'],
      ['portal.relatorios', 'Ver e baixar relatórios', ''],
      ['portal.documentos', 'Ver documentos', 'Contratos e arquivos enviados pela Assistech']]],
    ['Chamados', [
      ['portal.chamados_abrir', 'Abrir chamados', ''],
      ['portal.chamados_todos', 'Ver os chamados de toda a empresa', 'Sem esta permissão, vê só os que abriu'],
      ['portal.chamados_reabrir', 'Reabrir pela garantia', 'Em até 30 dias depois de finalizado']]],
    ['Agente coletor', [['portal.agente', 'Instalar o agente', 'Ver os computadores com o agente, a chave de instalação da empresa e baixar o instalador']]],
    ['Auditech', [['portal.auditech', 'Ver o Auditech', 'Auditoria de impressões da empresa: quem imprimiu, computador, setor, documento, páginas, data e hora'],
      ['portal.cotas', 'Gerenciar as cotas por setor', 'Dividir as páginas entre os setores, liberar extras e escolher quem nunca é bloqueado']]],
    ['Acessos', [['portal.acessos', 'Gerenciar os acessos da empresa', 'Criar, editar e bloquear os logins dos colaboradores']]],
  ],
};
const TIPO_PERFIL = { equipe: 'Equipe interna', tecnico: 'Técnico de campo', cliente: 'Cliente' };

const Permissoes = {
  lista: tipo => (PERMISSOES[tipo] || []).flatMap(([, itens]) => itens.map(i => i[0])),
  // empresa: undefined = todos; null = só os perfis padrão; id = padrão + os próprios dessa empresa
  perfisDoTipo: (tipo, empresa) => Object.values(Est.perfis).filter(p => p.tipo === tipo && (empresa === undefined || !p.cliente_id || p.cliente_id === empresa))
    .sort((a, b) => (!!a.cliente_id - !!b.cliente_id) || a.ordem - b.ordem || a.nome.localeCompare(b.nome)),
  async recarregar() { Est.perfis = Object.fromEntries(chk(await sb.from('perfis').select('*').order('ordem')).map(p => [p.chave, p])); },
  _aba: () => new URLSearchParams(location.hash.split('?')[1] || '').get('aba'),

  abasAcessos(ativa) {
    const abas = [['pessoas', 'Pessoas', podeAlgum('acessos.ver', 'acessos.editar')], ['perfis', 'Perfis e permissões', podeAlgum('perfis.editar', 'acessos.ver')]].filter(a => a[2]);
    return `<div class="ap-abas">${abas.map(([k, t]) => `<a href="#/acessos${k === 'pessoas' ? '' : '?aba=' + k}" class="${ativa === k ? 'ativo' : ''}">${t}</a>`).join('')}</div>`;
  },

  // ---------- matriz perfis × permissões (usada pela equipe e pelo gestor do cliente) ----------
  // edita(p): a coluna do perfil p pode ser alterada por quem está logado
  _matriz(perfis, tipo, { edita, contagem = {}, empresas = {} }) {
    const marcado = (p, k) => p.chave === 'admin' || p.permissoes?.[k] === true;
    // não dá para ligar o que a própria pessoa não tem (desligar pode)
    const travado = (p, k) => !edita(p) || p.chave === 'admin' || (!ehAdmin() && !pode(k) && !marcado(p, k));
    if (!perfis.length) return '<div class="card card-pad vazio">Nenhum perfil.</div>';
    return `<div class="card pm-card"><div class="tabela-wrap pm-wrap"><table class="pm-matriz">
        <thead><tr><th class="pm-perm">Permissão</th>${perfis.map(p => `<th class="pm-col ${p.cliente_id ? 'pm-proprio' : ''}">
          <div class="pm-cab"><b>${esc(p.nome)}</b>${p.cliente_id ? `<span class="pm-emp">${esc(empresas[p.cliente_id] || 'só desta empresa')}</span>` : tipo === 'cliente' ? '<span class="pm-emp pm-padrao">padrão</span>' : ''}<small>${contagem[p.chave] || 0} acesso(s)</small>
          ${edita(p) && p.chave !== 'admin' ? `<button class="btn-icone" data-pm-ed="${p.chave}" title="Nome, descrição e opções do perfil">✎</button>` : ''}</div></th>`).join('')}</tr></thead>
        <tbody>${(PERMISSOES[tipo] || []).map(([grupo, itens]) => `<tr class="pm-grupo"><td colspan="${perfis.length + 1}">${esc(grupo)}</td></tr>
          ${itens.map(([k, t, d]) => `<tr><td class="pm-perm"><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}</td>
            ${perfis.map(p => `<td class="pm-col"><label class="pm-chk" ${travado(p, k) && edita(p) && p.chave !== 'admin' ? 'title="Você não tem esta permissão para conceder"' : ''}><input type="checkbox" data-pf="${p.chave}" data-k="${k}" ${marcado(p, k) ? 'checked' : ''} ${travado(p, k) ? 'disabled' : ''}><span></span></label></td>`).join('')}</tr>`).join('')}`).join('')}
        </tbody></table></div>
        <div class="pm-barra hidden" id="pm-barra"><span id="pm-mudou"></span><button class="btn" id="pm-desfazer">Desfazer</button><button class="btn btn-primario" id="pm-salvar">Salvar alterações</button></div>
      </div>`;
  },
  _ligarMatriz() {
    const marcado = (p, k) => p.chave === 'admin' || p.permissoes?.[k] === true;
    const mudancas = () => $$('.pm-matriz input[data-pf]:not(:disabled)').filter(i => i.checked !== marcado(Est.perfis[i.dataset.pf], i.dataset.k));
    const atualizar = () => { const n = mudancas().length; $('#pm-barra').classList.toggle('hidden', !n); $('#pm-mudou').textContent = `${n} alteração(ões) não salva(s)`;
      $$('.pm-matriz input[data-pf]').forEach(i => i.closest('td').classList.toggle('pm-alterado', i.checked !== marcado(Est.perfis[i.dataset.pf], i.dataset.k))); };
    $$('.pm-matriz input[data-pf]').forEach(i => i.onchange = atualizar);
    if (!$('#pm-barra')) return;
    $('#pm-desfazer').onclick = () => App.navegar(true);
    $('#pm-salvar').onclick = async () => {
      const b = $('#pm-salvar'); b.disabled = true;
      try {
        const por = {}; mudancas().forEach(i => { (por[i.dataset.pf] ||= { ...(Est.perfis[i.dataset.pf].permissoes || {}) })[i.dataset.k] = i.checked; });
        for (const [chave, perms] of Object.entries(por)) {
          Object.keys(perms).forEach(k => { if (!perms[k]) delete perms[k]; });
          chk(await sb.from('perfis').update({ permissoes: perms }).eq('chave', chave));
        }
        toast('Permissões salvas. Valem no próximo acesso de cada pessoa.'); App.navegar(true);
      } catch (e) { erro(e); b.disabled = false; }
    };
  },

  // ---------- equipe: Acessos → Perfis e permissões ----------
  async perfis() {
    await this.recarregar();
    const contagem = {}; try { chk(await sb.from('usuarios').select('papel')).forEach(u => { contagem[u.papel] = (contagem[u.papel] || 0) + 1; }); } catch { }
    const edita = pode('perfis.editar');
    const tipo = sessionStorage.getItem('ap_pf_tipo') === 'cliente' ? 'cliente' : 'equipe';
    // perfis próprios de empresas (criados pelo gestor do cliente ou pela Assistech)
    const idsEmp = [...new Set(Object.values(Est.perfis).map(p => p.cliente_id).filter(Boolean))];
    const empresas = {}; if (idsEmp.length) try { chk(await sb.from('clientes').select('id,nome').in('id', idsEmp)).forEach(c => { empresas[c.id] = c.nome; }); } catch { }
    let emp = sessionStorage.getItem('ap_pf_emp') || ''; if (emp && !idsEmp.includes(+emp)) emp = '';
    const perfis = tipo === 'cliente' ? this.perfisDoTipo('cliente', emp ? +emp : null) : this.perfisDoTipo('equipe'), tecs = this.perfisDoTipo('tecnico');
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Acessos</h1><p class="muted">Cada pessoa tem um perfil. O perfil define as telas que ela vê e o que pode alterar; ajustes de uma pessoa só ficam no acesso dela.</p></div>
        <div class="ap-acoes">${edita ? '<button class="btn btn-primario" id="pm-novo">+ Novo perfil</button>' : ''}</div></div>
      ${this.abasAcessos('perfis')}
      <div class="ap-seg pm-tipo">${['equipe', 'cliente'].map(t => `<button type="button" data-tipo="${t}" class="${t === tipo ? 'ativo' : ''}"><b>${t === 'equipe' ? 'Equipe Assistech' : 'Clientes (portal)'}</b><small>${t === 'equipe' ? 'escritório: administração, suporte, financeiro, compras…' : 'gestor e usuários das empresas atendidas'}</small></button>`).join('')}</div>
      ${tipo === 'cliente' ? `<div class="pm-filtro"><label class="campo">Perfis<select id="pm-emp">
          <option value="">Padrão (valem para todas as empresas)</option>
          ${idsEmp.sort((a, b) => (empresas[a] || '').localeCompare(empresas[b] || '')).map(id => `<option value="${id}" ${String(id) === emp ? 'selected' : ''}>Padrão + perfis próprios de ${esc(empresas[id] || 'empresa ' + id)} (${this.perfisDoTipo('cliente').filter(p => p.cliente_id === id).length})</option>`).join('')}
        </select></label><p class="muted small">Cada empresa pode ter perfis só dela (ex.: Compras, Recepção), criados pelo gestor do cliente no portal ou aqui em <b>+ Novo perfil</b>.</p></div>` : ''}
      ${this._matriz(perfis, tipo, { edita: () => edita, contagem, empresas })}
      ${tipo === 'equipe' ? `<div class="card card-pad pm-tec"><h3>Técnicos de campo</h3>
        <p class="muted small">${tecs.map(p => `<b>${esc(p.nome)}</b>`).join(' e ')}: usam o aplicativo e veem só os chamados direcionados a eles. Atendem, anotam, anexam fotos e vídeos e finalizam com o relatório de atendimento; não veem valores, faturamento nem outros clientes.</p></div>` : `<div class="card card-pad pm-tec"><h3>Gestor do cliente</h3>
        <p class="muted small">Quem tem <b>Gerenciar os acessos da empresa</b> cria e bloqueia os logins dos colaboradores da própria empresa e pode criar perfis só da empresa dele (menu Acessos do portal). Ele só dá permissões de cliente que ele mesmo tem.</p></div>`}
      <div class="pm-legenda muted small">O perfil <b>Administrador</b> tem acesso total e não pode ser alterado. ${edita ? '' : 'Seu perfil pode ver, mas não alterar as permissões.'}</div>`;
    $$('.pm-tipo [data-tipo]').forEach(b => b.onclick = () => { sessionStorage.setItem('ap_pf_tipo', b.dataset.tipo); App.navegar(true); });
    if ($('#pm-emp')) $('#pm-emp').onchange = ev => { sessionStorage.setItem('ap_pf_emp', ev.target.value); App.navegar(true); };
    if (!edita) return;
    this._ligarMatriz();
    $('#pm-novo').onclick = () => this.modalPerfil(null, tipo, 0, { empresa: emp ? +emp : null });
    $$('[data-pm-ed]').forEach(b => b.onclick = () => this.modalPerfil(Est.perfis[b.dataset.pmEd], tipo, contagem[b.dataset.pmEd] || 0, { empresas }));
  },

  // Criar / editar perfil. empresaFixa: gestor do cliente (perfil sempre da empresa dele)
  async modalPerfil(p, tipo, usados = 0, { empresa = null, empresaFixa = null, empresas = {} } = {}) {
    const novo = !p;
    let clis = [];
    if (novo && !empresaFixa) try { clis = chk(await sb.from('clientes').select('id,nome').order('nome')); } catch (e) { return erro(e); }
    const onde = p?.cliente_id ? (empresas[p.cliente_id] || (empresaFixa ? 'sua empresa' : 'uma empresa')) : '';
    abrirModal(novo ? 'Novo perfil de acesso' : `Perfil · ${p.nome}`, `<div class="grid-form">
        <label class="campo full">Nome do perfil *<input id="pm-nome" maxlength="40" placeholder="${empresaFixa || tipo === 'cliente' ? 'Ex.: Compras, Recepção, Financeiro' : 'Ex.: Comercial, Estoque, Gerente'}" value="${esc(p?.nome || '')}"></label>
        <label class="campo full">Descrição<input id="pm-desc" maxlength="160" placeholder="O que esta pessoa faz no sistema" value="${esc(p?.descricao || '')}"></label>
        ${novo ? `${empresaFixa ? '' : `<label class="campo">Tipo<select id="pm-tipo">${opcoes([{ v: 'equipe', t: 'Equipe Assistech (escritório)' }, { v: 'cliente', t: 'Cliente (portal)' }], tipo)}</select></label>
          <label class="campo" id="pm-emp-campo">Vale para<select id="pm-empresa">${opcoes([{ v: '', t: 'Todas as empresas (perfil padrão)' }, ...clis.map(c => ({ v: c.id, t: 'Só ' + c.nome }))], empresa || '')}</select></label>`}
          <label class="campo ${empresaFixa ? 'full' : ''}">Começar com as permissões de<select id="pm-base"></select></label>`
        : `<p class="full small muted">Tipo: <b>${TIPO_PERFIL[p.tipo]}</b>${p.cliente_id ? ` · só de <b>${esc(onde)}</b>` : p.tipo === 'cliente' ? ' · vale para todas as empresas' : ''}${p.sistema ? ' · perfil padrão do sistema' : ''} · ${usados} acesso(s) com este perfil.</p>`}
        ${novo ? '<p class="full small muted">Depois de criar, marque na tabela o que este perfil pode ver e fazer.</p>' : ''}
      </div>`, {
      salvar: novo ? 'Criar perfil' : 'Salvar',
      extraRodape: !novo && !p.sistema ? '<button class="btn btn-perigo" id="pm-excluir" style="margin-right:auto">Excluir perfil</button>' : '',
      onSalvar: async () => {
        const nome = $('#pm-nome').value.trim(), descricao = $('#pm-desc').value.trim() || null;
        if (nome.length < 2) throw new Error('Informe o nome do perfil');
        if (!novo) { chk(await sb.from('perfis').update({ nome, descricao }).eq('chave', p.chave)); toast('Perfil salvo'); App.navegar(true); return; }
        const t = empresaFixa ? 'cliente' : $('#pm-tipo').value, b = Est.perfis[$('#pm-base').value];
        const cliente_id = empresaFixa || (t === 'cliente' ? +$('#pm-empresa').value || null : null);
        let base = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'perfil';
        const prefixo = cliente_id ? `e${cliente_id}_` : t === 'cliente' ? 'cliente_' : /^[a-z]/.test(base) ? '' : 'p_';
        if (base.startsWith('cliente_') && prefixo === 'cliente_') base = base.slice(8) || 'perfil';
        const chave = (prefixo + base).slice(0, 26);
        let k = chave, n = 2; while (Est.perfis[k]) k = `${chave}_${n++}`;
        // perfil de cliente começa só com permissões do portal que quem cria tem
        const perms = Object.fromEntries(Object.entries(b?.permissoes || {}).filter(([x, v]) => v === true && (t !== 'cliente' || x.startsWith('portal.')) && (ehAdmin() || pode(x))));
        chk(await sb.from('perfis').insert({ chave: k, nome, descricao, tipo: t, cliente_id, permissoes: perms, ordem: 50 }));
        if (!empresaFixa) { sessionStorage.setItem('ap_pf_tipo', t); sessionStorage.setItem('ap_pf_emp', cliente_id || ''); }
        toast('Perfil criado. Marque as permissões na tabela.'); App.navegar(true);
      },
    });
    if (novo) {
      const encher = () => {
        const t = empresaFixa ? 'cliente' : $('#pm-tipo').value, e = empresaFixa || (t === 'cliente' ? +$('#pm-empresa').value || null : null);
        if ($('#pm-emp-campo')) $('#pm-emp-campo').classList.toggle('hidden', t !== 'cliente');
        $('#pm-base').innerHTML = opcoes([{ v: '', t: 'Nenhuma (tudo desmarcado)' }, ...this.perfisDoTipo(t, e).filter(x => x.chave !== 'admin').map(x => ({ v: x.chave, t: x.nome + (x.cliente_id ? ' (desta empresa)' : '') }))], '');
      };
      if ($('#pm-tipo')) { $('#pm-tipo').onchange = encher; $('#pm-empresa').onchange = encher; }
      encher();
    }
    if ($('#pm-excluir')) $('#pm-excluir').onclick = async () => {
      if (usados) return erro(new Error(`Há ${usados} acesso(s) com este perfil. Troque o perfil dessas pessoas antes de excluir.`));
      if (!await confirmar(`Excluir o perfil "${p.nome}"?`, { titulo: 'Excluir perfil', botao: 'Excluir' })) return;
      try { chk(await sb.from('perfis').delete().eq('chave', p.chave)); fecharModal(); toast('Perfil excluído'); App.navegar(true); } catch (e) { erro(e); }
    };
  },

  // ---------- painel do perfil e das permissões, no acesso de uma pessoa ----------
  // Mostra o perfil escolhido e, ao lado de cada permissão, uma chave liga/desliga já com o que o perfil dá.
  // Mudar a chave cria um ajuste só desta pessoa (ex.: mesmo setor, mas sem ver valores). Devolve { html, ligar(papel), ler() }.
  ajustes(u, { leitura = false } = {}) {
    const id = 'aj-' + Math.random().toString(36).slice(2, 7);
    const st = { ...(u.permissoes || {}) };
    let papel = u.papel;
    const desenhar = () => {
      const bl = $('#' + id); if (!bl) return;
      const pf = perfilDe(papel), grupos = PERMISSOES[pf.tipo] || [];
      const padrao = k => pf.permissoes?.[k] === true, efetiva = k => typeof st[k] === 'boolean' ? st[k] : padrao(k);
      const chaves = this.lista(pf.tipo), ajustadas = chaves.filter(k => typeof st[k] === 'boolean' && st[k] !== padrao(k));
      const topo = `<div class="aj-topo"><div><small>Perfil</small><h4>${esc(pf.nome || papel)}</h4>
          <p>${esc(pf.descricao || TIPO_PERFIL[pf.tipo] || '')}</p>${pf.cliente_id ? '<span class="pm-emp">perfil só desta empresa</span>' : ''}</div>
        ${papel === 'admin' || pf.tipo === 'tecnico' ? '' : `<div class="aj-cont"><b>${chaves.filter(efetiva).length}</b><span>de ${chaves.length}<br>liberadas</span></div>`}</div>`;
      let corpo;
      if (papel === 'admin') corpo = '<div class="aj-aviso">Acesso total a todas as telas e ações. Este perfil não tem limitações.</div>';
      else if (pf.tipo === 'tecnico') corpo = '<div class="aj-aviso">Técnico de campo: usa o aplicativo e vê só os chamados direcionados a ele. Atende, anota, anexa fotos e vídeos e finaliza com o relatório; não vê valores, faturamento nem outros clientes.</div>';
      else corpo = `${ajustadas.length ? `<div class="aj-resumo"><span>${ajustadas.length} ajuste(s) só desta pessoa</span>${leitura ? '' : '<button type="button" class="btn btn-sm" data-aj-tudo>Voltar tudo ao perfil</button>'}</div>`
          : `<div class="aj-resumo aj-resumo-ok">Igual ao perfil.${leitura ? '' : ' Para limitar ou liberar algo só para esta pessoa, mude a chave.'}</div>`}
        ${grupos.map(([g, itens]) => `<div class="aj-grupo">${esc(g)}</div>${itens.map(([k, t, d]) => {
          const aj = ajustadas.includes(k), on = efetiva(k), trava = leitura || (!ehAdmin() && !pode(k) && !on);
          return `<div class="aj-linha ${aj ? 'aj-mudou' : ''} ${on ? '' : 'aj-off'}"><div class="aj-txt"><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}
              ${aj ? `<span class="aj-tag">${on ? 'liberado' : 'bloqueado'} só para esta pessoa (perfil: ${padrao(k) ? 'sim' : 'não'})${leitura ? '' : ` · <a href="#" data-aj-volta="${k}">voltar ao perfil</a>`}</span>` : ''}</div>
            <label class="aj-sw" ${trava && !leitura ? 'title="Você não tem esta permissão para conceder"' : ''}><input type="checkbox" data-aj="${k}" ${on ? 'checked' : ''} ${trava ? 'disabled' : ''}><span></span></label></div>`; }).join('')}`).join('')}`;
      bl.innerHTML = topo + `<div class="aj-lista">${corpo}</div>`;
      $$('[data-aj]', bl).forEach(i => i.onchange = () => { const k = i.dataset.aj; if (i.checked === padrao(k)) delete st[k]; else st[k] = i.checked; desenhar(); });
      $$('[data-aj-volta]', bl).forEach(a => a.onclick = ev => { ev.preventDefault(); delete st[a.dataset.ajVolta]; desenhar(); });
      const tudo = $('[data-aj-tudo]', bl); if (tudo) tudo.onclick = () => { chaves.forEach(k => delete st[k]); desenhar(); };
    };
    return {
      html: `<div class="aj-painel" id="${id}"></div>`,
      ligar: p => { papel = p; desenhar(); },
      // só os ajustes que diferem do perfil, das permissões deste tipo de perfil
      ler: () => {
        const pf = perfilDe(papel); if (papel === 'admin' || pf.tipo === 'tecnico') return null;
        const r = {}; this.lista(pf.tipo).forEach(k => { if (typeof st[k] === 'boolean' && st[k] !== (pf.permissoes?.[k] === true)) r[k] = st[k]; });
        return Object.keys(r).length ? r : null;
      },
    };
  },

  // Perfis que quem está logado pode dar (o servidor confere de novo). empresa: só os padrão + os dessa empresa
  opcoesPerfil(tipos, atual, empresa) {
    return Object.values(Est.perfis).filter(p => tipos.includes(p.tipo) && (p.chave !== 'admin' || ehAdmin() || atual === 'admin') && (!p.cliente_id || p.cliente_id === empresa))
      .sort((a, b) => (!!a.cliente_id - !!b.cliente_id) || a.ordem - b.ordem).map(p => ({ v: p.chave, t: `${p.nome}${p.cliente_id ? ' (só desta empresa)' : ''}${p.descricao ? ' — ' + p.descricao : ''}` }));
  },

  // ---------- portal: gestor do cliente ----------
  async acessosEmpresa() {
    if (this._aba() === 'perfis') return this.perfisEmpresa();
    const us = chk(await sb.from('usuarios').select('*').eq('cliente_id', Est.eu.cliente_id).order('nome'));
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Acessos da empresa</h1><p class="muted">Quem da sua empresa entra no AssisPrint. Cada pessoa vê só o que o perfil dela permite.</p></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="ae-novo">+ Criar acesso</button></div></div>
      ${this._abasEmpresa('pessoas')}
      <div class="card"><div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th></tr></thead><tbody>
        ${us.map(u => `<tr class="clicavel" data-ed="${u.user_id}"><td><strong>${esc(u.nome)}</strong>${u.user_id === Est.usuario.id ? ' <span class="muted small">(você)</span>' : ''}</td><td>${esc(u.email)}</td>
          <td>${esc(nomePapel(u.papel))}${u.permissoes && Object.keys(u.permissoes).length ? '<div class="sub">com ajustes</div>' : ''}</td>
          <td>${u.ativo ? '<span class="selo ok">Liberado</span>' : '<span class="selo vencido">Bloqueado</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="vazio">Nenhum acesso.</td></tr>'}
      </tbody></table></div></div>`;
    $('#ae-novo').onclick = () => this.modalAcessoEmpresa({ papel: 'cliente', permissoes: null });
    $$('tr[data-ed]').forEach(tr => tr.onclick = () => this.modalAcessoEmpresa(us.find(u => u.user_id === tr.dataset.ed)));
  },
  _abasEmpresa: ativa => `<div class="ap-abas"><a href="#/acessos" class="${ativa === 'pessoas' ? 'ativo' : ''}">Pessoas</a><a href="#/acessos?aba=perfis" class="${ativa === 'perfis' ? 'ativo' : ''}">Perfis da empresa</a></div>`,

  // Perfis próprios da empresa (ex.: Compras, Recepção): o gestor cria e escolhe o que cada um vê
  async perfisEmpresa() {
    await this.recarregar();
    const emp = Est.eu.cliente_id, contagem = {};
    try { chk(await sb.from('usuarios').select('papel').eq('cliente_id', emp)).forEach(u => { contagem[u.papel] = (contagem[u.papel] || 0) + 1; }); } catch { }
    const perfis = this.perfisDoTipo('cliente', emp), proprios = perfis.filter(p => p.cliente_id === emp);
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Acessos da empresa</h1><p class="muted">Crie perfis para as áreas da sua empresa e escolha o que cada uma vê e pode fazer no portal.</p></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="pm-novo">+ Novo perfil</button></div></div>
      ${this._abasEmpresa('perfis')}
      ${proprios.length ? '' : `<div class="card card-pad pm-dica"><b>Exemplo:</b> crie o perfil <b>Compras</b> só com "Ver impressoras" e "Abrir chamados" para quem pede toner, ou <b>Financeiro</b> com "Ver consumo e fatura" e "Ver valores". Depois escolha o perfil no acesso de cada pessoa.</div>`}
      ${this._matriz(perfis, 'cliente', { edita: p => p.cliente_id === emp, contagem })}
      <div class="pm-legenda muted small">Os perfis marcados como <b>padrão</b> são da Assistech e não podem ser alterados aqui. Você só pode liberar o que o seu próprio acesso tem.</div>`;
    this._ligarMatriz();
    $('#pm-novo').onclick = () => this.modalPerfil(null, 'cliente', 0, { empresaFixa: emp });
    $$('[data-pm-ed]').forEach(b => b.onclick = () => this.modalPerfil(Est.perfis[b.dataset.pmEd], 'cliente', contagem[b.dataset.pmEd] || 0, { empresaFixa: emp }));
  },

  modalAcessoEmpresa(u) {
    const novo = !u.user_id, eu = u.user_id === Est.usuario.id, aj = this.ajustes(u, { leitura: eu });
    const m = abrirModal(novo ? 'Criar acesso' : `Acesso · ${u.nome}`, `<div class="ma-duas"><div class="ma-dados"><div class="grid-form">
        <label class="campo full">Nome *<input id="ae-nome" value="${esc(u.nome || '')}"></label>
        <label class="campo full">E-mail de login *<input id="ae-email" type="email" data-fmt="email" placeholder="nome@empresa.com.br" value="${esc(u.email || '')}"></label>
        <label class="campo full">Perfil<select id="ae-papel" ${eu ? 'disabled' : ''}>${opcoes(this.opcoesPerfil(['cliente'], u.papel, Est.eu.cliente_id), u.papel)}</select>
          <span class="sub">Não achou a área? Crie em <a href="#/acessos?aba=perfis" data-fechar>Perfis da empresa</a>.</span></label>
        ${novo ? `<div class="campo full">Como a pessoa vai entrar
            <label class="opcao-radio"><input type="radio" name="ae-modo" value="senha" checked> Eu defino uma senha provisória</label>
            <label class="opcao-radio"><input type="radio" name="ae-modo" value="convite"> Enviar convite por e-mail (a pessoa cria a senha)</label></div>`
          : `<label class="opcao-radio full"><input type="checkbox" id="ae-ativo" ${u.ativo ? 'checked' : ''} ${eu ? 'disabled' : ''}> Acesso liberado</label>`}
        <label class="campo" id="ae-s1c">${novo ? 'Senha provisória *' : 'Nova senha (em branco = manter)'}<input id="ae-s1" type="password" autocomplete="new-password"></label>
        <label class="campo" id="ae-s2c">Repita a senha<input id="ae-s2" type="password" autocomplete="new-password"></label>
      </div><p class="small muted" style="margin:10px 0 0">Mínimo 8 caracteres. Envie a senha para a pessoa por um canal seguro.</p></div>
      <aside class="ma-perms">${aj.html}</aside></div>`, {
      salvar: novo ? 'Criar acesso' : 'Salvar',
      extraRodape: !novo && !eu ? '<button class="btn btn-perigo" id="ae-excluir" style="margin-right:auto">Remover acesso</button>' : '',
      onSalvar: async () => { validarFormatos($('#modal'));
        const modo = novo ? $('input[name="ae-modo"]:checked').value : null, s1 = $('#ae-s1').value;
        if (s1 !== $('#ae-s2').value) throw new Error('As senhas não conferem');
        const corpo = { acao: novo ? 'criar' : 'editar', user_id: u.user_id, nome: $('#ae-nome').value.trim(), email: $('#ae-email').value.trim(),
          papel: eu ? u.papel : $('#ae-papel').value, cliente_id: Est.eu.cliente_id, permissoes: eu ? u.permissoes : aj.ler(), modo,
          senha: modo === 'convite' ? undefined : (s1 || undefined), ativo: novo ? true : $('#ae-ativo').checked, site: location.origin + location.pathname };
        const { data, error } = await chamarUsuarios(corpo); await erroFn(error, data);
        toast(novo ? (modo === 'convite' ? 'Convite enviado por e-mail' : 'Acesso criado') : 'Acesso salvo'); App.navegar(true);
      },
    });
    m.classList.add('modal-acesso');
    const ajustar = () => { const conv = novo && $('input[name="ae-modo"]:checked')?.value === 'convite';
      $('#ae-s1c').classList.toggle('hidden', conv); $('#ae-s2c').classList.toggle('hidden', conv); };
    $$('input[name="ae-modo"]').forEach(r => r.onchange = ajustar); ajustar();
    aj.ligar($('#ae-papel').value || u.papel); $('#ae-papel').onchange = () => aj.ligar($('#ae-papel').value);
    $$('a[data-fechar]', m).forEach(a => a.onclick = () => fecharModal());
    if ($('#ae-excluir')) $('#ae-excluir').onclick = async () => {
      if (!await confirmar(`Remover o acesso de ${u.nome}? O login é apagado.`)) return;
      try { const { data, error } = await chamarUsuarios({ acao: 'excluir', user_id: u.user_id }); await erroFn(error, data); fecharModal(); toast('Acesso removido'); App.navegar(true); } catch (e) { erro(e); }
    };
  },
};
