// AssisPrint — Auditech: cotas de impressão por setor e por computador.
// Cada setor tem uma cota de páginas P&B e outra de coloridas por mês de faturamento (zera no dia de fechamento do contrato).
// A cota do setor pode ser dividida entre os computadores (ex.: PC 1 = 200, PC 2 = 300, setor = 500).
// O vigia do agente, no servidor de impressão, recusa o documento inteiro quando passa da cota do computador OU do setor.
// O setor vem do cadastro do computador. Sem internet, o servidor libera e registra no histórico.
//   Equipe: auditech.ver (ver), auditech.cotas (ligar e dividir as cotas), auditech.liberar (liberar páginas extras)
//   Cliente: portal.auditech (ver), portal.cotas (gestor: dividir as cotas, liberar extras e exceções)

const EV_COTA = {
  bloqueio: ['Recusado', 'ct-recusado', 'a cota acabou'],
  offline: ['Liberado sem internet', 'aviso', 'o servidor estava sem saldo atualizado'],
  sem_paginas: ['Liberado sem contar', 'aviso', 'o driver não informou as páginas antes de imprimir'],
};
// início do mês de faturamento atual (mesma regra da fatura e do banco: dia de fechamento, no máximo 28)
function inicioPeriodoCota(dia) {
  const d = Math.min(Math.max(+dia || 1, 1), 28), h = new Date();
  return h.getDate() >= d ? new Date(h.getFullYear(), h.getMonth(), d) : new Date(h.getFullYear(), h.getMonth() - 1, d);
}
const isoDataCota = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hostCota = h => String(h || '').replace(/^\\+/, '').split('.')[0].toUpperCase();

