// Inicialização, login e rotas
const App = {
  recarregar: null,
  modoCadastro: false,
  rotas: {
    dashboard: { titulo: 'Dashboard', fn: p => Views.dashboard(p) },
    funil: { titulo: 'Funil de vendas', fn: p => Views.funil(p) },
    leads: { titulo: 'Leads', fn: p => Views.leads(p) },
    agenda: { titulo: 'Agenda', fn: p => Views.agenda(p) },
    portais: { titulo: 'Portais de fornecedor', fn: p => Views.portais(p) },
    plataformas: { titulo: 'Plataformas de compras', fn: p => Views.plataformas(p) },

  },

  async iniciar() {
    Tema.ligar();
    this.ligarLogin();
    sb.auth.onAuthStateChange((evento, sessao) => {
      if (evento === 'SIGNED_OUT') {
        // Ao entrar de novo, começa pelo painel de sistemas
        history.replaceState(null, '', location.pathname + location.search);
        this.mostrarLogin();
      }
      if (evento === 'PASSWORD_RECOVERY') this.trocarSenha();
    });
    const { data: { session } } = await sb.auth.getSession();
    if (session) await this.entrou(session.user); else this.mostrarLogin();
  },

  mostrarLogin() {
    $('#app').classList.add('hidden'); $('#portal').classList.add('hidden'); $('#tela-aguardando').classList.add('hidden');
    $('#tela-login').classList.remove('hidden');
  },

  ligarLogin() {
    const msg = (t, tipo = 'erro') => { const m = $('#login-msg'); m.textContent = t; m.className = 'msg ' + tipo; };
    $('#link-alterna').onclick = ev => {
      ev.preventDefault(); this.modoCadastro = !this.modoCadastro;
      $('#campo-nome').classList.toggle('hidden', !this.modoCadastro);
      $('#login-titulo').textContent = this.modoCadastro ? 'Criar conta' : 'Entrar';
      $('#login-sub').textContent = this.modoCadastro ? 'O primeiro cadastro vira administrador. Os demais aguardam aprovação.' : 'Acesse com seu e-mail e senha.';
      $('#login-botao').textContent = this.modoCadastro ? 'Cadastrar' : 'Entrar';
      $('#link-alterna').textContent = this.modoCadastro ? 'Já tenho conta. Entrar' : 'Não tem conta? Cadastre-se';
      $('#login-senha').autocomplete = this.modoCadastro ? 'new-password' : 'current-password';
      $('#login-msg').classList.add('hidden');
    };
    $('#link-esqueci').onclick = async ev => {
      ev.preventDefault();
      const email = $('#login-email').value.trim();
      if (!email) { msg('Digite seu e-mail acima e clique novamente em “Esqueci minha senha”.'); return; }
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      if (error) msg(/rate limit/i.test(error.message) ? 'Limite de e-mails do Supabase atingido. Aguarde cerca de 1 hora e tente de novo (uma vez só).' : error.message);
      else msg('Enviamos um link para redefinir a senha no seu e-mail.', 'ok');
    };
    $('#form-login').onsubmit = async ev => {
      ev.preventDefault();
      const email = $('#login-email').value.trim(), senha = $('#login-senha').value;
      $('#login-botao').disabled = true;
      try {
        if (this.modoCadastro) {
          const nome = $('#login-nome').value.trim();
          if (!nome) { msg('Informe seu nome.'); return; }
          const { data, error } = await sb.auth.signUp({ email, password: senha, options: { data: { nome }, emailRedirectTo: location.origin + location.pathname } });
          if (error) throw error;
          if (data.session) await this.entrou(data.user);
          else msg('Cadastro feito! Confirme pelo link enviado ao seu e-mail e depois entre.', 'ok');
        } else {
          const { data, error } = await sb.auth.signInWithPassword({ email, password: senha });
          if (error) throw error;
          await this.entrou(data.user);
        }
      } catch (e) {
        const t = e.message || String(e);
        msg(/Invalid login/i.test(t) ? 'E-mail ou senha incorretos.' : /not confirmed/i.test(t) ? 'Confirme seu e-mail pelo link recebido antes de entrar.' :
          /rate limit/i.test(t) ? 'Limite de e-mails do Supabase atingido. Aguarde cerca de 1 hora e tente de novo.' : t);
      } finally { $('#login-botao').disabled = false; }
    };
    $('#btn-sair-aguardando').onclick = () => sb.auth.signOut();
  },

  // Confirmação de saída no padrão visual do sistema
  confirmarSaida() {
    const p = Estado.perfil || {};
    const m = abrirModal('Sair do sistema', `
      <div class="saida">
        <div class="avatar saida-avatar">${avatarConteudo(p)}</div>
        <div>
          <strong>${esc(p.nome || '')}</strong>
          <p class="muted">Você vai sair do <b>Sistema Assistech</b> neste navegador. Para voltar, é só entrar de novo com seu e-mail e senha.</p>
        </div>
      </div>`, {
      salvar: '⎋ Sair agora',
      onSalvar: async () => {
        Lead.fechar?.();
        await sb.auth.signOut();
        const msg = $('#login-msg'); msg.textContent = 'Você saiu do sistema com segurança.'; msg.className = 'msg ok';
      }
    });
    m.classList.add('modal-saida');
    $('[data-salvar]', m).classList.add('btn-sair-confirma');
    setTimeout(() => $('[data-salvar]', m).focus(), 60);
  },

  async trocarSenha() {
    const nova = prompt('Digite a nova senha (mínimo 6 caracteres):');
    if (!nova) return;
    const { error } = await sb.auth.updateUser({ password: nova });
    if (error) erro(error); else toast('Senha alterada');
  },

  async entrou(usuario) {
    Estado.usuario = usuario;
    let perfil = null;
    for (let i = 0; i < 3 && !perfil; i++) { perfil = await Dados.carregarPerfil().catch(() => null); if (!perfil) await new Promise(r => setTimeout(r, 700)); }
    $('#tela-login').classList.add('hidden');
    if (!perfil || !perfil.aprovado) { $('#tela-aguardando').classList.remove('hidden'); return; }
    await Dados.carregarEquipe();
    $('#tela-aguardando').classList.add('hidden');
    this.mostrarUsuario();
    $$('.so-admin').forEach(el => el.classList.toggle('hidden', perfil.papel !== 'admin'));
    this.ligarApp();
    this.navegar();
    if (window.VEIO_DE_CONVITE) { window.VEIO_DE_CONVITE = false; this.criarSenhaConvite(); }
  },

  // Primeiro acesso pelo convite: a pessoa cria a própria senha
  criarSenhaConvite() {
    abrirModal('Bem-vindo(a)! Crie sua senha', `
      <p class="muted" style="margin:0 0 14px">Você entrou pelo convite. Crie uma senha para os próximos acessos com o seu e-mail.</p>
      <div class="grid-form">
        <label class="campo">Nova senha<input type="password" id="cv-senha" autocomplete="new-password" placeholder="mínimo 8 caracteres"></label>
        <label class="campo">Repita a senha<input type="password" id="cv-senha2" autocomplete="new-password"></label>
      </div>`, {
      salvar: 'Criar senha',
      onSalvar: async () => {
        const s1 = $('#cv-senha').value, s2 = $('#cv-senha2').value;
        if (s1.length < 8) { toast('A senha precisa ter pelo menos 8 caracteres', 'erro'); return false; }
        if (s1 !== s2) { toast('As senhas não conferem', 'erro'); return false; }
        const { error } = await sb.auth.updateUser({ password: s1 });
        if (error) throw error;
        toast('Senha criada! Use seu e-mail e esta senha para entrar.');
      }
    });
  },

  mostrarUsuario() {
    const p = Estado.perfil;
    $('#user-nome').textContent = p.nome;
    $('#user-papel').textContent = p.papel === 'admin' ? 'Administrador' : 'Usuário';
    if (!$('#portal').classList.contains('hidden')) Portal.mostrar();
    $('#user-avatar').innerHTML = avatarConteudo(p);
  },

  // Meu perfil: alterar nome, e-mail e senha
  meuPerfil() {
    const p = Estado.perfil;
    const emailAtual = Estado.usuario.email;
    let fotoNova = null, tirarFoto = false;
    const m = abrirModal('Meu perfil', `
      <div class="mp-foto">
        <div class="avatar mp-foto-previa" id="mp-previa">${avatarConteudo(p)}</div>
        <div>
          <strong>Foto de perfil</strong>
          <p class="small muted" style="margin:2px 0 8px">JPG, PNG ou WEBP. A imagem é reduzida automaticamente.</p>
          <label class="btn btn-sm">📷 Escolher foto<input type="file" id="mp-foto" accept="image/jpeg,image/png,image/webp" hidden></label>
          <button type="button" class="btn btn-sm btn-perigo ${p.foto_url ? '' : 'hidden'}" id="mp-foto-x">Remover foto</button>
        </div>
      </div>
      <div class="grid-form">
        <label class="campo full">Nome<input id="mp-nome" value="${esc(p.nome)}" autocomplete="name"></label>
        <label class="campo">E-mail<input type="email" id="mp-email" value="${esc(emailAtual)}" autocomplete="email"></label>
        <label class="campo">Telefone / WhatsApp<input type="tel" id="mp-tel" value="${esc(p.telefone || '')}" autocomplete="tel" placeholder="(92) 99999-9999"></label>
        ${Estado.usuario.new_email ? `<p class="small muted full" style="margin:0">Troca pendente para <strong>${esc(Estado.usuario.new_email)}</strong>: confirme pelo link enviado.</p>` : ''}
        <label class="campo">Nova senha<input type="password" id="mp-senha" minlength="6" autocomplete="new-password" placeholder="Deixe em branco para manter"></label>
        <label class="campo">Repita a nova senha<input type="password" id="mp-senha2" autocomplete="new-password"></label>
      </div>
      <p class="muted small" style="margin:14px 0 0">Ao trocar o e-mail, o Supabase envia um link de confirmação para o endereço novo (e pode enviar também para o atual).
        O e-mail só muda depois da confirmação; até lá, continue entrando com o e-mail atual.</p>`, {
      onSalvar: async () => {
        const nome = $('#mp-nome').value.trim(), email = $('#mp-email').value.trim().toLowerCase();
        const s1 = $('#mp-senha').value, s2 = $('#mp-senha2').value;
        if (!nome) { toast('Informe o nome', 'erro'); return false; }
        if (s1 && s1.length < 6) { toast('A senha precisa ter pelo menos 6 caracteres', 'erro'); return false; }
        if (s1 !== s2) { toast('As senhas não conferem', 'erro'); return false; }
        const tel = $('#mp-tel').value.trim();
        if (tel && soDigitos(tel).length < 10) { toast('Telefone incompleto: informe o DDD e o número', 'erro'); return false; }
        const msgs = [];
        const campos = {};
        if (nome !== p.nome) { campos.nome = nome; msgs.push('Nome atualizado'); }
        if (tel !== (p.telefone || '')) { campos.telefone = tel || null; msgs.push('Telefone atualizado'); }
        const fotoAntiga = p.foto_url;
        if (fotoNova) {
          const caminho = `${p.id}/${Date.now()}.jpg`;
          const { error } = await sb.storage.from('avatares').upload(caminho, fotoNova, { contentType: 'image/jpeg' });
          if (error) throw error;
          campos.foto_url = sb.storage.from('avatares').getPublicUrl(caminho).data.publicUrl;
          msgs.push('Foto atualizada');
        } else if (tirarFoto && fotoAntiga) { campos.foto_url = null; msgs.push('Foto removida'); }
        if (Object.keys(campos).length) Estado.perfil = await Dados.salvarPerfil(p.id, campos);
        // Apaga o arquivo da foto anterior para não acumular
        if ('foto_url' in campos && fotoAntiga) {
          const antigo = fotoAntiga.split('/avatares/')[1];
          if (antigo) await sb.storage.from('avatares').remove([decodeURIComponent(antigo)]);
        }
        const mud = {};
        if (email && email !== (emailAtual || '').toLowerCase()) mud.email = email;
        if (s1) mud.password = s1;
        if (Object.keys(mud).length) {
          const { data, error } = await sb.auth.updateUser(mud, { emailRedirectTo: location.origin + location.pathname });
          if (error) throw error;
          Estado.usuario = data.user;
          if (mud.password) msgs.push('Senha alterada');
          if (mud.email) msgs.push('Confirme o novo e-mail pelo link enviado para ' + email);
        }
        this.mostrarUsuario();
        await Dados.carregarEquipe();
        toast(msgs.length ? msgs.join(' · ') : 'Nada foi alterado');
      }
    });
    // Escolher foto: recorta em quadrado e reduz para 400 px antes de enviar
    $('#mp-foto', m).onchange = async ev => {
      const arq = ev.target.files[0]; if (!arq) return;
      if (!/^image\/(jpeg|png|webp)$/.test(arq.type)) { toast('Use uma imagem JPG, PNG ou WEBP', 'erro'); return; }
      try {
        const img = await createImageBitmap(arq);
        const lado = Math.min(img.width, img.height), t = Math.min(400, lado);
        const cv = document.createElement('canvas'); cv.width = cv.height = t;
        cv.getContext('2d').drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, t, t);
        fotoNova = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85)); tirarFoto = false;
        $('#mp-previa', m).innerHTML = `<img src="${cv.toDataURL('image/jpeg', 0.85)}" alt="">`;
        $('#mp-foto-x', m).classList.remove('hidden');
      } catch { toast('Não consegui abrir essa imagem', 'erro'); }
    };
    $('#mp-foto-x', m).onclick = () => { fotoNova = null; tirarFoto = true; $('#mp-previa', m).innerHTML = esc(iniciais(p.nome)); $('#mp-foto-x', m).classList.add('hidden'); };
  },

  ligarApp() {
    if (this._ligado) return; this._ligado = true;
    window.addEventListener('hashchange', () => this.navegar());
    $('#btn-sair').onclick = $('#portal-sair').onclick = () => this.confirmarSaida();
    $('#portal-perfil').onclick = () => this.meuPerfil();
    $('#btn-novo-lead').onclick = () => Lead.novo();
    $('#btn-nova-atividade').onclick = () => Lead.modalAtividade({}, () => App.recarregar && App.recarregar());
    $('#painel-fundo').onclick = () => Lead.fechar();
    $('#modal-fundo').onclick = ev => { if (ev.target.id === 'modal-fundo') fecharModal(); };
    $('#btn-menu').onclick = () => $('#sidebar').classList.toggle('aberta');
    const recolher = (sim) => { $('#app').classList.toggle('recolhida', sim); localStorage.setItem('menu_recolhido', sim ? '1' : ''); $('#btn-recolher').textContent = sim ? '⇥' : '⇤'; };
    recolher(localStorage.getItem('menu_recolhido') === '1');
    $('#btn-recolher').onclick = () => recolher(!$('#app').classList.contains('recolhida'));
    Chat.iniciar();
    $('#busca-global').onkeydown = ev => {
      if (ev.key === 'Enter') {
        const q = ev.target.value.trim();
        sessionStorage.removeItem('leads_f');
        const destino = '#/leads?q=' + encodeURIComponent(q);
        if (location.hash === destino) this.navegar(); else location.hash = destino;
      }
    };
    $('#btn-perfil').onclick = () => this.meuPerfil();
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { if (!$('#modal-fundo').classList.contains('hidden')) fecharModal(); else if (!$('#painel').classList.contains('hidden')) Lead.fechar(); }
    });
  },

  async navegar() {
    const h = location.hash.replace(/^#\/?/, '') || 'inicio';
    const [nome, qs] = h.split('?');
    // Portal: escolha do sistema e administração
    const portal = { inicio: () => Portal.inicio(), admin: () => Portal.admin(), modulo: p => Portal.modulo(p) };
    if (Portal.temModulo('quadros')) { portal.quadros = () => Quadros.inicio(); portal.quadro = p => Quadros.rota(p); }
    if (Portal.temModulo('fechamentos')) portal.fechamentos = p => Fechamentos.tela(p);
    if (Portal.temModulo('logistica')) { portal.logistica = p => LogisticaCRM.tela(p); portal['entrega-comprovante'] = p => LogisticaCRM.comprovante(p); }
    if (!['logistica', 'entrega-comprovante'].includes(nome)) { if (typeof Logistica !== 'undefined') Logistica.parar(); document.getElementById('portal-vista')?.classList.remove('lg-largo'); }
    if (Portal.ehAdmin()) portal.seguranca = p => Seguranca.tela(p);
    if (nome !== 'quadro') { Quadros.fecharCartao(false); Quadros.sairDoQuadro(); Quadros.vista(); }
    if (portal[nome] || !Portal.temModulo('comercial')) {
      this.recarregar = null; $('#chat-botao').classList.add('hidden'); $('#chat').classList.add('hidden');
      try { await (portal[nome] || portal.inicio)(new URLSearchParams(qs || '')); }
      catch (e) { erro(e); }
      return;
    }
    $('#portal').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#chat-botao').classList.remove('hidden');
    const rota = this.rotas[nome] || this.rotas.dashboard;
    $$('.menu a').forEach(a => a.classList.toggle('ativo', a.dataset.rota === (this.rotas[nome] ? nome : 'dashboard')));
    $('#titulo-pagina').textContent = rota.titulo;
    $('#btn-novo-lead').classList.toggle('hidden', nome !== 'leads');
    $('#sidebar').classList.remove('aberta');
    this.recarregar = null;
    try { await rota.fn(new URLSearchParams(qs || '')); }
    catch (e) { erro(e); $('#vista').innerHTML = '<div class="vazio">Não foi possível carregar esta tela.</div>'; }
  }
};

App.iniciar();
