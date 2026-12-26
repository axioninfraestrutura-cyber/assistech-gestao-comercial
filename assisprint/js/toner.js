/* AssisPrint — Controle de toner (equipe Assistech)
   Todas as impressoras monitoradas com o nível de cada toner, do mais baixo para o mais alto.
   Para cada impressora: até quanto % avisar e aviso ligado/desligado (salva na hora).
   Em lote, nas impressoras filtradas: mesmo limite para todas, ligar/desligar avisos e "Avisar toner baixo agora",
   que manda o aviso de toner baixo (sino) das que estão abaixo do limite.
   O servidor confere as permissões de novo (toner_configurar e toner_avisar). */

const Toner = {
  async tela() {
    const aba = new URLSearchParams(location.hash.split('?')[1] || '').get('aba');
    if (aba === 'estoque' || !pode('toner.ver')) return Estoque.tela();
    const edita = pode('toner.alertas');
    const st = { busca: '', cli: '', sit: '', mostrar: 200, ...JSON.parse(sessionStorage.getItem('ap_tn') || '{}') };
    st.mostrar = 200;
    const guardar = () => sessionStorage.setItem('ap_tn', JSON.stringify({ busca: st.busca, cli: st.cli, sit: st.sit }));
    const [eqs, sups, clis] = await Promise.all([
      todasLinhas(() => sb.from('equipamentos').select('id, apelido, modelo, fabricante, setor, ip, serie, numero_ativo, cliente_id, alerta_toner, limite_toner, status, status_texto, ultima_leitura_em')
        .eq('ativo', true).order('id')).then(l => l.filter(e => e.monitorar !== false)),
      todasLinhas(() => sb.from('suprimentos').select('equipamento_id, nome, cor, nivel, percentual, atualizado_em').order('equipamento_id').order('nome')),
      sb.from('clientes').select('id, nome').order('nome').then(chk)]);
    const cliMap = Object.fromEntries(clis.map(c => [c.id, c]));
    const supPor = {}; sups.forEach(s => { if (!ehCilindro(s)) (supPor[s.equipamento_id] ||= []).push(s); });
    const niveis = e => (supPor[e.id] || []).map(s => s.percentual).filter(p => p != null && p >= 0);
    const menor = e => { const n = niveis(e); return n.length ? Math.min(...n) : null; };
    const lim = e => e.limite_toner ?? 10;
    const abaixo = e => menor(e) !== null && menor(e) < lim(e);
    const SITS = [['', 'Todas'], ['abaixo', 'Abaixo do limite'], ['ate20', 'Até 20%'], ['sem', 'Sem nível de toner'], ['desligado', 'Aviso desligado']];
    const passa = (e, s = st.sit) => !s || (s === 'abaixo' ? abaixo(e) : s === 'ate20' ? menor(e) !== null && menor(e) <= 20 : s === 'sem' ? menor(e) === null : s === 'desligado' ? e.alerta_toner === false : true);

    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Toner</h1><p class="muted">Nível de toner de todas as impressoras, do mais baixo para o mais alto. Os níveis chegam pelo agente de cada cliente a cada 15 minutos;
        quando um toner fica abaixo do limite da impressora, o aviso de toner baixo sai sozinho no sino.</p></div>
        ${edita ? '<div class="ap-acoes"><button class="btn btn-primario" id="tn-avisar">Avisar toner baixo agora</button></div>' : ''}</div>
      ${abasToner('niveis')}
      <div class="kpis ap-kpis" id="tn-kpis"></div>
      <div class="card cl-barra tn-barra">
        ${campoBusca({ id: 'tn-busca', valor: st.busca, placeholder: 'Buscar por cliente, impressora, modelo, setor, série, IP ou nº do ativo' })}
        <label class="cl-campo"><span>Cliente</span><select id="tn-cli">${opcoes([{ v: '', t: 'Todos os clientes' }, ...clis.filter(c => eqs.some(e => e.cliente_id === c.id)).map(c => ({ v: String(c.id), t: c.nome }))], st.cli)}</select></label>
        <div class="cl-chips" id="tn-chips"></div>
      </div>
      ${edita ? `<div class="card tn-lote" id="tn-lote">
        <span id="tn-lote-txt"></span>
        <label class="tn-lote-lim">Avisar quando chegar a <input type="number" id="tn-lote-lim" min="1" max="50" value="10"> %</label>
        <button class="btn btn-sm" id="tn-lote-aplicar">Aplicar limite</button>
        <button class="btn btn-sm" id="tn-lote-ligar">Ligar avisos</button>
        <button class="btn btn-sm" id="tn-lote-desligar">Desligar avisos</button></div>` : ''}
      <div id="tn-lista"></div>`;

    const filtradas = () => {
      const termo = (st.busca || '').trim().toLowerCase();
      return eqs.filter(e => (!st.cli || String(e.cliente_id) === st.cli)
        && (!termo || [cliMap[e.cliente_id]?.nome, e.apelido, e.fabricante, e.modelo, e.setor, e.serie, e.ip, e.numero_ativo].join(' ').toLowerCase().includes(termo)));
    };
    const linha = e => {
      const m = menor(e), ab = abaixo(e);
      return `<tr data-tn="${e.id}" class="${ab ? 'tn-abaixo' : ''}${e.alerta_toner === false ? ' tn-off' : ''}">
        <td><b>${esc(nomeEquip(e))}</b><div class="sub">${esc([e.modelo !== nomeEquip(e) ? e.modelo : '', e.ip, e.serie && 'série ' + e.serie].filter(Boolean).join(' · ') || '—')}</div></td>
        <td>${esc(cliMap[e.cliente_id]?.nome || '—')}<div class="sub">${esc(e.setor || '')}</div></td>
        <td class="tn-niveis">${tonersCompactos(supPor[e.id])}${e.ultima_leitura_em ? `<div class="sub">lido ${relativo(e.ultima_leitura_em)}</div>` : ''}</td>
        <td class="tn-menor">${m === null ? '<span class="muted">—</span>' : `<b class="${ab ? 'texto-perigo' : m <= 20 ? 'tn-atencao' : ''}">${m}%</b>`}</td>
        <td class="tn-cfg">${edita ? `<label class="tn-lim"><input type="number" min="1" max="50" value="${lim(e)}" data-lim="${e.id}" aria-label="Avisar quando chegar a"> %</label>` : `${lim(e)}%`}</td>
        <td class="tn-cfg">${edita ? `<label class="aj-sw" title="${e.alerta_toner === false ? 'Aviso desligado' : 'Aviso ligado'}"><input type="checkbox" data-av="${e.id}" ${e.alerta_toner !== false ? 'checked' : ''}><span></span></label>`
          : e.alerta_toner === false ? '<span class="muted">Desligado</span>' : 'Ligado'}</td></tr>`;
    };
    const desenhar = () => {
      const base = filtradas(), lista = base.filter(e => passa(e))
        .sort((a, b) => (menor(a) ?? 999) - (menor(b) ?? 999) || (cliMap[a.cliente_id]?.nome || '').localeCompare(cliMap[b.cliente_id]?.nome || '', 'pt-BR') || nomeEquip(a).localeCompare(nomeEquip(b), 'pt-BR', { numeric: true }));
      const kpi = (sit, t, n, cls = '') => `<button type="button" class="card kpi ${cls}${st.sit === sit ? ' tn-kpi-ativo' : ''}" data-sit="${sit}"><small>${t}</small><strong>${fmtNum(n)}</strong></button>`;
      $('#tn-kpis').innerHTML = kpi('', 'Impressoras', base.length) + kpi('abaixo', 'Abaixo do limite', base.filter(abaixo).length, base.some(abaixo) ? 'vermelho' : '')
        + kpi('ate20', 'Até 20%', base.filter(e => passa(e, 'ate20')).length, 'amarelo') + kpi('sem', 'Sem nível de toner', base.filter(e => passa(e, 'sem')).length)
        + kpi('desligado', 'Aviso desligado', base.filter(e => passa(e, 'desligado')).length);
      $('#tn-chips').innerHTML = SITS.map(([v, t]) => `<button type="button" data-sit="${v}" class="${st.sit === v ? 'ativo' : ''} ${v === 'abaixo' ? 'sit-toner' : ''}">${t}<span>${base.filter(e => passa(e, v)).length}</span></button>`).join('');
      if (edita) $('#tn-lote-txt').innerHTML = `Nas <b>${fmtNum(lista.length)}</b> impressora${lista.length === 1 ? '' : 's'} da lista:`;
      const el = $('#tn-lista');
      if (!lista.length) { el.innerHTML = `<div class="card vazio">${eqs.length ? 'Nenhuma impressora com esses filtros.' : 'Nenhuma impressora monitorada ainda.'}</div>`; return; }
      const vis = lista.slice(0, st.mostrar);
      el.innerHTML = `<div class="card cl-tabela-card"><table class="tabela tn-tabela"><thead><tr><th>Impressora</th><th>Cliente · setor</th><th>Toner</th><th>Menor nível</th><th>Avisar em</th><th>Aviso</th></tr></thead>
        <tbody>${vis.map(linha).join('')}</tbody></table></div>
        ${lista.length > vis.length ? `<div class="tn-mais"><span class="muted small">Mostrando ${fmtNum(vis.length)} de ${fmtNum(lista.length)}</span><button class="btn" id="tn-mais">Mostrar mais ${fmtNum(Math.min(200, lista.length - vis.length))}</button></div>` : ''}`;
      $$('tr[data-tn]', el).forEach(tr => tr.onclick = ev => { if (ev.target.closest('.tn-cfg')) return; location.hash = '#/equip?id=' + tr.dataset.tn; });
      if ($('#tn-mais')) $('#tn-mais').onclick = () => { st.mostrar += 200; desenhar(); };
      if (!edita) return;
      $$('[data-lim]', el).forEach(i => i.onchange = async () => {
        const e = eqs.find(x => x.id === +i.dataset.lim), v = Math.round(+i.value);
        if (!(v >= 1 && v <= 50)) { i.value = lim(e); return toast('O aviso de toner vai de 1% a 50%.', 'erro'); }
        try { chk(await sb.rpc('toner_configurar', { ids: [e.id], limite: v })); e.limite_toner = v; toast(`${nomeEquip(e)}: avisa com ${v}%`); desenhar(); } catch (er) { i.value = lim(e); erro(er); }
      });
      $$('[data-av]', el).forEach(c => c.onchange = async () => {
        const e = eqs.find(x => x.id === +c.dataset.av);
        try { chk(await sb.rpc('toner_configurar', { ids: [e.id], alerta: c.checked })); e.alerta_toner = c.checked; toast(`${nomeEquip(e)}: aviso de toner ${c.checked ? 'ligado' : 'desligado'}`); desenhar(); }
        catch (er) { c.checked = !c.checked; erro(er); }
      });
    };
    const lote = async (campos, texto) => {
      const l = filtradas().filter(e => passa(e));
      if (!l.length) return toast('Nenhuma impressora na lista.', 'erro');
      if (!await confirmar(`${texto} em ${fmtNum(l.length)} impressora${l.length === 1 ? '' : 's'}?`, { titulo: 'Alterar avisos de toner', botao: 'Aplicar' })) return;
      try {
        for (let i = 0; i < l.length; i += 500) chk(await sb.rpc('toner_configurar', { ids: l.slice(i, i + 500).map(e => e.id), ...campos }));
        l.forEach(e => { if (campos.limite != null) e.limite_toner = campos.limite; if (campos.alerta != null) e.alerta_toner = campos.alerta; });
        toast('Avisos de toner atualizados'); desenhar();
      } catch (er) { erro(er); }
    };
    let quadro = 0;
    $('#tn-busca').oninput = ev => { cancelAnimationFrame(quadro); quadro = requestAnimationFrame(() => { st.busca = ev.target.value; st.mostrar = 200; guardar(); desenhar(); }); };
    $('#tn-cli').onchange = ev => { st.cli = ev.target.value; st.mostrar = 200; guardar(); desenhar(); };
    const porSit = ev => { const b = ev.target.closest('[data-sit]'); if (!b) return; st.sit = b.dataset.sit; st.mostrar = 200; guardar(); desenhar(); };
    $('#tn-chips').onclick = porSit; $('#tn-kpis').onclick = porSit;
    if (edita) {
      $('#tn-lote-aplicar').onclick = () => { const v = Math.round(+$('#tn-lote-lim').value); if (!(v >= 1 && v <= 50)) return toast('O aviso de toner vai de 1% a 50%.', 'erro'); lote({ limite: v }, `Avisar quando o toner chegar a ${v}%`); };
      $('#tn-lote-ligar').onclick = () => lote({ alerta: true }, 'Ligar o aviso de toner baixo');
      $('#tn-lote-desligar').onclick = () => lote({ alerta: false }, 'Desligar o aviso de toner baixo');
      $('#tn-avisar').onclick = async () => {
        const l = filtradas().filter(e => passa(e)), alvo = l.filter(e => abaixo(e) && e.alerta_toner !== false);
        if (!alvo.length) return toast('Nenhuma impressora da lista está abaixo do limite com o aviso ligado.');
        if (!await confirmar(`Mandar o aviso de toner baixo de ${fmtNum(alvo.length)} impressora${alvo.length === 1 ? '' : 's'} abaixo do limite? Chega no sino dos usuários de cada cliente que recebem avisos de toner e da equipe que acompanha as impressoras. Quem já tinha recebido recebe de novo, como lembrete. Nos computadores com a chave "Toner" ligada, a janela de toner aparece na tela em até 15 minutos (na próxima coleta do agente).`,
          { titulo: 'Avisar toner baixo agora', botao: 'Mandar avisos' })) return;
        const b = $('#tn-avisar'); b.disabled = true;
        try {
          let imps = 0, avisos = 0;
          for (let i = 0; i < l.length; i += 300) { const r = chk(await sb.rpc('toner_avisar', { ids: l.slice(i, i + 300).map(e => e.id) })); imps += r.impressoras; avisos += r.novos + r.lembretes; }
          toast(`Aviso de toner baixo enviado: ${fmtNum(imps)} impressora${imps === 1 ? '' : 's'} (${fmtNum(avisos)} toner${avisos === 1 ? '' : 's'}). A janela no Windows aparece em até 15 min.`);
        } catch (er) { erro(er); } finally { b.disabled = false; }
      };
    }
    desenhar();
  },
};
