// Utilidades e constantes compartilhadas
const ETAPAS = ['Prospecção','Novo Lead','Contato','Qualificado','Reunião','Proposta','Negociação','Fechado','Perdido'];
const ETAPA_DESC = {
  'Prospecção': 'Empresa na base, ainda não trabalhada pela equipe.',
  'Novo Lead': 'Lead entrou no CRM.',
  'Contato': 'Equipe iniciou as tentativas de contato.',
  'Qualificado': 'Existe necessidade e oportunidade comercial real.',
  'Reunião': 'Reunião comercial marcada/realizada.',
  'Proposta': 'Proposta comercial apresentada/enviada.',
  'Negociação': 'Cliente discutindo condições para fechamento.',
  'Fechado': 'Venda/contrato concluído.',
  'Perdido': 'Oportunidade encerrada sem venda.'
};
const ETAPA_COR = {
  'Prospecção': '#A9A8C2', 'Novo Lead': '#7B61FF', 'Contato': '#4A1FE0', 'Qualificado': '#22B5E6', 'Reunião': '#0E8FC0',
  'Proposta': '#E8A100', 'Negociação': '#F07B1D', 'Fechado': '#12A150', 'Perdido': '#D93848'
};
const SITUACOES = ['Pendente','Não atendeu','Aguardando retorno','Em andamento','Concluído','Sem interesse','Sem contato válido'];
const PROXIMAS_ACOES = ['Ligar novamente','Enviar WhatsApp','Enviar e-mail','Agendar reunião','Realizar reunião','Enviar proposta','Fazer follow-up','Negociar condições','Aguardar retorno','Visitar cliente','Encerrar lead'];
const TIPOS_ATIV = ['Ligação','WhatsApp','E-mail','Reunião','Visita','Proposta','Follow-up','Tarefa'];
const TIPO_ICO = { 'Ligação':'☎', 'WhatsApp':'✆', 'E-mail':'✉', 'Reunião':'◷', 'Visita':'⌂', 'Proposta':'$', 'Follow-up':'↻', 'Tarefa':'✓',
  'Nota':'✎', 'Etapa':'⇶', 'Situação':'●', 'Responsável':'☺', 'Importação':'⇩', 'Atividade':'◷' };
const CATEGORIAS = ['Saúde','Indústria (PIM)','Empresas Ativas (Varejo)','CRM'];
const OFERTAS = ['Outsourcing de impressão','Locação de notebooks/desktops','Suprimentos (toner, papel, cartuchos)','Peças para impressão',
  'Scanners','Etiquetas/coletores','Gestão de ativos de TI','Suporte técnico','Soluções DICOM'];

function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
function $(sel, el = document) { return el.querySelector(sel); }
function $$(sel, el = document) { return Array.from(el.querySelectorAll(sel)); }

