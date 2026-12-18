// AssisPrint — Chamados: abrir (com contato, WhatsApp, impressora, toner por cor e fotos), atender, finalizar,
// filtro por status / tipo / empresa e relatório de chamados (com o total de toners pedidos por empresa).

const CORES_TONER = [['preto', 'Preto'], ['ciano', 'Ciano'], ['magenta', 'Magenta'], ['amarelo', 'Amarelo']];
const MAX_FOTOS = 4;
const numCh = id => 'Nº ' + String(id).padStart(4, '0');
// Toners de um chamado: o que foi pedido por cor; pedido antigo sem cor conta 1 "não informado"
function tonersDo(ch) {
  if (ch.tipo !== 'Toner') return null;
  const t = {}; let total = 0;
  for (const [k] of CORES_TONER) { const n = +(ch.toner?.[k] || 0); if (n) { t[k] = n; total += n; } }
  if (!total) { t.nao_informado = 1; total = 1; }
  return { porCor: t, total };
}
const nomeCor = k => (CORES_TONER.find(c => c[0] === k) || [k, 'Cor não informada'])[1];
const pilulasToner = t => t ? Object.entries(t.porCor).map(([k, n]) => `<span class="ch-toner ct-${k}">${n}× ${nomeCor(k)}</span>`).join(' ') : '';
const whatsChamado = n => { const d = String(n || '').replace(/\D/g, ''); return d ? `https://wa.me/55${d}` : ''; };

