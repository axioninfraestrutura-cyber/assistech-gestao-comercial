// AssisPrint — Auditech: cópia dos documentos impressos.
// O vigia do agente, no servidor de impressão, guarda uma cópia de cada documento (PDF quando o driver é de nova geração)
// na pasta C:\AssisPrint-Copias do PRÓPRIO servidor, separada por dia, e apaga o que passar do prazo (15 dias por padrão).
// Nada do conteúdo sobe para o AssisPrint: aqui ficam só a configuração e o resumo da pasta (arquivos, espaço, última cópia).
// A pasta só abre para o usuário do Windows do gestor informado aqui (nem os administradores do servidor têm acesso direto).
//   Equipe: auditech.cotas (ligar, desligar e configurar)
//   Cliente: portal.cotas (gestor: prazo e usuário do Windows)

const fmtBytes = b => { b = +b || 0; return b >= 1073741824 ? (b / 1073741824).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB'
  : b >= 1048576 ? (b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB' : Math.ceil(b / 1024).toLocaleString('pt-BR') + ' KB'; };

// usuário do Windows: "nome" ou "DOMINIO\nome" (letras com acento valem)
const USUARIO_WIN = /^[\p{L}\p{N}._\\ -]{1,80}$/u;

const Copias = {
  pode() {
    const equipe = ehEquipe();
    return { editar: equipe ? pode('auditech.cotas') : pode('portal.cotas'), ligar: equipe && pode('auditech.cotas') };
  },

  async tela({ cid, el, recarregar }) {
    const p = this.pode();
    const [cli, srvs] = await Promise.all([
      sb.from('clientes').select('id, copias_ligadas, copias_dias, copias_usuario').eq('id', cid).single().then(chk),
      sb.from('ativos').select('hostname, auditech_em, copias_info').eq('cliente_id', cid).not('auditech_em', 'is', null).order('auditech_em', { ascending: false }).then(r => r.data || []),
    ]);
    const servidores = srvs.filter(s => s.copias_info);
    const nomeSrv = s => hostCota(s.hostname) || 'servidor';
    const linhaSrv = s => {
      const i = s.copias_info || {}, velho = i.em && Date.now() - new Date(i.em) > 2 * 3600e3;
      return `<tr><td><b>${esc(nomeSrv(s))}</b></td><td class="ct-pc-nome">${esc(i.pasta || 'C:\\AssisPrint-Copias')}</td>
        <td class="num">${fmtNum(i.arquivos || 0)}</td><td class="num">${fmtBytes(i.bytes)}</td>
        <td>${i.ultima ? audHora(i.ultima) : '—'}</td>
        <td>${i.erro ? `<span class="selo ct-recusado" title="${esc(i.erro)}">Atenção</span> <small>${esc(i.erro)}</small>` : velho ? `<span class="selo aviso">Sem notícias desde ${audHora(i.em)}</span>` : '<span class="selo ok">Funcionando</span>'}
          ${i.outros ? `<small class="muted">${fmtNum(i.outros)} arquivo${i.outros > 1 ? 's' : ''} no formato da impressora (driver antigo)</small>` : ''}</td></tr>`;
    };
    const lgpd = `<p class="muted small">As cópias podem ter dados pessoais (holerites, contratos, exames). Pela LGPD, avise os funcionários de que os documentos impressos ficam guardados por ${fmtNum(cli.copias_dias || 15)} dias e para que servem.</p>`;

    el.innerHTML = !cli.copias_ligadas ? `
      <div class="card card-pad ct-desligadas">
        <h3>Cópia dos documentos desligada</h3>
        <p class="muted">Ligada, o servidor de impressão guarda uma cópia de cada documento impresso, em PDF, numa pasta do próprio servidor separada por dia.
          A cópia nunca sai do servidor: não vai para a internet nem para o AssisPrint. Depois do prazo (15 dias, ou o que você escolher) o próprio agente apaga.</p>
        <ul class="ct-requisitos">
          <li>O agente AssisPrint precisa estar no <b>servidor de impressão</b> com a opção <b>Auditech</b> marcada (versão 1.12 ou mais nova).</li>
          <li>Só o <b>usuário do Windows do gestor</b>, informado aqui, consegue abrir a pasta no servidor.</li>
          <li>Impressoras com driver de nova geração (V4) viram PDF. Com driver antigo, a cópia fica no formato da impressora.</li>
        </ul>
        ${lgpd}
        ${p.ligar ? '<button class="btn btn-primario" id="cp-ligar">Ligar a cópia dos documentos</button>' : '<p class="muted small">Para ligar, fale com a Assistech.</p>'}
      </div>` : `
      <div class="ct-topo">
        <div class="ct-resumo">
          <span>Guardadas por <b>${fmtNum(cli.copias_dias)} dias</b></span>
          <span>Quem abre a pasta: <b>${cli.copias_usuario ? esc(cli.copias_usuario) : 'ninguém ainda'}</b></span>
          <span>Pasta no servidor: <b class="ct-pc-nome">C:\\AssisPrint-Copias</b></span>
        </div>
        <div>${p.editar ? '<button class="btn btn-sm" id="cp-config">✎ Configurar</button> ' : ''}${p.ligar ? '<button class="btn btn-sm" id="cp-desligar">Desligar</button>' : ''}</div>
      </div>
      ${!cli.copias_usuario ? `<p class="au-aviso">Falta informar o usuário do Windows do gestor. Enquanto isso as cópias são guardadas, mas ninguém consegue abrir a pasta.${p.editar ? ' Use ✎ Configurar.' : ''}</p>` : ''}
      <div class="card">
        <div class="au-cab card-pad"><h3>Servidores de impressão</h3><span class="muted small">Resumo enviado pelo agente a cada 15 minutos. O conteúdo dos documentos não sai do servidor.</span></div>
        ${servidores.length ? `<div class="tabela-wrap"><table class="tabela-compacta au-tabela"><thead><tr><th>Servidor</th><th>Pasta</th><th class="num">Arquivos</th><th class="num">Espaço</th><th>Última cópia</th><th>Situação</th></tr></thead>
          <tbody>${servidores.map(linhaSrv).join('')}</tbody></table></div>`
          : `<p class="card-pad muted">${srvs.length ? 'Aguardando o servidor de impressão (até 15 minutos depois de ligar, com o agente 1.12 ou mais novo).' : 'Nenhum servidor com o Auditech ainda. Instale o agente no servidor de impressão com a opção Auditech marcada.'}</p>`}
      </div>
      <div class="card card-pad">
        <h3>Como o gestor abre as cópias</h3>
        <ol class="cp-passos">
          <li>Entre no <b>servidor de impressão</b> com o usuário do Windows <b>${cli.copias_usuario ? esc(cli.copias_usuario) : '(informe em ✎ Configurar)'}</b>, na frente dele ou pela Área de Trabalho Remota.</li>
          <li>Abra a pasta <b class="ct-pc-nome">C:\\AssisPrint-Copias</b>. Há uma pasta por dia (ex.: 2026-12-23).</li>
          <li>Cada arquivo tem a hora, a pessoa e o nome do documento: <span class="ct-pc-nome">14h05-12 maria.silva - Contrato.pdf</span>. Para achar quem imprimiu e de onde, use a aba Impressões.</li>
        </ol>
        <p class="muted small">A pasta não abre pela rede nem para os administradores do servidor: só para esse usuário. Arquivos com mais de ${fmtNum(cli.copias_dias)} dias são apagados automaticamente.</p>
        ${lgpd}
      </div>`;

    // usuários do Windows já vistos nesta empresa: quem estava logado nos computadores (com o domínio) e quem imprimiu
    const usuariosWindows = async () => {
      const desde = new Date(Date.now() - 90 * 864e5).toISOString();
      const [ats, imps] = await Promise.all([
        sb.from('ativos').select('usuario_logado').eq('cliente_id', cid).not('usuario_logado', 'is', null).then(r => r.data || []),
        audLinhas(() => sb.from('impressoes').select('usuario').eq('cliente_id', cid).gte('impresso_em', desde).not('usuario', 'is', null).order('impresso_em', { ascending: false }).order('id', { ascending: false })).catch(() => []),
      ]);
      const m = new Map();   // chave: nome curto em minúsculas (o mesmo usuário com e sem domínio aparece uma vez, com o domínio)
      for (const u of ats.map(a => a.usuario_logado)) m.set(audPessoa(u).toLowerCase(), u);
      for (const u of imps.map(i => i.usuario)) { const k = audPessoa(u).toLowerCase(); if (!m.has(k)) m.set(k, u); }
      return [...m.values()].filter(u => USUARIO_WIN.test(u)).sort((a, b) => audPessoa(a).localeCompare(audPessoa(b), 'pt-BR'));
    };
    const configurar = async (ligarDepois) => {
      let lista = []; try { lista = await usuariosWindows(); } catch (e) { console.error(e); }
      const atual = cli.copias_usuario || '';
      if (atual && !lista.some(u => u.toLowerCase() === atual.toLowerCase())) lista.unshift(atual);
      abrirModal(ligarDepois ? 'Ligar a cópia dos documentos' : 'Cópia dos documentos', `<div class="grid-form">
        <label class="campo">Guardar por (dias)<input type="number" id="cp-dias" min="1" max="90" step="1" value="${cli.copias_dias || 15}"></label>
        <label class="campo">Usuário do Windows do gestor<select id="cp-sel">
          <option value="">Escolha…</option>
          ${lista.map(u => `<option value="${esc(u)}" ${u.toLowerCase() === atual.toLowerCase() ? 'selected' : ''}>${esc(audPessoa(u))}${u.includes('\\') ? ` (${esc(u.split('\\')[0])})` : ''}</option>`).join('')}
          <option value="__outro" ${!lista.length ? 'selected' : ''}>Outro: digitar o usuário</option></select></label>
        <label class="campo campo-largo" id="cp-outro" ${lista.length ? 'hidden' : ''}>Digite o usuário<input type="text" id="cp-usuario" maxlength="80" placeholder="ex.: EMPRESA\\maria.silva"></label>
        <p class="muted small campo-largo">A lista mostra quem já entrou nos computadores ou imprimiu nesta empresa. O usuário precisa existir no servidor de impressão
          (conta do domínio, como EMPRESA\\maria.silva, ou local do servidor). Só ele abre a pasta das cópias.</p></div>`, {
        onSalvar: async () => {
          const sel = $('#cp-sel').value, dias = Math.round(+$('#cp-dias').value);
          const usuario = sel === '__outro' ? $('#cp-usuario').value.trim() : sel;
          if (!Number.isFinite(dias) || dias < 1 || dias > 90) throw new Error('Informe de 1 a 90 dias');
          if (!usuario) throw new Error('Escolha o usuário do Windows do gestor');
          if (!USUARIO_WIN.test(usuario)) throw new Error('Usuário do Windows inválido: use só letras, números, ponto, hífen e a barra do domínio (EMPRESA\\nome)');
          chk(await sb.rpc('configurar_copias', { c: cid, ligar: ligarDepois ? true : null, dias, usuario }));
          toast(ligarDepois ? 'Cópia ligada: o servidor de impressão começa a guardar na próxima coleta (até 15 minutos)' : 'Configuração salva: vale no servidor em até 15 minutos'); recarregar();
        } });
      $('#cp-sel').onchange = () => { $('#cp-outro').hidden = $('#cp-sel').value !== '__outro'; if (!$('#cp-outro').hidden) $('#cp-usuario').focus(); };
    };
    if ($('#cp-ligar')) $('#cp-ligar').onclick = () => configurar(true).catch(erro);
    if ($('#cp-config')) $('#cp-config').onclick = () => configurar(false).catch(erro);
    if ($('#cp-desligar')) $('#cp-desligar').onclick = async () => {
      if (!await confirmar(`Desligar a cópia dos documentos? Os novos documentos deixam de ser guardados. As cópias que já estão no servidor continuam lá até completarem ${cli.copias_dias} dias.`)) return;
      try { chk(await sb.rpc('configurar_copias', { c: cid, ligar: false })); toast('Cópia dos documentos desligada'); recarregar(); } catch (e) { erro(e); }
    };
  },
};
