// AssisPrint — Auditech: cotas de impressão por setor.
// Cada setor tem uma cota de páginas P&B e outra de páginas coloridas por mês de faturamento (zera no dia de fechamento do contrato).
// O vigia do agente, no servidor de impressão, recusa o trabalho inteiro quando ele passa do que resta no setor.
// O setor vem do computador que imprimiu (cadastro do computador). Sem internet, o servidor libera e registra no histórico.
//   Equipe: auditech.ver (ver), auditech.cotas (ligar e dividir as cotas), auditech.liberar (liberar páginas extras)
//   Cliente: portal.auditech (ver), portal.cotas (gestor: dividir as cotas, liberar extras e exceções)

const EV_COTA = {
  bloqueio: ['Recusado', 'ct-recusado', 'cota do setor acabou'],
  offline: ['Liberado sem internet', 'aviso', 'o servidor estava sem saldo atualizado'],
  sem_paginas: ['Liberado sem contar', 'aviso', 'o driver não informou as páginas antes de imprimir'],
};
// início do mês de faturamento atual (mesma regra da fatura e do banco: dia de fechamento, no máximo 28)
function inicioPeriodoCota(dia) {
  const d = Math.min(Math.max(+dia || 1, 1), 28), h = new Date();
  const ini = h.getDate() >= d ? new Date(h.getFullYear(), h.getMonth(), d) : new Date(h.getFullYear(), h.getMonth() - 1, d);
  return ini;
}
const isoDataCota = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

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
    const [cli, saldo, ats, exc, evs, extras] = await Promise.all([
      sb.from('clientes').select('id, nome, cotas_ligadas, franquia_pb, franquia_cor, dia_fechamento, modalidade').eq('id', cid).single().then(chk),
      sb.rpc('cotas_saldo', { c: cid }).then(chk),
      sb.from('ativos').select('hostname, setor').eq('cliente_id', cid).not('hostname', 'is', null).then(r => r.data || []),
      sb.from('cotas_excecoes').select('*').eq('cliente_id', cid).order('usuario').then(chk),
      sb.from('cota_eventos').select('*').eq('cliente_id', cid).order('em', { ascending: false }).limit(200).then(chk),
      sb.from('cotas_extras').select('*').eq('cliente_id', cid).order('criado_em', { ascending: false }).limit(100).then(chk),
    ]);
    const ini = saldo?.[0]?.periodo_de ? new Date(saldo[0].periodo_de + 'T12:00') : inicioPeriodoCota(cli.dia_fechamento);
    const fim = new Date(ini.getFullYear(), ini.getMonth() + 1, ini.getDate() - 1);
    const periodoDe = isoDataCota(ini);
    const extrasMes = (extras || []).filter(x => x.periodo_de === periodoDe);

    // setores: os que têm cota ou impressões no mês e os dos computadores cadastrados
    const porSetor = new Map((saldo || []).map(s => [s.setor, s]));
    const pcs = {}; let semSetor = 0;
    for (const a of ats) { if (a.setor) pcs[a.setor] = (pcs[a.setor] || 0) + 1; else semSetor++; }
    for (const s of Object.keys(pcs)) if (!porSetor.has(s)) porSetor.set(s, { setor: s, limite_pb: null, limite_cor: null, extra_pb: 0, extra_cor: 0, usado_pb: 0, usado_cor: 0 });
    const setores = [...porSetor.values()].sort((a, b) => a.setor.localeCompare(b.setor, 'pt-BR'));
    const somaPb = setores.reduce((t, s) => t + (s.limite_pb || 0), 0), somaCor = setores.reduce((t, s) => t + (s.limite_cor || 0), 0);
    const bloqueiosMes = (evs || []).filter(e => e.tipo === 'bloqueio' && new Date(e.em) >= ini).length;

    const barra = (usado, limite, extra) => {
      if (limite === null || limite === undefined) return `<div class="ct-cota ct-livre"><b>${fmtNum(usado)}</b><small>sem limite</small></div>`;
      const total = limite + (extra || 0), pct = total ? Math.min(100, Math.round(usado * 100 / total)) : 100, resta = total - usado;
      const cls = resta <= 0 ? 'esgotada' : pct >= 80 ? 'alerta' : '';
      return `<div class="ct-cota ${cls}"><div class="ct-cota-num"><b>${fmtNum(usado)}</b> de ${fmtNum(total)}${extra ? ` <span class="ct-extra" title="${fmtNum(limite)} da cota + ${fmtNum(extra)} extra">+${fmtNum(extra)} extra</span>` : ''}</div>
        <div class="au-barra"><i style="width:${Math.max(2, pct)}%"></i></div><small>${total === 0 ? 'não liberado para este setor' : resta <= 0 ? 'esgotada' : `restam ${fmtNum(resta)}`}</small></div>`;
    };

    el.innerHTML = !cli.cotas_ligadas ? `
      <div class="card card-pad ct-desligadas">
        <h3>Cotas por setor desligadas</h3>
        <p class="muted">Com as cotas ligadas, cada setor recebe um limite de páginas preto e branco e coloridas por mês de faturamento
          (de ${fmtData(ini)} a ${fmtData(fim)}, zerando todo dia ${Math.min(Math.max(+cli.dia_fechamento || 1, 1), 28)}). Quando o setor chega ao limite,
          o servidor de impressão recusa o documento inteiro e avisa na tela de quem imprimiu.</p>
        <ul class="ct-requisitos">
          <li>O agente AssisPrint precisa estar no <b>servidor de impressão</b> com a opção <b>Auditech</b> marcada.</li>
          <li>Todos os computadores precisam imprimir pelas filas do servidor (impressão direta no IP da impressora não passa pela cota).</li>
          <li>O setor de cada computador vem do cadastro em <b>Meus equipamentos</b>.</li>
        </ul>
        ${p.ligar ? '<button class="btn btn-primario" id="ct-ligar">Ligar cotas para esta empresa</button>' : '<p class="muted small">Para ligar as cotas, fale com a Assistech.</p>'}
      </div>` : `
      <div class="ct-topo">
        <p class="muted">Mês de faturamento: <b>${fmtData(ini)} a ${fmtData(fim)}</b>. A cota zera no dia ${Math.min(Math.max(+cli.dia_fechamento || 1, 1), 28)}.
          Estourou: o servidor recusa o documento inteiro.</p>
        ${p.ligar ? '<button class="btn btn-sm" id="ct-desligar">Desligar cotas</button>' : ''}
      </div>
      <div class="kpis ap-kpis">
        <div class="card kpi"><small>Distribuído P&B</small><strong>${fmtNum(somaPb)}</strong><span>${cli.franquia_pb ? `franquia de ${fmtNum(cli.franquia_pb)}` : 'páginas no mês'}</span></div>
        <div class="card kpi ciano"><small>Distribuído colorido</small><strong>${fmtNum(somaCor)}</strong><span>${cli.franquia_cor ? `franquia de ${fmtNum(cli.franquia_cor)}` : 'páginas no mês'}</span></div>
        <div class="card kpi ${bloqueiosMes ? 'amarelo' : 'verde'}"><small>Recusados no mês</small><strong>${fmtNum(bloqueiosMes)}</strong><span>documentos acima da cota</span></div>
        <div class="card kpi"><small>Extras liberados</small><strong>${fmtNum(extrasMes.reduce((t, x) => t + x.pb + x.cor, 0))}</strong><span>páginas neste mês</span></div>
      </div>
      ${cli.franquia_pb && somaPb > cli.franquia_pb ? `<p class="au-aviso">As cotas P&B somam ${fmtNum(somaPb)} páginas, acima da franquia de ${fmtNum(cli.franquia_pb)}: o que passar da franquia é cobrado como excedente.</p>` : ''}
      ${cli.franquia_cor && somaCor > cli.franquia_cor ? `<p class="au-aviso">As cotas coloridas somam ${fmtNum(somaCor)} páginas, acima da franquia de ${fmtNum(cli.franquia_cor)}: o que passar da franquia é cobrado como excedente.</p>` : ''}
      ${semSetor ? `<p class="au-aviso">${semSetor} computador${semSetor > 1 ? 'es' : ''} sem setor: o que ${semSetor > 1 ? 'eles imprimem' : 'ele imprime'} não entra em nenhuma cota. Defina o setor no cadastro do computador.</p>` : ''}
      <div class="card ct-setores">
        <div class="au-cab card-pad"><h3>Setores</h3><span class="muted small">deixe a cota em branco para não limitar</span></div>
        ${setores.length ? `<div class="tabela-wrap"><table class="tabela-compacta ct-tabela"><thead><tr><th>Setor</th><th>Preto e branco</th><th>Colorido</th><th class="num">Computadores</th><th></th></tr></thead><tbody>
          ${setores.map(s => `<tr><td><b>${esc(s.setor)}</b></td><td>${barra(s.usado_pb, s.limite_pb, s.extra_pb)}</td><td>${barra(s.usado_cor, s.limite_cor, s.extra_cor)}</td>
            <td class="num">${pcs[s.setor] || 0}</td>
            <td class="ct-acoes">${p.editar ? `<button class="btn btn-sm" data-editar="${esc(s.setor)}">✎ Cota</button>` : ''}${p.liberar && (s.limite_pb !== null || s.limite_cor !== null) ? `<button class="btn btn-sm" data-extra="${esc(s.setor)}">+ Liberar extra</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="card-pad muted">Nenhum setor ainda. Cadastre o setor dos computadores em Meus equipamentos.</p>'}
      </div>
      <div class="ct-grade">
        <div class="card card-pad">
          <div class="au-cab"><h3>Nunca bloquear</h3>${p.editar ? '<button class="btn btn-sm" id="ct-exc-nova">+ Pessoa</button>' : ''}</div>
          <p class="muted small">Pessoas que imprimem sempre, mesmo com a cota do setor esgotada (ex.: diretoria). Use o nome de usuário do Windows.</p>
          ${exc.length ? `<ul class="ct-lista">${exc.map(x => `<li><b>${esc(x.usuario)}</b>${x.motivo ? `<small>${esc(x.motivo)}</small>` : ''}${p.editar ? `<button class="btn-icone" data-exc-apagar="${x.id}" title="Remover">✕</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Ninguém.</p>'}
        </div>
        <div class="card card-pad">
          <h3>Extras deste mês</h3>
          ${extrasMes.length ? `<ul class="ct-lista">${extrasMes.map(x => `<li><b>${esc(x.setor)}</b> ${[x.pb ? `+${fmtNum(x.pb)} P&B` : '', x.cor ? `+${fmtNum(x.cor)} cor` : ''].filter(Boolean).join(' · ')}
            <small>${esc(x.criado_por_nome || '')} em ${fmtDataHora(x.criado_em)}${x.motivo ? ' · ' + esc(x.motivo) : ''}</small>${p.editar ? `<button class="btn-icone" data-extra-apagar="${x.id}" title="Cancelar extra">✕</button>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Nenhuma página extra liberada neste mês.</p>'}
        </div>
      </div>
      <div class="card ct-historico">
        <div class="au-cab card-pad"><h3>Histórico</h3><span class="muted small">documentos recusados e liberados sem contar</span></div>
        ${evs.length ? `<div class="tabela-wrap"><table class="tabela-compacta au-tabela"><thead><tr><th>Data e hora</th><th>O que aconteceu</th><th>Pessoa</th><th>Computador</th><th>Setor</th><th>Documento</th><th class="num">Folhas</th><th class="num">Restavam</th><th>Aviso na tela</th></tr></thead><tbody>
          ${evs.map(e => { const [rot, cls, dica] = EV_COTA[e.tipo] || [e.tipo, '', '']; return `<tr><td class="au-hora">${audHora(e.em)}</td><td><span class="selo ${cls}" title="${esc(dica)}">${rot}</span>${e.cor ? ' <small class="muted">cor</small>' : ''}</td>
            <td><b>${esc(audPessoa(e.usuario) || '—')}</b></td><td>${esc(e.computador || '—')}</td><td>${esc(e.setor || '—')}</td><td class="au-doc" title="${esc(e.documento || '')}">${esc(e.documento || '—')}</td>
            <td class="num">${e.paginas ? fmtNum(e.paginas * Math.max(1, e.copias || 1)) : '—'}</td><td class="num">${e.saldo ?? '—'}</td>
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

    $$('[data-editar]', el).forEach(b => b.onclick = () => {
      const s = porSetor.get(b.dataset.editar);
      abrirModal(`Cota do setor ${s.setor}`, `<div class="grid-form">
        <label class="campo">Páginas preto e branco por mês<input type="number" id="ct-pb" min="0" step="1" value="${s.limite_pb ?? ''}" placeholder="sem limite"></label>
        <label class="campo">Páginas coloridas por mês<input type="number" id="ct-cor" min="0" step="1" value="${s.limite_cor ?? ''}" placeholder="sem limite"></label>
        <p class="muted small">Em branco: sem limite. Neste mês o setor já usou ${fmtNum(s.usado_pb)} P&B e ${fmtNum(s.usado_cor)} coloridas.
          ${cli.franquia_pb ? `A franquia do contrato é de ${fmtNum(cli.franquia_pb)} P&B${cli.franquia_cor ? ` e ${fmtNum(cli.franquia_cor)} coloridas` : ''}.` : ''}</p></div>`, {
        onSalvar: async () => {
          const ler = id => { const v = $(id).value.trim(); if (v === '') return null; const n = Math.round(+v); if (!Number.isFinite(n) || n < 0) throw new Error('Informe um número de páginas (0 ou mais) ou deixe em branco'); return n; };
          const limite_pb = ler('#ct-pb'), limite_cor = ler('#ct-cor');
          chk(await sb.from('cotas_setor').upsert({ cliente_id: cid, setor: s.setor, limite_pb, limite_cor, atualizado_em: new Date().toISOString(), atualizado_por: Est.eu.nome }, { onConflict: 'cliente_id,setor' }));
          toast('Cota salva: vale no servidor de impressão em até 15 minutos'); recarregar();
        } });
    });
    $$('[data-extra]', el).forEach(b => b.onclick = () => {
      const s = porSetor.get(b.dataset.extra);
      abrirModal(`Liberar páginas extras: ${s.setor}`, `<div class="grid-form">
        <label class="campo">Páginas preto e branco<input type="number" id="ct-xpb" min="0" step="1" value="${s.limite_pb !== null ? 0 : ''}" ${s.limite_pb === null ? 'disabled placeholder="sem limite"' : ''}></label>
        <label class="campo">Páginas coloridas<input type="number" id="ct-xcor" min="0" step="1" value="${s.limite_cor !== null ? 0 : ''}" ${s.limite_cor === null ? 'disabled placeholder="sem limite"' : ''}></label>
        <label class="campo campo-largo">Motivo<input id="ct-xmot" maxlength="200" placeholder="ex.: fechamento do mês, pedido da Maria"></label>
        <p class="muted small">Vale só até ${fmtData(fim)} (fim deste mês de faturamento).</p></div>`, {
        salvar: 'Liberar',
        onSalvar: async () => {
          const pb = Math.max(0, Math.round(+$('#ct-xpb').value || 0)), cor = Math.max(0, Math.round(+$('#ct-xcor').value || 0));
          if (!pb && !cor) { toast('Informe quantas páginas liberar', 'erro'); return false; }
          chk(await sb.from('cotas_extras').insert({ cliente_id: cid, setor: s.setor, pb, cor, motivo: $('#ct-xmot').value.trim() || null, periodo_de: periodoDe, criado_por_nome: Est.eu.nome }));
          toast('Páginas extras liberadas: valem no servidor de impressão em até 15 minutos'); recarregar();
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
      if (!await confirmar('Remover esta pessoa da lista? Ela volta a seguir a cota do setor.')) return;
      try { chk(await sb.from('cotas_excecoes').delete().eq('id', +b.dataset.excApagar)); recarregar(); } catch (e) { erro(e); }
    });
    $$('[data-extra-apagar]', el).forEach(b => b.onclick = async () => {
      if (!await confirmar('Cancelar estas páginas extras? O saldo do setor diminui.')) return;
      try { chk(await sb.from('cotas_extras').delete().eq('id', +b.dataset.extraApagar)); recarregar(); } catch (e) { erro(e); }
    });
  },
};