// Reduz a foto (celular tira fotos de 4-12 MB) para JPEG de até 1600 px antes de enviar
function reduzirFoto(arq) {
  return new Promise((ok, falha) => {
    const img = new Image(), url = URL.createObjectURL(arq);
    img.onload = () => {
      const esc = Math.min(1, 1600 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.round(img.width * esc); cv.height = Math.round(img.height * esc);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
      cv.toBlob(b => b ? ok(b) : falha(new Error('Não consegui ler a foto ' + arq.name)), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); falha(new Error(`"${arq.name}" não é uma imagem válida.`)); };
    img.src = url;
  });
}

const Chamados = {
  filtros() { try { return { status: 'abertos', tipo: '', cli: '', ...JSON.parse(sessionStorage.getItem('ap_ch_f') || '{}') }; } catch { return { status: 'abertos', tipo: '', cli: '' }; } },
  mudar(alt) { sessionStorage.setItem('ap_ch_f', JSON.stringify({ ...this.filtros(), ...alt })); App.navegar(true); },

  // ---------- lista ----------
  async lista() {
    const f = this.filtros(), equipe = ehEquipe();
    let q = sb.from('chamados').select('*').order('created_at', { ascending: false }).limit(500);
    if (f.status === 'abertos') q = q.neq('status', 'Concluído');
    else if (f.status !== 'todos') q = q.eq('status', f.status);
    if (f.tipo) q = q.eq('tipo', f.tipo);
    if (equipe && f.cli) q = q.eq('cliente_id', +f.cli);
    const [chs, eqs, clis] = await Promise.all([q.then(chk), sb.from('equipamentos').select('id,apelido,modelo,cliente_id,setor,numero_ativo,colorida').then(chk),
      equipe ? sb.from('clientes').select('id,nome').order('nome').then(chk) : Promise.resolve([])]);
    const eqMap = Object.fromEntries(eqs.map(x => [x.id, x])), cliMap = Object.fromEntries(clis.map(x => [x.id, x]));
    const toner = f.tipo === 'Toner' ? this.resumoToner(chs, cliMap, eqMap) : '';
    const statusOps = [{ v: 'abertos', t: 'Em aberto (todos)' }, { v: 'Aberto', t: 'Aguardando atendimento' }, { v: 'Em atendimento', t: 'Em atendimento' }, { v: 'Concluído', t: 'Finalizados' }, { v: 'todos', t: 'Todos' }];
    vista().innerHTML = `
      <div class="ap-titulo"><div><h1>Chamados</h1><p class="muted">${equipe ? 'Pedidos de toner, defeitos e suporte abertos pelos clientes ou pela equipe.' : 'Peça toner, informe um defeito ou tire uma dúvida com a Assistech.'}</p></div>
        <div class="ap-acoes"><button class="btn" id="ch-rel">📄 Relatório de chamados</button><button class="btn btn-primario" id="ch-novo">+ Abrir chamado</button></div></div>
      <div class="card card-pad ch-filtros">
        <label class="campo">Status<select id="ch-f-status">${opcoes(statusOps, f.status)}</select></label>
        <label class="campo">Tipo<select id="ch-f-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], f.tipo)}</select></label>
        ${equipe ? `<label class="campo">Empresa<select id="ch-f-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(f.cli || ''))}</select></label>` : ''}
        <button class="btn btn-sm ch-so-toner ${f.tipo === 'Toner' ? 'ativo' : ''}" id="ch-toner">🖨 Só solicitações de toner</button>
        <span class="muted small" style="margin-left:auto">${chs.length} chamado(s)</span>
      </div>
      ${toner}
      <div class="card">${chs.length ? `<div class="tabela-wrap"><table class="tabela-compacta"><thead><tr><th>Nº</th><th>Aberto</th>${equipe ? '<th>Cliente</th>' : ''}<th>Tipo</th><th>Impressora</th><th>Descrição</th><th>Status</th><th></th></tr></thead><tbody>
        ${chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return `<tr>
          <td><b>${numCh(c.id)}</b></td>
          <td>${fmtDataHora(c.created_at)}<div class="sub">${esc(c.contato_nome || c.solicitante || '')}</div>
            ${c.contato_telefone ? `<div class="sub">☎ ${esc(c.contato_telefone)}</div>` : ''}${c.contato_whatsapp ? `<div class="sub"><a class="link" target="_blank" rel="noopener" href="${whatsChamado(c.contato_whatsapp)}">WhatsApp ${esc(c.contato_whatsapp)}</a></div>` : ''}</td>
          ${equipe ? `<td><a class="link" href="#/cliente?id=${c.cliente_id}&aba=chamados">${esc(cliMap[c.cliente_id]?.nome || '')}</a></td>` : ''}
          <td>${esc(c.tipo)}${t ? `<div class="sub"><b>${t.total} toner${t.total > 1 ? 's' : ''}</b></div>` : ''}</td>
          <td>${e ? `<a class="link" href="#/equip?id=${e.id}">${esc(nomeEquip(e))}</a>${e.numero_ativo || e.setor ? `<div class="sub">${esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, e.setor].filter(Boolean).join(' · '))}</div>` : ''}` : '—'}</td>
          <td class="ap-desc">${t ? `<div class="ch-toners">${pilulasToner(t)}</div>` : ''}${esc(c.descricao || '')}
            ${c.fotos?.length ? `<div><button class="btn-link" data-fotos="${c.id}">📷 ${c.fotos.length} foto${c.fotos.length > 1 ? 's' : ''}</button></div>` : ''}
            ${c.resposta ? `<div class="ap-resposta"><b>Assistech:</b> ${esc(c.resposta)}</div>` : ''}</td>
          <td><span class="ap-ch st-${STATUS_CHAMADO.indexOf(c.status)}">${c.status === 'Concluído' ? 'Finalizado' : esc(c.status)}</span>
            ${c.atendente_nome && c.status !== 'Aberto' ? `<div class="sub ch-quem">${c.status === 'Concluído' ? 'Atendido por' : '👤 Atendendo:'} <b>${esc(c.atendente_nome)}</b></div>` : ''}
            ${c.status === 'Concluído' && c.concluido_em ? `<div class="sub">em ${fmtDataHora(c.concluido_em)}</div>` : ''}</td>
          <td class="ch-acoes">${equipe ? (c.status === 'Aberto' ? `<button class="btn btn-sm btn-primario" data-atender="${c.id}">Atender</button>`
              : c.status === 'Em atendimento' ? `<button class="btn btn-sm btn-sucesso" data-finalizar="${c.id}">✔ Finalizar</button>` : '')
            + `<button class="btn btn-sm" data-editar="${c.id}" title="Editar chamado">✎</button>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : `<div class="vazio">Nenhum chamado ${f.status === 'abertos' ? 'em aberto' : 'com esses filtros'}.</div>`}</div>`;

    $('#ch-f-status').onchange = ev => this.mudar({ status: ev.target.value });
    $('#ch-f-tipo').onchange = ev => this.mudar({ tipo: ev.target.value });
    if ($('#ch-f-cli')) $('#ch-f-cli').onchange = ev => this.mudar({ cli: ev.target.value });
    $('#ch-toner').onclick = () => this.mudar({ tipo: f.tipo === 'Toner' ? '' : 'Toner' });
    $('#ch-rel').onclick = () => { location.hash = '#/chamados-relatorio'; };
    $('#ch-novo').onclick = () => { if (equipe) Equipe.modalChamadoEquipe(clis); else this.abrir({ cliente_id: Est.eu.cliente_id }, eqs.filter(e => e.cliente_id === Est.eu.cliente_id)); };
    const achar = id => chs.find(c => c.id === +id);
    $$('[data-atender]').forEach(b => b.onclick = () => this.atender(achar(b.dataset.atender)));
    $$('[data-finalizar]').forEach(b => b.onclick = () => this.finalizar(achar(b.dataset.finalizar)));
    $$('[data-editar]').forEach(b => b.onclick = () => this.editar(achar(b.dataset.editar)));
    $$('[data-fotos]').forEach(b => b.onclick = () => this.verFotos(achar(b.dataset.fotos)));
  },

  // Quadro do filtro de toner: total de toners, por cor e as empresas que pediram
  resumoToner(chs, cliMap, eqMap) {
    const porCor = {}, porEmp = {}; let total = 0;
    for (const c of chs) {
      const t = tonersDo(c); if (!t) continue; total += t.total;
      for (const [k, n] of Object.entries(t.porCor)) porCor[k] = (porCor[k] || 0) + n;
      const nome = cliMap[c.cliente_id]?.nome || 'Minha empresa', p = (porEmp[nome] ||= { total: 0, chamados: [] });
      p.total += t.total; p.chamados.push(`${numCh(c.id)}${eqMap[c.equipamento_id] ? ' · ' + nomeEquip(eqMap[c.equipamento_id]) : ''}`);
    }
    if (!total) return '';
    return `<div class="card card-pad ch-resumo-toner">
      <div class="ch-total-toner"><strong>${total}</strong><span>toner${total > 1 ? 's' : ''} solicitado${total > 1 ? 's' : ''}</span></div>
      <div class="ch-cores">${Object.entries(porCor).map(([k, n]) => `<span class="ch-toner ct-${k}">${n}× ${nomeCor(k)}</span>`).join('')}</div>
      <div class="ch-empresas">${Object.entries(porEmp).sort((a, b) => b[1].total - a[1].total).map(([nome, p]) =>
        `<div><b>${esc(nome)}</b> — ${p.total} toner${p.total > 1 ? 's' : ''}<div class="sub">${p.chamados.map(esc).join(' · ')}</div></div>`).join('')}</div>
    </div>`;
  },

  // ---------- abrir chamado ----------
  abrir(base, equips) {
    const fotos = [];   // { arq, url }
    abrirModal('Abrir chamado', `<div class="grid-form">
        <label class="campo">Tipo<select id="ch-tipo">${opcoes(TIPOS_CHAMADO, base.tipo || 'Toner')}</select></label>
        <label class="campo">Impressora <span id="ch-eq-obr">*</span><select id="ch-eq">${opcoes([{ v: '', t: 'Escolha a impressora' }, ...equips.map(e => ({ v: e.id, t: (e.numero_ativo ? 'Ativo ' + e.numero_ativo + ' · ' : '') + nomeEquip(e) + (e.setor ? ' — ' + e.setor : '') }))], base.equipamento_id || (equips.length === 1 ? equips[0].id : ''))}</select></label>
        <div class="campo full" id="ch-toner-box"><span>Quais toners? (quantidade de cada cor)</span><div class="ch-qtds">${CORES_TONER.map(([k, n]) =>
          `<label class="ch-qtd ct-${k}" data-cor="${k}"><span>${n}</span><input type="number" min="0" max="20" value="${k === 'preto' ? 1 : 0}" id="ch-q-${k}"></label>`).join('')}</div></div>
        <label class="campo full"><span id="ch-desc-rot">O que está acontecendo? *</span><textarea id="ch-desc" rows="3" placeholder="Ex.: toner preto acabando, papel atolando na bandeja 2…"></textarea></label>
        <h4 class="full ap-sub">Contato</h4>
        <label class="campo full">Nome de quem está pedindo *<input id="ch-nome" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.nome || '' : '')}" placeholder="Nome completo"></label>
        <label class="campo">Telefone de contato<input id="ch-tel" data-fmt="telefone" inputmode="tel" placeholder="(92) 3611-2063" value="${esc(Est.eu.papel === 'cliente' ? Est.eu.telefone || '' : '')}"></label>
        <label class="campo">WhatsApp<input id="ch-whats" data-fmt="telefone" inputmode="tel" placeholder="(92) 98577-5000"></label>
        <label class="opcao-radio full"><input type="checkbox" id="ch-mesmo"> O WhatsApp é o mesmo número do telefone</label>
        <div class="campo full"><span>Fotos (opcional, até ${MAX_FOTOS})</span>
          <div class="ch-fotos" id="ch-fotos"></div>
          <label class="btn ch-anexar">📷 Anexar foto<input type="file" id="ch-arq" accept="image/*" multiple hidden></label>
          <small class="muted">Tire uma foto do defeito, da mensagem no visor ou da etiqueta do toner.</small></div>
      </div>`, {
      salvar: 'Abrir chamado',
      onSalvar: async () => {
        validarFormatos($('#modal'));
        const tipo = $('#ch-tipo').value, eqId = +$('#ch-eq').value || null, toner = tipo === 'Toner' ? lerToner() : null;
        let descricao = $('#ch-desc').value.trim();
        if (!eqId && precisaImpressora(tipo)) { $('#ch-eq').focus(); throw new Error('Escolha a impressora do chamado.'); }
        if (toner && !Object.keys(toner).length) throw new Error('Informe a quantidade de pelo menos um toner.');
        if (!descricao && tipo !== 'Toner') { $('#ch-desc').focus(); throw new Error('Descreva o problema.'); }
        if (!descricao) descricao = 'Pedido de toner: ' + Object.entries(toner).map(([k, n]) => `${n} ${nomeCor(k).toLowerCase()}`).join(', ');
        const nome = $('#ch-nome').value.trim(); if (!nome) { $('#ch-nome').focus(); throw new Error('Informe o nome de quem está pedindo.'); }
        const tel = $('#ch-tel').value.trim(), whats = $('#ch-mesmo').checked ? tel : $('#ch-whats').value.trim();
        if (!tel && !whats) { $('#ch-tel').focus(); throw new Error('Informe um telefone ou WhatsApp para a Assistech falar com você.'); }
        const caminhos = [];
        for (const f of fotos) {
          const blob = await reduzirFoto(f.arq), caminho = `${base.cliente_id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
          const r = await sb.storage.from('chamados').upload(caminho, blob, { contentType: 'image/jpeg' });
          if (r.error) throw new Error('Não consegui enviar a foto: ' + r.error.message);
          caminhos.push(caminho);
        }
        const ch = chk(await sb.from('chamados').insert({ cliente_id: base.cliente_id, equipamento_id: eqId, tipo, descricao, toner,
          solicitante: [nome, tel || whats].filter(Boolean).join(' · '), contato_nome: nome, contato_telefone: tel || null, contato_whatsapp: whats || null,
          fotos: caminhos, aberto_por: Est.usuario.id, status: 'Aberto' }).select('id').single());
        toast(`Chamado ${numCh(ch.id)} aberto. A Assistech já foi avisada.`); App.navegar(true);
      }
    });
    const precisaImpressora = t => ['Toner', 'Defeito', 'Papel atolado'].includes(t);
    const lerToner = () => { const t = {}; for (const [k] of CORES_TONER) { const n = Math.max(0, Math.min(20, parseInt($('#ch-q-' + k).value, 10) || 0)); if (n && $(`[data-cor="${k}"]`).style.display !== 'none') t[k] = n; } return t; };
    const atualizar = () => {
      const tipo = $('#ch-tipo').value, eq = equips.find(e => e.id === +$('#ch-eq').value);
      $('#ch-toner-box').style.display = tipo === 'Toner' ? '' : 'none';
      $('#ch-eq-obr').style.display = precisaImpressora(tipo) ? '' : 'none';
      $('#ch-desc-rot').textContent = tipo === 'Toner' ? 'Observação (opcional)' : 'O que está acontecendo? *';
      // impressora preto e branco: só toner preto
      $$('.ch-qtd').forEach(l => { l.style.display = l.dataset.cor === 'preto' || !eq || eq.colorida !== false ? '' : 'none'; });
    };
    const desenharFotos = () => {
      $('#ch-fotos').innerHTML = fotos.map((f, i) => `<div class="ch-foto"><img src="${f.url}" alt=""><button type="button" data-tirar="${i}" title="Tirar foto">✕</button></div>`).join('');
      $$('[data-tirar]').forEach(b => b.onclick = () => { URL.revokeObjectURL(fotos[+b.dataset.tirar].url); fotos.splice(+b.dataset.tirar, 1); desenharFotos(); });
      $('.ch-anexar').style.display = fotos.length >= MAX_FOTOS ? 'none' : '';
    };
    $('#ch-arq').onchange = ev => {
      for (const arq of ev.target.files) {
        if (!arq.type.startsWith('image/')) { toast(`"${arq.name}" não é uma foto`, 'erro'); continue; }
        if (fotos.length >= MAX_FOTOS) { toast(`No máximo ${MAX_FOTOS} fotos por chamado`, 'erro'); break; }
        fotos.push({ arq, url: URL.createObjectURL(arq) });
      }
      ev.target.value = ''; desenharFotos();
    };
    $('#ch-mesmo').onchange = ev => { $('#ch-whats').disabled = ev.target.checked; if (ev.target.checked) { $('#ch-whats').value = $('#ch-tel').value; } };
    $('#ch-tel').addEventListener('input', () => { if ($('#ch-mesmo').checked) $('#ch-whats').value = $('#ch-tel').value; });
    $('#ch-tipo').onchange = atualizar; $('#ch-eq').onchange = atualizar;
    atualizar();
  },

  // ---------- atender / finalizar / editar (equipe) ----------
  async atender(ch) {
    try {
      chk(await sb.from('chamados').update({ status: 'Em atendimento', atendente_id: Est.usuario.id, atendente_nome: Est.eu.nome, atendimento_em: new Date().toISOString() }).eq('id', ch.id));
      toast(`Você está atendendo o chamado ${numCh(ch.id)}`); App.navegar(true);
    } catch (e) { erro(e); }
  },
  finalizar(ch) {
    abrirModal(`Finalizar chamado ${numCh(ch.id)}`, `<p style="margin:0 0 4px"><b>${esc(ch.tipo)}</b> · ${esc(ch.descricao || '')}</p>
      <p class="small muted" style="margin:0 0 12px">${ch.atendente_nome ? 'Atendido por ' + esc(ch.atendente_nome) + ' · ' : ''}aberto ${relativo(ch.created_at)}</p>
      <label class="campo">O que foi feito (o cliente vê esta resposta)<textarea id="fi-resp" rows="3" placeholder="Ex.: toner preto entregue e instalado.">${esc(ch.resposta || '')}</textarea></label>`, {
      salvar: '✔ Finalizar chamado',
      onSalvar: async () => {
        chk(await sb.from('chamados').update({ status: 'Concluído', concluido_em: new Date().toISOString(), concluido_por: Est.eu.nome,
          atendente_id: ch.atendente_id || Est.usuario.id, atendente_nome: ch.atendente_nome || Est.eu.nome, resposta: $('#fi-resp').value.trim() || null }).eq('id', ch.id));
        toast(`Chamado ${numCh(ch.id)} finalizado`); App.navegar(true);
      }
    });
  },
  editar(ch) {
    abrirModal(`Chamado ${numCh(ch.id)} · ${ch.tipo}`, `<p style="margin:0 0 4px">${esc(ch.descricao || '')}</p>
      <p class="small muted" style="margin:0 0 6px">${esc(ch.contato_nome || ch.solicitante || '')}${ch.contato_telefone ? ' · ☎ ' + esc(ch.contato_telefone) : ''}${ch.contato_whatsapp ? ` · <a class="link" target="_blank" rel="noopener" href="${whatsChamado(ch.contato_whatsapp)}">WhatsApp ${esc(ch.contato_whatsapp)}</a>` : ''} · aberto ${relativo(ch.created_at)}</p>
      ${ch.atendente_nome ? `<p class="small" style="margin:0 0 12px">👤 ${ch.status === 'Concluído' ? 'Atendido' : 'Atendendo'}: <b>${esc(ch.atendente_nome)}</b>${ch.concluido_por ? ` · finalizado por ${esc(ch.concluido_por)}` : ''}</p>` : ''}
      ${ch.fotos?.length ? '<div class="ch-fotos" id="ed-fotos"><span class="muted small">Carregando fotos…</span></div>' : ''}
      <div class="grid-form">
        <label class="campo">Status<select id="at-status">${opcoes(STATUS_CHAMADO.map(s => ({ v: s, t: s === 'Concluído' ? 'Finalizado' : s })), ch.status)}</select></label>
        <label class="campo">Tipo<select id="at-tipo">${opcoes(TIPOS_CHAMADO, ch.tipo)}</select></label>
        <label class="campo full">Resposta para o cliente<textarea id="at-resp" rows="3" placeholder="Ex.: toner enviado hoje pelo técnico.">${esc(ch.resposta || '')}</textarea></label></div>`, {
      extraRodape: '<button class="btn btn-perigo" id="at-excluir" style="margin-right:auto">Excluir</button>',
      onSalvar: async () => {
        const status = $('#at-status').value, mudou = status !== ch.status, alt = { status, tipo: $('#at-tipo').value, resposta: $('#at-resp').value.trim() || null };
        if (status === 'Aberto') Object.assign(alt, { atendente_id: null, atendente_nome: null, atendimento_em: null, concluido_em: null, concluido_por: null });
        if (status !== 'Aberto' && !ch.atendente_nome) Object.assign(alt, { atendente_id: Est.usuario.id, atendente_nome: Est.eu.nome, atendimento_em: new Date().toISOString() });
        if (status === 'Concluído' && mudou) Object.assign(alt, { concluido_em: new Date().toISOString(), concluido_por: Est.eu.nome });
        if (status === 'Em atendimento') Object.assign(alt, { concluido_em: null, concluido_por: null });
        chk(await sb.from('chamados').update(alt).eq('id', ch.id));
        toast('Chamado atualizado'); App.navegar(true);
      }
    });
    if (ch.fotos?.length) this.carregarFotos(ch, $('#ed-fotos'));
    $('#at-excluir').onclick = async () => {
      if (!await confirmar(`Excluir o chamado ${numCh(ch.id)}?`)) return;
      try {
        if (ch.fotos?.length) await sb.storage.from('chamados').remove(ch.fotos);
        chk(await sb.from('chamados').delete().eq('id', ch.id)); fecharModal(); toast('Chamado excluído'); App.navegar(true);
      } catch (e) { erro(e); }
    };
  },
  async carregarFotos(ch, alvo) {
    const r = await sb.storage.from('chamados').createSignedUrls(ch.fotos, 3600);
    if (r.error) { alvo.innerHTML = `<span class="texto-perigo small">Não consegui abrir as fotos: ${esc(r.error.message)}</span>`; return; }
    alvo.innerHTML = r.data.filter(x => x.signedUrl).map(x => `<a class="ch-foto" href="${x.signedUrl}" target="_blank" rel="noopener" title="Abrir em tamanho real"><img src="${x.signedUrl}" alt="Foto do chamado"></a>`).join('');
  },
  verFotos(ch) {
    abrirModal(`Fotos do chamado ${numCh(ch.id)}`, '<div class="ch-fotos ch-fotos-grandes" id="vf-fotos"><span class="muted small">Carregando…</span></div><p class="small muted">Clique na foto para abrir em tamanho real.</p>');
    this.carregarFotos(ch, $('#vf-fotos'));
  },

  // ---------- relatório de chamados (folha para imprimir) ----------
  async relatorio() {
    const equipe = ehEquipe(), hoje = new Date();
    let st; try { st = JSON.parse(sessionStorage.getItem('ap_ch_rel') || '{}') || {}; } catch { st = {}; }
    const de = st.de || isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate = st.ate || isoDia(hoje), tipo = st.tipo ?? 'Toner', cliF = equipe ? (st.cli || '') : '';
    const mudar = alt => { sessionStorage.setItem('ap_ch_rel', JSON.stringify({ ...st, ...alt })); App.navegar(true); };
    let q = sb.from('chamados').select('*').gte('created_at', new Date(de + 'T00:00:00').toISOString()).lte('created_at', new Date(ate + 'T23:59:59').toISOString()).order('created_at');
    if (tipo) q = q.eq('tipo', tipo);
    if (cliF) q = q.eq('cliente_id', +cliF);
    const [chs, eqs, clis] = await Promise.all([q.then(chk), sb.from('equipamentos').select('id,apelido,modelo,setor,numero_ativo,cliente_id').then(chk),
      sb.from('clientes').select('id,nome').order('nome').then(chk)]);
    const eqMap = Object.fromEntries(eqs.map(x => [x.id, x])), cliMap = Object.fromEntries(clis.map(x => [x.id, x]));
    const porStatus = s => chs.filter(c => c.status === s).length;
    // toners: total, por cor, por modelo de impressora e por empresa
    const porCor = {}, porModelo = {}, porEmp = {}; let totToner = 0;
    for (const c of chs) {
      const t = tonersDo(c); if (!t) continue; totToner += t.total;
      const emp = cliMap[c.cliente_id]?.nome || '—', mod = eqMap[c.equipamento_id]?.modelo || 'Impressora não informada';
      const pe = (porEmp[emp] ||= { chamados: 0, total: 0 }); pe.chamados++; pe.total += t.total;
      for (const [k, n] of Object.entries(t.porCor)) { porCor[k] = (porCor[k] || 0) + n; pe[k] = (pe[k] || 0) + n; const pm = (porModelo[mod] ||= {}); pm[k] = (pm[k] || 0) + n; }
    }
    const coresUsadas = CORES_TONER.map(c => c[0]).filter(k => porCor[k]).concat(porCor.nao_informado ? ['nao_informado'] : []);
    const titulo = tipo === 'Toner' ? 'Relatório de solicitações de toner' : tipo ? `Relatório de chamados: ${tipo}` : 'Relatório de chamados';
    const folha = `${Relatorios.cabecalho(`<b>${titulo}:</b> ${fmtData(new Date(de + 'T12:00:00'))} a ${fmtData(new Date(ate + 'T12:00:00'))}`)}
      <div class="rf-resumo">
        <div><span>Chamados</span><b>${chs.length}</b></div>
        <div><span>Aguardando</span><b>${porStatus('Aberto')}</b></div><div><span>Em atendimento</span><b>${porStatus('Em atendimento')}</b></div><div><span>Finalizados</span><b>${porStatus('Concluído')}</b></div>
        ${totToner ? `<div class="rf-destaque"><span>Toners solicitados</span><b>${totToner}</b><small>${coresUsadas.map(k => `${porCor[k]} ${nomeCor(k).toLowerCase()}`).join(' · ')}</small></div>` : `<div><span>Empresas</span><b>${new Set(chs.map(c => c.cliente_id)).size}</b></div>`}
        <div><span>Empresa${cliF ? '' : 's'}</span><b>${cliF ? esc(cliMap[cliF]?.nome || '') : new Set(chs.map(c => c.cliente_id)).size}</b></div>
      </div>
      ${totToner ? `<div class="rf-sub">Toners por modelo de impressora</div>
        <table class="rf-tabela rf-geral"><thead><tr><th class="rf-esq">Modelo</th>${coresUsadas.map(k => `<th>${nomeCor(k)}</th>`).join('')}<th>Total</th></tr></thead><tbody>
          ${Object.entries(porModelo).map(([m, p]) => `<tr><td class="rf-esq">${esc(m)}</td>${coresUsadas.map(k => `<td>${p[k] || ''}</td>`).join('')}<td><b>${Object.values(p).reduce((a, b) => a + b, 0)}</b></td></tr>`).join('')}</tbody></table>
        <div class="rf-sub">Empresas que solicitaram toner</div>
        <table class="rf-tabela rf-geral"><thead><tr><th class="rf-esq">Empresa</th><th>Chamados</th>${coresUsadas.map(k => `<th>${nomeCor(k)}</th>`).join('')}<th>Total de toners</th></tr></thead><tbody>
          ${Object.entries(porEmp).sort((a, b) => b[1].total - a[1].total).map(([emp, p]) => `<tr><td class="rf-esq"><b>${esc(emp)}</b></td><td>${p.chamados}</td>${coresUsadas.map(k => `<td>${p[k] || ''}</td>`).join('')}<td><b>${p.total}</b></td></tr>`).join('')}
          <tr class="rf-tot"><td class="rf-esq">Total</td><td>${Object.values(porEmp).reduce((s, p) => s + p.chamados, 0)}</td>${coresUsadas.map(k => `<td>${porCor[k]}</td>`).join('')}<td>${totToner}</td></tr></tbody></table>` : ''}
      <div class="rf-sub">Relação dos chamados</div>
      <table class="rf-tabela rf-geral"><thead><tr><th>Nº</th><th>Aberto em</th><th class="rf-esq">Empresa</th><th class="rf-esq">Impressora</th><th>Tipo</th><th class="rf-esq">${tipo === 'Toner' ? 'Toner' : 'Descrição'}</th><th>Status</th><th class="rf-esq">Atendente</th></tr></thead><tbody>
        ${chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return `<tr><td><b>${numCh(c.id)}</b></td><td>${fmtDataHora(c.created_at)}</td><td class="rf-esq">${esc(cliMap[c.cliente_id]?.nome || '')}</td>
          <td class="rf-esq">${e ? esc([e.numero_ativo && 'Ativo ' + e.numero_ativo, nomeEquip(e)].filter(Boolean).join(' · ')) : '—'}</td><td>${esc(c.tipo)}</td>
          <td class="rf-esq">${t ? Object.entries(t.porCor).map(([k, n]) => `${n}× ${nomeCor(k)}`).join(', ') : esc(c.descricao || '')}</td>
          <td>${c.status === 'Concluído' ? 'Finalizado' + (c.concluido_em ? ' ' + fmtData(c.concluido_em) : '') : esc(c.status)}</td><td class="rf-esq">${esc(c.atendente_nome || '—')}</td></tr>`; }).join('') || '<tr><td colspan="8" class="rf-vazio">Nenhum chamado no período.</td></tr>'}
      </tbody></table>
      ${Relatorios.rodape({}, '')}`;
    vista().innerHTML = `
      <div class="ap-titulo no-print"><div><h1>Relatório de chamados</h1><p class="muted">Escolha o período e o tipo. Para o total de toners, deixe em "Solicitação de toner".</p></div>
        <div class="ap-acoes"><a class="btn" href="#/chamados">← Chamados</a><button class="btn" id="cr-csv">⇩ Exportar CSV</button><button class="btn btn-primario" id="cr-imprimir">🖨 Imprimir / Salvar PDF</button></div></div>
      <div class="card card-pad ch-filtros no-print">
        <label class="campo">De<input type="date" id="cr-de" value="${de}" max="${isoDia(hoje)}"></label>
        <label class="campo">Até<input type="date" id="cr-ate" value="${ate}" max="${isoDia(hoje)}"></label>
        <label class="campo">Tipo<select id="cr-tipo">${opcoes([{ v: '', t: 'Todos os tipos' }, ...TIPOS_CHAMADO.map(t => ({ v: t, t: t === 'Toner' ? 'Solicitação de toner' : t }))], tipo)}</select></label>
        ${equipe ? `<label class="campo">Empresa<select id="cr-cli">${opcoes([{ v: '', t: 'Todas as empresas' }, ...clis.map(c => ({ v: String(c.id), t: c.nome }))], String(cliF))}</select></label>` : ''}
        <span class="ap-atalhos">${[['Este mês', 0], ['Mês passado', 1], ['90 dias', 90]].map(([t, n]) => `<button class="btn btn-sm" data-per="${n}">${t}</button>`).join('')}</span>
      </div>
      <div class="rel-folha" id="rel-folha">${folha}</div>`;
    $('#cr-de').onchange = ev => ev.target.value && mudar({ de: ev.target.value });
    $('#cr-ate').onchange = ev => ev.target.value && mudar({ ate: ev.target.value });
    $('#cr-tipo').onchange = ev => mudar({ tipo: ev.target.value });
    if ($('#cr-cli')) $('#cr-cli').onchange = ev => mudar({ cli: ev.target.value });
    $$('[data-per]').forEach(b => b.onclick = () => {
      const n = +b.dataset.per;
      if (n === 0) mudar({ de: isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), ate: isoDia(hoje) });
      else if (n === 1) mudar({ de: isoDia(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)), ate: isoDia(new Date(hoje.getFullYear(), hoje.getMonth(), 0)) });
      else mudar({ de: isoDia(new Date(Date.now() - 89 * 864e5)), ate: isoDia(hoje) });
    });
    $('#cr-imprimir').onclick = () => window.print();
    $('#cr-csv').onclick = () => baixarCSV(`chamados-${de}-a-${ate}.csv`, chs.map(c => { const e = eqMap[c.equipamento_id], t = tonersDo(c); return {
      'Nº': numCh(c.id), 'Aberto em': fmtDataHora(c.created_at), Empresa: cliMap[c.cliente_id]?.nome || '', Impressora: e ? nomeEquip(e) : '', Ativo: e?.numero_ativo || '', Tipo: c.tipo,
      ...Object.fromEntries(CORES_TONER.map(([k, n]) => ['Toner ' + n.toLowerCase(), t?.porCor[k] || ''])), 'Total de toners': t?.total || '',
      'Descrição': c.descricao || '', Contato: c.contato_nome || c.solicitante || '', Telefone: c.contato_telefone || '', WhatsApp: c.contato_whatsapp || '',
      Status: c.status === 'Concluído' ? 'Finalizado' : c.status, Atendente: c.atendente_nome || '', 'Finalizado em': c.concluido_em ? fmtDataHora(c.concluido_em) : '' }; }));
  },
};
