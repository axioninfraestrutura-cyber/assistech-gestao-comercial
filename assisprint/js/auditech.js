// AssisPrint — Auditech: auditoria de impressões.
// O agente instalado no servidor de impressão (opção "Auditar impressões") envia cada impressão: data e hora, usuário,
// computador, setor, impressora, nome do documento, páginas e cópias. O conteúdo dos documentos não é coletado.
//   Auditech.tela()      -> aba "Auditech" (portal do cliente e aba do cliente na Assistech)
//   Auditech.relatorio() -> tipo "Auditech" na tela de Relatórios (folha para imprimir / CSV)

const AUD_LIMITE = 5000;   // impressões carregadas por consulta (o período grande avisa para diminuir)
// o servidor devolve no máximo 1000 linhas por vez: busca de 1000 em 1000 até o limite (mk monta a consulta já ordenada)
async function audLinhas(mk, max = AUD_LIMITE) {
  const tudo = [];
  for (let i = 0; i < max; i += 1000) { const r = chk(await mk().range(i, Math.min(i + 999, max - 1))) || []; tudo.push(...r); if (r.length < Math.min(1000, max - i)) break; }
  return tudo;
}
const AUD_GRUPOS = { usuario: 'Pessoa', setor: 'Setor', computador: 'Computador', impressora: 'Impressora' };
const audIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// "EMPRESA\maria.silva" -> "maria.silva"
const audPessoa = u => (u || '').split('\\').pop() || '';
const audHora = v => { const d = new Date(v); return `${fmtData(d)} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`; };

