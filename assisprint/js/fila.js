// AssisPrint — Auditech: fila central (servidor de impressão) montada pelo próprio agente.
// Ligada para a empresa, o agente do servidor escolhido (opção Auditech) compartilha as impressoras de rede, e o agente de cada
// computador (sem Auditech) liga na fila do servidor para todos os usuários, tira a impressora direta do mesmo IP (guardando como
// era) e passa a impressora padrão. Assim todas as impressões passam pelo servidor: auditoria, cotas e cópias.
// Desligada (ou computador fora da lista), o agente devolve a impressora direta.
//   Equipe: auditech.cotas (ligar e escolher onde vale). Cliente: só vê.

const Fila = {
  async tela({ cid, el, recarregar }) {
    const podeMudar = ehEquipe() && pode('auditech.cotas');
    const [cli, ats] = await Promise.all([
      sb.from('clientes').select('id, fila_central, fila_servidor, fila_todos, fila_computadores, fila_aviso').eq('id', cid).single().then(chk),
      sb.from('ativos').select('id, hostname, setor, tipo, auditech_em, filas, fila_estado, ultimo_contato').eq('cliente_id', cid).then(r => r.data || []),
    ]);
    const host = a => hostCota(a.hostname);
    const comHost = ats.filter(a => host(a)).sort((a, b) => host(a).localeCompare(host(b), 'pt-BR'));
    const servidores = comHost.filter(a => a.auditech_em);
    const srv = comHost.find(a => host(a) === cli.fila_servidor);
    const lista = new Set(cli.fila_computadores || []);
    const vale = a => cli.fila_central && host(a) !== cli.fila_servidor && (cli.fila_todos || lista.has(host(a)));
    const pcs = comHost.filter(a => host(a) !== cli.fila_servidor);
    const filasSrv = srv?.filas || [];

    const situacao = a => {
      const e = a.fila_estado;
      if (!e) return vale(a) ? '<span class="selo aviso" title="O agente deste computador ainda não respondeu (precisa da versão 1.13 ou mais nova)">Aguardando o agente</span>' : '<span class="muted">—</span>';
      const quando = `<small class="muted">${audHora(e.em)}</small>`;
      if (e.erro) return `<span class="selo ct-recusado" title="${esc(e.erro)}">Atenção</span> <small>${esc(e.erro)}</small> ${quando}`;
      if (e.ligado) return `<span class="selo ok">Imprime pelo servidor</span>${e.removidas?.length ? ` <small class="muted">tirou: ${esc(e.removidas.join(', '))}</small>` : ''} ${quando}`;
      return vale(a) ? `<span class="selo aviso">Aguardando</span> ${quando}` : `<span class="muted">Imprime direto</span> ${quando}`;
    };

    el.innerHTML = `${!cli.fila_central ? `
      <div class="card card-pad ct-desligadas">
        <h3>Fila central desligada</h3>
        <p class="muted">Ligada, o próprio agente faz em cada computador o que o técnico faria à mão: liga na fila do <b>servidor de impressão</b> para todos os usuários,
          tira a impressora que imprime direto no IP e passa a impressora padrão para a do servidor. Assim todas as impressões passam pelo servidor:
          auditoria, cotas e cópias. Desligando, o agente devolve a impressora direta.</p>
        <ul class="ct-requisitos">
          <li>No servidor: agente com a opção <b>Auditech</b> marcada. Ele compartilha as impressoras de rede sozinho.</li>
          <li>Nos computadores: agente <b>sem</b> Auditech, versão 1.13 ou mais nova.</li>
          <li>Com <b>domínio</b> (Active Directory) funciona direto. Sem domínio, cada usuário precisa existir também no servidor, com a mesma senha, senão o Windows pede senha para imprimir.</li>
          <li>Comece com <b>poucos computadores</b> (opção "Só estes computadores") e, depois de testar, passe para todos.</li>
          <li>Ou ligue <b>sem nenhum automático</b>: o técnico instala as impressoras do servidor pelo app <b>AssisPrint Agente</b> (aba Impressoras), um computador por vez.</li>
        </ul>
        ${podeMudar ? '<button class="btn btn-primario" id="fc-ligar">Configurar e ligar</button>' : '<p class="muted small">Para ligar, fale com a Assistech.</p>'}
      </div>` : `
      <div class="ct-topo">
        <div class="ct-resumo">
          <span>Servidor: <b class="ct-pc-nome">${esc(cli.fila_servidor)}</b></span>
          <span>Vale para: <b>${cli.fila_todos ? 'todos os computadores' : lista.size ? `${lista.size} computador${lista.size === 1 ? '' : 'es'}` : 'só quem instalar pelo app'}</b></span>
          <span>Aviso de cota na tela: <b>${cli.fila_aviso ? 'liberado' : 'não'}</b></span>
        </div>
        <div>${podeMudar ? '<button class="btn btn-sm" id="fc-config">✎ Configurar</button> <button class="btn btn-sm" id="fc-desligar">Desligar</button>' : ''}</div>
      </div>
      ${!srv?.auditech_em ? `<p class="au-aviso">O servidor ${esc(cli.fila_servidor)} não está com o agente Auditech respondendo. Sem ele, nenhum computador muda.</p>` : ''}`}
      ${cli.fila_central || servidores.length ? `
      <div class="card">
        <div class="au-cab card-pad"><h3>Impressoras do servidor${srv ? ` ${esc(host(srv))}` : ''}</h3><span class="muted small">O agente do servidor compartilha as impressoras de rede e informa a cada 15 minutos.</span></div>
        ${filasSrv.length ? `<div class="tabela-wrap"><table class="tabela-compacta au-tabela"><thead><tr><th>Impressora</th><th>IP</th><th>Fila para os computadores</th></tr></thead><tbody>
          ${filasSrv.map(f => `<tr><td><b>${esc(f.nome)}</b></td><td>${esc(f.ip)}</td><td>${f.share ? `<span class="ct-pc-nome">\\\\${esc(host(srv))}\\${esc(f.share)}</span>` : '<span class="muted">ainda não compartilhada (o agente compartilha em até 15 minutos depois de ligar)</span>'}</td></tr>`).join('')}
        </tbody></table></div>` : `<p class="card-pad muted">${cli.fila_central ? 'O servidor ainda não informou as impressoras (precisa do agente 1.13 com Auditech).' : 'Escolha o servidor em Configurar e ligar.'}</p>`}
      </div>` : ''}
      ${cli.fila_central ? `
      <div class="card">
        <div class="au-cab card-pad"><h3>Computadores</h3><span class="muted small">Cada agente confere a cada 15 minutos e mostra aqui como ficou.</span></div>
        ${pcs.length ? `<div class="tabela-wrap"><table class="tabela-compacta au-tabela"><thead><tr><th>Computador</th><th>Setor</th><th>Na fila central</th><th>Situação</th></tr></thead><tbody>
          ${pcs.map(a => `<tr><td><b class="ct-pc-nome">${esc(host(a))}</b></td><td>${esc(a.setor || '—')}</td><td>${vale(a) ? 'Sim' : '<span class="muted">Não</span>'}</td><td>${situacao(a)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="card-pad muted">Nenhum computador com agente ainda.</p>'}
      </div>` : ''}`;

    const configurar = () => {
      const modo = cli.fila_todos ? 'todos' : lista.size ? 'lista' : cli.fila_central || !pcs.filter(a => a.id !== servidores[0]?.id).length ? 'app' : 'lista';
      const opSrv = (servidores.length ? servidores : comHost).map(a => `<option value="${esc(host(a))}" ${host(a) === (cli.fila_servidor || host(servidores[0] || {})) ? 'selected' : ''}>${esc(host(a))}${a.auditech_em ? ' (Auditech)' : ''}</option>`).join('');
      abrirModal('Fila central', `<div class="fc-form">
        <label class="fc-campo">Servidor de impressão<select id="fc-srv">${opSrv || '<option value="">Nenhum computador com agente</option>'}</select></label>
        <div class="fc-campo"><span>Vale para</span>
          <label class="fc-op"><input type="radio" name="fc-todos" value="app" ${modo === 'app' ? 'checked' : ''}> Nenhum automático: o técnico instala pelo app AssisPrint Agente (aba Impressoras)</label>
          <label class="fc-op"><input type="radio" name="fc-todos" value="0" ${modo === 'lista' ? 'checked' : ''}> Só estes computadores (para testar primeiro)</label>
          <label class="fc-op"><input type="radio" name="fc-todos" value="1" ${modo === 'todos' ? 'checked' : ''}> Todos os computadores da empresa (os novos entram sozinhos)</label>
        </div>
        <div id="fc-lista-box"><div class="fc-lista">${comHost.map(a => `<label class="fc-op" data-host="${esc(host(a))}"><input type="checkbox" value="${esc(host(a))}" ${lista.has(host(a)) ? 'checked' : ''}> <span class="ct-pc-nome">${esc(host(a))}</span> <small class="muted">${esc(a.setor || '')}</small></label>`).join('') || '<p class="muted small">Nenhum computador com agente.</p>'}</div><p class="muted small" id="fc-lista-vazia" hidden>Nenhum outro computador com o agente ainda. Instale o agente nos computadores dos funcionários e eles aparecem aqui.</p></div>
        <label class="fc-op"><input type="checkbox" id="fc-aviso" ${cli.fila_aviso !== false ? 'checked' : ''}> Liberar o aviso de cota na tela de quem imprimiu (o agente ajusta o Windows e o firewall da rede particular)</label>
        <p class="muted small">Ao salvar, cada computador muda na próxima coleta (até 15 minutos). A impressora direta só sai depois que a fila do servidor estiver ligada, e volta se você desligar.</p></div>`, {
        onSalvar: async () => {
          const servidor = $('#fc-srv').value, op = $('input[name=fc-todos]:checked').value, todos = op === '1';
          const computadores = op === '0' ? $$('#fc-lista-box input:checked').map(i => i.value).filter(h => h !== servidor) : [];
          if (!servidor) throw new Error('Escolha o servidor de impressão');
          if (op === '0' && !computadores.length) throw new Error('Marque pelo menos um computador, ou escolha outra opção em "Vale para"');
          if (todos && !cli.fila_todos && !await confirmar(`Ligar a fila central em TODOS os computadores (${pcs.length})? Em até 15 minutos cada um passa a imprimir pelo servidor ${servidor}.`)) return false;
          chk(await sb.rpc('configurar_fila', { c: cid, ligar: true, servidor, todos, computadores, aviso: $('#fc-aviso').checked }));
          toast('Fila central salva: os computadores mudam na próxima coleta (até 15 minutos)'); recarregar();
        } });
      const mostrar = () => { $('#fc-lista-box').hidden = $('input[name=fc-todos]:checked').value !== '0';
        const ls = $$('#fc-lista-box [data-host]'); ls.forEach(l => { l.hidden = l.dataset.host === $('#fc-srv').value; });
        $('#fc-lista-vazia').hidden = !ls.length || ls.some(l => !l.hidden); $('#fc-lista-box .fc-lista').hidden = ls.length > 0 && !ls.some(l => !l.hidden); };
      $$('input[name=fc-todos]').forEach(i => i.onchange = mostrar); $('#fc-srv').onchange = mostrar; mostrar();
    };
    if ($('#fc-ligar')) $('#fc-ligar').onclick = configurar;
    if ($('#fc-config')) $('#fc-config').onclick = configurar;
    if ($('#fc-desligar')) $('#fc-desligar').onclick = async () => {
      if (!await confirmar('Desligar a fila central? Em até 15 minutos cada computador volta a imprimir direto na impressora (o agente devolve a impressora como era). As impressões deixam de passar pelo servidor: sem auditoria, cotas e cópias.')) return;
      try { chk(await sb.rpc('configurar_fila', { c: cid, ligar: false, servidor: cli.fila_servidor, todos: cli.fila_todos, computadores: cli.fila_computadores || [], aviso: cli.fila_aviso })); toast('Fila central desligada'); recarregar(); } catch (e) { erro(e); }
    };
  },
};
