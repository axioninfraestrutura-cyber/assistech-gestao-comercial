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
    $$('[data-editar]', el).forEach(b => b.onclick = () => {
      const a = alvo(b.dataset.editar), x = a.x;
      const dica = a.tipo === 'pc'
        ? `Parte da cota do setor que este computador pode usar. ${a.setor && porSetor.get(a.setor) ? `O setor ${esc(a.setor)} tem ${porSetor.get(a.setor).limite_pb ?? 'sem limite de'} P&B e ${porSetor.get(a.setor).limite_cor ?? 'sem limite de'} coloridas.` : ''}`
        : `Total do setor no mês. Depois você pode dividir entre os computadores (✎ Cota em cada um).${cli.franquia_pb ? ` A franquia do contrato é de ${fmtNum(cli.franquia_pb)} P&B${cli.franquia_cor ? ` e ${fmtNum(cli.franquia_cor)} coloridas` : ''}.` : ''}`;
      // mínimo: o que já foi impresso no mês (descontadas as extras). Cota igual ao mínimo = para de imprimir até o mês zerar
      const quem = a.tipo === 'pc' ? 'este computador' : 'este setor';
      const minPb = Math.max(0, (x.usado_pb || 0) - (x.extra_pb || 0)), minCor = Math.max(0, (x.usado_cor || 0) - (x.extra_cor || 0));
      const txtMin = (m, extra, usado, nome) => `${fmtNum(m)} ${nome}${extra && usado > m ? ` (imprimiu ${fmtNum(usado)}, ${fmtNum(usado - m)} pelas extras)` : ''}`;
      abrirModal(`Cota do ${a.nome}`, `<div class="grid-form">
        <label class="campo">Páginas preto e branco por mês<input type="number" id="ct-pb" min="${minPb}" step="1" value="${x.limite_pb ?? ''}" placeholder="sem limite"></label>
        <label class="campo">Páginas coloridas por mês<input type="number" id="ct-cor" min="${minCor}" step="1" value="${x.limite_cor ?? ''}" placeholder="sem limite"></label>
        <p class="muted small campo-largo">Em branco: sem limite. Mínimo neste mês: <b>${txtMin(minPb, x.extra_pb, x.usado_pb, 'P&B')}</b> e <b>${txtMin(minCor, x.extra_cor, x.usado_cor, 'coloridas')}</b>, o que já foi impresso. Com a cota igual ao mínimo, ${quem} para de imprimir até o mês zerar, depois de ${fmtData(fim)}. ${dica}</p>
        <p class="ct-alerta ct-alerta-erro campo-largo" id="ct-alerta" hidden></p></div>`, {
        onSalvar: async () => {
          const ler = (id, min, nome) => { const v = $(id).value.trim(); if (v === '') return null; const n = Math.round(+v); if (!Number.isFinite(n) || n < 0) throw new Error('Informe um número de páginas (0 ou mais) ou deixe em branco');
            if (n < min) throw new Error(`A cota ${nome} não pode ficar abaixo de ${fmtNum(min)}: é o que já foi impresso neste mês`); return n; };
          const limite_pb = ler('#ct-pb', minPb, 'preto e branco'), limite_cor = ler('#ct-cor', minCor, 'colorida'), base = { cliente_id: cid, limite_pb, limite_cor, atualizado_em: new Date().toISOString(), atualizado_por: Est.eu.nome };
          if (a.tipo === 'pc') {
            if (limite_pb === null && limite_cor === null) chk(await sb.from('cotas_computador').delete().eq('cliente_id', cid).eq('computador', x.computador));
            else chk(await sb.from('cotas_computador').upsert({ ...base, computador: x.computador }, { onConflict: 'cliente_id,computador' }));
          } else chk(await sb.from('cotas_setor').upsert({ ...base, setor: x.setor }, { onConflict: 'cliente_id,setor' }));
          toast('Cota salva: vale no servidor de impressão na hora'); recarregar();
        } });
      const conferir = () => {
        const partes = [['#ct-pb', minPb, 'preto e branco'], ['#ct-cor', minCor, 'coloridas']].map(([id, min, nome]) => {
          const v = $(id).value.trim(); if (v === '') return null; const n = Math.round(+v);
          return Number.isFinite(n) && n < min ? `${nome} no mínimo <b>${fmtNum(min)}</b>` : null;
        }).filter(Boolean);
        const al = $('#ct-alerta'); al.hidden = !partes.length;
        if (partes.length) al.innerHTML = `⚠ Abaixo do que já foi impresso neste mês: ${partes.join(' e ')}. Com o mínimo, ${quem} já para de imprimir.`;
      };
      ['#ct-pb', '#ct-cor'].forEach(id => $(id).addEventListener('input', conferir)); conferir();
    });
    $$('[data-extra]', el).forEach(b => b.onclick = () => {
      const a = alvo(b.dataset.extra), x = a.x;
      abrirModal(`Liberar páginas extras: ${a.nome}`, `<div class="grid-form">
        <label class="campo">Páginas preto e branco<input type="number" id="ct-xpb" min="0" step="1" value="${x.limite_pb !== null ? 0 : ''}" ${x.limite_pb === null ? 'disabled placeholder="sem limite"' : ''}></label>
        <label class="campo">Páginas coloridas<input type="number" id="ct-xcor" min="0" step="1" value="${x.limite_cor !== null ? 0 : ''}" ${x.limite_cor === null ? 'disabled placeholder="sem limite"' : ''}></label>
        <label class="campo campo-largo">Motivo<input id="ct-xmot" maxlength="200" placeholder="ex.: fechamento do mês, pedido da Maria"></label>
        <p class="muted small campo-largo">Vale só até ${fmtData(fim)} (fim deste mês de faturamento).${a.tipo === 'pc' ? ' As páginas extras do computador também somam na cota do setor dele.' : ''}</p></div>`, {
        salvar: 'Liberar',
        onSalvar: async () => {
          const pb = Math.max(0, Math.round(+$('#ct-xpb').value || 0)), cor = Math.max(0, Math.round(+$('#ct-xcor').value || 0));
          if (!pb && !cor) { toast('Informe quantas páginas liberar', 'erro'); return false; }
          chk(await sb.from('cotas_extras').insert({ cliente_id: cid, setor: a.setor || 'Sem setor', computador: a.tipo === 'pc' ? x.computador : null, pb, cor,
            motivo: $('#ct-xmot').value.trim() || null, periodo_de: periodoDe, criado_por_nome: Est.eu.nome }));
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
    $$('[data-extra-editar]', el).forEach(b => b.onclick = () => {
      const r = extrasMes.find(e => e.id === +b.dataset.extraEditar); if (!r) return;
      const m = usoExtra(r);
      abrirModal(`Páginas extras: ${r.computador ? 'computador ' : 'setor '}${r.computador || r.setor}`, `<div class="grid-form">
        <label class="campo">Páginas preto e branco<input type="number" id="ct-epb" min="${m.pb}" step="1" value="${r.pb}"></label>
        <label class="campo">Páginas coloridas<input type="number" id="ct-ecor" min="${m.cor}" step="1" value="${r.cor}"></label>
        <p class="muted small campo-largo">Já usadas desta extra: <b>${fmtNum(m.pb)} P&B</b> e <b>${fmtNum(m.cor)} coloridas</b>. A quantidade não pode ficar abaixo disso.
          ${m.pb || m.cor ? 'Como já foi usada, esta extra não pode ser apagada: só ajustada.' : 'Ela ainda não foi usada: você também pode cancelar (✕ na lista).'}</p></div>`, {
        onSalvar: async () => {
          const ler = (id, min, nome) => { const v = $(id).value.trim(); const n = v === '' ? 0 : Math.round(+v); if (!Number.isFinite(n) || n < 0) throw new Error('Informe um número de páginas (0 ou mais)');
            if (n < min) throw new Error(`${nome}: no mínimo ${fmtNum(min)}, que já foram usadas`); return n; };
          const pb = ler('#ct-epb', m.pb, 'Preto e branco'), cor = ler('#ct-ecor', m.cor, 'Coloridas');
          if (!pb && !cor) throw new Error('Para tirar todas as páginas, cancele a extra (✕ na lista)');
          chk(await sb.from('cotas_extras').update({ pb, cor }).eq('id', r.id));
          toast('Páginas extras ajustadas: vale no servidor de impressão na hora'); recarregar();
        } });
    });
    $$('[data-extra-apagar]', el).forEach(b => b.onclick = async () => {
      if (!await confirmar('Cancelar estas páginas extras? O saldo diminui.')) return;
      try { chk(await sb.from('cotas_extras').delete().eq('id', +b.dataset.extraApagar)); recarregar(); } catch (e) { erro(e); }
    });
  },
};