const Auditech = {
  estado() { try { return JSON.parse(sessionStorage.getItem('ap_aud') || '{}') || {}; } catch { return {}; } },
  guardar(alt) { sessionStorage.setItem('ap_aud', JSON.stringify({ ...this.estado(), ...alt })); },

  // período e filtros salvos (padrão: últimos 7 dias)
  filtros() {
    const st = this.estado(), hoje = new Date();
    const de = st.de || audIso(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 6)), ate = st.ate || audIso(hoje);
    return { de, ate, usuario: st.usuario || '', setor: st.setor || '', computador: st.computador || '', impressora: st.impressora || '', doc: st.doc || '', por: AUD_GRUPOS[st.por] ? st.por : 'usuario' };
  },

  async carregar(clienteId, f) {
    const mk = () => {
      let q = sb.from('impressoes').select('impresso_em, usuario, computador, setor, impressora, documento, paginas, copias, folhas, cor, servidor, porta')
        .eq('cliente_id', clienteId).gte('impresso_em', new Date(f.de + 'T00:00:00').toISOString()).lte('impresso_em', new Date(f.ate + 'T23:59:59.999').toISOString());
      if (f.setor) q = f.setor === '-' ? q.is('setor', null) : q.eq('setor', f.setor);
      if (f.computador) q = q.ilike('computador', f.computador.replace(/[%_]/g, ''));
      if (f.impressora) q = q.eq('impressora', f.impressora);
      if (f.usuario) q = q.ilike('usuario', `%${f.usuario.replace(/[%_]/g, '')}%`);
      if (f.doc) q = q.ilike('documento', `%${f.doc.replace(/[%_]/g, '')}%`);
      return q.order('impresso_em', { ascending: false }).order('id', { ascending: false });
    };
    return audLinhas(mk);
  },
  // opções dos filtros: o que apareceu nos últimos 90 dias e os computadores cadastrados (com o setor)
  async opcoes(clienteId) {
    const desde = new Date(Date.now() - 90 * 864e5).toISOString();
    const [imp, ats] = await Promise.all([audLinhas(() => sb.from('impressoes').select('setor, computador, impressora').eq('cliente_id', clienteId).gte('impresso_em', desde).order('impresso_em', { ascending: false }).order('id', { ascending: false })),
      sb.from('ativos').select('hostname, setor').eq('cliente_id', clienteId).then(x => x.data || [])]);
    const r = [...imp, ...ats.map(a => ({ setor: a.setor, computador: a.hostname ? String(a.hostname).split('.')[0].toUpperCase() : null }))];
    const uniq = k => [...new Set(r.map(x => k === 'computador' && x[k] ? x[k].toUpperCase() : x[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return { setores: uniq('setor'), computadores: uniq('computador'), impressoras: uniq('impressora'), semSetor: imp.some(x => !x.setor) };
  },
  agrupar(linhas, por) {
    const m = new Map();
    for (const l of linhas) {
      const k = (por === 'usuario' ? audPessoa(l.usuario) : l[por]) || '(não informado)';
      const g = m.get(k) || { chave: k, trabalhos: 0, folhas: 0, ultimo: null };
      g.trabalhos++; g.folhas += l.folhas || 0; if (!g.ultimo || l.impresso_em > g.ultimo) g.ultimo = l.impresso_em;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.folhas - a.folhas || a.chave.localeCompare(b.chave, 'pt-BR'));
  },
  totais(linhas) {
    return { trabalhos: linhas.length, folhas: linhas.reduce((t, l) => t + (l.folhas || 0), 0),
      pessoas: new Set(linhas.map(l => audPessoa(l.usuario)).filter(Boolean)).size,
      computadores: new Set(linhas.map(l => l.computador).filter(Boolean)).size };
  },
  csv(linhas) {
    return linhas.map(l => ({ 'Data e hora': audHora(l.impresso_em), Pessoa: audPessoa(l.usuario), 'Usuário do Windows': l.usuario || '', Computador: l.computador || '',
      Setor: l.setor || '', Impressora: l.impressora || '', Documento: l.documento || '', 'Páginas': l.paginas ?? '', 'Cópias': l.copias ?? 1, Folhas: l.folhas ?? '', Servidor: l.servidor || '' }));
  },
  // campos de filtro (iguais na aba e no relatório)
  camposFiltro(f, op, px) {
    const sel = (id, rot, lista, val, extra = '') => `<label class="campo">${rot}<select id="${px}-${id}"><option value="">Todos</option>${extra}${lista.map(v => `<option ${v === val ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
    return `<label class="campo">De<input type="date" id="${px}-de" value="${f.de}" max="${audIso(new Date())}"></label>
      <label class="campo">Até<input type="date" id="${px}-ate" value="${f.ate}" max="${audIso(new Date())}"></label>
      <label class="campo">Pessoa<input type="search" id="${px}-usuario" value="${esc(f.usuario)}" placeholder="nome do usuário"></label>
      ${sel('setor', 'Setor', op.setores, f.setor, op.semSetor ? `<option value="-" ${f.setor === '-' ? 'selected' : ''}>Sem setor</option>` : '')}
      ${sel('computador', 'Computador', op.computadores, f.computador)}
      ${sel('impressora', 'Impressora', op.impressoras, f.impressora)}
      <label class="campo">Documento<input type="search" id="${px}-doc" value="${esc(f.doc)}" placeholder="parte do nome"></label>`;
  },
  lerFiltros(px) {
    const v = id => ($(`#${px}-${id}`)?.value || '').trim();
    const f = { de: v('de'), ate: v('ate'), usuario: v('usuario'), setor: v('setor'), computador: v('computador'), impressora: v('impressora'), doc: v('doc') };
    if (!f.de || !f.ate) { toast('Informe as duas datas'); return null; }
    if (f.de > f.ate) { toast('A data inicial é depois da final'); return null; }
    return f;
  },

  // ---------------------------------------------------------------- aba Auditech
  // título e as três partes: Impressões (auditoria), Cotas (bloqueio no servidor de impressão) e Cópias (documentos guardados no servidor)
  async tela({ clienteId, alvo } = {}) {
    const cid = clienteId || Est.eu.cliente_id, raiz = alvo || vista();
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    if (!alvo && q.get('aba') === 'cotas') this.guardar({ sub: 'cotas' });   // link do aviso "cota esgotada"
    const sub = ['cotas', 'copias', 'fila'].includes(this.estado().sub) ? this.estado().sub : 'impressoes';
    raiz.innerHTML = `${alvo ? '' : `<div class="ap-titulo"><div><h1>Auditech</h1><p class="muted">Auditoria de impressões: quem imprimiu, de qual computador e setor, em qual impressora, o nome do documento, as páginas e a data e hora exatas.</p></div></div>`}
      <div class="au-subabas" id="au-sub"><button type="button" data-sub="impressoes" class="${sub === 'impressoes' ? 'ativo' : ''}">Impressões</button><button type="button" data-sub="cotas" class="${sub === 'cotas' ? 'ativo' : ''}">Cotas</button><button type="button" data-sub="copias" class="${sub === 'copias' ? 'ativo' : ''}">Cópias</button>${ehEquipe() ? `<button type="button" data-sub="fila" class="${sub === 'fila' ? 'ativo' : ''}">Fila central</button>` : ''}</div>
      <div id="au-corpo"></div>`;
    $$('#au-sub button').forEach(b => b.onclick = () => {
      this.guardar({ sub: b.dataset.sub });
      if (!alvo && q.get('aba')) location.hash = '#/auditech'; else this.tela({ clienteId, alvo });
    });
    const corpo = $('#au-corpo');
    try {
      if (sub === 'cotas') await Cotas.tela({ cid, el: corpo, recarregar: () => this.tela({ clienteId, alvo }) });
      else if (sub === 'copias') await Copias.tela({ cid, el: corpo, recarregar: () => this.tela({ clienteId, alvo }) });
      else if (sub === 'fila') await Fila.tela({ cid, el: corpo, recarregar: () => this.tela({ clienteId, alvo }) });
      else await this.impressoes({ clienteId, alvo, cid, el: corpo });
    } catch (e) {   // nunca deixa a aba em branco: mostra o motivo
      console.error(e);
      corpo.innerHTML = `<div class="card card-pad"><h3>Não foi possível abrir esta parte</h3><p class="muted">${esc(e?.message || String(e))}</p><p class="muted small">Atualize a página (Ctrl+Shift+R). Se continuar, envie esta mensagem para o suporte.</p></div>`;
    }
  },

  async impressoes({ clienteId, alvo, cid, el }) {
    const f = this.filtros();
    const [linhas, op, srv] = await Promise.all([this.carregar(cid, f), this.opcoes(cid),
      sb.from('ativos').select('hostname, auditech_em').eq('cliente_id', cid).not('auditech_em', 'is', null).order('auditech_em', { ascending: false }).limit(5).then(r => r.data || [])]);
    const t = this.totais(linhas), grupos = this.agrupar(linhas, f.por), maxF = Math.max(1, ...grupos.map(g => g.folhas));
    const filtrado = f.usuario || f.setor || f.computador || f.impressora || f.doc;
    const exporta = ehCliente() || pode('relatorios.exportar');
    const podeRel = (ehCliente() ? pode('portal.relatorios') : pode('relatorios.ver')) && veValores();
    const MOSTRAR = 300;
    const servidores = srv.length ? srv.map(s => `<b>${esc(s.hostname || 'servidor')}</b> (último envio ${fmtDataHora(s.auditech_em)})`).join(', ') : null;
    el.innerHTML = `
      ${exporta ? `<div class="au-acoes-aba"><button class="btn btn-sm" id="au-csv">⇩ Exportar CSV</button>${podeRel ? '<button class="btn btn-sm" id="au-rel">🖨 Relatório para imprimir</button>' : ''}</div>` : ''}
      <div class="card card-pad au-filtros">
        <div class="au-campos">${this.camposFiltro(f, op, 'au')}</div>
        <div class="au-botoes"><button class="btn btn-primario" id="au-aplicar">Filtrar</button>
          <span class="ap-atalhos">${[['Hoje', 0], ['7 dias', 6], ['30 dias', 29], ['90 dias', 89]].map(([tx, n]) => `<button class="btn btn-sm" data-dias="${n}">${tx}</button>`).join('')}</span>
          ${filtrado ? '<button class="btn btn-sm" id="au-limpar">Limpar filtros</button>' : ''}</div>
      </div>
      <div class="au-resumo">
        <span><b>${fmtNum(t.trabalhos)}</b> impress${t.trabalhos === 1 ? 'ão' : 'ões'}</span><span><b>${fmtNum(t.folhas)}</b> folhas</span>
        <span><b>${fmtNum(t.pessoas)}</b> pessoa${t.pessoas === 1 ? '' : 's'}</span><span><b>${fmtNum(t.computadores)}</b> computador${t.computadores === 1 ? '' : 'es'}</span>
        <span>${fmtData(new Date(f.de + 'T12:00'))} a ${fmtData(new Date(f.ate + 'T12:00'))}</span>
      </div>
      ${linhas.length >= AUD_LIMITE ? `<p class="au-aviso">Período com muitas impressões: aparecem as ${fmtNum(AUD_LIMITE)} mais recentes. Diminua o período ou use os filtros para ver tudo.</p>` : ''}
      <div class="card au-lista">
        <div class="au-cab card-pad"><h3>Histórico de impressões</h3><span class="muted small">${linhas.length > MOSTRAR ? `mostrando as ${MOSTRAR} mais recentes de ${fmtNum(linhas.length)} (todas no CSV)` : `${fmtNum(linhas.length)} no período`}</span></div>
        <div class="tabela-wrap"><table class="tabela-compacta au-tabela"><thead><tr><th>Data e hora</th><th>Pessoa</th><th>Computador</th><th>Setor</th><th>Impressora</th><th>Documento</th><th>Tipo</th><th class="num">Págs.</th><th class="num">Cóp.</th><th class="num">Folhas</th></tr></thead><tbody>
        ${linhas.length ? linhas.slice(0, MOSTRAR).map(l => `<tr><td class="au-hora">${audHora(l.impresso_em)}</td><td><b>${esc(audPessoa(l.usuario) || '—')}</b></td><td>${esc(l.computador || '—')}</td><td>${esc(l.setor || '—')}</td>
          <td>${esc(l.impressora || '—')}</td><td class="au-doc" title="${esc(l.documento || '')}">${esc(l.documento || '—')}</td><td>${l.cor === true ? 'Colorido' : l.cor === false ? 'P&B' : '—'}</td><td class="num">${l.paginas ?? '—'}</td><td class="num">${l.copias ?? 1}</td><td class="num"><b>${fmtNum(l.folhas || 0)}</b></td></tr>`).join('')
        : `<tr><td colspan="10" class="au-vazio-linha"><b>Nenhuma impressão ${filtrado ? 'com estes filtros' : 'neste período'}.</b>
          ${servidores ? `O Auditech está ativo em ${servidores}. Cada documento impresso por ele aparece aqui em até 15 minutos.` : 'Para começar, instale o agente AssisPrint no <b>servidor de impressão</b> da empresa e marque a opção <b>“Auditar impressões (Auditech)”</b>.'}</td></tr>`}
        </tbody></table></div>
      </div>
      ${linhas.length ? `<div class="card card-pad au-ranking">
        <div class="au-cab"><h3>Quem mais imprimiu</h3>
          <div class="rs-alterna au-seg" id="au-por">${Object.entries(AUD_GRUPOS).map(([k, tx]) => `<button type="button" data-por="${k}" class="${k === f.por ? 'ativo' : ''}">${tx}</button>`).join('')}</div></div>
        <ol class="au-barras">${grupos.slice(0, 12).map(g => `<li><div class="au-bt"><b title="${esc(g.chave)}">${esc(g.chave)}</b><span>${fmtNum(g.folhas)} folhas · ${fmtNum(g.trabalhos)} impress${g.trabalhos === 1 ? 'ão' : 'ões'}</span></div>
          <div class="au-barra"><i style="width:${Math.max(2, Math.round(g.folhas * 100 / maxF))}%"></i></div></li>`).join('')}</ol>
        ${grupos.length > 12 ? `<p class="muted small">+ ${grupos.length - 12} no relatório completo</p>` : ''}
      </div>` : ''}`;

    const aplicar = (alt) => { this.guardar(alt); this.tela({ clienteId, alvo }); };
    $('#au-aplicar').onclick = () => { const nf = this.lerFiltros('au'); if (nf) aplicar(nf); };
    $$('.au-campos select').forEach(s => s.onchange = () => { const nf = this.lerFiltros('au'); if (nf) aplicar(nf); });
    $$('.au-campos input[type=search]').forEach(i => i.onkeydown = ev => { if (ev.key === 'Enter') $('#au-aplicar').click(); });
    $$('.au-botoes [data-dias]').forEach(b => b.onclick = () => { const h = new Date(); aplicar({ de: audIso(new Date(h.getFullYear(), h.getMonth(), h.getDate() - +b.dataset.dias)), ate: audIso(h) }); });
    if ($('#au-limpar')) $('#au-limpar').onclick = () => aplicar({ usuario: '', setor: '', computador: '', impressora: '', doc: '' });
    $$('#au-por button').forEach(b => b.onclick = () => aplicar({ por: b.dataset.por }));
    if ($('#au-csv')) $('#au-csv').onclick = () => linhas.length ? baixarCSV(`auditech-${f.de}-a-${f.ate}.csv`, this.csv(linhas)) : toast('Nenhuma impressão para exportar');
    // relatório para imprimir: abre a tela de Relatórios já no tipo Auditech, com a mesma empresa
    if ($('#au-rel')) $('#au-rel').onclick = () => { try { const r = JSON.parse(sessionStorage.getItem('ap_rel') || '{}'); sessionStorage.setItem('ap_rel', JSON.stringify({ ...r, tipo: 'auditech', cli: cid })); } catch { } location.hash = '#/relatorios'; };
  },

  // ---------------------------------------------------------------- relatório (tela Relatórios, tipo "Auditech")
  async relatorio({ clis, cli, equipe, exporta, botoesTipo, mudarRel }) {
    const f = this.filtros(), st = this.estado();
    const detalhe = st.detalhe !== false;
    const [linhas, op] = await Promise.all([this.carregar(cli.id, f), this.opcoes(cli.id)]);
    const t = this.totais(linhas), grupos = this.agrupar(linhas, f.por);
    const rotuloPer = `${fmtData(new Date(f.de + 'T12:00'))} a ${fmtData(new Date(f.ate + 'T12:00'))}`;
    const filtrosTxt = [f.usuario && `Pessoa: ${f.usuario}`, f.setor && `Setor: ${f.setor === '-' ? 'sem setor' : f.setor}`, f.computador && `Computador: ${f.computador}`,
      f.impressora && `Impressora: ${f.impressora}`, f.doc && `Documento contém: ${f.doc}`].filter(Boolean);
    const passo = (n, titulo) => `<div class="rs-passo-tit"><span class="rs-n">${n}</span><b>${titulo}</b></div>`;
    let n = 0;
    const DET_MAX = 2000;
    const folha = `${Relatorios.cabecalho('Relatório Auditech · auditoria de impressões')}
      <div class="rf-cliente"><div class="rf-cli-esq"><span class="rf-rot">Cliente</span><div><b>${esc(cli.nome)}</b>${cli.cnpj ? `<br><b>CNPJ:</b> ${esc(fmtCnpj(cli.cnpj))}` : ''}</div></div>
        <div class="rf-cli-dir"><div><b>Período</b> ${rotuloPer}</div><div><b>Impressões</b> ${fmtNum(t.trabalhos)}</div><div><b>Folhas</b> ${fmtNum(t.folhas)}</div><div><b>Pessoas</b> ${fmtNum(t.pessoas)}</div></div></div>
      ${filtrosTxt.length ? `<p class="au-rf-filtros"><b>Filtros:</b> ${filtrosTxt.map(esc).join(' · ')}</p>` : ''}
      <h4 class="au-rf-tit">Por ${AUD_GRUPOS[f.por].toLowerCase()}</h4>
      <table class="rf-tabela au-rf"><thead><tr><th class="rf-esq">${AUD_GRUPOS[f.por]}</th><th>Impressões</th><th>Folhas</th><th>% das folhas</th><th>Última impressão</th></tr></thead><tbody>
        ${grupos.length ? grupos.map(g => `<tr><td class="rf-esq">${esc(g.chave)}</td><td>${fmtNum(g.trabalhos)}</td><td><b>${fmtNum(g.folhas)}</b></td><td>${t.folhas ? (g.folhas * 100 / t.folhas).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '—'}</td><td>${audHora(g.ultimo)}</td></tr>`).join('')
          : '<tr><td colspan="5" class="rf-esq">Nenhuma impressão no período.</td></tr>'}
        <tr class="au-rf-total"><td class="rf-esq"><b>Total</b></td><td><b>${fmtNum(t.trabalhos)}</b></td><td><b>${fmtNum(t.folhas)}</b></td><td>100%</td><td></td></tr>
      </tbody></table>
      ${detalhe && linhas.length ? `<h4 class="au-rf-tit">Impressões${linhas.length > DET_MAX ? ` (as ${fmtNum(DET_MAX)} mais recentes; todas no CSV)` : ''}</h4>
      <table class="rf-tabela au-rf au-rf-det"><thead><tr><th class="rf-esq">Data e hora</th><th class="rf-esq">Pessoa</th><th class="rf-esq">Computador</th><th class="rf-esq">Setor</th><th class="rf-esq">Impressora</th><th class="rf-esq">Documento</th><th>Págs.</th><th>Cóp.</th><th>Folhas</th></tr></thead><tbody>
        ${linhas.slice(0, DET_MAX).map(l => `<tr><td class="rf-esq">${audHora(l.impresso_em)}</td><td class="rf-esq">${esc(audPessoa(l.usuario) || '—')}</td><td class="rf-esq">${esc(l.computador || '—')}</td><td class="rf-esq">${esc(l.setor || '—')}</td><td class="rf-esq">${esc(l.impressora || '—')}</td><td class="rf-esq au-doc">${esc(l.documento || '—')}</td><td>${l.paginas ?? '—'}</td><td>${l.copias ?? 1}</td><td>${fmtNum(l.folhas || 0)}</td></tr>`).join('')}
      </tbody></table>` : ''}
      ${Relatorios.rodape({}, 'Registro feito pelo servidor de impressão da empresa (registro de impressão do Windows). Páginas e cópias informadas pelo driver da impressora no momento da impressão; o conteúdo dos documentos não é coletado.')}`;

    vista().innerHTML = `
      <div class="ap-titulo no-print"><div><h1>Relatórios</h1><p class="muted">Auditech: escolha o período e os filtros. A folha ao lado atualiza na hora.</p></div></div>
      <div class="rs-estudio">
        <aside class="rs-painel no-print">
          <section class="rs-passo">${passo(++n, 'Relatório')}${botoesTipo}</section>
          ${equipe ? `<section class="rs-passo">${passo(++n, 'Empresa')}
            <select id="rel-cli" class="rs-campo" aria-label="Cliente">${clis.map(c => `<option value="${c.id}" ${c.id === cli.id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></section>` : ''}
          <section class="rs-passo">${passo(++n, 'Período e filtros')}
            <div class="au-rel-campos">${this.camposFiltro(f, op, 'ar')}</div>
            <button class="btn btn-sm" id="ar-aplicar">Aplicar</button>
          </section>
          <section class="rs-passo">${passo(++n, 'Agrupar por')}
            <div class="rs-alterna" id="ar-por">${Object.entries(AUD_GRUPOS).map(([k, tx]) => `<button type="button" data-por="${k}" class="${k === f.por ? 'ativo' : ''}">${tx}</button>`).join('')}</div>
            <label class="opcao-radio"><input type="checkbox" id="ar-det" ${detalhe ? 'checked' : ''}> Listar cada impressão na folha</label>
          </section>
          ${exporta ? `<div class="rs-acoes"><button class="btn btn-primario" id="rel-imprimir">🖨 Imprimir / Salvar PDF</button><button class="btn" id="rel-csv">⇩ Exportar CSV</button></div>` : ''}
        </aside>
        <section class="rs-mesa">
          <div class="rs-barra no-print"><div class="rs-resumo">
            <div><span>Auditech</span><b>${rotuloPer}</b></div>
            <div><span>Impressões</span><b>${fmtNum(t.trabalhos)}</b></div>
            <div class="rs-total"><span>Folhas</span><b>${fmtNum(t.folhas)}</b></div></div>
            <div class="rs-zoom" id="rel-zoom" title="Tamanho da folha na tela (não muda a impressão)">
              <button type="button" data-z="-" aria-label="Diminuir">−</button><span>100%</span><button type="button" data-z="+" aria-label="Aumentar">+</button><button type="button" data-z="auto" class="rs-ajustar" title="Caber a folha inteira na tela">Ajustar</button>
            </div></div>
          <div class="rs-papel"><div class="rel-folha" id="rel-folha">${folha}</div></div>
        </section>
      </div>`;

    $$('#rel-tipo button').forEach(b => b.onclick = () => mudarRel({ tipo: b.dataset.tipo }));
    if ($('#rel-cli')) $('#rel-cli').onchange = ev => mudarRel({ cli: +ev.target.value });
    const recarregar = alt => { this.guardar(alt); mudarRel({}); };
    $('#ar-aplicar').onclick = () => { const nf = this.lerFiltros('ar'); if (nf) recarregar(nf); };
    $$('.au-rel-campos select').forEach(s => s.onchange = () => { const nf = this.lerFiltros('ar'); if (nf) recarregar(nf); });
    $$('#ar-por button').forEach(b => b.onclick = () => recarregar({ por: b.dataset.por }));
    $('#ar-det').onchange = ev => recarregar({ detalhe: ev.target.checked });
    Relatorios.ligarZoom();
    if ($('#rel-imprimir')) $('#rel-imprimir').onclick = () => window.print();
    if ($('#rel-csv')) $('#rel-csv').onclick = () => linhas.length ? baixarCSV(`auditech-${cli.nome.replace(/\W+/g, '-')}-${f.de}-a-${f.ate}.csv`, this.csv(linhas)) : toast('Nenhuma impressão para exportar');
  },
};
