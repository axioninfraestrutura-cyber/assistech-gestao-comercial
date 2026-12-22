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
    ['Acessos', [['portal.acessos', 'Gerenciar os acessos da empresa', 'Criar, editar e bloquear os logins dos colaboradores']]],
  ],
};
const TIPO_PERFIL = { equipe: 'Equipe interna', tecnico: 'Técnico de campo', cliente: 'Cliente' };

const Permissoes = {
  lista: tipo => (PERMISSOES[tipo] || []).flatMap(([, itens]) => itens.map(i => i[0])),
  perfisDoTipo: tipo => Object.values(Est.perfis).filter(p => p.tipo === tipo).sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome)),
  async recarregar() { Est.perfis = Object.fromEntries(chk(await sb.from('perfis').select('*').order('ordem')).map(p => [p.chave, p])); },

  abasAcessos(ativa) {
    const abas = [['pessoas', 'Pessoas', podeAlgum('acessos.ver', 'acessos.editar')], ['perfis', 'Perfis e permissões', podeAlgum('perfis.editar', 'acessos.ver')]].filter(a => a[2]);
    return `<div class="ap-abas">${abas.map(([k, t]) => `<a href="#/acessos${k === 'pessoas' ? '' : '?aba=' + k}" class="${ativa === k ? 'ativo' : ''}">${t}</a>`).join('')}</div>`;
  },

  // ---------- matriz de perfis × permissões ----------
  async perfis() {
    await this.recarregar();
    const contagem = {}; try { chk(await sb.from('usuarios').select('papel')).forEach(u => { contagem[u.papel] = (contagem[u.papel] || 0) + 1; }); } catch { }
    const edita = pode('perfis.editar');
    const tipo = sessionStorage.getItem('ap_pf_tipo') === 'cliente' ? 'cliente' : 'equipe';
    const perfis = this.perfisDoTipo(tipo), tecs = this.perfisDoTipo('tecnico');
    const marcado = (p, k) => p.chave === 'admin' || p.permissoes?.[k] === true;
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Acessos</h1><p class="muted">Cada pessoa tem um perfil. O perfil define as telas que ela vê e o que pode alterar; ajustes de uma pessoa só ficam no acesso dela.</p></div>
        <div class="ap-acoes">${edita ? '<button class="btn btn-primario" id="pm-novo">+ Novo perfil</button>' : ''}</div></div>
      ${this.abasAcessos('perfis')}
      <div class="ap-seg pm-tipo">${['equipe', 'cliente'].map(t => `<button type="button" data-tipo="${t}" class="${t === tipo ? 'ativo' : ''}"><b>${t === 'equipe' ? 'Equipe Assistech' : 'Clientes (portal)'}</b><small>${t === 'equipe' ? 'escritório: administração, suporte, financeiro, compras…' : 'gestor e usuários das empresas atendidas'}</small></button>`).join('')}</div>
      <div class="card pm-card"><div class="tabela-wrap pm-wrap"><table class="pm-matriz">
        <thead><tr><th class="pm-perm">Permissão</th>${perfis.map(p => `<th class="pm-col">
          <div class="pm-cab"><b>${esc(p.nome)}</b><small>${contagem[p.chave] || 0} acesso(s)</small>
          ${edita && p.chave !== 'admin' ? `<button class="btn-icone" data-pm-ed="${p.chave}" title="Nome, descrição e opções do perfil">✎</button>` : ''}</div></th>`).join('')}</tr></thead>
        <tbody>${(PERMISSOES[tipo] || []).map(([grupo, itens]) => `<tr class="pm-grupo"><td colspan="${perfis.length + 1}">${esc(grupo)}</td></tr>
          ${itens.map(([k, t, d]) => `<tr><td class="pm-perm"><b>${esc(t)}</b>${d ? `<small>${esc(d)}</small>` : ''}</td>
            ${perfis.map(p => `<td class="pm-col"><label class="pm-chk"><input type="checkbox" data-pf="${p.chave}" data-k="${k}" ${marcado(p, k) ? 'checked' : ''} ${!edita || p.chave === 'admin' ? 'disabled' : ''}><span></span></label></td>`).join('')}</tr>`).join('')}`).join('')}
        </tbody></table></div>
        <div class="pm-barra hidden" id="pm-barra"><span id="pm-mudou"></span><button class="btn" id="pm-desfazer">Desfazer</button><button class="btn btn-primario" id="pm-salvar">Salvar alterações</button></div>
      </div>
      ${tipo === 'equipe' ? `<div class="card card-pad pm-tec"><h3>Técnicos de campo</h3>
        <p class="muted small">${tecs.map(p => `<b>${esc(p.nome)}</b>`).join(' e ')}: usam o aplicativo e veem só os chamados direcionados a eles. Atendem, anotam, anexam fotos e vídeos e finalizam com o relatório de atendimento; não veem valores, faturamento nem outros clientes.</p></div>` : `<div class="card card-pad pm-tec"><h3>Gestor do cliente</h3>
        <p class="muted small">Quem tem <b>Gerenciar os acessos da empresa</b> cria e bloqueia os logins dos colaboradores da própria empresa (menu Acessos do portal) e só pode dar os perfis e permissões de cliente que ele mesmo tem.</p></div>`}
      <div class="pm-legenda muted small">O perfil <b>Administrador</b> tem acesso total e não pode ser alterado. ${edita ? '' : 'Seu perfil pode ver, mas não alterar as permissões.'}</div>`;
    $$('.pm-tipo [data-tipo]').forEach(b => b.onclick = () => { sessionStorage.setItem('ap_pf_tipo', b.dataset.tipo); App.navegar(true); });
    if (!edita) return;
    const mudancas = () => $$('.pm-matriz input[data-pf]:not(:disabled)').filter(i => i.checked !== marcado(Est.perfis[i.dataset.pf], i.dataset.k));
    const atualizar = () => { const n = mudancas().length; $('#pm-barra').classList.toggle('hidden', !n); $('#pm-mudou').textContent = `${n} alteração(ões) não salva(s)`;
      $$('.pm-matriz input[data-pf]').forEach(i => i.closest('td').classList.toggle('pm-alterado', i.checked !== marcado(Est.perfis[i.dataset.pf], i.dataset.k))); };
    $$('.pm-matriz input[data-pf]').forEach(i => i.onchange = atualizar);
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
    $('#pm-novo').onclick = () => this.modalPerfil(null, tipo);
    $$('[data-pm-ed]').forEach(b => b.onclick = () => this.modalPerfil(Est.perfis[b.dataset.pmEd], tipo, contagem[b.dataset.pmEd] || 0));
  },

  modalPerfil(p, tipo, usados = 0) {
    const novo = !p;
    abrirModal(novo ? 'Novo perfil de acesso' : `Perfil · ${p.nome}`, `<div class="grid-form">
        <label class="campo full">Nome do perfil *<input id="pm-nome" maxlength="40" placeholder="Ex.: Comercial, Estoque, Gerente" value="${esc(p?.nome || '')}"></label>
        <label class="campo full">Descrição<input id="pm-desc" maxlength="160" placeholder="O que esta pessoa faz no sistema" value="${esc(p?.descricao || '')}"></label>
        ${novo ? `<label class="campo">Tipo<select id="pm-tipo">${opcoes([{ v: 'equipe', t: 'Equipe Assistech (escritório)' }, { v: 'cliente', t: 'Cliente (portal)' }], tipo)}</select></label>
          <label class="campo">Começar com as permissões de<select id="pm-base"></select></label>` : `<p class="full small muted">Tipo: <b>${TIPO_PERFIL[p.tipo]}</b>${p.sistema ? ' · perfil padrão do sistema' : ''} · ${usados} acesso(s) com este perfil.</p>`}
      </div>`, {
      salvar: novo ? 'Criar perfil' : 'Salvar',
      extraRodape: !novo && !p.sistema ? '<button class="btn btn-perigo" id="pm-excluir" style="margin-right:auto">Excluir perfil</button>' : '',
      onSalvar: async () => {
        const nome = $('#pm-nome').value.trim(), descricao = $('#pm-desc').value.trim() || null;
        if (nome.length < 2) throw new Error('Informe o nome do perfil');
        if (!novo) { chk(await sb.from('perfis').update({ nome, descricao }).eq('chave', p.chave)); toast('Perfil salvo'); App.navegar(true); return; }
        const t = $('#pm-tipo').value, b = Est.perfis[$('#pm-base').value];
        let chave = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'perfil';
        if (!/^[a-z]/.test(chave)) chave = 'p_' + chave;
        if (t === 'cliente' && !chave.startsWith('cliente_')) chave = ('cliente_' + chave).slice(0, 30);
        let k = chave, n = 2; while (Est.perfis[k]) k = `${chave}_${n++}`;
        chk(await sb.from('perfis').insert({ chave: k, nome, descricao, tipo: t, permissoes: { ...(b?.permissoes || {}) }, ordem: 50 }));
        sessionStorage.setItem('ap_pf_tipo', t); toast('Perfil criado. Marque as permissões na tabela.'); App.navegar(true);
      },
    });
    if (novo) {
      const encher = () => { const t = $('#pm-tipo').value; $('#pm-base').innerHTML = opcoes([{ v: '', t: 'Nenhuma (tudo desmarcado)' }, ...this.perfisDoTipo(t).filter(x => x.chave !== 'admin').map(x => ({ v: x.chave, t: x.nome }))], ''); };
      $('#pm-tipo').onchange = encher; encher();
    }
    if ($('#pm-excluir')) $('#pm-excluir').onclick = async () => {
      if (usados) return erro(new Error(`Há ${usados} acesso(s) com este perfil. Troque o perfil dessas pessoas antes de excluir.`));
      if (!await confirmar(`Excluir o perfil "${p.nome}"?`, { titulo: 'Excluir perfil', botao: 'Excluir' })) return;
      try { chk(await sb.from('perfis').delete().eq('chave', p.chave)); fecharModal(); toast('Perfil excluído'); App.navegar(true); } catch (e) { erro(e); }
    };
  },

  // ---------- ajustes individuais no acesso de uma pessoa ----------
  // Cada permissão: "como o perfil" (padrão), "liberar" ou "bloquear". Devolve { html, ligar(el), ler() }.
  ajustes(u) {
    const id = 'aj-' + Math.random().toString(36).slice(2, 7);
    const render = papel => {
      const pf = perfilDe(papel);
      if (papel === 'admin' || pf.tipo === 'tecnico') return '';
      const aj = u.permissoes || {};
      return (PERMISSOES[pf.tipo] || []).map(([grupo, itens]) => `<div class="aj-grupo">${esc(grupo)}</div>${itens.map(([k, t]) => {
        const padrao = pf.permissoes?.[k] === true, v = aj[k] === true ? 'sim' : aj[k] === false ? 'nao' : '';
        const travado = !ehAdmin() && !pode(k);
        return `<div class="aj-linha ${v ? 'aj-mudou' : ''}"><span>${esc(t)}</span>
          <select data-aj="${k}" ${travado ? 'disabled title="Você não tem esta permissão para conceder"' : ''}>
            <option value="">Como o perfil (${padrao ? 'sim' : 'não'})</option><option value="sim" ${v === 'sim' ? 'selected' : ''}>Liberar</option><option value="nao" ${v === 'nao' ? 'selected' : ''}>Bloquear</option></select></div>`; }).join('')}`).join('');
    };
    return {
      html: `<details class="aj-bloco" id="${id}"><summary>Permissões só desta pessoa <span class="muted small" data-aj-resumo></span></summary>
        <p class="small muted" style="margin:6px 0 8px">Use para exceções. O normal é ajustar o perfil (Acessos → Perfis e permissões), que vale para todos com ele.</p><div data-aj-lista></div></details>`,
      ligar: (papel) => {
        const bl = $('#' + id); if (!bl) return;
        const html = render(papel); bl.classList.toggle('hidden', !html); $('[data-aj-lista]', bl).innerHTML = html;
        const resumo = () => { const n = $$('[data-aj]', bl).filter(s => s.value).length; $('[data-aj-resumo]', bl).textContent = n ? `· ${n} ajuste(s)` : '· nenhum ajuste';
          $$('[data-aj]', bl).forEach(s => s.closest('.aj-linha').classList.toggle('aj-mudou', !!s.value)); };
        $$('[data-aj]', bl).forEach(s => s.onchange = resumo); resumo();
      },
      ler: () => {
        const bl = $('#' + id); if (!bl || bl.classList.contains('hidden')) return null;
        const r = {}; $$('[data-aj]', bl).forEach(s => { if (s.value) r[s.dataset.aj] = s.value === 'sim'; });
        return Object.keys(r).length ? r : null;
      },
    };
  },

  // Perfis que quem está logado pode dar (o servidor confere de novo)
  opcoesPerfil(tipos, atual) {
    return Object.values(Est.perfis).filter(p => tipos.includes(p.tipo) && (p.chave !== 'admin' || ehAdmin() || atual === 'admin'))
      .sort((a, b) => a.ordem - b.ordem).map(p => ({ v: p.chave, t: `${p.nome}${p.descricao ? ' — ' + p.descricao : ''}` }));
  },

  // ---------- portal: gestor do cliente gerencia os acessos da empresa ----------
  async acessosEmpresa() {
    const us = chk(await sb.from('usuarios').select('*').eq('cliente_id', Est.eu.cliente_id).order('nome'));
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Acessos da empresa</h1><p class="muted">Quem da sua empresa entra no AssisPrint. Cada pessoa vê só o que o perfil dela permite.</p></div>
        <div class="ap-acoes"><button class="btn btn-primario" id="ae-novo">+ Criar acesso</button></div></div>
      <div class="card"><div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th></tr></thead><tbody>
        ${us.map(u => `<tr class="clicavel" data-ed="${u.user_id}"><td><strong>${esc(u.nome)}</strong>${u.user_id === Est.usuario.id ? ' <span class="muted small">(você)</span>' : ''}</td><td>${esc(u.email)}</td>
          <td>${esc(nomePapel(u.papel))}${u.permissoes && Object.keys(u.permissoes).length ? '<div class="sub">com ajustes</div>' : ''}</td>
          <td>${u.ativo ? '<span class="selo ok">Liberado</span>' : '<span class="selo vencido">Bloqueado</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="vazio">Nenhum acesso.</td></tr>'}
      </tbody></table></div></div>
      <div class="card card-pad pm-tec"><h3>Perfis</h3>${this.perfisDoTipo('cliente').map(p => `<p class="small"><b>${esc(p.nome)}</b> <span class="muted">— ${esc(p.descricao || '')}</span></p>`).join('')}</div>`;
    $('#ae-novo').onclick = () => this.modalAcessoEmpresa({ papel: 'cliente', permissoes: null });
    $$('tr[data-ed]').forEach(tr => tr.onclick = () => this.modalAcessoEmpresa(us.find(u => u.user_id === tr.dataset.ed)));
  },

  modalAcessoEmpresa(u) {
    const novo = !u.user_id, eu = u.user_id === Est.usuario.id, aj = this.ajustes(u);
    abrirModal(novo ? 'Criar acesso' : `Acesso · ${u.nome}`, `<div class="grid-form">
        <label class="campo">Nome *<input id="ae-nome" value="${esc(u.nome || '')}"></label>
        <label class="campo">E-mail de login *<input id="ae-email" type="email" data-fmt="email" placeholder="nome@empresa.com.br" value="${esc(u.email || '')}"></label>
        <label class="campo full">Perfil<select id="ae-papel" ${eu ? 'disabled' : ''}>${opcoes(this.opcoesPerfil(['cliente'], u.papel), u.papel)}</select></label>
        ${novo ? `<div class="campo full">Como a pessoa vai entrar
            <label class="opcao-radio"><input type="radio" name="ae-modo" value="senha" checked> Eu defino uma senha provisória</label>
            <label class="opcao-radio"><input type="radio" name="ae-modo" value="convite"> Enviar convite por e-mail (a pessoa cria a senha)</label></div>`
          : `<label class="opcao-radio full"><input type="checkbox" id="ae-ativo" ${u.ativo ? 'checked' : ''} ${eu ? 'disabled' : ''}> Acesso liberado</label>`}
        <label class="campo" id="ae-s1c">${novo ? 'Senha provisória *' : 'Nova senha (em branco = manter)'}<input id="ae-s1" type="password" autocomplete="new-password"></label>
        <label class="campo" id="ae-s2c">Repita a senha<input id="ae-s2" type="password" autocomplete="new-password"></label>
        <div class="full">${eu ? '' : aj.html}</div>
      </div><p class="small muted" style="margin:10px 0 0">Mínimo 8 caracteres. Envie a senha para a pessoa por um canal seguro.</p>`, {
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
    const ajustar = () => { const conv = novo && $('input[name="ae-modo"]:checked')?.value === 'convite';
      $('#ae-s1c').classList.toggle('hidden', conv); $('#ae-s2c').classList.toggle('hidden', conv); };
    $$('input[name="ae-modo"]').forEach(r => r.onchange = ajustar); ajustar();
    if (!eu) { aj.ligar($('#ae-papel').value); $('#ae-papel').onchange = () => aj.ligar($('#ae-papel').value); }
    if ($('#ae-excluir')) $('#ae-excluir').onclick = async () => {
      if (!await confirmar(`Remover o acesso de ${u.nome}? O login é apagado.`)) return;
      try { const { data, error } = await chamarUsuarios({ acao: 'excluir', user_id: u.user_id }); await erroFn(error, data); fecharModal(); toast('Acesso removido'); App.navegar(true); } catch (e) { erro(e); }
    };
  },
};