const Cotas = {
  pode() {
    const equipe = ehEquipe();
    return {
      editar: equipe ? pode('auditech.cotas') : pode('portal.cotas'),
      liberar: equipe ? pode('auditech.liberar') || pode('auditech.cotas') : pode('portal.cotas'),
      ligar: equipe && pode('auditech.cotas'),
    };
  },

  async tela({ cid, el, recarregar }) {
    const p = this.pode();
    const [cli, saldo, saldoPc, ats, exc, evs, extras] = await Promise.all([
      sb.from('clientes').select('id, nome, cotas_ligadas, cotas_desconhecidos, franquia_pb, franquia_cor, dia_fechamento, modalidade').eq('id', cid).single().then(chk),
      sb.rpc('cotas_saldo', { c: cid }).then(chk),
      sb.rpc('cotas_saldo_computador', { c: cid }).then(chk),
      sb.from('ativos').select('hostname, setor, auditech_em').eq('cliente_id', cid).then(r => r.data || []),
      sb.from('cotas_excecoes').select('*').eq('cliente_id', cid).order('usuario').then(chk),
      sb.from('cota_eventos').select('*').eq('cliente_id', cid).order('em', { ascending: false }).limit(200).then(chk),
      sb.from('cotas_extras').select('*').eq('cliente_id', cid).order('criado_em', { ascending: false }).limit(100).then(chk),
    ]);
    const ini = saldo?.[0]?.periodo_de ? new Date(saldo[0].periodo_de + 'T12:00') : inicioPeriodoCota(cli.dia_fechamento);
    const fim = new Date(ini.getFullYear(), ini.getMonth() + 1, ini.getDate() - 1);
    const periodoDe = isoDataCota(ini), diaZera = Math.min(Math.max(+cli.dia_fechamento || 1, 1), 28);
    const extrasMes = (extras || []).filter(x => x.periodo_de === periodoDe);
    // as cotas só funcionam no servidor de impressão com o agente e a opção Auditech marcada
    const servAud = ats.some(a => a.auditech_em && Date.now() - new Date(a.auditech_em) < 2 * 3600e3);
    const vazio = { limite_pb: null, limite_cor: null, extra_pb: 0, extra_cor: 0, usado_pb: 0, usado_cor: 0 };

    // computadores: os cadastrados (com o setor) e os que têm cota ou impressões no mês
    const pcs = new Map();
    for (const a of ats) { const h = hostCota(a.hostname); if (h) pcs.set(h, { ...vazio, computador: h, setor: a.setor || null }); }
    for (const s of saldoPc || []) pcs.set(s.computador, { ...(pcs.get(s.computador) || { setor: null }), ...s });
    // setores: os que têm cota, impressões ou extras no mês e os dos computadores
    const porSetor = new Map((saldo || []).map(s => [s.setor, { ...s, pcs: [] }]));
    const semSetor = [];
    for (const c of pcs.values()) {
      if (!c.setor) { semSetor.push(c); continue; }
      if (!porSetor.has(c.setor)) porSetor.set(c.setor, { ...vazio, setor: c.setor, pcs: [] });
      porSetor.get(c.setor).pcs.push(c);
    }
    const setores = [...porSetor.values()].sort((a, b) => a.setor.localeCompare(b.setor, 'pt-BR'));
    setores.forEach(s => s.pcs.sort((a, b) => a.computador.localeCompare(b.computador)));
    const somaPb = setores.reduce((t, s) => t + (s.limite_pb || 0), 0), somaCor = setores.reduce((t, s) => t + (s.limite_cor || 0), 0);
    const bloqueiosMes = (evs || []).filter(e => e.tipo === 'bloqueio' && new Date(e.em) >= ini).length;
    const extrasPag = extrasMes.reduce((t, x) => t + x.pb + x.cor, 0);

    const barra = (usado, limite, extra) => {
      if (limite === null || limite === undefined) return `<div class="ct-cota ct-livre"><b>${fmtNum(usado)}</b><small>sem limite</small></div>`;
      const total = limite + (extra || 0), pct = total ? Math.min(100, Math.round(usado * 100 / total)) : 100, resta = total - usado;
      const cls = resta <= 0 ? 'esgotada' : pct >= 80 ? 'alerta' : '';
      return `<div class="ct-cota ${cls}"><div class="ct-cota-num"><b>${fmtNum(usado)}</b> de ${fmtNum(total)}${extra ? ` <span class="ct-extra" title="${fmtNum(limite)} da cota + ${fmtNum(extra)} extra">+${fmtNum(extra)} extra</span>` : ''}</div>
        <div class="au-barra"><i style="width:${Math.max(2, pct)}%"></i></div><small>${total === 0 ? 'não liberado' : resta <= 0 ? 'esgotada' : `restam ${fmtNum(resta)}`}</small></div>`;
    };
    const temLimite = x => x.limite_pb !== null || x.limite_cor !== null;
    // divisão do setor entre os computadores: soma das cotas das máquinas e aviso se passar da cota do setor
    const divisao = s => {
      const comCota = s.pcs.filter(temLimite);
      if (!comCota.length) return s.pcs.length ? '<small class="muted">cota não dividida entre os computadores</small>' : '';
      const dPb = comCota.reduce((t, c) => t + (c.limite_pb || 0), 0), dCor = comCota.reduce((t, c) => t + (c.limite_cor || 0), 0);
      const passa = (s.limite_pb !== null && dPb > s.limite_pb) || (s.limite_cor !== null && dCor > s.limite_cor);
      return `<small class="${passa ? 'ct-passou' : 'muted'}">dividido: ${fmtNum(dPb)} P&B · ${fmtNum(dCor)} cor${passa ? ' (passa da cota do setor)' : ''}</small>`;
    };
    // páginas já usadas de uma extra: o que passou da cota (do computador e do setor dela) e as outras extras não cobrem
    const usoExtra = r => {
      const alvos = [r.computador ? pcs.get(r.computador) : null, porSetor.get(r.setor)].filter(Boolean);
      const uso = t => Math.min(r[t] || 0, Math.max(0, ...alvos.map(s => {
        const lim = s['limite_' + t]; if (lim === null || lim === undefined) return 0;
        return (s['usado_' + t] || 0) - lim - ((s['extra_' + t] || 0) - (r[t] || 0));
      })));
      return { pb: uso('pb'), cor: uso('cor') };
    };
    const acoes = (tipo, chave, x) => `${p.editar ? `<button class="btn btn-sm" data-editar="${tipo}|${esc(chave)}">✎ Cota</button>` : ''}${p.liberar && temLimite(x) ? `<button class="btn btn-sm" data-extra="${tipo}|${esc(chave)}">+ Extra</button>` : ''}`;
    const linhaPc = c => `<tr class="ct-pc"><td><span class="ct-pc-nome">↳ ${esc(c.computador)}</span></td><td>${barra(c.usado_pb, c.limite_pb, c.extra_pb)}</td><td>${barra(c.usado_cor, c.limite_cor, c.extra_cor)}</td><td class="ct-acoes">${acoes('pc', c.computador, c)}</td></tr>`;

    el.innerHTML = !cli.cotas_ligadas ? `
      <div class="card card-pad ct-desligadas">
        <h3>Cotas desligadas</h3>
        <p class="muted">Com as cotas ligadas, cada setor recebe um limite de páginas preto e branco e coloridas por mês de faturamento
          (de ${fmtData(ini)} a ${fmtData(fim)}, zerando todo dia ${diaZera}), e esse limite pode ser dividido entre os computadores do setor.
          Quando a cota acaba, o servidor de impressão recusa o documento inteiro e avisa na tela de quem imprimiu.</p>
        <ul class="ct-requisitos">
          <li>O agente AssisPrint precisa estar no <b>servidor de impressão</b> com a opção <b>Auditech</b> marcada.</li>
          <li>Todos os computadores precisam imprimir pelas filas do servidor (impressão direta no IP da impressora não passa pela cota).</li>
          <li>O setor de cada computador vem do cadastro do computador em <b>Equipamentos</b>.</li>
        </ul>
        ${p.ligar ? '<button class="btn btn-primario" id="ct-ligar">Ligar cotas para esta empresa</button>' : '<p class="muted small">Para ligar as cotas, fale com a Assistech.</p>'}
      </div>` : `
      <div class="ct-topo">
        <div class="ct-resumo">
          <span>Mês de faturamento <b>${fmtData(ini)} a ${fmtData(fim)}</b> (zera no dia ${diaZera})</span>
          <span>Distribuído <b>${fmtNum(somaPb)}</b> P&B${cli.franquia_pb ? ` de ${fmtNum(cli.franquia_pb)}` : ''} · <b>${fmtNum(somaCor)}</b> cor${cli.franquia_cor ? ` de ${fmtNum(cli.franquia_cor)}` : ''}</span>
          <span><b>${fmtNum(bloqueiosMes)}</b> recusado${bloqueiosMes === 1 ? '' : 's'} no mês</span>
          <span><b>${fmtNum(extrasPag)}</b> páginas extras</span>
        </div>
        ${p.ligar ? '<button class="btn btn-sm" id="ct-desligar">Desligar cotas</button>' : ''}
      </div>
      ${!servAud ? `<p class="au-aviso">Nenhum servidor de impressão com o Auditech deu notícias nas últimas 2 horas: as cotas não estão sendo conferidas.
        O limite só funciona no computador que tem o agente com a opção <b>Auditech</b> marcada e por onde todos imprimem (o servidor de impressão).</p>` : ''}
      ${cli.franquia_pb && somaPb > cli.franquia_pb ? `<p class="au-aviso">As cotas P&B somam ${fmtNum(somaPb)} páginas, acima da franquia de ${fmtNum(cli.franquia_pb)}: o que passar da franquia é cobrado como excedente.</p>` : ''}
      ${cli.franquia_cor && somaCor > cli.franquia_cor ? `<p class="au-aviso">As cotas coloridas somam ${fmtNum(somaCor)} páginas, acima da franquia de ${fmtNum(cli.franquia_cor)}: o que passar da franquia é cobrado como excedente.</p>` : ''}
      ${semSetor.length ? `<p class="au-aviso">${semSetor.length} computador${semSetor.length > 1 ? 'es' : ''} sem setor (${semSetor.map(c => esc(c.computador)).join(', ')}): só vale a cota do próprio computador, se houver. Defina o setor no cadastro do computador.</p>` : ''}
      <div class="card ct-setores">
        <div class="au-cab card-pad"><h3>Setores e computadores</h3><span class="muted small">Vale a cota que acabar primeiro: a do computador ou a do setor. Em branco = sem limite.</span></div>
        ${setores.length || semSetor.length ? `<div class="tabela-wrap"><table class="tabela-compacta ct-tabela"><thead><tr><th>Setor / computador</th><th>Preto e branco</th><th>Colorido</th><th></th></tr></thead><tbody>
          ${setores.map(s => `<tr class="ct-setor"><td><b>${esc(s.setor)}</b>${divisao(s)}</td><td>${barra(s.usado_pb, s.limite_pb, s.extra_pb)}</td><td>${barra(s.usado_cor, s.limite_cor, s.extra_cor)}</td>
            <td class="ct-acoes">${acoes('setor', s.setor, s)}</td></tr>${s.pcs.map(linhaPc).join('')}`).join('')}
          ${semSetor.length ? `<tr class="ct-setor"><td><b class="muted">Sem setor</b></td><td></td><td></td><td></td></tr>${semSetor.map(linhaPc).join('')}` : ''}
        </tbody></table></div>` : '<p class="card-pad muted">Nenhum computador ainda. Cadastre os computadores e o setor de cada um em Equipamentos.</p>'}
      </div>
      <div class="card card-pad ct-desc">
        <div class="au-cab"><h3>Computadores sem o agente</h3>${p.editar ? `<button class="btn btn-sm${cli.cotas_desconhecidos ? '' : ' btn-primario'}" id="ct-desc">${cli.cotas_desconhecidos ? 'Liberar' : 'Bloquear'}</button>` : ''}</div>
        <p class="ct-desc-estado"><span class="selo ${cli.cotas_desconhecidos ? 'ct-recusado' : 'aviso'}">${cli.cotas_desconhecidos ? 'Bloqueados' : 'Liberados'}</span>
          ${cli.cotas_desconhecidos ? 'Computador que não tem o agente AssisPrint (ex.: notebook pessoal de visitante) tem o documento recusado na hora pelo servidor de impressão, com aviso na tela. As pessoas de "Nunca bloquear" continuam imprimindo.'
            : 'Computador que não tem o agente AssisPrint (ex.: notebook pessoal de visitante) imprime pelo servidor sem limite.'}</p>
        <p class="muted small">Vale para quem imprime pela fila do servidor. Quem imprime direto no IP da impressora não passa pelo servidor: para fechar essa porta, deixe a impressora aceitar só o IP do servidor (lista de controle de acesso ou filtro de IP, na página de configuração da impressora).</p>
      </div>
      <div class="ct-grade">
        <div class="card card-pad">
          <div class="au-cab"><h3>Nunca bloquear</h3>${p.editar ? '<button class="btn btn-sm" id="ct-exc-nova">+ Pessoa</button>' : ''}</div>
          <p class="muted small">Pessoas que imprimem sempre, mesmo com a cota esgotada (ex.: diretoria). Use o nome de usuário do Windows.</p>
          ${exc.length ? `<ul class="ct-lista">${exc.map(x => `<li><b>${esc(x.usuario)}</b>${x.motivo ? `<small>${esc(x.motivo)}</small>` : ''}${p.editar ? `<button class="btn-icone" data-exc-apagar="${x.id}" title="Remover">✕</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Ninguém.</p>'}
        </div>
        <div class="card card-pad">
          <h3>Extras deste mês</h3>
          ${extrasMes.length ? `<ul class="ct-lista">${extrasMes.map(x => `<li><b>${esc(x.computador || x.setor)}</b> ${[x.pb ? `+${fmtNum(x.pb)} P&B` : '', x.cor ? `+${fmtNum(x.cor)} cor` : ''].filter(Boolean).join(' · ')}
            <small>${x.computador ? (x.setor && x.setor !== 'Sem setor' ? `computador do setor ${esc(x.setor)} · ` : 'computador sem setor · ') : ''}${esc(x.criado_por_nome || '')} em ${fmtDataHora(x.criado_em)}${x.motivo ? ' · ' + esc(x.motivo) : ''}${(() => { const u = usoExtra(x); return u.pb || u.cor ? ` · já usadas: ${[u.pb ? `${fmtNum(u.pb)} P&B` : '', u.cor ? `${fmtNum(u.cor)} cor` : ''].filter(Boolean).join(' e ')}` : ''; })()}</small>${p.editar ? `<span class="ct-extra-acoes"><button class="btn-icone" data-extra-editar="${x.id}" title="Mudar a quantidade">✎</button>${usoExtra(x).pb || usoExtra(x).cor ? '' : `<button class="btn-icone" data-extra-apagar="${x.id}" title="Cancelar extra (ainda não foi usada)">✕</button>`}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Nenhuma página extra liberada neste mês.</p>'}
        </div>
      </div>
      <div class="card ct-historico">
        <div class="au-cab card-pad"><h3>Documentos recusados</h3><span class="muted small">e liberados sem contar. Todas as impressões ficam na aba Impressões.</span></div>
        ${evs.length ? `<div class="tabela-wrap"><table class="tabela-compacta au-tabela"><thead><tr><th>Data e hora</th><th>O que aconteceu</th><th>Pessoa</th><th>Computador</th><th>Setor</th><th>Documento</th><th class="num">Folhas</th><th>Cota</th><th class="num">Restavam</th><th>Aviso na tela</th></tr></thead><tbody>
          ${evs.map(e => { const [rot, cls, dica] = EV_COTA[e.tipo] || [e.tipo, '', '']; return `<tr><td class="au-hora">${audHora(e.em)}</td><td><span class="selo ${cls}" title="${esc(dica)}">${rot}</span>${e.cor ? ' <small class="muted">cor</small>' : ''}</td>
            <td><b>${esc(audPessoa(e.usuario) || '—')}</b></td><td>${esc(e.computador || '—')}</td><td>${esc(e.setor || '—')}</td><td class="au-doc" title="${esc(e.documento || '')}">${esc(e.documento || '—')}</td>
            <td class="num">${e.paginas ? fmtNum(e.paginas * Math.max(1, e.copias || 1)) : '—'}</td><td>${e.tipo !== 'bloqueio' ? '—' : e.limite === 'computador' ? 'do computador' : e.limite === 'desconhecido' ? 'computador sem o agente' : 'do setor'}</td><td class="num">${e.saldo ?? '—'}</td>
            <td>${e.tipo !== 'bloqueio' ? '—' : e.aviso_entregue ? 'entregue' : '<span class="muted" title="O Windows do computador não aceitou a mensagem. O TI pode liberar (AllowRemoteRPC).">não entregue</span>'}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<p class="card-pad muted">Nenhum documento recusado até agora.</p>'}
      </div>`;

    const ligar = async v => {
      if (!v && !await confirmar('Desligar as cotas desta empresa? O servidor de impressão volta a imprimir tudo, sem limite.')) return;
      chk(await sb.rpc('ligar_cotas', { c: cid, ligar: v }));
      toast(v ? 'Cotas ligadas: o servidor de impressão começa a conferir na próxima coleta (até 15 minutos)' : 'Cotas desligadas'); recarregar();
    };
    if ($('#ct-ligar')) $('#ct-ligar').onclick = () => ligar(true).catch(erro);
    if ($('#ct-desligar')) $('#ct-desligar').onclick = () => ligar(false).catch(erro);
    if ($('#ct-desc')) $('#ct-desc').onclick = async () => {
      const bloquear = !cli.cotas_desconhecidos;
      if (bloquear && !await confirmar('Bloquear os computadores sem o agente? Qualquer computador que não tenha o agente AssisPrint deixa de imprimir pelo servidor na hora. Confira antes se todos os computadores da empresa já têm o agente.')) return;
      try { chk(await sb.rpc('configurar_desconhecidos', { c: cid, bloquear }));
        toast(bloquear ? 'Computadores sem o agente bloqueados: vale no servidor de impressão na hora' : 'Computadores sem o agente liberados'); recarregar(); } catch (e) { erro(e); }
    };

    // alvo de um botão: setor ou computador
    const alvo = v => {
      const [tipo, chave] = v.split(/\|(.*)/s);
      if (tipo === 'pc') { const c = pcs.get(chave); return { tipo, nome: `computador ${c.computador}`, x: c, setor: c.setor }; }
      const s = porSetor.get(chave); return { tipo, nome: `setor ${s.setor}`, x: s, setor: s.setor };
    };
    // painel pequeno que abre embaixo do botão (no lugar da janela): uma barra deslizante por campo, do mínimo permitido em diante
    const arred = n => Math.ceil(n / 10) * 10;
    const fecharPainel = () => { $$('.ct-painel-tr, .ct-painel-li', el).forEach(n => n.remove()); $$('[data-aberto]', el).forEach(b => delete b.dataset.aberto); };
    const painel = (botao, { titulo, campos, extra = '', nota = '', salvar = 'Salvar', onSalvar }) => {
      const jaAberto = botao.dataset.aberto === '1';
      fecharPainel(); if (jaAberto) return;
      botao.dataset.aberto = '1';
      const corpo = `<div class="ct-painel"><b class="ct-painel-tit">${titulo}</b>
        <div class="ct-painel-campos">${campos.map(c => `<div class="ct-faixa" data-campo="${c.id}">
          <div class="ct-faixa-cab"><span>${c.nome}</span><span class="ct-faixa-val"><button type="button" class="btn-icone" data-passo="-1" title="Uma página a menos">−</button><b data-val></b><button type="button" class="btn-icone" data-passo="1" title="Uma página a mais">+</button></span></div>
          <input type="range" min="${c.min}" max="${Math.max(c.max, c.valor || 0)}" step="1" value="${c.valor ?? c.min}" aria-label="${c.nome}">
          <div class="ct-faixa-pe"><small>${c.dicaMin ?? `mínimo ${fmtNum(c.min)}`}</small>${c.livre ? `<label class="ct-livre-ck"><input type="checkbox" data-livre ${c.valor === null ? 'checked' : ''}> sem limite</label>` : ''}</div></div>`).join('')}</div>
        ${extra}${nota ? `<p class="muted small ct-painel-nota">${nota}</p>` : ''}
        <div class="ct-painel-pe"><button type="button" class="btn btn-sm" data-cancelar>Cancelar</button><button type="button" class="btn btn-sm btn-primario" data-salvar>${salvar}</button></div></div>`;
      const tr = botao.closest('tr'), no = document.createElement(tr ? 'tr' : 'li');
      if (tr) { no.className = 'ct-painel-tr'; no.innerHTML = `<td colspan="4">${corpo}</td>`; tr.after(no); }
      else { no.className = 'ct-painel-li'; no.innerHTML = corpo; botao.closest('li').after(no); }
      const parte = c => { const f = no.querySelector(`[data-campo="${c.id}"]`); return { f, r: f.querySelector('input[type=range]'), lv: f.querySelector('[data-livre]') }; };
      // campo que a pessoa não mexeu fica como estava (ex.: cota já abaixo do impresso, salva só o outro campo)
      const valor = c => { const { f, r, lv } = parte(c); if (c.travado) return null; if (!f.dataset.mexeu) return c.valor; return lv && lv.checked ? null : +r.value; };
      const mostrar = () => campos.forEach(c => {
        const { f, r, lv } = parte(c), livre = !!(lv && lv.checked), v = valor(c);
        r.disabled = livre || !!c.travado; f.classList.toggle('ct-faixa-off', r.disabled);
        f.querySelectorAll('[data-passo]').forEach(b => b.disabled = r.disabled);
        f.querySelector('[data-val]').textContent = c.travado ? (c.textoTravado || '—') : v === null ? 'sem limite' : fmtNum(v) + (v < c.min ? ' (abaixo do impresso)' : '');
      });
      campos.forEach(c => {
        const { f, r, lv } = parte(c), mexeu = () => { f.dataset.mexeu = '1'; mostrar(); };
        r.addEventListener('input', mexeu); if (lv) lv.addEventListener('change', mexeu);
        f.querySelectorAll('[data-passo]').forEach(b => b.onclick = () => { const n = +r.value + +b.dataset.passo; if (n > +r.max) r.max = n; if (n >= +r.min) r.value = n; mexeu(); });
      });
      mostrar();
      no.querySelector('[data-cancelar]').onclick = fecharPainel;
      const bs = no.querySelector('[data-salvar]');
      bs.onclick = async () => {
        bs.disabled = true;
        try { await onSalvar(Object.fromEntries(campos.map(c => [c.id, valor(c)])), no); } catch (e) { erro(e); } finally { bs.disabled = false; }
      };
      no.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    $$('[data-editar]', el).forEach(b => b.onclick = () => {
      const a = alvo(b.dataset.editar), x = a.x, s = a.tipo === 'pc' && a.setor ? porSetor.get(a.setor) : null;
      const dica = a.tipo === 'pc'
        ? `Parte da cota do setor que este computador pode usar.${s ? ` O setor ${esc(a.setor)} tem ${s.limite_pb ?? 'sem limite de'} P&B e ${s.limite_cor ?? 'sem limite de'} coloridas.` : ''}`
        : `Total do setor no mês: depois dá para dividir entre os computadores (✎ Cota em cada um).${cli.franquia_pb ? ` A franquia do contrato é de ${fmtNum(cli.franquia_pb)} P&B${cli.franquia_cor ? ` e ${fmtNum(cli.franquia_cor)} coloridas` : ''}.` : ''}`;
      // mínimo: o que já foi impresso no mês (descontadas as extras). Cota no mínimo = para de imprimir até o mês zerar
      const quem = a.tipo === 'pc' ? 'este computador' : 'este setor';
      const min = t => Math.max(0, (x['usado_' + t] || 0) - (x['extra_' + t] || 0));
      const teto = t => arred(Math.max(a.tipo === 'pc' && s && s['limite_' + t] !== null ? s['limite_' + t] : cli['franquia_' + t] || 0, (x['limite_' + t] || 0) * 2, min(t) + 100, 100));
      const campo = (t, nome) => ({ id: t, nome, min: min(t), max: teto(t), valor: x['limite_' + t], livre: true,
        dicaMin: `mínimo ${fmtNum(min(t))} (já impresso${x['extra_' + t] && x['usado_' + t] > min(t) ? `; ${fmtNum(x['usado_' + t] - min(t))} pelas extras` : ''})` });
      painel(b, { titulo: `Cota do ${esc(a.nome)} por mês`, campos: [campo('pb', 'Preto e branco'), campo('cor', 'Coloridas')],
        nota: `Com a cota no mínimo, ${quem} para de imprimir até o mês zerar, depois de ${fmtData(fim)}. ${dica}`,
        onSalvar: async v => {
          [['pb', 'preto e branco'], ['cor', 'colorida']].forEach(([t, nome]) => { if (v[t] !== null && v[t] !== x['limite_' + t] && v[t] < min(t)) throw new Error(`A cota ${nome} não pode ficar abaixo de ${fmtNum(min(t))}: é o que já foi impresso neste mês`); });
          const base = { cliente_id: cid, limite_pb: v.pb, limite_cor: v.cor, atualizado_em: new Date().toISOString(), atualizado_por: Est.eu.nome };
          if (a.tipo === 'pc') {
            if (v.pb === null && v.cor === null) chk(await sb.from('cotas_computador').delete().eq('cliente_id', cid).eq('computador', x.computador));
            else chk(await sb.from('cotas_computador').upsert({ ...base, computador: x.computador }, { onConflict: 'cliente_id,computador' }));
          } else chk(await sb.from('cotas_setor').upsert({ ...base, setor: x.setor }, { onConflict: 'cliente_id,setor' }));
          toast('Cota salva: vale no servidor de impressão na hora'); recarregar();
        } });
    });
    $$('[data-extra]', el).forEach(b => b.onclick = () => {
      const a = alvo(b.dataset.extra), x = a.x;
      // já tem extra neste mês: abre a mesma, com a barra no que já foi liberado (ex.: 100 → arrasta para 200)
      const ja = extrasMes.filter(e => a.tipo === 'pc' ? e.computador === x.computador : !e.computador && e.setor === x.setor).sort((p, q) => String(q.criado_em).localeCompare(String(p.criado_em)))[0];
      if (ja) return editarExtra(b, ja);
      const campo = (t, nome) => ({ id: t, nome, min: 0, max: arred(Math.max(100, x['limite_' + t] || 0)), valor: 0, travado: x['limite_' + t] === null, textoTravado: 'sem limite',
        dicaMin: x['limite_' + t] === null ? 'não tem cota, não precisa de extra' : 'arraste para liberar' });
      painel(b, { titulo: `Páginas extras para o ${esc(a.nome)}`, salvar: 'Liberar', campos: [campo('pb', 'Preto e branco'), campo('cor', 'Coloridas')],
        extra: `<label class="ct-painel-motivo">Motivo <input data-motivo maxlength="200" placeholder="ex.: fechamento do mês, pedido da Maria"></label>`,
        nota: `Vale só até ${fmtData(fim)} (fim deste mês de faturamento).${a.tipo === 'pc' ? ' As extras do computador também somam na cota do setor dele.' : ''}`,
        onSalvar: async (v, no) => {
          const pb = v.pb || 0, cor = v.cor || 0;
          if (!pb && !cor) throw new Error('Arraste a barra para escolher quantas páginas liberar');
          chk(await sb.from('cotas_extras').insert({ cliente_id: cid, setor: a.setor || 'Sem setor', computador: a.tipo === 'pc' ? x.computador : null, pb, cor,
            motivo: no.querySelector('[data-motivo]').value.trim() || null, periodo_de: periodoDe, criado_por_nome: Est.eu.nome }));
          toast('Páginas extras liberadas: valem no servidor de impressão na hora'); recarregar();
        } });
    });
    if ($('#ct-exc-nova')) $('#ct-exc-nova').onclick = () => abrirModal('Nunca bloquear esta pessoa', `<div class="grid-form">
      <label class="campo">Usuário do Windows<input id="ct-eusu" maxlength="80" placeholder="ex.: maria.silva"></label>
      <label class="campo">Motivo<input id="ct-emot" maxlength="200" placeholder="ex.: diretoria"></label>
      <p class="muted small campo-largo">O nome de usuário aparece na aba Impressões, na coluna Pessoa.</p></div>`, {
      onSalvar: async () => {
        const usuario = $('#ct-eusu').value.trim().split('\\').pop().toLowerCase();
        if (!usuario) { toast('Informe o usuário do Windows', 'erro'); return false; }
        chk(await sb.from('cotas_excecoes').upsert({ cliente_id: cid, usuario, motivo: $('#ct-emot').value.trim() || null, criado_por_nome: Est.eu.nome }, { onConflict: 'cliente_id,usuario' }));
        toast('Pessoa liberada das cotas'); recarregar();
      } });
    $$('[data-exc-apagar]', el).forEach(b => b.onclick = async () => {
      if (!await confirmar('Remover esta pessoa da lista? Ela volta a seguir as cotas.')) return;
      try { chk(await sb.from('cotas_excecoes').delete().eq('id', +b.dataset.excApagar)); recarregar(); } catch (e) { erro(e); }
    });
    $$('[data-extra-editar]', el).forEach(b => b.onclick = () => { const r = extrasMes.find(e => e.id === +b.dataset.extraEditar); if (r) editarExtra(b, r); });
    function editarExtra(b, r) {
      const m = usoExtra(r);
      const campo = (t, nome) => ({ id: t, nome, min: m[t], max: arred(Math.max(200, r[t] * 3)), valor: r[t], dicaMin: m[t] ? `mínimo ${fmtNum(m[t])} (já usadas)` : 'nenhuma usada ainda' });
      painel(b, { titulo: `Páginas extras do ${r.computador ? 'computador ' + esc(r.computador) : 'setor ' + esc(r.setor)}`, campos: [campo('pb', 'Preto e branco'), campo('cor', 'Coloridas')],
        nota: `Já liberadas neste mês: ${[r.pb ? fmtNum(r.pb) + ' P&B' : '', r.cor ? fmtNum(r.cor) + ' coloridas' : ''].filter(Boolean).join(' e ') || 'nenhuma'}. Arraste para mais (liberar mais páginas) ou para menos. ` + (m.pb || m.cor ? 'Como já foi usada, esta extra não pode ser apagada: só ajustada, até o que já foi usado.' : 'Ainda não foi usada: dá para mudar à vontade ou cancelar (✕).'),
        onSalvar: async v => {
          if (v.pb < m.pb || v.cor < m.cor) throw new Error('A extra não pode ficar abaixo do que já foi usado');
          if (!v.pb && !v.cor) throw new Error('Para tirar todas as páginas, cancele a extra (✕)');
          chk(await sb.from('cotas_extras').update({ pb: v.pb, cor: v.cor }).eq('id', r.id));
          toast('Páginas extras ajustadas: vale no servidor de impressão na hora'); recarregar();
        } });
    }
    $$('[data-extra-apagar]', el).forEach(b => b.onclick = async () => {
      if (!await confirmar('Cancelar estas páginas extras? O saldo diminui.')) return;
      try { chk(await sb.from('cotas_extras').delete().eq('id', +b.dataset.extraApagar)); recarregar(); } catch (e) { erro(e); }
    });
  },
};
