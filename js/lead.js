// Painel de detalhe do lead, cadastro e modais de atividade
const Lead = {
  atual: null,
  aoMudar: null,
  aba: 'resumo',

  fechar() {
    $('#painel').classList.add('hidden'); $('#painel-fundo').classList.add('hidden');
    $('#painel').innerHTML = '';
    if (this.mudou && this.aoMudar) this.aoMudar();
    this.atual = null; this.mudou = false;
  },

  async abrir(id, aoMudar) {
    if (aoMudar) this.aoMudar = aoMudar; else if (!this.atual) this.aoMudar = () => App.recarregar && App.recarregar();
    $('#painel').classList.remove('hidden'); $('#painel-fundo').classList.remove('hidden');
    if (!this.atual || this.atual.lead.id !== id) $('#painel').innerHTML = '<div class="carregando" style="margin-top:80px">Carregando lead…</div>';
    try {
      this.atual = await Dados.obterLead(id);
      this.render();
    } catch (e) { erro(e); this.fechar(); }
  },
  async recarregar() { this.mudou = true; await this.abrir(this.atual.lead.id); },

  render() {
    const { lead: l, contatos, atividades, historico } = this.atual;
    const idx = ETAPAS.indexOf(l.etapa);
    const wa = linkWhats(l.whatsapp || l.telefone);
    const p = $('#painel');
    p.innerHTML = `
      <div class="painel-topo">
        <button class="btn-icone fechar" id="pl-fechar" title="Fechar">✕</button>
        <h2>${esc(l.empresa)}</h2>
        <div class="sub">${esc([l.nome_fantasia, l.segmento, l.categoria, l.cnpj ? 'CNPJ ' + l.cnpj : null].filter(Boolean).join(' · '))}</div>
        <div class="painel-acoes">
          ${l.telefone ? `<a class="btn btn-sm" href="tel:${esc(soDigitos(l.telefone))}">☎ ${esc(l.telefone)}</a>` : ''}
          ${wa ? `<a class="btn btn-sm" href="${wa}" target="_blank" rel="noopener">✆ WhatsApp</a>` : ''}
          ${l.email ? `<a class="btn btn-sm" href="mailto:${esc(l.email.split(/[;\s]/)[0])}">✉ E-mail</a>` : ''}
          <button class="btn btn-sm" id="pl-editar" title="Alterar telefone, WhatsApp, e-mail, CNPJ, contato e endereço">✎ Editar dados</button>
          <button class="btn btn-sm" id="pl-registrar">☏ Registrar contato</button>
          <button class="btn btn-sm" id="pl-agendar">◷ Agendar</button>
        </div>
      </div>
      <div class="painel-corpo">
        <div class="card card-pad">
          <h3>Etapa do funil <span class="muted small" style="font-weight:500">${esc(ETAPA_DESC[l.etapa] || '')}</span></h3>
          <div class="passos">
            ${ETAPAS.map((e, i) => `<div class="passo ${i < idx && l.etapa !== 'Perdido' ? 'feito' : ''} ${i === idx ? 'atual' : ''} ${e === 'Perdido' ? 'perdido' : ''} ${e === 'Fechado' ? 'fechado' : ''}"
              data-etapa="${e}" title="${esc(ETAPA_DESC[e])}">${e}</div>`).join('')}
          </div>
          ${l.etapa === 'Perdido' && l.motivo_perda ? `<p class="small" style="margin:10px 0 0"><strong>Motivo da perda:</strong> ${esc(l.motivo_perda)}</p>` : ''}
        </div>

        <div class="card card-pad">
          <h3>Qualificação do cliente ${seloQualif(l.qualificacao, l.score)}</h3>
          <div class="qualif-grade">
            <div class="qualif-medidor"><div class="qualif-barra-${esc(l.qualificacao || 'D')}" style="width:${Math.max(3, l.score || 0)}%"></div></div>
            <span class="small muted">${l.qualificacao ? esc(QUALIF_DESC[l.qualificacao]) + ' · ' + (l.score ?? 0) + ' de 100 pontos' : 'Sem pontuação'}</span>
          </div>
          ${l.score_motivos ? `<div class="qualif-motivos">${l.score_motivos.split(' · ').filter(m => !m.startsWith('Oferta:')).map(m => `<span class="chip ${/^⚠|baixo|baixa|MEI|recente|sem |individual|Situação na Receita/i.test(m) ? 'neg' : ''}">${esc(m.replace(/^⚠\s*/, ''))}</span>`).join('')}</div>` : ''}
          ${(l.score_motivos || '').split(' · ').filter(m => m.startsWith('Oferta:')).map(m => `<p class="qualif-oferta"><strong>Sugestão de oferta:</strong> ${esc(m.replace(/^Oferta:\s*/, ''))}</p>`).join('')}
          ${l.rf_consultado_em ? `<dl class="dl" style="margin-top:12px">
            <dt>Situação na Receita</dt><dd>${esc(l.rf_situacao || '—')}</dd>
            <dt>Porte</dt><dd>${esc(l.rf_porte || '—')}${l.rf_mei ? ' · MEI' : ''}${l.rf_simples ? ' · Simples Nacional' : ''}</dd>
            <dt>Capital (Receita)</dt><dd>${l.rf_capital_social != null ? fmtMoeda(l.rf_capital_social) : '—'}</dd>
            <dt>Abertura</dt><dd>${l.rf_data_abertura ? fmtData(l.rf_data_abertura) + ' (' + Math.floor((Date.now() - new Date(l.rf_data_abertura)) / 31557600000) + ' anos)' : '—'}</dd>
            <dt>Natureza jurídica</dt><dd>${esc(l.rf_natureza_juridica || '—')}</dd>
            <dt>Atividade principal</dt><dd>${esc(l.rf_cnae_principal || '—')}</dd>
            <dt>Estrutura</dt><dd>${l.rf_matriz === false ? 'Filial' : 'Matriz'} · ${l.rf_qtd_socios ?? 0} sócio(s) · ${l.rf_qtd_cnaes_sec ?? 0} atividade(s) secundária(s)</dd>
          </dl><p class="small muted" style="margin:8px 0 0">Dados públicos da Receita Federal consultados em ${fmtData(l.rf_consultado_em)}.</p>`
          : `<p class="small muted" style="margin:10px 0 0">${l.cnpj ? 'Dados da Receita ainda não consultados para este CNPJ.' : 'Sem CNPJ cadastrado: a nota usa segmento, base, contato e os dados informados abaixo.'}</p>`}
          <div class="qualif-info">
            <div class="grid-form grid-3col">
              <label class="campo">Quantidade de filiais <span class="campo-botao"><input type="number" min="0" step="1" id="qi-filiais" value="${l.qtd_filiais ?? ''}" placeholder="Ex.: 5"><button type="button" class="btn btn-sm" id="qi-buscar" title="Procura na Receita as filiais com a mesma raiz de CNPJ" ${l.cnpj ? '' : 'disabled'}>⌕ Buscar na Receita</button></span>
                <small class="muted" style="font-weight:500">${l.filiais_consultado_em ? 'Buscado na Receita em ' + fmtData(l.filiais_consultado_em) : (l.cnpj ? 'Clique para buscar pelo CNPJ' : 'Cadastre o CNPJ para buscar')}</small></label>
              <label class="campo">Esta unidade é<select id="qi-unidade">${opcoes(['Matriz', 'Filial'], l.tipo_unidade || '', unidadeDoLead(l) ? unidadeDoLead(l) + ' (Receita)' : 'Não informado')}</select></label>
              <label class="campo">Capital social (R$)<input type="number" min="0" step="0.01" id="qi-capital" value="${l.capital_social ?? ''}" placeholder="${l.rf_capital_social != null ? 'Receita: ' + fmtMoeda(l.rf_capital_social) : 'Ex.: 500000'}"></label>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap">
              <span class="small muted">Informe o que souber: filiais e capital entram na pontuação.</span>
              <button class="btn btn-primario btn-sm" id="qi-salvar">Salvar e recalcular nota</button>
            </div>
          </div>
        </div>

        <div class="card card-pad">
          <h3>Próximo passo</h3>
          <div class="grid-form">
            <label class="campo">Situação do contato<select id="pp-situacao">${opcoes(SITUACOES, l.situacao, '—')}</select></label>
            <label class="campo">Responsável<select id="pp-resp">${opcoes(Dados.opcoesResponsavel(), l.responsavel_id, l.responsavel_nome ? l.responsavel_nome + ' (planilha)' : '— sem responsável —')}</select></label>
            <label class="campo">Próxima ação<input id="pp-acao" list="dl-acoes" value="${esc(l.proxima_acao || '')}" placeholder="Ex.: Ligar novamente"></label>
            <label class="campo">Data da próxima ação<input type="datetime-local" id="pp-data" value="${paraInputDT(l.data_proxima_acao)}"></label>
            <label class="campo">Prioridade<select id="pp-prio">${opcoes(['A', 'B', 'C'], l.prioridade, '—')}</select></label>
            <label class="campo">Valor estimado (R$)<input type="number" step="0.01" min="0" id="pp-valor" value="${l.valor_estimado ?? ''}"></label>
          </div>
          <datalist id="dl-acoes">${PROXIMAS_ACOES.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;gap:10px;flex-wrap:wrap">
            <span class="small muted">Último contato: <strong>${l.data_ultimo_contato ? fmtDataHora(l.data_ultimo_contato) : 'nunca'}</strong>
              · Primeiro contato: <strong>${fmtData(l.data_primeiro_contato)}</strong></span>
            <span style="display:flex;gap:8px">
              <button class="btn btn-sm" id="pp-criar-ativ" title="Cria uma atividade na agenda com esta ação e data">+ Pôr na agenda</button>
              <button class="btn btn-primario btn-sm" id="pp-salvar">Salvar próximo passo</button>
            </span>
          </div>
        </div>

        <div class="card card-pad">
          <div class="abas">
            ${[['resumo', 'Observações e histórico (' + historico.length + ')'], ['atividades', 'Agenda (' + atividades.length + ')'], ['dados', 'Dados da empresa'], ['contatos', 'Contatos (' + (contatos.length + (l.contato_nome ? 1 : 0)) + ')']]
              .map(([k, t]) => `<div class="aba ${this.aba === k ? 'ativa' : ''}" data-aba="${k}">${t}</div>`).join('')}
          </div>
          <div id="aba-conteudo"></div>
        </div>
        <div style="display:flex;justify-content:space-between" class="small muted">
          <span>Origem: ${esc(l.base_origem || '—')} · Criado ${fmtData(l.created_at)} · Atualizado ${relativo(l.updated_at)}</span>
          <a class="link" id="pl-excluir" style="color:var(--vermelho)">Excluir lead</a>
        </div>
      </div>`;

    $('#pl-fechar').onclick = () => this.fechar();
    $('#pl-editar').onclick = () => this.modalEditar();
    $('#pl-registrar').onclick = () => this.modalRegistrar();
    $('#pl-agendar').onclick = () => this.modalAtividade({ lead_id: l.id, leads: { empresa: l.empresa } }, () => this.recarregar());
    $('#pl-excluir').onclick = async () => {
      if (!await confirmar(`Excluir definitivamente o lead "${l.empresa}" com todo o histórico e agenda? Esta ação não pode ser desfeita.`)) return;
      try { await Dados.excluirLead(l.id); toast('Lead excluído'); this.mudou = true; this.fechar(); } catch (e) { erro(e); }
    };
    $$('.passo', p).forEach(el => el.onclick = () => this.mudarEtapa(el.dataset.etapa));
    $$('.aba', p).forEach(el => el.onclick = () => { this.aba = el.dataset.aba; $$('.aba', p).forEach(a => a.classList.toggle('ativa', a === el)); this.renderAba(); });
    $('#pp-salvar').onclick = () => this.salvarProximo();
    $('#qi-salvar').onclick = async () => {
      const num = id => { const v = $(id).value.trim(); return v === '' ? null : Number(v); };
      const campos = { qtd_filiais: num('#qi-filiais'), tipo_unidade: $('#qi-unidade').value || null, capital_social: num('#qi-capital') };
      if ((campos.qtd_filiais != null && (campos.qtd_filiais < 0 || !Number.isInteger(campos.qtd_filiais))) || (campos.capital_social != null && campos.capital_social < 0)) return toast('Confira os números informados', 'erro');
      try { const r = await Dados.salvarLead(l.id, campos); toast('Dados salvos · nova nota ' + r.qualificacao + ' · ' + r.score); this.recarregar(); } catch (e) { erro(e); }
    };
    $('#qi-buscar').onclick = async () => {
      const b = $('#qi-buscar'); b.disabled = true;
      try {
        let qtd;
        if (l.rf_mei) { qtd = 0; toast('MEI não pode ter filiais: quantidade 0'); }
        else {
          b.textContent = 'Buscando…';
          const r = await buscarFiliaisReceita(l.cnpj, (n, achadas) => { b.textContent = `Verificando /${String(n + 1).padStart(4, '0')} · ${achadas} achada(s)`; });
          qtd = r.ativas;
          toast(r.limite ? `${r.ativas} filiais ativas (ou mais, a busca para em 60)` : `${r.ativas} filial(is) ativa(s)` + (r.total > r.ativas ? ` · ${r.total - r.ativas} encerrada(s)` : ''));
        }
        const s = await Dados.salvarLead(l.id, { qtd_filiais: qtd, filiais_consultado_em: new Date().toISOString() });
        toast('Nota recalculada: ' + s.qualificacao + ' · ' + s.score); this.recarregar();
      } catch (e) { erro(e); b.disabled = false; b.textContent = '⌕ Buscar na Receita'; }
    };
    $('#pp-criar-ativ').onclick = () => {
      const data = deInputDT($('#pp-data').value) || new Date(Date.now() + 86400000).toISOString();
      const acao = $('#pp-acao').value || 'Follow-up';
      const tipo = /whats/i.test(acao) ? 'WhatsApp' : /e-?mail/i.test(acao) ? 'E-mail' : /reuni/i.test(acao) ? 'Reunião' : /proposta/i.test(acao) ? 'Proposta' : /visit/i.test(acao) ? 'Visita' : /lig/i.test(acao) ? 'Ligação' : 'Follow-up';
      this.modalAtividade({ lead_id: l.id, leads: { empresa: l.empresa }, titulo: acao, tipo, data_hora: data, responsavel_id: $('#pp-resp').value || Estado.usuario.id }, () => this.recarregar());
    };
    this.renderAba();
  },

  renderAba() {
    const { lead: l, contatos, atividades, historico } = this.atual;
    const box = $('#aba-conteudo');
    if (this.aba === 'resumo') {
      box.innerHTML = `
        <label class="campo">Nova observação
          <textarea id="obs-texto" placeholder="Registre necessidades, objeções, valores, decisões…"></textarea></label>
        <div style="display:flex;gap:8px;justify-content:flex-end;margin:8px 0 18px">
          <select id="obs-tipo" style="width:auto">${opcoes(['Nota', 'Ligação', 'WhatsApp', 'E-mail', 'Reunião', 'Visita'], 'Nota')}</select>
          <button class="btn btn-primario btn-sm" id="obs-salvar">Adicionar</button></div>
        ${l.observacoes ? `<div class="msg" style="background:var(--roxo-claro);margin:0 0 14px"><strong>Resumo do lead:</strong> ${esc(l.observacoes)}</div>` : ''}
        <div class="timeline">${historico.length ? historico.map(h => `
          <div class="tl-item"><div class="tl-ico">${TIPO_ICO[h.tipo] || '•'}</div>
            <div><div class="quando">${fmtDataHora(h.created_at)} · ${esc(h.tipo)} · ${esc(Dados.nomeUsuario(h.autor_id) || 'Sistema')}
              ${h.autor_id === Estado.usuario.id && h.tipo === 'Nota' ? ` · <a class="link" data-del-hist="${h.id}">excluir</a>` : ''}</div>
            <div class="texto">${esc(h.descricao)}</div></div></div>`).join('') : '<div class="vazio">Sem histórico.</div>'}</div>`;
      $('#obs-salvar').onclick = async () => {
        const t = $('#obs-texto').value.trim(); if (!t) return;
        const tipo = $('#obs-tipo').value;
        try {
          await Dados.registrar(l.id, tipo, t);
          if (tipo !== 'Nota') await Dados.salvarLead(l.id, { data_ultimo_contato: new Date().toISOString(), data_primeiro_contato: l.data_primeiro_contato || new Date().toISOString().slice(0, 10) });
          toast('Observação registrada'); this.recarregar();
        } catch (e) { erro(e); }
      };
      $$('[data-del-hist]', box).forEach(a => a.onclick = async () => { if (await confirmar('Excluir esta observação?')) { await Dados.excluirHistorico(a.dataset.delHist).catch(erro); this.recarregar(); } });
    } else if (this.aba === 'atividades') {
      box.innerHTML = `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn btn-primario btn-sm" id="at-nova">+ Agendar atividade</button></div>
        ${atividades.length ? atividades.map(a => itemAtividade(a, { mostrarLead: false })).join('') : '<div class="vazio">Nenhuma atividade para este lead.</div>'}`;
      $('#at-nova').onclick = () => $('#pl-agendar').click();
      atividades.forEach(a => _ativCache[a.id] = a);
      $$('[data-concluir]', box).forEach(el => el.onclick = () => this.modalConcluir(atividades.find(a => a.id == el.dataset.concluir), () => this.recarregar()));
      $$('[data-editar-ativ]', box).forEach(el => el.onclick = () => this.modalAtividade({ ...atividades.find(a => a.id == el.dataset.editarAtiv), leads: { empresa: l.empresa } }, () => this.recarregar()));
    } else if (this.aba === 'dados') {
      box.innerHTML = `${this.formDados(l)}
        <div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn btn-primario btn-sm" id="dd-salvar">Salvar dados</button></div>`;
      $('#dd-salvar').onclick = async () => {
        try { await Dados.salvarLead(l.id, this.lerDados()); toast('Dados salvos'); this.recarregar(); } catch (e) { erro(e); }
      };
    } else if (this.aba === 'contatos') {
      const todos = (l.contato_nome || l.email ? [{ id: null, nome: l.contato_nome || '(contato principal)', cargo: l.contato_cargo, telefone: l.telefone, email: l.email, principal: true }] : []).concat(contatos);
      box.innerHTML = `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn btn-primario btn-sm" id="ct-novo">+ Adicionar contato</button></div>
        ${todos.length ? `<table><thead><tr><th>Nome</th><th>Cargo</th><th>Telefone</th><th>E-mail</th><th></th></tr></thead><tbody>
        ${todos.map(c => `<tr><td><strong>${esc(c.nome)}</strong> ${c.principal ? '<span class="selo ok">principal</span>' : ''}</td><td class="small">${esc(c.cargo || '—')}</td>
          <td class="small">${c.telefone ? `<a class="link" href="tel:${soDigitos(c.telefone)}">${esc(c.telefone)}</a>` : '—'} ${linkWhats(c.whatsapp || c.telefone) ? `<a class="link" target="_blank" rel="noopener" href="${linkWhats(c.whatsapp || c.telefone)}">✆</a>` : ''}</td>
          <td class="small">${c.email ? `<a class="link" href="mailto:${esc(c.email.split(/[;\s]/)[0])}">${esc(c.email)}</a>` : '—'}</td>
          <td style="white-space:nowrap">${c.id ? `<button class="btn btn-sm" data-ct-ed="${c.id}">Editar</button> <button class="btn btn-sm btn-perigo" data-ct-del="${c.id}">✕</button>` : '<span class="small muted">edite em “Dados”</span>'}</td></tr>`).join('')}
        </tbody></table>` : '<div class="vazio">Nenhum contato. Descubra quem decide em Compras, TI ou Administrativo.</div>'}`;
      $('#ct-novo').onclick = () => this.modalContato({ lead_id: l.id });
      $$('[data-ct-ed]', box).forEach(b => b.onclick = () => this.modalContato(contatos.find(c => c.id == b.dataset.ctEd)));
      $$('[data-ct-del]', box).forEach(b => b.onclick = async () => { if (await confirmar('Excluir contato?')) { await Dados.excluirContato(b.dataset.ctDel).catch(erro); this.recarregar(); } });
    }
  },

  modalEditar() {
    const l = this.atual.lead;
    if (this.aba === 'dados') $('#painel .aba[data-aba="resumo"]')?.click(); // evita campos repetidos na tela
    const extras = this.atual.contatos || [];
    abrirModal('Editar dados · ' + l.empresa, this.formDados(l) + this.blocoContatos(extras) +
      '<p class="small muted" style="margin:12px 0 0">Se trocar o CNPJ, o sistema busca os dados da Receita do novo número e recalcula a nota.</p>', {
      salvar: 'Salvar alterações',
      onSalvar: async () => {
        const campos = this.lerDados();
        const contatos = this.lerContatos();
        const novo = (campos.cnpj || '').replace(/\D/g, ''), antigo = (l.cnpj || '').replace(/\D/g, '');
        if (novo && novo.length !== 14) throw new Error('O CNPJ precisa ter 14 dígitos');
        if (novo) campos.cnpj = novo.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
        if (novo !== antigo) {
          Object.assign(campos, { rf_porte: null, rf_capital_social: null, rf_data_abertura: null, rf_natureza_juridica: null, rf_cnae_principal: null,
            rf_situacao: null, rf_mei: null, rf_simples: null, rf_qtd_socios: null, rf_qtd_cnaes_sec: null, rf_matriz: null, rf_consultado_em: null,
            qtd_filiais: null, filiais_consultado_em: null });
          if (novo) {
            try { Object.assign(campos, await buscarReceita(novo)); if (campos.rf_mei) Object.assign(campos, { qtd_filiais: 0, filiais_consultado_em: new Date().toISOString() }); toast('Dados da Receita atualizados para o novo CNPJ'); }
            catch (e) { toast('Não foi possível consultar a Receita agora: ' + e.message, 'erro'); }
          }
        }
        const r = await Dados.salvarLead(l.id, campos);
        await this.salvarContatos(l.id, contatos, extras);
        toast('Dados salvos · nota ' + r.qualificacao + ' · ' + r.score);
        this.recarregar();
      }
    });
    this.ligarCnpj(); this.ligarContatos();
  },
  formDados(l = {}) {
    return `<div class="grid-form">
      <label class="campo full">Empresa (razão social) *<input id="dd-empresa" value="${esc(l.empresa || '')}"></label>
      <label class="campo">Nome fantasia<input id="dd-fantasia" value="${esc(l.nome_fantasia || '')}"></label>
      <label class="campo">CNPJ<input id="dd-cnpj" value="${esc(l.cnpj || '')}"></label>
      <label class="campo">Segmento<input id="dd-segmento" value="${esc(l.segmento || '')}"></label>
      <label class="campo">Base / categoria<select id="dd-categoria">${opcoes(CATEGORIAS, l.categoria, '—')}</select></label>
      <label class="campo">Contato principal<input id="dd-contato" value="${esc(l.contato_nome || '')}"></label>
      <label class="campo">Cargo<input id="dd-cargo" value="${esc(l.contato_cargo || '')}" placeholder="Compras, TI, Administrativo…"></label>
      <label class="campo">Telefone<input id="dd-telefone" value="${esc(l.telefone || '')}"></label>
      <label class="campo">WhatsApp<input id="dd-whatsapp" value="${esc(l.whatsapp || '')}"></label>
      <label class="campo">E-mail<input id="dd-email" value="${esc(l.email || '')}"></label>
      <label class="campo">Site / fonte<input id="dd-site" value="${esc(l.site || '')}"></label>
      <label class="campo">Bairro<input id="dd-bairro" value="${esc(l.bairro || '')}"></label>
      <label class="campo">Cidade<input id="dd-cidade" value="${esc(l.cidade || 'Manaus/AM')}"></label>
      <label class="campo full">Endereço<input id="dd-endereco" value="${esc(l.endereco || '')}"></label>
      <label class="campo full">Oportunidade / produtos de interesse<input id="dd-oportunidade" list="dl-ofertas" value="${esc(l.oportunidade || '')}"></label>
      <datalist id="dl-ofertas">${OFERTAS.map(o => `<option value="${esc(o)}">`).join('')}</datalist>
      <label class="campo full">Resumo / observações gerais<textarea id="dd-obs">${esc(l.observacoes || '')}</textarea></label>
    </div>`;
  },
  // ---------- Outros contatos (além do principal), dentro de "Novo lead" e "Editar dados" ----------
  blocoContatos(lista = []) {
    return `<div class="oc-bloco">
      <div class="oc-topo"><div><strong>Outros contatos</strong><span class="small muted"> · quem mais fala pela empresa (compras, TI, financeiro…)</span></div>
        <button type="button" class="btn btn-sm" id="oc-add">+ Adicionar contato</button></div>
      <div id="oc-lista">${lista.map(c => this.linhaContato(c)).join('')}</div>
      <div class="oc-vazio small muted" id="oc-vazio"${lista.length ? ' hidden' : ''}>Nenhum outro contato. Clique em “+ Adicionar contato” para incluir outro e-mail, celular ou WhatsApp.</div>
    </div>`;
  },
  linhaContato(c = {}) {
    return `<div class="oc-item" data-id="${c.id || ''}">
      <div class="grid-form">
        <label class="campo">Nome *<input class="oc-nome" value="${esc(c.nome || '')}" placeholder="Nome do contato"></label>
        <label class="campo">Cargo / setor<input class="oc-cargo" value="${esc(c.cargo || '')}" placeholder="Compras, TI, Financeiro…"></label>
        <label class="campo">Celular / telefone<input class="oc-tel" value="${esc(c.telefone || '')}" inputmode="tel" placeholder="(92) 90000-0000"></label>
        <label class="campo">WhatsApp<input class="oc-whats" value="${esc(c.whatsapp || '')}" inputmode="tel" placeholder="Se for outro número"></label>
        <label class="campo full">E-mail<input class="oc-email" type="email" value="${esc(c.email || '')}" placeholder="nome@empresa.com.br"></label>
      </div>
      <button type="button" class="oc-remover" title="Remover este contato" aria-label="Remover contato">Remover</button>
    </div>`;
  },
  ligarContatos() {
    const lista = $('#oc-lista'); if (!lista) return;
    const vazio = () => { $('#oc-vazio').hidden = !!lista.children.length; };
    $('#oc-add').onclick = () => { lista.insertAdjacentHTML('beforeend', this.linhaContato()); vazio(); const n = lista.lastElementChild; n.querySelector('.oc-nome').focus(); n.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
    lista.onclick = ev => { const b = ev.target.closest('.oc-remover'); if (b) { b.closest('.oc-item').remove(); vazio(); } };
    lista.addEventListener('input', ev => {   // máscara simples de telefone
      if (!ev.target.matches('.oc-tel, .oc-whats')) return;
      const d = ev.target.value.replace(/\D/g, '').slice(0, 11);
      ev.target.value = d.length > 10 ? d.replace(/^(\d{2})(\d{5})(\d{0,4})/, '($1) $2-$3') : d.length > 6 ? d.replace(/^(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3') : d.length > 2 ? d.replace(/^(\d{2})(\d*)/, '($1) $2') : d;
    });
  },
  lerContatos() {
    return $$('#oc-lista .oc-item').map((el, i) => {
      const v = s => el.querySelector(s).value.trim() || null;
      const c = { id: el.dataset.id ? Number(el.dataset.id) : null, nome: v('.oc-nome'), cargo: v('.oc-cargo'), telefone: v('.oc-tel'), whatsapp: v('.oc-whats'), email: v('.oc-email') };
      if (!c.nome && !c.telefone && !c.whatsapp && !c.email && !c.cargo) return null;   // linha em branco: ignora
      if (!c.nome) { el.querySelector('.oc-nome').focus(); throw new Error(`Informe o nome do ${i + 1}º contato extra`); }
      if (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) { el.querySelector('.oc-email').focus(); throw new Error(`E-mail inválido em "${c.nome}"`); }
      return c;
    }).filter(Boolean);
  },
  async salvarContatos(leadId, novos, antigos = []) {
    const ficam = new Set(novos.filter(c => c.id).map(c => c.id));
    await Promise.all([
      ...antigos.filter(c => !ficam.has(c.id)).map(c => Dados.excluirContato(c.id)),
      ...novos.map(({ id, ...c }) => Dados.salvarContato(id ? { id, ...c } : { ...c, lead_id: leadId })),
    ]);
  },

  lerDados() {
    const v = id => { const x = $('#' + id).value.trim(); return x || null; };
    const r = { empresa: v('dd-empresa'), nome_fantasia: v('dd-fantasia'), cnpj: v('dd-cnpj'), segmento: v('dd-segmento'), categoria: v('dd-categoria'),
      contato_nome: v('dd-contato'), contato_cargo: v('dd-cargo'), telefone: v('dd-telefone'), whatsapp: v('dd-whatsapp'), email: v('dd-email'),
      site: v('dd-site'), bairro: v('dd-bairro'), cidade: v('dd-cidade'), endereco: v('dd-endereco'), oportunidade: v('dd-oportunidade'), observacoes: v('dd-obs') };
    if (!r.empresa) throw new Error('Informe o nome da empresa');
    return r;
  },

  // Ao digitar um CNPJ completo e válido, busca na Receita (BrasilAPI) e preenche os campos vazios do formulário.
  // Guarda os dados da Receita (rf_*) em this.receitaCnpj para o cadastro já salvar com a nota calculada.
  ligarCnpj() {
    const campo = $('#dd-cnpj'); if (!campo) return;
    this.receitaCnpj = null;
    campo.placeholder = '00.000.000/0000-00'; campo.inputMode = 'numeric'; campo.maxLength = 18;
    campo.closest('label').insertAdjacentHTML('beforeend', '<small class="cnpj-status" id="dd-cnpj-status">Digite o CNPJ e os dados da empresa são preenchidos automaticamente.</small>');
    const status = (txt, tipo = '') => { const s = $('#dd-cnpj-status'); if (s) { s.className = 'cnpj-status ' + tipo; s.innerHTML = txt; } };
    const titulo = s => String(s || '').toLowerCase().replace(/(^|[\s/(-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(De|Da|Do|Das|Dos|E)\b/g, w => w.toLowerCase());
    const fone = t => { const d = String(t || '').replace(/\D/g, ''); return d.length === 10 ? d.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3') : d.length === 11 ? d.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3') : ''; };
    const preencher = (id, valor, forcar = false) => { const el = $('#' + id); if (!el || !valor) return false; if (el.value.trim() && !forcar) return false; el.value = valor; el.classList.add('cnpj-preenchido'); setTimeout(() => el.classList.remove('cnpj-preenchido'), 1600); return true; };
    let ultimo = '', seq = 0;
    const consultar = async () => {
      const d = campo.value.replace(/\D/g, '');
      if (d.length < 14) { if (d.length) status(`Faltam ${14 - d.length} dígitos.`); else status('Digite o CNPJ e os dados da empresa são preenchidos automaticamente.'); ultimo = ''; return; }
      if (d === ultimo) return;
      if (cnpjComDv(d.slice(0, 12)) !== d) { status('CNPJ inválido: confira os números.', 'erro'); ultimo = ''; return; }
      ultimo = d; const minha = ++seq;
      status('<span class="cnpj-girando"></span>Buscando os dados na Receita…', 'buscando');
      try {
        const [r, dup] = await Promise.all([
          fetch('https://brasilapi.com.br/api/cnpj/v1/' + d).then(async x => { if (x.status === 404) throw new Error('CNPJ não encontrado na Receita.'); if (!x.ok) throw new Error('Consulta da Receita indisponível agora (' + x.status + '). Preencha manualmente.'); return x.json(); }),
          sb.from('leads').select('id,empresa').eq('cnpj', campo.value.trim()).limit(1).then(x => x.data || []).catch(() => []),
        ]);
        if (minha !== seq) return;
        const ender = [titulo([r.descricao_tipo_de_logradouro, r.logradouro].filter(Boolean).join(' ')), r.numero && r.numero !== 'S/N' ? r.numero : r.numero ? 's/n' : '', titulo(r.complemento), r.cep ? 'CEP ' + String(r.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2') : ''].filter(Boolean).join(', ');
        const cidadeAtual = $('#dd-cidade')?.value.trim();
        const n = [
          preencher('dd-empresa', r.razao_social),
          preencher('dd-fantasia', titulo(r.nome_fantasia)),
          preencher('dd-segmento', r.cnae_fiscal_descricao),
          preencher('dd-telefone', fone(r.ddd_telefone_1)),
          preencher('dd-email', String(r.email || '').toLowerCase()),
          preencher('dd-bairro', titulo(r.bairro)),
          preencher('dd-cidade', r.municipio ? titulo(r.municipio) + '/' + r.uf : '', !cidadeAtual || cidadeAtual === 'Manaus/AM'),
          preencher('dd-endereco', ender),
        ].filter(Boolean).length;
        this.receitaCnpj = { cnpj: d, dados: await buscarReceitaDeJson(r) };
        const sit = r.descricao_situacao_cadastral || '';
        const aviso = sit && sit.toUpperCase() !== 'ATIVA' ? ` · <b>Atenção: situação ${esc(sit)}</b>` : '';
        const dupTxt = dup.length ? ` · <b>Já existe um lead com este CNPJ: ${esc(dup[0].empresa)}</b>` : '';
        status(`<b>${esc(titulo(r.nome_fantasia) || r.razao_social)}</b> · ${n ? n + ' campo' + (n > 1 ? 's preenchidos' : ' preenchido') : 'campos já estavam preenchidos'}${sit ? ' · ' + esc(titulo(sit)) : ''}${aviso}${dupTxt}`, aviso || dupTxt ? 'alerta' : 'ok');
      } catch (e) { if (minha === seq) { status(esc(e.message || 'Não consegui consultar a Receita.'), 'erro'); ultimo = ''; } }
    };
    campo.addEventListener('input', () => {
      // máscara 00.000.000/0000-00
      const d = campo.value.replace(/\D/g, '').slice(0, 14);
      const m = d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
      if (campo.value !== m) campo.value = m;
      consultar();
    });
    if (campo.value.replace(/\D/g, '').length === 14) ultimo = campo.value.replace(/\D/g, '');   // ao editar, não consulta de novo sem mudar
  },

  async mudarEtapa(etapa) {
    const l = this.atual.lead; if (etapa === l.etapa) return;
    const campos = { etapa };
    if (etapa === 'Perdido') { const m = prompt('Motivo da perda:', l.motivo_perda || ''); if (m === null) return; campos.motivo_perda = m || null; }
    if (etapa !== 'Prospecção' && !l.responsavel_id && !l.responsavel_nome) campos.responsavel_id = Estado.usuario.id;
    if (etapa === 'Contato' && !l.data_primeiro_contato) campos.data_primeiro_contato = new Date().toISOString().slice(0, 10);
    if (etapa === 'Fechado' || etapa === 'Perdido') { campos.data_proxima_acao = null; campos.proxima_acao = null; }
    try { await Dados.salvarLead(l.id, campos); toast(`Etapa: ${etapa}`); this.recarregar(); } catch (e) { erro(e); }
  },

  async salvarProximo() {
    const l = this.atual.lead;
    const campos = {
      situacao: $('#pp-situacao').value || null,
      proxima_acao: $('#pp-acao').value.trim() || null,
      data_proxima_acao: deInputDT($('#pp-data').value),
      prioridade: $('#pp-prio').value || null,
      valor_estimado: $('#pp-valor').value === '' ? null : Number($('#pp-valor').value),
    };
    const resp = $('#pp-resp').value;
    if (resp) campos.responsavel_id = resp;
    if (l.etapa === 'Prospecção' && (campos.proxima_acao || campos.data_proxima_acao)) campos.etapa = 'Novo Lead';
    try { await Dados.salvarLead(l.id, campos); toast('Próximo passo salvo'); this.recarregar(); } catch (e) { erro(e); }
  },

  modalRegistrar() {
    const l = this.atual.lead;
    abrirModal('Registrar contato com ' + l.empresa, `
      <div class="grid-form">
        <label class="campo">Canal<select id="rg-tipo">${opcoes(['Ligação', 'WhatsApp', 'E-mail', 'Reunião', 'Visita'], 'Ligação')}</select></label>
        <label class="campo">Situação após o contato<select id="rg-sit">${opcoes(SITUACOES, l.situacao || 'Aguardando retorno')}</select></label>
        <label class="campo full">O que aconteceu?<textarea id="rg-texto" placeholder="Ex.: Falei com Jorge (Compras). Pediu proposta de 10 impressoras."></textarea></label>
        <label class="campo">Avançar etapa para<select id="rg-etapa">${opcoes(ETAPAS, l.etapa === 'Prospecção' || l.etapa === 'Novo Lead' ? 'Contato' : l.etapa)}</select></label>
        <label class="campo">Próxima ação<input id="rg-acao" list="dl-acoes2" value="Fazer follow-up"></label>
        <datalist id="dl-acoes2">${PROXIMAS_ACOES.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
        <label class="campo">Data da próxima ação<input type="datetime-local" id="rg-data" value="${paraInputDT(new Date(Date.now() + 2 * 86400000).setHours(9, 0, 0, 0))}"></label>
        <label class="campo" style="flex-direction:row;align-items:center;gap:8px;margin-top:22px"><input type="checkbox" id="rg-agenda" checked style="width:auto"> Colocar a próxima ação na agenda</label>
      </div>`, {
      salvar: 'Registrar',
      onSalvar: async () => {
        const tipo = $('#rg-tipo').value, texto = $('#rg-texto').value.trim();
        if (!texto) { toast('Descreva o contato', 'erro'); return false; }
        const agora = new Date().toISOString();
        await Dados.registrar(l.id, tipo, texto);
        const campos = { situacao: $('#rg-sit').value, data_ultimo_contato: agora, proxima_acao: $('#rg-acao').value || null,
          data_proxima_acao: deInputDT($('#rg-data').value), etapa: $('#rg-etapa').value };
        if (!l.data_primeiro_contato) campos.data_primeiro_contato = agora.slice(0, 10);
        if (!l.responsavel_id && !l.responsavel_nome) campos.responsavel_id = Estado.usuario.id;
        await Dados.salvarLead(l.id, campos);
        if ($('#rg-agenda').checked && campos.data_proxima_acao) {
          const acao = campos.proxima_acao || 'Follow-up';
          const t = /whats/i.test(acao) ? 'WhatsApp' : /e-?mail/i.test(acao) ? 'E-mail' : /reuni/i.test(acao) ? 'Reunião' : /proposta/i.test(acao) ? 'Proposta' : /lig/i.test(acao) ? 'Ligação' : 'Follow-up';
          await Dados.salvarAtividade({ lead_id: l.id, tipo: t, titulo: acao, data_hora: campos.data_proxima_acao, responsavel_id: l.responsavel_id || Estado.usuario.id });
        }
        toast('Contato registrado'); this.recarregar();
      }
    });
  },

  modalContato(c) {
    abrirModal(c.id ? 'Editar contato' : 'Novo contato', `
      <div class="grid-form">
        <label class="campo">Nome *<input id="ct-nome" value="${esc(c.nome || '')}"></label>
        <label class="campo">Cargo<input id="ct-cargo" value="${esc(c.cargo || '')}"></label>
        <label class="campo">Telefone<input id="ct-tel" value="${esc(c.telefone || '')}"></label>
        <label class="campo">WhatsApp<input id="ct-whats" value="${esc(c.whatsapp || '')}"></label>
        <label class="campo full">E-mail<input id="ct-email" value="${esc(c.email || '')}"></label>
      </div>`, {
      onSalvar: async () => {
        const r = { lead_id: c.lead_id, nome: $('#ct-nome').value.trim(), cargo: $('#ct-cargo').value || null, telefone: $('#ct-tel').value || null,
          whatsapp: $('#ct-whats').value || null, email: $('#ct-email').value || null };
        if (!r.nome) { toast('Informe o nome', 'erro'); return false; }
        if (c.id) r.id = c.id;
        await Dados.salvarContato(r); toast('Contato salvo'); this.recarregar();
      }
    });
  },

  // Agendar / editar atividade. a = {id?, lead_id?, leads?:{empresa}, ...}
  modalAtividade(a = {}, aoSalvar) {
    const dt = a.data_hora || new Date(Date.now() + 86400000).setHours(9, 0, 0, 0);
    const m = abrirModal(a.id ? 'Editar atividade' : 'Agendar atividade', `
      <div class="grid-form">
        <label class="campo full">Lead / empresa
          <input id="av-lead-busca" placeholder="Digite para buscar a empresa…" value="${esc(a.leads?.empresa || '')}" ${a.lead_id && !a.id ? '' : ''}>
          <input type="hidden" id="av-lead" value="${a.lead_id || ''}">
          <div id="av-ac" class="ac-lista hidden"></div></label>
        <label class="campo">Tipo<select id="av-tipo">${opcoes(TIPOS_ATIV, a.tipo || 'Ligação')}</select></label>
        <label class="campo">Data e hora<input type="datetime-local" id="av-data" value="${paraInputDT(dt)}"></label>
        <label class="campo full">Título *<input id="av-titulo" value="${esc(a.titulo || '')}" placeholder="Ex.: Ligar para Compras"></label>
        <label class="campo">Duração (min)<input type="number" id="av-dur" value="${a.duracao_min || 30}" min="5" step="5"></label>
        <label class="campo">Responsável<select id="av-resp">${opcoes(Dados.opcoesResponsavel(), a.responsavel_id || Estado.usuario.id)}</select></label>
        ${a.id ? `<label class="campo">Status<select id="av-status">${opcoes(['Agendada', 'Concluída', 'Cancelada'], a.status)}</select></label>
          <label class="campo">Resultado<input id="av-res" value="${esc(a.resultado || '')}"></label>` : ''}
        <label class="campo full">Descrição / pauta<textarea id="av-desc">${esc(a.descricao || '')}</textarea></label>
      </div>`, {
      extraRodape: a.id ? `<button class="btn btn-perigo" style="margin-right:auto" id="av-excluir">Excluir</button>` : '',
      onSalvar: async () => {
        const r = { lead_id: Number($('#av-lead').value) || null, tipo: $('#av-tipo').value, data_hora: deInputDT($('#av-data').value),
          titulo: $('#av-titulo').value.trim(), duracao_min: Number($('#av-dur').value) || 30, responsavel_id: $('#av-resp').value || null,
          descricao: $('#av-desc').value || null };
        if (!r.titulo) { toast('Informe o título', 'erro'); return false; }
        if (!r.data_hora) { toast('Informe a data', 'erro'); return false; }
        if (a.id) { r.id = a.id; r.status = $('#av-status').value; r.resultado = $('#av-res').value || null; }
        await Dados.salvarAtividade(r); toast(a.id ? 'Atividade atualizada' : 'Atividade agendada');
        if (aoSalvar) aoSalvar();
      }
    });
    if (a.id) $('#av-excluir', m).onclick = async () => { if (await confirmar('Excluir esta atividade?')) { await Dados.excluirAtividade(a.id).catch(erro); fecharModal(); aoSalvar && aoSalvar(); } };
    const busca = $('#av-lead-busca', m), ac = $('#av-ac', m);
    busca.oninput = debounce(async () => {
      $('#av-lead', m).value = '';
      const t = busca.value.trim(); if (t.length < 2) { ac.classList.add('hidden'); return; }
      const { data } = await Dados.buscarLeads({ q: t, ordem: 'empresa', asc: true }, 0, 12);
      ac.innerHTML = data.map(l => `<div class="ac-item" data-id="${l.id}" data-nome="${esc(l.empresa)}"><strong>${esc(l.empresa)}</strong> <span class="muted small">${esc(l.etapa)} · ${esc(l.categoria || '')}</span></div>`).join('') || '<div class="ac-item muted">Nada encontrado</div>';
      ac.classList.remove('hidden');
      $$('.ac-item[data-id]', ac).forEach(it => it.onclick = () => { $('#av-lead', m).value = it.dataset.id; busca.value = it.dataset.nome; ac.classList.add('hidden');
        if (!$('#av-titulo', m).value) $('#av-titulo', m).value = $('#av-tipo', m).value + ' — ' + it.dataset.nome; });
    }, 300);
  },

  modalConcluir(a, aoSalvar) {
    abrirModal('Concluir atividade', `
      <p><strong>${esc(a.titulo)}</strong><br><span class="muted small">${esc(a.tipo)} · ${fmtDataHora(a.data_hora)}${a.leads ? ' · ' + esc(a.leads.empresa) : ''}</span></p>
      <label class="campo">Resultado / observação<textarea id="cc-res" placeholder="Como foi? O que ficou combinado?"></textarea></label>
      ${a.lead_id ? `<div class="grid-form" style="margin-top:12px">
        <label class="campo">Situação do lead<select id="cc-sit">${opcoes(SITUACOES, a.leads?.situacao || 'Aguardando retorno', '— manter —')}</select></label>
        <label class="campo">Etapa do lead<select id="cc-etapa">${opcoes(ETAPAS, a.leads?.etapa || '', '— manter —')}</select></label>
        <label class="campo">Próxima ação<input id="cc-acao" list="dl-acoes3" placeholder="Opcional"></label>
        <datalist id="dl-acoes3">${PROXIMAS_ACOES.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
        <label class="campo">Data da próxima ação<input type="datetime-local" id="cc-data"></label>
      </div><p class="muted small">Se preencher a próxima ação com data, ela também entra na agenda.</p>` : ''}`, {
      salvar: 'Concluir',
      onSalvar: async () => {
        await Dados.concluirAtividade(a, $('#cc-res').value.trim() || null);
        if (a.lead_id) {
          const campos = {};
          if ($('#cc-sit').value) campos.situacao = $('#cc-sit').value;
          if ($('#cc-etapa').value && $('#cc-etapa').value !== a.leads?.etapa) campos.etapa = $('#cc-etapa').value;
          const acao = $('#cc-acao').value.trim(), data = deInputDT($('#cc-data').value);
          if (acao || data) { campos.proxima_acao = acao || 'Follow-up'; campos.data_proxima_acao = data; }
          else campos.data_proxima_acao = null;
          if (Object.keys(campos).length) await Dados.salvarLead(a.lead_id, campos);
          if (data) await Dados.salvarAtividade({ lead_id: a.lead_id, tipo: 'Follow-up', titulo: acao || 'Follow-up', data_hora: data, responsavel_id: a.responsavel_id });
        }
        toast('Atividade concluída');
        if (aoSalvar) aoSalvar();
      }
    });
  },

  novo() {
    abrirModal('Novo lead', this.formDados({}) + this.blocoContatos() + `
      <div class="grid-form" style="margin-top:12px">
        <label class="campo">Etapa<select id="nv-etapa">${opcoes(ETAPAS, 'Novo Lead')}</select></label>
        <label class="campo">Prioridade<select id="nv-prio">${opcoes(['A', 'B', 'C'], 'B')}</select></label>
      </div>`, {
      salvar: 'Cadastrar lead',
      onSalvar: async () => {
        const r = this.lerDados();
        const contatos = this.lerContatos();
        const dg = (r.cnpj || '').replace(/\D/g, '');
        if (dg && dg.length !== 14) throw new Error('O CNPJ precisa ter 14 dígitos');
        if (dg) r.cnpj = dg.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
        if (dg && this.receitaCnpj?.cnpj === dg) { Object.assign(r, this.receitaCnpj.dados); if (r.rf_mei) Object.assign(r, { qtd_filiais: 0, filiais_consultado_em: new Date().toISOString() }); }
        r.etapa = $('#nv-etapa').value; r.prioridade = $('#nv-prio').value; r.base_origem = 'Cadastro manual';
        r.responsavel_id = Estado.usuario.id;
        const { count } = await sb.from('leads').select('id', { count: 'exact', head: true }).ilike('empresa', r.empresa);
        if (count && !await confirmar(`Já existe ${count} lead com o nome "${r.empresa}". Cadastrar mesmo assim?`, { titulo: 'Lead com o mesmo nome', botao: 'Cadastrar mesmo assim' })) return false;
        const l = await Dados.criarLead(r);
        if (contatos.length) await this.salvarContatos(l.id, contatos).catch(e => toast('Lead salvo, mas não consegui salvar os contatos extras: ' + e.message, 'erro'));
        { const t = contatos.length + (r.contato_nome ? 1 : 0); toast('Lead cadastrado' + (contatos.length ? ` com ${t} contato${t > 1 ? 's' : ''}` : '')); } fecharModal(); App.recarregar && App.recarregar(); this.abrir(l.id);
        return false;
      }
    });
    this.ligarCnpj(); this.ligarContatos(); $('#dd-cnpj').focus();
  }
};
