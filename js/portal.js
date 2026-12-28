// Portal do Sistema Assistech: escolha do sistema, administração de acessos e tema
const MODULOS = [
  { id: 'comercial', nome: 'Comercial', ico: '◆', desc: 'Leads, funil de vendas, agenda, follow-ups e qualificação de clientes.', rota: '#/dashboard', pronto: true },
  { id: 'quadros', nome: 'Quadros', ico: '▦', desc: 'Quadros de tarefas e projetos com listas, cartões, checklists, prazos e anexos (estilo Trello).', rota: '#/quadros', pronto: true },
  { id: 'assisprint', nome: 'Assistech Print', ico: '⎙', desc: 'Outsourcing de impressão: impressoras dos clientes, páginas impressas, toner, faturamento e chamados (abre o AssisPrint).', rota: 'assisprint/', externo: true, pronto: true },
  { id: 'fechamentos', nome: 'Relatórios e Fechamentos', ico: '▤', desc: 'Relatórios de chamados por cidade, filial, estado e tipo, desempenho dos técnicos e o fechamento de fornecedores (todo dia 21).', rota: '#/fechamentos', pronto: true },
  { id: 'logistica', nome: 'Logística', ico: '⛟', desc: 'Entregas e toner: níveis de toner das impressoras, estoque, pedidos, rotas no mapa, motoristas e técnicos ao vivo e comprovante de entrega.', rota: '#/logistica', pronto: true },
  { id: 'compras', nome: 'Compras', ico: '⛁', desc: 'Pedidos de compra, cotações e fornecedores.' },
  { id: 'financeiro', nome: 'Financeiro', ico: '$', desc: 'Contas a pagar e receber, faturamento e fluxo de caixa.' },
  { id: 'helpdesk', nome: 'Helpdesk', ico: '☎', desc: 'Chamados de suporte, atendimento aos clientes e acompanhamento de SLA.' },
];

const Tema = {
  aplicar(t) {
    document.documentElement.dataset.tema = t;
    localStorage.setItem('tema', t);
    $$('.btn-tema').forEach(b => { b.textContent = t === 'escuro' ? '☀' : '☾'; b.title = t === 'escuro' ? 'Usar modo claro' : 'Usar modo escuro'; });
  },
  ligar() {
    this.aplicar(document.documentElement.dataset.tema === 'escuro' ? 'escuro' : 'claro');
    $$('.btn-tema').forEach(b => b.onclick = () => this.aplicar(document.documentElement.dataset.tema === 'escuro' ? 'claro' : 'escuro'));
  },
};

