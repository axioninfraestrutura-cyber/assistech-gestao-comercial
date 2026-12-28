// AssisPrint (site): menu da conta (⋮) com Meus dados, Meus documentos, Configurações e Sair,
// e o sino de notificações (avisos de chamados, toner, impressoras e documentos).

const TIPOS_DOC = ['Contrato', 'Aditivo', 'Proposta', 'Nota fiscal', 'Boleto', 'Relatório', 'Outro'];
const PREF_PADRAO = { av_chamados: true, av_toner: true, av_erros: true, av_documentos: true, av_navegador: false, tema: 'auto', inicio: '', visao: 'cartoes' };
const prefs = () => ({ ...PREF_PADRAO, ...(Est.eu?.prefs || {}) });
const siglaNome = n => String(n || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?';
const fmtDia = d => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR') : '';
const fmtTam = b => !b ? '' : b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
const SVG = {
  sino: '<svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
  chamado: '<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  toner: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/></svg>',
  impressora: '<svg viewBox="0 0 24 24"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v7H6z"/></svg>',
  documento: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/></svg>',
};

// ============================== Menu da conta ==============================
const Conta = {
  ligar() {
    const bt = $('#ap-conta'), menu = $('#cm-menu');
    if (!bt) return;
    const abrir = sim => { menu.classList.toggle('hidden', !sim); bt.setAttribute('aria-expanded', sim); if (sim) Sino.abrir(false); };
    bt.onclick = ev => { ev.stopPropagation(); abrir(menu.classList.contains('hidden')); };
    menu.onclick = ev => { if (ev.target.closest('a, button')) abrir(false); };
    document.addEventListener('click', ev => { if (!ev.target.closest('.cm-wrap')) abrir(false); });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') abrir(false); });
  },
  // chamado ao entrar: mostra foto, nome, empresa, aplica tema/página inicial e liga o sino
  async iniciar() {
    if (window.AP_APP || !$('#ap-conta')) return;
    this.desenharTopo();
    $('#cm-docs span').textContent = ehEquipe() ? 'Documentos dos clientes' : 'Meus documentos';
    $('#cm-docs').classList.toggle('hidden', !(ehCliente() ? pode('portal.documentos') : pode('documentos.ver')));
    if (!ehEquipe() && Est.eu.cliente_id) {
      sb.from('clientes').select('nome').eq('id', Est.eu.cliente_id).maybeSingle().then(r => { Est.empresa = r.data?.nome || ''; $('#cm-empresa').textContent = Est.empresa; });
    }
    const p = prefs();
    if (p.tema && p.tema !== 'auto') Tema.aplicar(p.tema);
    Sino.iniciar();
    // termo de uso do portal: só para os clientes; aceite no primeiro acesso e a cada nova versão
    $('#cm-termo').classList.toggle('hidden', !ehCliente());
    $('#cm-termo').onclick = () => TermoPortal.abrir(false);
    if (ehCliente() && Est.eu.termo_versao !== TERMO_PORTAL) setTimeout(() => TermoPortal.abrir(true), 400);
  },
  desenharTopo() {
    const eu = Est.eu, av = this.avatar(eu);
    $('#ap-avatar').innerHTML = av; $('#cm-avatar').innerHTML = av;
    $('#ap-nome').textContent = eu.nome; $('#cm-nome').textContent = eu.nome;
    $('#cm-email').textContent = eu.email || Est.usuario?.email || '';
  },
  avatar(eu) { return eu?.foto_url ? `<img src="${esc(eu.foto_url)}" alt="">` : `<b>${esc(siglaNome(eu?.nome))}</b>`; },
  async salvar(campos) {
    const r = chk(await sb.rpc('atualizar_meu_perfil', { p: campos }));
    Est.eu = { ...Est.eu, ...r }; this.desenharTopo(); return r;
  },
  async salvarPref(chave, valor) {
    Est.eu.prefs = { ...(Est.eu.prefs || {}), [chave]: valor };
    try { await this.salvar({ prefs: { [chave]: valor } }); toast('Configuração salva'); } catch (e) { erro(e); }
  },
  rotas: () => ({ perfil: () => Conta.perfil(), config: () => Conta.config(), documentos: () => Documentos.tela() }),

  // ---------------- Meus dados ----------------
  async perfil() {
    const eu = Est.eu, cliente = !ehEquipe() && eu.cliente_id;
    const emp = cliente ? chk(await sb.from('clientes').select('nome,cnpj,contato,email,telefone,endereco,modalidade,contrato,dia_fechamento,franquia_pb,franquia_cor').eq('id', eu.cliente_id).maybeSingle()) : null;
    const item = (rot, val) => `<div class="pf-item"><span>${rot}</span><strong>${val ? esc(val) : '<i class="muted">não informado</i>'}</strong></div>`;
    const papel = nomePapel(eu.papel);
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Meus dados</h1><p class="muted">Seus dados de acesso${emp ? ' e os dados da empresa' : ''}.</p></div></div>
      <div class="pf-grade">
        <section class="card pf-card">
          <h3>Seu perfil</h3>
          <div class="pf-foto">
            <span class="cm-avatar enorme" id="pf-avatar">${this.avatar(eu)}</span>
            <div>
              <strong>${esc(eu.nome)}</strong><div class="small muted">${papel}${emp ? ' · ' + esc(emp.nome) : ''}</div>
              <div class="pf-foto-bts">
                <label class="btn btn-sm">Alterar foto<input type="file" id="pf-arquivo" accept="image/*" hidden></label>
                ${eu.foto_url ? '<button class="btn btn-sm btn-link-perigo" id="pf-tirar" type="button">Remover foto</button>' : ''}
              </div>
              <div class="small muted">JPG ou PNG. A foto aparece no topo e nos chamados.</div>
            </div>
          </div>
          <div class="grid-form">
            <label class="campo full">Nome completo *<input id="pf-nome" value="${esc(eu.nome || '')}" autocomplete="name"></label>
            <label class="campo">Telefone / WhatsApp<input id="pf-tel" data-fmt="telefone" inputmode="tel" value="${esc(eu.telefone || '')}" placeholder="(92) 9 0000-0000"></label>
            <label class="campo">Cargo / setor<input id="pf-cargo" value="${esc(eu.cargo || '')}" placeholder="Ex.: Compras, TI, Administrativo"></label>
            <label class="campo full">E-mail de acesso<input value="${esc(eu.email || Est.usuario?.email || '')}" disabled><small class="muted">Para trocar o e-mail de acesso, fale com a Assistech.</small></label>
          </div>
          <div class="pf-rodape"><button class="btn btn-primario" id="pf-salvar">Salvar alterações</button></div>
        </section>
        ${emp ? `
        <section class="card pf-card">
          <h3>Dados da empresa</h3>
          <div class="pf-lista">
            ${item('Razão social', emp.nome)}${item('CNPJ', emp.cnpj)}${item('Responsável', emp.contato)}${item('E-mail', emp.email)}
            ${item('Telefone', emp.telefone)}${item('Endereço', emp.endereco)}
            ${item('Contrato', [emp.contrato, emp.modalidade === 'franquia' ? 'Franquia de páginas' : emp.modalidade === 'pagina' ? 'Por página' : emp.modalidade].filter(Boolean).join(' · '))}
            ${emp.dia_fechamento ? item('Fechamento do consumo', 'Todo dia ' + emp.dia_fechamento) : ''}
            ${emp.franquia_pb || emp.franquia_cor ? item('Franquia mensal', [emp.franquia_pb ? fmtNum(emp.franquia_pb) + ' págs. P&B' : '', emp.franquia_cor ? fmtNum(emp.franquia_cor) + ' págs. coloridas' : ''].filter(Boolean).join(' · ')) : ''}
          </div>
          <div class="pf-aviso">Algum dado da empresa está errado? <a href="#/chamados" id="pf-corrigir">Peça a correção à Assistech</a>.</div>
        </section>` : ''}
      </div>`;
    $('#pf-salvar').onclick = async () => {
      const b = $('#pf-salvar'); b.disabled = true;
      try { await this.salvar({ nome: $('#pf-nome').value, telefone: $('#pf-tel').value, cargo: $('#pf-cargo').value }); toast('Dados salvos'); }
      catch (e) { erro(e); } finally { b.disabled = false; }
    };
    $('#pf-arquivo').onchange = ev => { const f = ev.target.files[0]; ev.target.value = ''; if (f) this.trocarFoto(f); };
    if ($('#pf-tirar')) $('#pf-tirar').onclick = async () => { if (await confirmar('Remover a sua foto de perfil?', { botao: 'Remover foto' })) { await this.salvar({ foto_url: '' }).catch(erro); this.perfil(); } };
    if ($('#pf-corrigir')) $('#pf-corrigir').onclick = ev => { ev.preventDefault(); location.hash = '#/chamados'; setTimeout(() => $('#ch-novo')?.click(), 600); };
  },
  // reduz a foto para 400px (quadrada, centralizada) antes de enviar
  async trocarFoto(arquivo) {
    if (!/^image\//.test(arquivo.type)) return toast('Escolha uma imagem (JPG ou PNG).', 'erro');
    const box = $('#pf-avatar'); box.classList.add('enviando');
    try {
      const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Não consegui abrir esta imagem.')); i.src = URL.createObjectURL(arquivo); });
      const lado = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = 400;
      c.getContext('2d').drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, 400, 400);
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
      const uid = Est.usuario.id, caminho = `${uid}/foto-${Date.now()}.jpg`;
      chk(await sb.storage.from('avatares').upload(caminho, blob, { contentType: 'image/jpeg', upsert: true }));
      const antiga = Est.eu.foto_url;
      await this.salvar({ foto_url: sb.storage.from('avatares').getPublicUrl(caminho).data.publicUrl });
      const velho = antiga && antiga.split('/avatares/')[1]; if (velho) sb.storage.from('avatares').remove([decodeURIComponent(velho.split('?')[0])]).catch(() => {});
      toast('Foto atualizada'); this.perfil();
    } catch (e) { erro(e); box.classList.remove('enviando'); }
  },

  // ---------------- Configurações ----------------
  config() {
    const p = prefs(), cli = !ehEquipe();
    const chave = (id, titulo, desc, liga) => `<label class="cf-linha"><span><strong>${titulo}</strong><small>${desc}</small></span><input type="checkbox" class="cf-chave" data-pref="${id}"${liga ? ' checked' : ''}></label>`;
    const seg = (id, ops, atual) => `<div class="cf-seg" data-pref="${id}">${ops.map(([v, t]) => `<button type="button" data-v="${v}" class="${v === atual ? 'ativo' : ''}">${t}</button>`).join('')}</div>`;
    const permissao = 'Notification' in window ? Notification.permission : 'indisponivel';
    const iniciosCli = [['', 'Meus equipamentos'], ['inicio', 'Minhas impressoras'], ['chamados', 'Chamados'], ['consumo', 'Consumo e fatura'], ['relatorios', 'Relatórios']];
    const iniciosEq = [['', 'Painel'], ['chamados', 'Chamados'], ['clientes', 'Clientes'], ['equipamentos', 'Equipamentos'], ['parque', 'Parque de TI']];
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Configurações</h1><p class="muted">As escolhas valem para o seu acesso, em qualquer computador ou celular.</p></div></div>
      <div class="cf-grade">
        <section class="card cf-card">
          <h3>${SVG.sino} Notificações</h3>
          <p class="small muted">Escolha sobre o que quer ser avisado no sino do topo.</p>
          ${cli ? chave('av_chamados', 'Atualizações dos chamados', 'Quando a Assistech responder, assumir ou finalizar um chamado seu.', p.av_chamados)
            + chave('av_toner', 'Toner baixo', 'Quando o toner de uma impressora estiver acabando.', p.av_toner)
            + chave('av_erros', 'Impressora com problema', 'Erros como papel atolado, tampa aberta ou impressora desligada.', p.av_erros)
            + chave('av_documentos', 'Novos documentos', 'Quando a Assistech anexar um contrato, aditivo ou outro documento.', p.av_documentos)
            : '<p class="small">Você recebe avisos de chamados novos, transferidos para você e atualizados pelos clientes.</p>'}
          <div class="cf-linha">
            <span><strong>Avisos na área de trabalho</strong><small>${permissao === 'denied' ? 'O navegador está bloqueando os avisos deste site. Libere em “Permissões do site” (cadeado ao lado do endereço).' : permissao === 'indisponivel' ? 'Este navegador não mostra avisos na área de trabalho.' : 'Mostra o aviso no canto da tela mesmo com o AssisPrint em outra aba.'}</small></span>
            <input type="checkbox" class="cf-chave" id="cf-nav"${p.av_navegador && permissao === 'granted' ? ' checked' : ''}${['denied', 'indisponivel'].includes(permissao) ? ' disabled' : ''}>
          </div>
        </section>
        <section class="card cf-card">
          <h3><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18" fill="currentColor"/></svg> Aparência e início</h3>
          <div class="cf-campo"><strong>Tema</strong>${seg('tema', [['claro', 'Claro'], ['escuro', 'Escuro'], ['auto', 'Automático']], p.tema)}<small class="muted">“Automático” segue o modo claro/escuro do computador ou celular.</small></div>
          <div class="cf-campo"><strong>Tela inicial ao entrar</strong><select id="cf-inicio">${(cli ? iniciosCli : iniciosEq).map(([v, t]) => `<option value="${v}"${v === p.inicio ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
          ${cli ? `<div class="cf-campo"><strong>Mostrar impressoras em</strong>${seg('visao', [['cartoes', 'Cartões'], ['lista', 'Lista']], p.visao)}</div>` : ''}
        </section>
        ${cli ? `
        <section class="card cf-card">
          <h3>${SVG.chamado} Chamados</h3>
          <p class="small muted">Dados de contato que já vêm preenchidos quando você abre um chamado.</p>
          <div class="grid-form">
            <label class="campo full">Nome para contato<input id="cf-cnome" value="${esc(p.contato_nome || Est.eu.nome || '')}"></label>
            <label class="campo">Telefone<input id="cf-ctel" data-fmt="telefone" inputmode="tel" value="${esc(p.contato_tel || Est.eu.telefone || '')}" placeholder="(92) 3611-2063"></label>
            <label class="campo">WhatsApp<input id="cf-cwhats" data-fmt="telefone" inputmode="tel" value="${esc(p.contato_whats || '')}" placeholder="(92) 9 8577-5000"></label>
          </div>
          <div class="pf-rodape"><button class="btn" id="cf-csalvar">Salvar contato padrão</button></div>
        </section>` : ''}
        <section class="card cf-card">
          <h3><svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg> Segurança</h3>
          <div class="grid-form">
            <label class="campo">Nova senha<input type="password" id="cf-senha" autocomplete="new-password" minlength="8" placeholder="Mínimo de 8 caracteres"></label>
            <label class="campo">Repita a nova senha<input type="password" id="cf-senha2" autocomplete="new-password"></label>
          </div>
          <div class="pf-rodape cf-seg-bts"><button class="btn" id="cf-trocar">Trocar senha</button><button class="btn btn-link-perigo" id="cf-todos">Sair de todos os aparelhos</button></div>
          <small class="muted">“Sair de todos os aparelhos” encerra o acesso em todos os computadores e celulares, inclusive este.</small>
        </section>
      </div>`;
    $$('.cf-chave[data-pref]').forEach(c => c.onchange = () => this.salvarPref(c.dataset.pref, c.checked));
    $('#cf-nav').onchange = async ev => {
      if (ev.target.checked && Notification.permission !== 'granted') {
        const r = await Notification.requestPermission();
        if (r !== 'granted') { ev.target.checked = false; toast('O navegador não liberou os avisos.', 'erro'); return this.config(); }
      }
      this.salvarPref('av_navegador', ev.target.checked);
    };
    $$('.cf-seg').forEach(s => s.onclick = ev => {
      const b = ev.target.closest('button'); if (!b) return;
      $$('button', s).forEach(x => x.classList.toggle('ativo', x === b));
      const v = b.dataset.v; this.salvarPref(s.dataset.pref, v);
      if (s.dataset.pref === 'tema') Tema.aplicar(v === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'escuro' : 'claro') : v);
      if (s.dataset.pref === 'visao') { try { const st = JSON.parse(sessionStorage.getItem('ap_cl_imp') || '{}'); st.vis = v; sessionStorage.setItem('ap_cl_imp', JSON.stringify(st)); } catch {} }
    });
    $('#cf-inicio').onchange = ev => this.salvarPref('inicio', ev.target.value);
    if ($('#cf-csalvar')) $('#cf-csalvar').onclick = async () => {
      const v = { contato_nome: $('#cf-cnome').value.trim(), contato_tel: $('#cf-ctel').value.trim(), contato_whats: $('#cf-cwhats').value.trim() };
      Est.eu.prefs = { ...(Est.eu.prefs || {}), ...v };
      try { await this.salvar({ prefs: v }); toast('Contato padrão salvo'); } catch (e) { erro(e); }
    };
    $('#cf-trocar').onclick = async () => {
      const s = $('#cf-senha').value, s2 = $('#cf-senha2').value;
      if (s.length < 8) { $('#cf-senha').focus(); return toast('A nova senha precisa ter pelo menos 8 caracteres.', 'erro'); }
      if (s !== s2) { $('#cf-senha2').focus(); return toast('As duas senhas não são iguais.', 'erro'); }
      const b = $('#cf-trocar'); b.disabled = true;
      const { error } = await sb.auth.updateUser({ password: s }); b.disabled = false;
      if (error) return erro(new Error(/different|same/i.test(error.message) ? 'A nova senha precisa ser diferente da atual.' : error.message));
      $('#cf-senha').value = $('#cf-senha2').value = ''; toast('Senha alterada');
    };
    $('#cf-todos').onclick = async () => {
      if (!await confirmar('Sair de todos os aparelhos? Você vai precisar entrar de novo com e-mail e senha em todos eles, inclusive neste.', { botao: 'Sair de todos' })) return;
      await sb.auth.signOut({ scope: 'global' });
    };
  },
};

// ============================== Termo de uso do portal ==============================
// Ao mudar o texto de forma importante, troque a versão: todos os clientes aceitam de novo no próximo acesso.
const TERMO_PORTAL = '2026-12-portal';
const TermoPortal = {
  texto() {
    return `
      <h4>1. Para que serve o portal</h4>
      <p>O portal AssisPrint é o canal da sua empresa com a Assistech Outsourcing de TI. Por ele você acompanha as impressoras e os computadores do contrato, o consumo e a fatura, pede toner, abre e acompanha chamados, vê relatórios e recebe os documentos que a Assistech compartilha com a sua empresa.</p>
      <h4>2. Acesso pessoal</h4>
      <p>O login é pessoal e intransferível. Não compartilhe a sua senha e saia da conta quando usar um computador de outra pessoa. Tudo o que é feito com o seu acesso fica registrado no seu nome (chamados abertos, mensagens, confirmações e alterações).</p>
      <h4>3. Quem cria os acessos</h4>
      <p>Os acessos da sua empresa são criados pela Assistech ou pelo gestor da sua empresa, que escolhe o que cada pessoa pode ver e fazer. Quando alguém sair da empresa, o gestor deve desativar o acesso dessa pessoa.</p>
      <h4>4. Uso permitido</h4>
      <p>Use o portal só para os assuntos do contrato com a Assistech. Informe dados verdadeiros nos chamados (contato, descrição e fotos). Não tente acessar dados de outras empresas nem burlar as permissões do seu acesso.</p>
      <h4>5. Dados pessoais e LGPD</h4>
      <p>A Assistech trata os dados conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018), só para prestar o serviço contratado: nome, e-mail, telefone e cargo de quem usa o portal; contato e fotos dos chamados; e os dados técnicos dos equipamentos (situação, toner, contadores e inventário dos computadores) enviados pelo agente coletor.</p>
      <h4>6. Auditech, cotas e cópias</h4>
      <p>Quando a sua empresa contrata o Auditech, o servidor de impressão registra quem imprimiu, de qual computador e setor, em qual impressora, o nome do documento, as páginas e a hora. Esses registros servem para a auditoria e as cotas da sua empresa e só são vistos pela Assistech e pelos acessos da sua empresa com essa permissão. As cópias dos documentos impressos, quando ligadas, ficam guardadas no servidor de impressão da sua empresa, abertas só para o usuário do Windows que a sua empresa escolheu, e não são enviadas para a Assistech.</p>
      <h4>7. Fotos, relatórios e localização</h4>
      <p>As fotos, os relatórios de atendimento e os comprovantes de entrega ficam guardados no chamado, para a sua empresa e a Assistech consultarem. Durante uma entrega de toner para a sua empresa, você pode ver no mapa onde está o motorista da Assistech.</p>
      <h4>8. Guarda e segurança</h4>
      <p>Os dados ficam em servidores protegidos, com acesso separado por empresa e por permissão. Neste navegador o portal guarda só o necessário para manter você conectado e as suas preferências (como o modo escuro).</p>
      <h4>9. Seus direitos</h4>
      <p>Você pode pedir para ver, corrigir ou apagar os seus dados pessoais. Alguns dados podem ser mantidos pelo tempo exigido em lei ou no contrato (por exemplo, chamados e faturas).</p>
      <h4>10. Mudanças neste termo</h4>
      <p>Quando este termo mudar, o portal mostra a nova versão e pede o seu aceite de novo no próximo acesso.</p>
      <h4>11. Dúvidas</h4>
      <p>Para dúvidas sobre este termo ou sobre os seus dados, ou para avisar de um problema de segurança (como uma senha que vazou), fale com a Assistech pelo telefone ${esc(AP_CONFIG.EMPRESA.telefone)} ou abra um chamado do tipo <b>Suporte</b> aqui no portal.</p>`;
  },
  abrir(aceitar) {
    const eu = Est.eu || {}, aceito = eu.termo_versao === TERMO_PORTAL && eu.termo_aceito_em;
    const quando = aceito ? new Date(eu.termo_aceito_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const html = `<article class="termo">
      <p class="termo-sub">Portal <b>AssisPrint</b> · Assistech Outsourcing de TI<br>Versão do termo: dezembro de 2026</p>
      ${aceitar ? '<div class="termo-aviso">Antes de continuar, leia e aceite o termo de uso do portal.</div>' : ''}
      ${this.texto()}
      ${!aceitar && aceito ? `<p class="termo-ok">✓ Você aceitou este termo em ${esc(quando)}.</p>` : ''}
    </article>`;
    const m = abrirModal('Termo de uso', html, aceitar ? {
      salvar: 'Li e aceito',
      onSalvar: async () => { const r = chk(await sb.rpc('aceitar_termo', { p_versao: TERMO_PORTAL })); Est.eu = { ...Est.eu, ...r }; toast('Termo de uso aceito'); },
    } : {});
    m.classList.add('modal-termo');
    if (!aceitar) { const b = $('.modal-rodape [data-fechar]', m); if (b) b.textContent = 'Fechar'; return; }
    // aceite obrigatório: sem fechar pelo ✕; quem não aceitar sai da conta
    $('.modal-topo [data-fechar]', m)?.remove();
    const sair = $('.modal-rodape [data-fechar]', m);
    sair.textContent = 'Não aceito (sair)';
    sair.onclick = async () => { fecharModal(); await sb.auth.signOut({ scope: 'local' }); };
  },
};

// ============================== Meus documentos ==============================
const Documentos = {
  filtro: { tipo: '', busca: '', cliente: '' },
  async tela() {
    const eq = ehEquipe();
    let q = sb.from('documentos').select('*').order('created_at', { ascending: false });
    if (eq && this.filtro.cliente) q = q.eq('cliente_id', this.filtro.cliente);
    const [docs, clientes] = await Promise.all([q.then(chk), eq ? sb.from('clientes').select('id,nome').order('nome').then(chk) : []]);
    this.docs = docs; this.clientes = clientes;
    const nomeCli = Object.fromEntries(clientes.map(c => [c.id, c.nome]));
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>${eq ? 'Documentos dos clientes' : 'Meus documentos'}</h1>
        <p class="muted">${eq ? 'Contratos, aditivos e outros arquivos que cada cliente vê em “Meus documentos”.' : 'Contratos, aditivos, propostas e outros documentos que a Assistech compartilhou com a sua empresa.'}</p></div>
        ${eq && pode('documentos.editar') ? '<div class="ap-acoes"><button class="btn btn-primario" id="dc-novo">+ Anexar documento</button></div>' : ''}</div>
      <div class="card dc-filtros">
        ${campoBusca({ id: 'dc-busca', valor: this.filtro.busca, placeholder: 'Buscar documento' + (eq ? ' ou cliente' : '') })}
        ${eq ? `<select id="dc-cliente"><option value="">Todos os clientes</option>${clientes.map(c => `<option value="${c.id}"${String(c.id) === String(this.filtro.cliente) ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select>` : ''}
        <div class="dc-chips" id="dc-chips">${['', ...TIPOS_DOC].map(t => { const n = t ? docs.filter(d => d.tipo === t).length : docs.length; return (t && !n) ? '' : `<button type="button" data-t="${t}" class="${t === this.filtro.tipo ? 'ativo' : ''}">${t || 'Todos'} <b>${n}</b></button>`; }).join('')}</div>
      </div>
      <div id="dc-lista"></div>`;
    const desenhar = () => {
      const t = this.filtro.busca.toLowerCase();
      const lista = docs.filter(d => (!this.filtro.tipo || d.tipo === this.filtro.tipo) && (!t || [d.titulo, d.descricao, d.tipo, d.nome_arquivo, nomeCli[d.cliente_id]].join(' ').toLowerCase().includes(t)));
      $('#dc-lista').innerHTML = lista.length ? `<div class="dc-lista">${lista.map(d => this.cartao(d, eq ? nomeCli[d.cliente_id] : '')).join('')}</div>`
        : `<div class="card vazio dc-vazio">${SVG.documento}<strong>${docs.length ? 'Nenhum documento encontrado com esse filtro.' : eq ? 'Nenhum documento anexado ainda.' : 'Nenhum documento por aqui ainda.'}</strong><span class="small muted">${docs.length ? '' : eq ? 'Clique em “+ Anexar documento” para enviar o contrato de um cliente.' : 'Quando a Assistech anexar o seu contrato ou um aditivo, ele aparece aqui e você recebe um aviso no sino.'}</span></div>`;
    };
    desenhar();
    $('#dc-busca').oninput = debounce(ev => { this.filtro.busca = ev.target.value; desenhar(); }, 150);
    $('#dc-chips').onclick = ev => { const b = ev.target.closest('button'); if (!b) return; this.filtro.tipo = b.dataset.t; $$('#dc-chips button').forEach(x => x.classList.toggle('ativo', x === b)); desenhar(); };
    if ($('#dc-cliente')) $('#dc-cliente').onchange = ev => { this.filtro.cliente = ev.target.value; this.tela(); };
    if ($('#dc-novo')) $('#dc-novo').onclick = () => this.anexar();
    $('#dc-lista').onclick = ev => {
      const b = ev.target.closest('[data-acao]'); if (!b) return;
      const d = docs.find(x => x.id == b.closest('[data-doc]').dataset.doc);
      if (b.dataset.acao === 'ver') this.ver(d); else if (b.dataset.acao === 'baixar') this.baixar(d); else if (b.dataset.acao === 'excluir') this.excluir(d);
    };
  },
  cartao(d, cliente) {
    const ext = (d.nome_arquivo || d.arquivo).split('.').pop().toLowerCase().slice(0, 4);
    let venc = '';
    if (d.vigencia_fim) {
      const dias = Math.ceil((new Date(d.vigencia_fim + 'T23:59:59') - Date.now()) / 864e5);
      venc = dias < 0 ? '<span class="dc-selo vencido">Vencido</span>' : dias <= 30 ? `<span class="dc-selo vence">Vence em ${dias} dia${dias === 1 ? '' : 's'}</span>` : '<span class="dc-selo vigente">Vigente</span>';
    }
    return `<article class="card dc-item" data-doc="${d.id}">
      <div class="dc-ico ext-${esc(ext)}">${esc(ext.toUpperCase())}</div>
      <div class="dc-info">
        <div class="dc-titulo"><strong>${esc(d.titulo)}</strong><span class="dc-tipo">${esc(d.tipo)}</span>${venc}</div>
        ${d.descricao ? `<div class="small">${esc(d.descricao)}</div>` : ''}
        <div class="small muted">${cliente ? esc(cliente) + ' · ' : ''}${d.vigencia_inicio && d.vigencia_fim ? 'Vigência ' + fmtDia(d.vigencia_inicio) + ' a ' + fmtDia(d.vigencia_fim) + ' · ' : d.vigencia_fim ? 'Vigente até ' + fmtDia(d.vigencia_fim) + ' · ' : d.vigencia_inicio ? 'Vigente desde ' + fmtDia(d.vigencia_inicio) + ' · ' : ''}Enviado em ${fmtDia(d.created_at)}${d.tamanho ? ' · ' + fmtTam(d.tamanho) : ''}</div>
      </div>
      <div class="dc-acoes">
        ${/\.(pdf|jpe?g|png|webp|gif)$/i.test(d.arquivo) ? '<button class="btn btn-sm" data-acao="ver">Visualizar</button>' : ''}
        <button class="btn btn-sm" data-acao="baixar">Baixar</button>
        ${pode('documentos.editar') ? '<button class="btn btn-sm btn-link-perigo" data-acao="excluir" title="Excluir documento">Excluir</button>' : ''}
      </div>
    </article>`;
  },
  async arquivo(d) {
    const { data, error } = await sb.storage.from('documentos').download(d.arquivo);
    if (error) throw new Error('Não consegui abrir o documento.');
    return data;
  },
  async ver(d) {
    try {
      const blob = await this.arquivo(d), url = URL.createObjectURL(blob);
      const img = /^image\//.test(blob.type) || /\.(jpe?g|png|webp|gif)$/i.test(d.arquivo), pdf = blob.type === 'application/pdf' || /\.pdf$/i.test(d.arquivo);
      if (!img && !pdf) { URL.revokeObjectURL(url); return this.baixar(d, blob); }
      const fundo = document.createElement('div'); fundo.className = 'vf-fundo dc-visor';
      fundo.innerHTML = `<div class="vf-topo"><span class="vf-cont">${esc(d.titulo)}</span><div class="vf-acoes"><button type="button" class="vf-bt" data-b>Baixar</button><button type="button" class="vf-bt vf-x" aria-label="Fechar" data-x><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div></div>
        <div class="vf-palco">${pdf ? `<iframe src="${url}" title="${esc(d.titulo)}"></iframe>` : `<img class="vf-img" src="${url}" alt="">`}</div>`;
      document.body.appendChild(fundo); document.body.classList.add('vf-aberto');
      const fechar = () => { fundo.remove(); document.body.classList.remove('vf-aberto'); URL.revokeObjectURL(url); document.removeEventListener('keydown', esc_); };
      const esc_ = ev => { if (ev.key === 'Escape') fechar(); };
      document.addEventListener('keydown', esc_);
      fundo.onclick = ev => { if (ev.target.closest('[data-x]') || ev.target.classList.contains('vf-palco')) fechar(); else if (ev.target.closest('[data-b]')) this.baixar(d, blob); };
    } catch (e) { erro(e); }
  },
  async baixar(d, blob) {
    try {
      blob ||= await this.arquivo(d);
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = d.nome_arquivo || d.titulo;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) { erro(e); }
  },
  async excluir(d) {
    if (!await confirmar(`Excluir o documento "${d.titulo}"? O cliente deixa de ver este arquivo. Não dá para desfazer.`)) return;
    try { chk(await sb.from('documentos').delete().eq('id', d.id)); await sb.storage.from('documentos').remove([d.arquivo]); toast('Documento excluído'); this.tela(); } catch (e) { erro(e); }
  },
  anexar() {
    abrirModal('Anexar documento', `
      <div class="grid-form">
        <label class="campo full">Cliente *<select id="dn-cliente"><option value="">Escolha o cliente</option>${this.clientes.map(c => `<option value="${c.id}"${String(c.id) === String(this.filtro.cliente) ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
        <label class="campo">Tipo *<select id="dn-tipo">${TIPOS_DOC.map(t => `<option>${t}</option>`).join('')}</select></label>
        <label class="campo">Título *<input id="dn-titulo" placeholder="Ex.: Contrato de outsourcing 2026"></label>
        <label class="campo full">Descrição<input id="dn-desc" placeholder="Opcional. Ex.: Inclusão de 2 impressoras no setor RH"></label>
        <label class="campo">Início da vigência<input type="date" id="dn-ini"></label>
        <label class="campo">Fim da vigência<input type="date" id="dn-fim"></label>
        <label class="campo full dn-arquivo">Arquivo * <span class="small muted">(PDF, Word, Excel ou imagem · até 20 MB)</span>
          <input type="file" id="dn-arq" accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp"></label>
      </div>
      <p class="small muted" style="margin:10px 0 0">O cliente recebe um aviso no sino e vê o documento em “Meus documentos”.</p>`, {
      salvar: 'Anexar',
      onSalvar: async () => {
        const cli = $('#dn-cliente').value, titulo = $('#dn-titulo').value.trim(), f = $('#dn-arq').files[0];
        if (!cli) throw new Error('Escolha o cliente');
        if (!titulo) { $('#dn-titulo').focus(); throw new Error('Informe o título do documento'); }
        if (!f) throw new Error('Escolha o arquivo');
        if (f.size > 20 * 1048576) throw new Error('O arquivo passa de 20 MB');
        const ini = $('#dn-ini').value || null, fim = $('#dn-fim').value || null;
        if (ini && fim && fim < ini) throw new Error('O fim da vigência é antes do início');
        const limpo = f.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').slice(-80);
        const caminho = `${cli}/${Date.now()}-${limpo}`;
        chk(await sb.storage.from('documentos').upload(caminho, f, { contentType: f.type || 'application/octet-stream' }));
        const r = await sb.from('documentos').insert({ cliente_id: +cli, tipo: $('#dn-tipo').value, titulo, descricao: $('#dn-desc').value.trim() || null,
          arquivo: caminho, nome_arquivo: f.name, tamanho: f.size, vigencia_inicio: ini, vigencia_fim: fim, criado_por_nome: Est.eu.nome });
        if (r.error) { await sb.storage.from('documentos').remove([caminho]); throw r.error; }
        toast('Documento anexado'); fecharModal(); this.tela(); return false;
      },
    });
    $('#dn-arq').onchange = ev => { const f = ev.target.files[0]; if (f && !$('#dn-titulo').value) $('#dn-titulo').value = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '); };
  },
};

// ============================== Sino (notificações do site) ==============================
const Sino = {
  lista: [], canal: null, aberto: false,
  async iniciar() {
    const uid = Est.usuario?.id; if (!uid || !$('#ap-sino')) return;
    $('#ap-sino').onclick = ev => { ev.stopPropagation(); this.abrir(!this.aberto); };
    $('#sn-painel').onclick = ev => this.clicar(ev);
    document.addEventListener('click', ev => { if (this.aberto && !ev.target.closest('.sn-wrap')) this.abrir(false); });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && this.aberto) this.abrir(false); });
    if (this.canal) sb.removeChannel(this.canal);
    this.canal = sb.channel('sino-' + uid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificacoes', filter: `user_id=eq.${uid}` }, ({ new: n }) => this.chegou(n))
      .subscribe();
    await this.carregar().catch(e => console.warn('notificações', e));
  },
  async carregar() {
    this.lista = chk(await sb.from('notificacoes').select('*').order('created_at', { ascending: false }).limit(60));
    this.selo(); if (this.aberto) this.desenhar();
  },
  naoLidas() { return this.lista.filter(n => !n.lida).length; },
  selo() {
    const n = this.naoLidas();
    $('#ap-sino-qtd').textContent = n > 99 ? '99+' : n || '';
    $('#ap-sino').classList.toggle('tem', n > 0);
    $('#ap-sino').setAttribute('aria-label', n ? `Notificações (${n} não lidas)` : 'Notificações');
    document.title = document.title.replace(/^\(\d+\+?\) /, '') ; if (n) document.title = `(${n > 99 ? '99+' : n}) ` + document.title;
  },
  abrir(sim) {
    this.aberto = sim;
    $('#sn-painel')?.classList.toggle('hidden', !sim); $('#ap-sino')?.setAttribute('aria-expanded', sim);
    if (sim) { $('#cm-menu')?.classList.add('hidden'); this.desenhar(); }
  },
  icone(n) { return n.tipo === 'toner' ? SVG.toner : n.tipo === 'impressora' ? SVG.impressora : n.tipo === 'documento' ? SVG.documento : SVG.chamado; },
  desenhar() {
    const quando = d => { const x = new Date(d); return x.toDateString() === new Date().toDateString() ? 'Hoje, ' + x.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : relativo(d); };
    const n = this.naoLidas();
    $('#sn-painel').innerHTML = `
      <div class="sn-cab"><strong>Notificações</strong>${n ? `<button type="button" data-todas>Marcar todas como lidas</button>` : ''}</div>
      <div class="sn-lista">${this.lista.map(a => `
        <button type="button" class="sn-item${a.lida ? '' : ' nao-lida'}" data-id="${a.id}">
          <span class="sn-ico sn-${esc(a.tipo)}">${this.icone(a)}</span>
          <span class="sn-txt"><strong>${esc(a.titulo)}</strong>${a.texto ? `<small>${esc(a.texto)}</small>` : ''}<em>${quando(a.created_at)}</em></span>
        </button>`).join('') || `<div class="sn-vazio">${SVG.sino}<strong>Tudo em dia</strong><span>Você será avisado aqui sobre ${ehEquipe() ? 'chamados novos, transferidos e atualizados.' : 'os seus chamados, toner baixo, impressoras com problema e novos documentos.'}</span></div>`}</div>
      <a class="sn-rodape" href="#/config" data-cfg>Configurar notificações</a>`;
  },
  clicar(ev) {
    ev.stopPropagation();
    if (ev.target.closest('[data-todas]')) { this.marcar(this.lista.map(x => x.id)); return this.desenhar(); }
    if (ev.target.closest('[data-cfg]')) return this.abrir(false);
    const b = ev.target.closest('.sn-item'); if (!b) return;
    const a = this.lista.find(x => x.id == b.dataset.id); this.marcar([a.id]); this.abrir(false);
    const destino = a.link || (a.chamado_id ? '#/chamado?id=' + a.chamado_id : '');
    if (destino) { if (location.hash === destino) App.navegar(); else location.hash = destino; }
  },
  chegou(n) {
    if (this.lista.some(x => x.id === n.id)) return;
    this.lista.unshift(n); this.selo(); if (this.aberto) this.desenhar();
    $('#ap-sino').classList.remove('toca'); void $('#ap-sino').offsetWidth; $('#ap-sino').classList.add('toca');
    if (!document.hidden) toast(n.titulo);
    else if (prefs().av_navegador && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const nt = new Notification(n.titulo, { body: n.texto || '', icon: '../assets/favicon.svg', tag: 'ap' + n.id });
        nt.onclick = () => { window.focus(); this.marcar([n.id]); location.hash = n.link || (n.chamado_id ? '#/chamado?id=' + n.chamado_id : '#/'); nt.close(); };
      } catch { /* alguns navegadores só mostram com service worker */ }
    }
  },
  async marcar(ids) {
    ids = ids.filter(id => this.lista.find(x => x.id === id && !x.lida)); if (!ids.length) return;
    this.lista.forEach(x => { if (ids.includes(x.id)) x.lida = true; }); this.selo();
    await sb.from('notificacoes').update({ lida: true }).in('id', ids);
  },
  lerChamado(id) { this.marcar(this.lista.filter(x => x.chamado_id === id && !x.lida).map(x => x.id)); },
  sair() { if (this.canal) { sb.removeChannel(this.canal); this.canal = null; } this.lista = []; this.abrir(false); if ($('#ap-sino-qtd')) this.selo(); },
};

if (!window.AP_APP) {
  Conta.ligar();
  // abrir um chamado marca os avisos dele como lidos
  const detalheOrig = Chamados.detalhe.bind(Chamados);
  Chamados.detalhe = async id => { await detalheOrig(id); Sino.lerChamado(id); };
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') Sino.sair(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Est.eu) Sino.carregar().catch(() => {}); });
}
