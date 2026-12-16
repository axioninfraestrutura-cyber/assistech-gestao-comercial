// Assistente comercial (chat no canto da tela) — conversa com o Claude pela Edge Function "assistente"
const Chat = {
  msgs: JSON.parse(sessionStorage.getItem('chat_msgs') || '[]'),
  ocupado: false,
  sugestoes: [
    'Quais são os 10 leads mais qualificados que ainda não foram trabalhados?',
    'Quais follow-ups estão vencidos?',
    'Resumo do funil e da qualificação da base',
    'O que tenho na agenda nesta semana?',
    'Monte um roteiro de ligação para uma indústria do PIM',
  ],

  iniciar() {
    $('#chat-botao').classList.remove('hidden');
    $('#chat-botao').onclick = () => this.abrir();
    $('#chat-fechar').onclick = () => this.fechar();
    $('#chat-limpar').onclick = () => { this.msgs = []; this.salvar(); this.render(); };
    const txt = $('#chat-texto');
    txt.oninput = () => { txt.style.height = 'auto'; txt.style.height = Math.min(txt.scrollHeight, 140) + 'px'; };
    txt.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-form').requestSubmit(); } };
    $('#chat-form').onsubmit = e => { e.preventDefault(); this.enviar(txt.value); };
    this.render();
  },
  abrir() { $('#chat').classList.remove('hidden'); $('#chat-botao').classList.add('hidden'); $('#chat-texto').focus(); this.rolar(); },
  fechar() { $('#chat').classList.add('hidden'); $('#chat-botao').classList.remove('hidden'); },
  salvar() { sessionStorage.setItem('chat_msgs', JSON.stringify(this.msgs.slice(-40))); },
  rolar() { const m = $('#chat-msgs'); m.scrollTop = m.scrollHeight; },

  // Markdown simples e seguro (o texto é escapado antes)
  formatar(t) {
    let h = esc(t);
    h = h.replace(/```([\s\S]*?)```/g, (_, c) => `<pre>${c.trim()}</pre>`);
    h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
    h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    h = h.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    h = h.replace(/^#{1,4} (.+)$/gm, '<strong class="chat-tit">$1</strong>');
    h = h.replace(/(?:^|\n)((?:\s*(?:[-•]|\d+\.) .+(?:\n|$))+)/g, (_, bloco) => {
      const itens = bloco.trim().split('\n').map(li => `<li>${li.replace(/^\s*(?:[-•]|\d+\.) /, '')}</li>`).join('');
      return `\n<${/^\s*\d+\./.test(bloco) ? 'ol' : 'ul'}>${itens}</${/^\s*\d+\./.test(bloco) ? 'ol' : 'ul'}>\n`;
    });
    h = h.replace(/\bID:?\s*#?(\d{1,7})\b/g, '<a class="link" data-chat-lead="$1">ID $1</a>');
    h = h.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>').replace(/<br>(<\/?(?:ul|ol|li|pre))/g, '$1').replace(/(<\/(?:ul|ol|pre)>)<br>/g, '$1');
    return h;
  },

  render() {
    const box = $('#chat-msgs');
    box.innerHTML = this.msgs.length ? this.msgs.map(m => `<div class="chat-msg ${m.role === 'user' ? 'eu' : 'ia'} ${m.erro ? 'erro' : ''}">${m.role === 'user' ? esc(m.content).replace(/\n/g, '<br>') : this.formatar(m.content)}</div>`).join('')
      : `<div class="chat-boas-vindas"><img src="assets/simbolo.svg" alt=""><strong>Olá, ${esc((Estado.perfil?.nome || '').split(' ')[0])}!</strong>
         <p>Sou o assistente comercial da Assistech. Consulto os leads, a pontuação de qualificação e a agenda do sistema, e ajudo a planejar as abordagens.</p></div>`;
    if (this.ocupado) box.insertAdjacentHTML('beforeend', '<div class="chat-msg ia digitando"><span></span><span></span><span></span></div>');
    $('#chat-sugestoes').innerHTML = this.msgs.length ? '' : this.sugestoes.map(s => `<button class="chip-btn">${esc(s)}</button>`).join('');
    $$('#chat-sugestoes .chip-btn').forEach(b => b.onclick = () => this.enviar(b.textContent));
    $$('[data-chat-lead]', box).forEach(a => a.onclick = () => Lead.abrir(Number(a.dataset.chatLead)));
    $('#chat-enviar').disabled = this.ocupado;
    this.rolar();
  },

  async enviar(texto) {
    texto = (texto || '').trim();
    if (!texto || this.ocupado) return;
    $('#chat-texto').value = ''; $('#chat-texto').style.height = 'auto';
    this.msgs.push({ role: 'user', content: texto });
    this.ocupado = true; this.salvar(); this.render();
    try {
      const historico = this.msgs.filter(m => !m.erro).map(m => ({ role: m.role, content: m.content }));
      const contexto = (document.querySelector('#titulo-pagina')?.textContent || '') + (Lead.atual ? ` · ficha do lead ID ${Lead.atual.lead.id} aberta` : '');
      const { data, error } = await sb.functions.invoke('assistente', { body: { mensagens: historico, contexto } });
      let resp = data;
      if (error) {
        try { resp = await error.context.json(); } catch { resp = { erro: error.message }; }
      }
      if (resp?.erro) this.msgs.push({ role: 'assistant', content: '⚠ ' + resp.erro, erro: true });
      else {
        this.msgs.push({ role: 'assistant', content: resp?.resposta || '(sem resposta)' });
        if (resp?.alterou) { if (Lead.atual) Lead.recarregar(); else if (App.recarregar) App.recarregar(); }
      }
    } catch (e) {
      this.msgs.push({ role: 'assistant', content: '⚠ Não consegui falar com o assistente: ' + (e.message || e), erro: true });
    }
    this.ocupado = false; this.salvar(); this.render();
  },
};