const Portal = {
  ehAdmin: () => Estado.perfil?.papel === 'admin',
  temModulo(id) { return this.ehAdmin() || (Estado.perfil?.modulos || []).includes(id); },

  mostrar() {
    $('#app').classList.add('hidden'); Lead.fechar?.();
    $('#portal').classList.remove('hidden');
    const p = Estado.perfil;
    $('#portal-nome').textContent = p.nome;
    $('#portal-papel').textContent = this.ehAdmin() ? 'Administrador' : 'Usuário';
    $('#portal-avatar').innerHTML = avatarConteudo(p);
  },

  inicio() {
    this.mostrar();
    const meus = MODULOS.filter(m => this.temModulo(m.id));
    const nome = (Estado.perfil.nome || '').split(' ')[0];
    $('#portal-vista').innerHTML = `
      <div class="portal-boasvindas">
        <h1>Olá, ${esc(nome)}</h1>
        <p class="muted">${meus.length ? 'Escolha o sistema que deseja acessar.' : 'Nenhum sistema foi liberado para você ainda. Peça a um administrador para liberar o seu acesso.'}</p>
      </div>
      <div class="portal-grade">
        ${meus.map(m => `
          <a class="portal-card ${m.pronto ? '' : 'em-breve'}" href="${m.pronto ? m.rota : '#/modulo?m=' + m.id}"${m.externo ? ' target="_blank" rel="noopener"' : ''}>
            <span class="portal-ico">${m.ico}</span>
            <strong>${esc(m.nome)}</strong>
            <span class="muted">${esc(m.desc)}</span>
            <span class="portal-status">${m.pronto ? 'Acessar →' : 'Em breve'}</span>
          </a>`).join('')}
        ${this.ehAdmin() ? `
          <a class="portal-card admin" href="#/admin">
            <span class="portal-ico">⚿</span>
            <strong>Administração</strong>
            <span class="muted">Cadastre pessoas e libere quais sistemas cada uma pode acessar.</span>
            <span class="portal-status">Gerenciar acessos →</span>
          </a>
          <a class="portal-card seg" href="#/seguranca">
            <span class="portal-ico">⛨</span>
            <strong>Central de Segurança</strong>
            <span class="muted">Proteção dos bancos, acessos e MFA, agentes, backups e eventos de segurança. Verificações reais, feitas na hora.</span>
            <span class="portal-status">Ver segurança →</span>
          </a>` : ''}
      </div>`;
  },

  modulo(qs) {
    const m = MODULOS.find(x => x.id === qs.get('m'));
    if (!m || !this.temModulo(m.id)) { location.hash = '#/inicio'; return; }
    this.mostrar();
    $('#portal-vista').innerHTML = `
      <a href="#/inicio" class="voltar">← Todos os sistemas</a>
      <div class="card centro" style="margin:30px auto">
        <div class="portal-ico grande">${m.ico}</div>
        <h2>${esc(m.nome)}</h2>
        <p class="muted">${esc(m.desc)}</p>
        <p>Este sistema está em construção. Assim que estiver pronto, aparecerá aqui para quem tiver acesso liberado.</p>
      </div>`;
  },

  async admin() {
    if (!this.ehAdmin()) { location.hash = '#/inicio'; return; }
    this.mostrar();
    await Dados.carregarEquipe();
    const pend = Estado.equipe.filter(p => !p.aprovado);
    const eu = Estado.usuario.id;
    $('#portal-vista').innerHTML = `
      <a href="#/inicio" class="voltar">← Todos os sistemas</a>
      <div class="portal-titulo">
        <div><h1>Usuários e acessos</h1><p class="muted">${Estado.equipe.length} pessoa(s). Marque os sistemas que cada uma pode acessar. Administradores acessam todos.</p></div>
        <button class="btn btn-primario" id="eq-novo">+ Cadastrar pessoa</button>
      </div>
      ${pend.length ? `<div class="msg erro" style="margin:0 0 14px">${pend.length} pessoa(s) aguardando aprovação de acesso.</div>` : ''}
      <div class="card">
        <div class="tabela-wrap"><table class="tabela-acessos"><thead><tr><th>Nome</th><th>E-mail</th><th>Papel</th>
          ${MODULOS.map(m => `<th class="col-mod">${esc(m.nome)}</th>`).join('')}<th>Acesso</th><th></th></tr></thead>
        <tbody>${Estado.equipe.map(p => {
          const adm = p.papel === 'admin';
          return `<tr>
          <td style="white-space:nowrap"><button class="btn btn-sm btn-editar-pessoa" data-editar="${p.id}" title="Editar nome, e-mail, senha e acesso">✎ Editar</button> <strong>${esc(p.nome)}</strong></td>
          <td class="small">${esc(p.email)}${p.telefone ? `<br><span class="muted">${esc(p.telefone)}</span>` : ""}</td>
          <td><select data-papel="${p.id}" ${p.id === eu ? 'disabled' : ''} style="width:auto">${opcoes([{ v: 'vendedor', t: 'Usuário' }, { v: 'admin', t: 'Administrador' }], p.papel)}</select></td>
          ${MODULOS.map(m => `<td class="col-mod"><input type="checkbox" data-mod="${m.id}" data-pessoa="${p.id}" ${adm || (p.modulos || []).includes(m.id) ? 'checked' : ''} ${adm ? 'disabled title="Administrador acessa todos os sistemas"' : ''}></td>`).join('')}
          <td>${p.aprovado ? '<span class="selo ok">Liberado</span>' : '<span class="selo vencido">Pendente</span>'}</td>
          <td style="white-space:nowrap">${p.id === eu ? '<span class="muted small">Você</span>' :
            (p.aprovado ? `<button class="btn btn-sm" data-bloq="${p.id}">Bloquear</button>` : `<button class="btn btn-primario btn-sm" data-aprov="${p.id}">Aprovar</button>`) +
            ` <button class="btn btn-sm btn-perigo" data-rem="${p.id}">Remover</button>`}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="muted small" style="padding:0 14px 14px">Quem se cadastra pela tela de login aparece como pendente: aprove e marque os sistemas. Bloquear tira o acesso a tudo.</p>
      </div>`;
    const acao = async (fn, msg) => { try { await fn(); toast(msg); this.admin(); } catch (e) { erro(e); } };
    const modsDe = id => $$(`[data-pessoa="${id}"]:checked`).map(c => c.dataset.mod);
    $$('[data-aprov]').forEach(b => b.onclick = () => {
      const mods = modsDe(b.dataset.aprov);
      acao(() => Dados.salvarPerfil(b.dataset.aprov, { aprovado: true, modulos: mods.length ? mods : ['comercial'] }), mods.length ? 'Acesso liberado' : 'Acesso liberado ao Comercial');
    });
    $$('[data-bloq]').forEach(b => b.onclick = () => acao(() => Dados.salvarPerfil(b.dataset.bloq, { aprovado: false }), 'Acesso bloqueado'));
    $$('[data-rem]').forEach(b => b.onclick = async () => { if (await confirmar('Remover esta pessoa? O login dela é apagado e o e-mail fica livre para um novo cadastro. Os leads dela ficarão sem responsável.')) acao(() => Dados.excluirPerfil(b.dataset.rem), 'Usuário removido'); });
    $$('[data-papel]').forEach(s => s.onchange = () => acao(() => Dados.salvarPerfil(s.dataset.papel, { papel: s.value }), 'Papel atualizado'));
    $$('[data-editar]').forEach(b => b.onclick = () => this.modalEditarPessoa(Estado.equipe.find(p => p.id === b.dataset.editar)));
    $$('[data-mod]').forEach(c => c.onchange = () => {
      const m = MODULOS.find(x => x.id === c.dataset.mod).nome;
      acao(() => Dados.salvarPerfil(c.dataset.pessoa, { modulos: modsDe(c.dataset.pessoa) }), (c.checked ? 'Liberado: ' : 'Removido: ') + m);
    });
    $('#eq-novo').onclick = () => this.modalNovoMembro();
  },

  // Administrador edita qualquer pessoa: nome, e-mail, nova senha, papel, sistemas e acesso
  modalEditarPessoa(p) {
    if (!p) return;
    const eu = p.id === Estado.usuario.id;
    const adm = p.papel === 'admin';
    abrirModal('Editar pessoa', `
      <div class="grid-form">
        <label class="campo full">Nome *<input id="ep-nome" value="${esc(p.nome)}"></label>
        <label class="campo">E-mail de login *<input id="ep-email" type="email" value="${esc(p.email)}"></label>
        <label class="campo">Papel<select id="ep-papel" ${eu ? 'disabled title="Você não pode mudar o seu próprio papel"' : ''}>${opcoes([{ v: 'vendedor', t: 'Usuário' }, { v: 'admin', t: 'Administrador (acessa tudo)' }], p.papel)}</select></label>
        <div class="campo full ${adm ? 'hidden' : ''}" id="ep-mods">Sistemas liberados
          <div class="mods-escolha">${MODULOS.map(m => `<label class="opcao-radio"><input type="checkbox" value="${m.id}" ${(p.modulos || []).includes(m.id) ? 'checked' : ''} ${eu ? 'disabled' : ''}> ${m.ico} ${esc(m.nome)}</label>`).join('')}</div>
        </div>
        <div class="campo full">Acesso
          <label class="opcao-radio"><input type="radio" name="ep-acesso" value="1" ${p.aprovado ? 'checked' : ''} ${eu ? 'disabled' : ''}> Liberado</label>
          <label class="opcao-radio"><input type="radio" name="ep-acesso" value="0" ${p.aprovado ? '' : 'checked'} ${eu ? 'disabled' : ''}> Bloqueado (não consegue entrar em nenhum sistema)</label>
        </div>
        <div class="campo full ep-senha-caixa">Nova senha
          <div class="grid-form">
            <input id="ep-senha" type="password" autocomplete="new-password" placeholder="Deixe em branco para manter a atual">
            <input id="ep-senha2" type="password" autocomplete="new-password" placeholder="Repita a nova senha">
          </div>
          <span class="small muted" style="font-weight:500">Mínimo 8 caracteres. Passe a senha para a pessoa e peça para trocar no ⚙ depois de entrar.</span>
        </div>
      </div>
      ${eu ? '<p class="small muted" style="margin:12px 0 0">Este é o seu usuário: papel, sistemas e acesso não podem ser alterados por você mesmo.</p>' : ''}`, {
      salvar: 'Salvar alterações',
      onSalvar: async () => {
        const s1 = $('#ep-senha').value, s2 = $('#ep-senha2').value;
        const corpo = { acao: 'editar', id: p.id, nome: $('#ep-nome').value.trim(), email: $('#ep-email').value.trim(), papel: $('#ep-papel').value,
          modulos: $$('#ep-mods input:checked').map(c => c.value), aprovado: $('input[name="ep-acesso"]:checked').value === '1', senha: s1 || undefined };
        if (!corpo.nome) throw new Error('Informe o nome');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(corpo.email)) throw new Error('E-mail inválido');
        if (s1 && s1.length < 8) throw new Error('A nova senha precisa ter pelo menos 8 caracteres');
        if (s1 !== s2) throw new Error('As senhas não conferem');
        if (!eu && corpo.papel !== 'admin' && corpo.aprovado && !corpo.modulos.length) throw new Error('Marque pelo menos um sistema');
        const { data, error } = await sb.functions.invoke('equipe', { body: corpo });
        if (error) { let msg = error.message; try { msg = (await error.context.json()).erro || msg; } catch { /* usa a mensagem padrão */ } throw new Error(msg); }
        if (data?.erro) throw new Error(data.erro);
        const feito = ['Dados salvos'];
        if (data?.senha) feito.push('senha alterada');
        if (data?.email) feito.push('e-mail de login trocado');
        toast(feito.join(' · '));
        if (eu) { await Dados.carregarPerfil(); App.mostrarUsuario(); }
        this.admin();
      }
    });
    $('#ep-papel').onchange = () => $('#ep-mods').classList.toggle('hidden', $('#ep-papel').value === 'admin');
  },

  modalNovoMembro() {
    abrirModal('Cadastrar pessoa', `
      <div class="grid-form">
        <label class="campo full">Nome *<input id="nm-nome" placeholder="Nome e sobrenome"></label>
        <label class="campo">E-mail *<input id="nm-email" type="email" placeholder="pessoa@empresa.com"></label>
        <label class="campo">Papel<select id="nm-papel"><option value="vendedor">Usuário</option><option value="admin">Administrador (acessa tudo)</option></select></label>
        <div class="campo full" id="nm-mods">Sistemas liberados
          <div class="mods-escolha">${MODULOS.map(m => `<label class="opcao-radio"><input type="checkbox" value="${m.id}" ${m.id === 'comercial' ? 'checked' : ''}> ${m.ico} ${esc(m.nome)}</label>`).join('')}</div>
        </div>
        <div class="campo full">Como a pessoa vai entrar
          <label class="opcao-radio"><input type="radio" name="nm-modo" value="senha" checked> Eu defino uma senha provisória e passo para ela</label>
          <label class="opcao-radio"><input type="radio" name="nm-modo" value="convite"> Enviar convite por e-mail (ela cria a própria senha)</label>
        </div>
        <label class="campo full" id="nm-senha-campo">Senha provisória (mínimo 8 caracteres)<input id="nm-senha" type="password" autocomplete="new-password"></label>
      </div>
      <p class="small muted" style="margin:12px 0 0">O acesso já fica liberado. Com senha provisória, peça para a pessoa trocar a senha no ⚙ depois do primeiro login.</p>`, {
      salvar: 'Cadastrar',
      onSalvar: async () => {
        const modo = $('input[name="nm-modo"]:checked').value;
        const corpo = { nome: $('#nm-nome').value.trim(), email: $('#nm-email').value.trim(), papel: $('#nm-papel').value, modo,
          modulos: $$('#nm-mods input:checked').map(c => c.value),
          senha: modo === 'senha' ? $('#nm-senha').value : undefined, site: location.origin + location.pathname };
        if (!corpo.nome) throw new Error('Informe o nome');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(corpo.email)) throw new Error('E-mail inválido');
        if (corpo.papel !== 'admin' && !corpo.modulos.length) throw new Error('Marque pelo menos um sistema');
        if (modo === 'senha' && corpo.senha.length < 8) throw new Error('A senha provisória precisa ter pelo menos 8 caracteres');
        const { data, error } = await sb.functions.invoke('equipe', { body: corpo });
        if (error) { let msg = error.message; try { msg = (await error.context.json()).erro || msg; } catch { /* usa a mensagem padrão */ } throw new Error(msg); }
        if (data?.erro) throw new Error(data.erro);
        toast(modo === 'convite' ? (data?.reaproveitado ? 'Este e-mail já tinha login: enviamos um link para criar a senha em ' : 'Convite enviado para ') + corpo.email
          : corpo.nome + (data?.reaproveitado ? ' recadastrado(a) com a nova senha provisória' : ' cadastrado(a) com acesso liberado'));
        this.admin();
      }
    });
    $$('input[name="nm-modo"]').forEach(r => r.onchange = () => $('#nm-senha-campo').classList.toggle('hidden', $('input[name="nm-modo"]:checked').value !== 'senha'));
    $('#nm-papel').onchange = () => $('#nm-mods').classList.toggle('hidden', $('#nm-papel').value === 'admin');
  },
};