function fmtData(d) {
  if (!d) return '—';
  const dt = typeof d === 'string' && d.length === 10 ? new Date(d + 'T12:00:00') : new Date(d);
  return dt.toLocaleDateString('pt-BR');
}
function fmtDataHora(d) {
  if (!d) return '—';
  const dt = new Date(d);
  return dt.toLocaleDateString('pt-BR') + ' ' + dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
function fmtHora(d) { return new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
function fmtMoeda(v) { return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }); }
function fmtNum(v) { return (Number(v) || 0).toLocaleString('pt-BR'); }
function relativo(d) {
  if (!d) return '';
  const diff = (Date.now() - new Date(d).getTime()) / 1000;
  if (diff < 60) return 'agora';
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 30) { const n = Math.floor(diff / 86400); return `há ${n} ${n === 1 ? 'dia' : 'dias'}`; }
  return fmtData(d);
}
// Valor para <input type="datetime-local">
function paraInputDT(d) {
  if (!d) return '';
  const dt = new Date(d); const p = n => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}`;
}
function deInputDT(v) { return v ? new Date(v).toISOString() : null; }
function inicioDoDia(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function fimDoDia(d = new Date()) { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }
function mesmoDia(a, b) { a = new Date(a); b = new Date(b); return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }

// Selo de prazo da próxima ação
function seloPrazo(d) {
  if (!d) return '<span class="selo">Sem próxima ação</span>';
  const dt = new Date(d);
  if (dt < inicioDoDia()) return `<span class="selo vencido">⚠ ${fmtData(d)}</span>`;
  if (dt <= fimDoDia()) return `<span class="selo hoje">Hoje ${fmtHora(d)}</span>`;
  return `<span class="selo">${fmtData(d)}</span>`;
}
function seloEtapa(e) {
  return `<span class="selo selo-etapa" style="background:${ETAPA_COR[e]}1f;color:${ETAPA_COR[e]}"><span class="ponto" style="background:${ETAPA_COR[e]}"></span>${esc(e)}</span>`;
}
function seloPrio(p) { return p ? `<span class="selo prio-${p}">${p}</span>` : ''; }
function opcoes(lista, atual, vazio) {
  return (vazio !== undefined ? `<option value="">${esc(vazio)}</option>` : '') +
    lista.map(o => { const v = typeof o === 'object' ? o.v : o; const t = typeof o === 'object' ? o.t : o;
      return `<option value="${esc(v)}" ${String(v) === String(atual ?? '') ? 'selected' : ''}>${esc(t)}</option>`; }).join('');
}
function soDigitos(s) { return (s || '').replace(/\D/g, ''); }
function linkWhats(tel) {
  let d = soDigitos(tel); if (!d) return null;
  if (d.length >= 10 && d.length <= 11) d = '55' + d;
  if (d.length === 8 || d.length === 9) d = '5592' + d;
  return `https://wa.me/${d}`;
}
function iniciais(nome) { return (nome || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0].toUpperCase()).join(''); }
// Conteúdo do avatar: a foto de perfil, se houver, ou as iniciais do nome
function avatarConteudo(p) { return p?.foto_url ? `<img src="${esc(p.foto_url)}" alt="">` : esc(iniciais(p?.nome)); }
function debounce(fn, ms = 300) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
// Texto seguro para filtros .or()/.ilike do PostgREST
function termoBusca(q) { return (q || '').replace(/[,()*%\\"]/g, ' ').trim(); }

function toast(msg, tipo = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + (tipo === 'erro' ? 'erro' : '');
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), tipo === 'erro' ? 6000 : 3000);
}
function erro(e) { console.error(e); toast('Erro: ' + (e?.message || e), 'erro'); }

// Modal genérico. Retorna o elemento do modal.
function abrirModal(titulo, corpoHtml, { salvar = 'Salvar', onSalvar, extraRodape = '' } = {}) {
  const m = $('#modal'); m.className = 'modal';
  m.innerHTML = `
    <div class="modal-topo"><h3>${esc(titulo)}</h3><button class="btn-icone" data-fechar>✕</button></div>
    <div class="modal-corpo">${corpoHtml}</div>
    <div class="modal-rodape">${extraRodape}<button class="btn" data-fechar>Cancelar</button>
      ${onSalvar ? `<button class="btn btn-primario" data-salvar>${esc(salvar)}</button>` : ''}</div>`;
  $('#modal-fundo').classList.remove('hidden');
  $$('[data-fechar]', m).forEach(b => b.onclick = fecharModal);
  if (onSalvar) {
    const b = $('[data-salvar]', m);
    b.onclick = async () => {
      b.disabled = true;
      try { const ok = await onSalvar(m); if (ok !== false) fecharModal(); }
      catch (e) { erro(e); }
      finally { b.disabled = false; }
    };
  }
  const primeiro = $('input,select,textarea', m); if (primeiro) setTimeout(() => primeiro.focus(), 50);
  return m;
}
function fecharModal() { $('#modal-fundo').classList.add('hidden'); $('#modal').innerHTML = ''; }

function baixarCSV(nome, linhas) {
  if (!linhas.length) { toast('Nada para exportar', 'erro'); return; }
  const cols = Object.keys(linhas[0]);
  const csv = [cols.join(';')].concat(linhas.map(l => cols.map(c => {
    const v = l[c] === null || l[c] === undefined ? '' : String(l[c]);
    return '"' + v.replace(/"/g, '""').replace(/\r?\n/g, ' ') + '"';
  }).join(';'))).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Qualificação do lead (pontuação 0–100 calculada no banco a partir do CNPJ e do perfil)
const QUALIF_DESC = { A: 'Muito qualificado', B: 'Qualificado', C: 'Pouco qualificado', D: 'Baixa qualificação' };
function seloQualif(q, score, motivos) {
  if (!q) return '<span class="muted small">—</span>';
  return `<span class="selo qualif-${q}" title="${esc(QUALIF_DESC[q] + (score != null ? ' · ' + score + ' pts' : '') + (motivos ? '\n' + motivos.split(' · ').join('\n') : ''))}">${q}${score != null ? ' · ' + score : ''}</span>`;
}

// Filtro de pontuação reutilizado no funil e na lista de leads
function filtroPontuacao(prefixo, f) {
  return `<span class="filtro-pontos" title="Pontuação de qualificação (0 a 100)">
    <span class="small muted">Pontuação</span>
    <input type="number" id="${prefixo}-score_min" min="0" max="100" placeholder="de 0" value="${esc(f.score_min ?? '')}">
    <input type="number" id="${prefixo}-score_max" min="0" max="100" placeholder="até 100" value="${esc(f.score_max ?? '')}">
  </span>`;
}
function unidadeDoLead(l) { return l.tipo_unidade || (l.rf_matriz === false ? 'Filial' : l.rf_matriz ? 'Matriz' : null); }

// ---------- Filiais pela raiz do CNPJ ----------
// Matriz e filiais têm os mesmos 8 primeiros dígitos; /0001 é a matriz, /0002 em diante são filiais.
function cnpjComDv(d12) {
  const calc = (base, pesos) => { const r = base.split('').reduce((s, c, i) => s + Number(c) * pesos[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const a = calc(d12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d12 + a + calc(d12 + a, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}
async function buscarFiliaisReceita(cnpj, aoProgredir, limite = 60) {
  const raiz = String(cnpj || '').replace(/\D/g, '').slice(0, 8);
  if (raiz.length !== 8) throw new Error('CNPJ inválido');
  let ativas = 0, total = 0, seguidas = 0, ordem = 1;
  while (seguidas < 2 && ordem < limite) {
    ordem++;
    const num = cnpjComDv(raiz + String(ordem).padStart(4, '0'));
    let resp;
    for (let t = 1; t <= 4; t++) {
      try { resp = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + num); if (resp.status === 404 || resp.ok) break; } catch { /* tenta de novo */ }
      await new Promise(r => setTimeout(r, 1500 * t));
    }
    if (!resp || (!resp.ok && resp.status !== 404)) throw new Error('A consulta pública da Receita não respondeu. Tente de novo em instantes.');
    if (resp.status === 404) seguidas++;
    else { seguidas = 0; total++; const j = await resp.json(); if (j.descricao_situacao_cadastral === 'ATIVA') ativas++; }
    if (aoProgredir) aoProgredir(ordem - 1, total);
  }
  return { ativas, total, limite: ordem >= limite };
}

// Dados públicos de um CNPJ (BrasilAPI) no formato das colunas rf_* do lead
async function buscarReceita(cnpj) {
  const d = String(cnpj).replace(/\D/g, '');
  const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + d);
  if (r.status === 404) throw new Error('CNPJ não encontrado na Receita');
  if (!r.ok) throw new Error('consulta indisponível (' + r.status + ')');
  return buscarReceitaDeJson(await r.json());
}
// Converte a resposta da BrasilAPI para as colunas rf_* do lead
function buscarReceitaDeJson(j) {
  return { rf_porte: j.porte || null, rf_capital_social: j.capital_social ?? null, rf_data_abertura: j.data_inicio_atividade || null,
    rf_natureza_juridica: j.natureza_juridica || null, rf_cnae_principal: j.cnae_fiscal_descricao || null, rf_situacao: j.descricao_situacao_cadastral || null,
    rf_mei: !!j.opcao_pelo_mei, rf_simples: !!j.opcao_pelo_simples, rf_qtd_socios: (j.qsa || []).length, rf_qtd_cnaes_sec: (j.cnaes_secundarios || []).length,
    rf_matriz: j.identificador_matriz_filial === 1, rf_consultado_em: new Date().toISOString() };
}

// Janela padrão de confirmação (no lugar do confirm() do navegador). Devolve uma Promise<boolean>.
// O botão e o título saem da primeira palavra do texto (Excluir, Arquivar, Remover…); ações de excluir/remover ficam em vermelho.
function confirmar(texto, { titulo, botao } = {}) {
  const verbo = (String(texto).match(/^(Excluir|Remover|Arquivar|Apagar|Cancelar|Desfazer)/i) || [])[1];
  const perigo = /^(excluir|remover|apagar)/i.test(verbo || '');
  const ehPergunta = /\?\s*$/.test(texto);
  // separa a pergunta do aviso que vem depois dela ("Excluir X? Não dá para desfazer.")
  const [, pergunta = texto, aviso = ''] = String(texto).match(/^(.*?\?)\s*(.*)$/s) || [];
  return new Promise(resolve => {
    const fundo = document.createElement('div');
    fundo.className = 'conf-fundo';
    fundo.innerHTML = `
      <div class="conf-caixa ${perigo ? 'perigo' : ''}" role="alertdialog" aria-modal="true">
        <div class="conf-ico">${perigo ? '🗑' : verbo && /arquivar/i.test(verbo) ? '🗄' : '?'}</div>
        <div class="conf-corpo">
          <h3>${esc(titulo || pergunta)}</h3>
          ${titulo ? `<p>${esc(texto)}</p>` : ehPergunta && !perigo ? '' : `<p>${esc(ehPergunta ? 'Essa ação não pode ser desfeita.' : aviso)}</p>`}
        </div>
        <div class="conf-botoes">
          <button type="button" class="btn" data-conf="0">Cancelar</button>
          <button type="button" class="btn ${perigo ? 'btn-perigo-cheio' : 'btn-primario'}" data-conf="1">${esc(botao || (verbo ? verbo.charAt(0).toUpperCase() + verbo.slice(1).toLowerCase() : 'Confirmar'))}</button>
        </div>
      </div>`;
    const fim = ok => { document.removeEventListener('keydown', tecla, true); fundo.remove(); resolve(ok); };
    const tecla = ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fim(false); }
      else if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); fim(true); }
    };
    fundo.onclick = ev => { if (ev.target === fundo) fim(false); };
    fundo.querySelector('[data-conf="0"]').onclick = () => fim(false);
    fundo.querySelector('[data-conf="1"]').onclick = () => fim(true);
    document.addEventListener('keydown', tecla, true);
    document.body.appendChild(fundo);
    fundo.querySelector('[data-conf="1"]').focus();
  });
}
