// AssisPrint — recebe as leituras do agente coletor instalado na rede do cliente.
// O agente se identifica com o token do cliente (cabeçalho x-agente-token). Não usa login.
// Corpo: { maquina, versao, impressoras: [{ ip, mac, fabricante, modelo, serie, total, pb, cor, a3, a3_pb, a3_cor, status, status_texto,
//          suprimentos: [{ nome, cor, nivel, capacidade }] }] }
// Ou { acao: "config", maquina_id, redes: ["192.168.0.1-254"] } — o agente (1.6+) pergunta onde procurar impressoras.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-agente-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Sup = { nome?: string; cor?: string; nivel?: number; capacidade?: number };
type Imp = {
  ip?: string; mac?: string; fabricante?: string; modelo?: string; serie?: string;
  total?: number; pb?: number; cor?: number; a3?: boolean; a3_pb?: number; a3_cor?: number; status?: string; status_texto?: string; suprimentos?: Sup[];
};

const txt = (v: unknown, max = 120) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e12 ? Math.round(v) : null);
const STATUS = ["ok", "aviso", "erro", "offline", "desconhecido"];
// cilindro / unidade de imagem / fotocondutor (não é toner)
const CILINDRO = /cilindro|drum|imaging|fotocondutor|photo ?conductor|\bopc\b|unidade de imagem|tambor/i;
const FAIXA = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.(\d{1,3}(-\d{1,3})?|0\/24)$/;
// O IP está dentro da faixa? (192.168.1.1-254, 192.168.1.0/24 ou um IP só)
function ipNaFaixa(ip: string, faixa: string) {
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})(?:-(\d{1,3})|\/24)?$/.exec(faixa), p = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m || !p || m[1] !== p[1]) return false;
  const n = +p[2];
  if (faixa.endsWith("/24")) return true;
  return m[3] ? n >= +m[2] && n <= +m[3] : n === +m[2];
}

// token do agente: um por computador (instalações 1.5 em diante; o banco guarda só o hash) ou, nas instalações
// antigas, o token do cliente
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
// deno-lint-ignore no-explicit-any
async function autenticar(db: any, token: string, maquinaId: string | null) {
  if (/^[0-9a-f]{64}$/i.test(token)) {
    const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.toLowerCase())));
    const { data: t } = await db.from("agente_tokens").select("id, cliente_id, maquina_id, bloqueado_em, usar_principal, faixas, faixas_filial").eq("token_hash", h).maybeSingle();
    if (!t) return { erro: "Token não reconhecido. Instale o agente de novo.", status: 401 };
    if (t.bloqueado_em) return { erro: "Este computador foi bloqueado no AssisPrint.", status: 403 };
    if (maquinaId && /^(win|mac|lnx):/.test(maquinaId) && maquinaId.split(":")[0] === String(t.maquina_id).split(":")[0] && maquinaId !== t.maquina_id)
      return { erro: "Este token é de outro computador.", status: 403 };
    const { data: cli } = await db.from("clientes").select("id, ativo, nome").eq("id", t.cliente_id).single();
    return { cli, tokenId: t.id as number, tk: t };
  }
  if (/^[0-9a-f-]{36}$/i.test(token)) {
    const { data: cli } = await db.from("clientes").select("id, ativo, nome").eq("token_agente", token).maybeSingle();
    if (cli) return { cli, tokenId: null, tk: null };
  }
  return { erro: "Token do agente ausente ou inválido.", status: 401 };
}

// Auditech (agente 1.9+): { acao: "auditech", maquina, maquina_id, trabalhos: [{ registro, trabalho, em, usuario, computador,
//   impressora, porta, documento, paginas, copias, bytes }] } — um item por evento 307 do PrintService
type Trab = { registro?: number; trabalho?: number; em?: string; usuario?: string; computador?: string; impressora?: string;
  porta?: string; documento?: string; paginas?: number; copias?: number; bytes?: number; cor?: boolean };
const IP_PORTA = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/;
// deno-lint-ignore no-explicit-any
async function receberAuditech(db: any, clienteId: number, tokenId: number | null, servidor: string, maquinaId: string | null, trabalhos: unknown) {
  const lista = (Array.isArray(trabalhos) ? trabalhos : []).slice(0, 2000) as Trab[];
  const agora = new Date().toISOString();
  if (tokenId) await db.from("agente_tokens").update({ auditech_em: agora }).eq("id", tokenId);
  if (maquinaId) await db.from("ativos").update({ auditech_em: agora }).eq("cliente_id", clienteId).eq("maquina_id", maquinaId);
  if (!lista.length) return { ok: true, recebidas: 0, gravadas: 0 };

  // computadores (setor, filial) e impressoras (pelo IP da porta) do cliente, para ligar cada impressão
  const [{ data: ats }, { data: eqs }] = await Promise.all([
    db.from("ativos").select("id, hostname, setor, filial_id").eq("cliente_id", clienteId).not("hostname", "is", null),
    db.from("equipamentos").select("id, ip, setor, filial_id, apelido").eq("cliente_id", clienteId),
  ]);
  const porHost = new Map<string, { id: number; setor: string | null; filial_id: number | null }>();
  for (const a of ats ?? []) porHost.set(String(a.hostname).toUpperCase(), a);
  const porIp = new Map<string, { id: number; setor: string | null; filial_id: number | null }>();
  for (const e of eqs ?? []) if (e.ip) porIp.set(e.ip, e);

  const linhas = [];
  for (const t of lista) {
    const registro = num(t.registro), em = typeof t.em === "string" ? new Date(t.em) : null;
    if (registro === null || !em || isNaN(+em) || +em > Date.now() + 864e5) continue;
    // conversão da cópia dos documentos em PDF, feita pelo próprio agente como sistema (agentes até a 1.16.1 enviavam)
    if (txt(t.impressora, 200) === "Microsoft Print to PDF" && /^(.*\\)?(SYSTEM|SISTEMA)$/i.test(txt(t.usuario, 120) ?? "")) continue;
    // "\\PC-01" ou "PC-01.empresa.local" -> PC-01
    const comp = txt(t.computador, 120)?.replace(/^\\+/, "") ?? null;
    const host = comp ? comp.split(".")[0].toUpperCase() : null;
    const at = host ? porHost.get(host) : undefined;
    const porta = txt(t.porta, 120), ipm = porta ? IP_PORTA.exec(porta) : null, eq = ipm ? porIp.get(ipm[1]) : undefined;
    const pag = num(t.paginas), cop = num(t.copias);
    linhas.push({
      cliente_id: clienteId, token_id: tokenId, servidor, registro, trabalho: num(t.trabalho), impresso_em: em.toISOString(),
      usuario: txt(t.usuario, 120), computador: comp ? comp.split(".")[0] : null, ativo_id: at?.id ?? null,
      setor: at?.setor ?? eq?.setor ?? null, filial_id: at?.filial_id ?? eq?.filial_id ?? null,
      impressora: txt(t.impressora, 200), porta, equipamento_id: eq?.id ?? null,
      documento: txt(t.documento, 400), paginas: pag !== null && pag < 1e6 ? pag : null,
      copias: cop !== null && cop >= 1 && cop < 10000 ? cop : 1, bytes: num(t.bytes), cor: typeof t.cor === "boolean" ? t.cor : null,
    });
  }
  let gravadas = 0;
  for (let i = 0; i < linhas.length; i += 500) {
    const { data, error } = await db.from("impressoes").upsert(linhas.slice(i, i + 500), { onConflict: "cliente_id,servidor,registro,impresso_em", ignoreDuplicates: true }).select("id");
    if (error) return { ok: false, erro: "Falha ao gravar as impressões: " + error.message, recebidas: lista.length, gravadas };
    gravadas += data?.length ?? 0;
  }
  return { ok: true, recebidas: lista.length, gravadas };
}

// Cotas por setor (agente 1.10+): { acao: "cotas", maquina, eventos: [{ tipo, em, usuario, computador, setor, impressora, documento,
//   paginas, copias, cor, saldo, limite, aviso_entregue }] } — grava o histórico (bloqueios e liberações sem internet) e devolve o saldo
//   de cada setor e de cada computador com cota (agente 1.11+) no mês de faturamento, o setor de cada computador e as pessoas que
//   nunca são bloqueadas.
type Ev = { tipo?: string; em?: string; usuario?: string; computador?: string; setor?: string; impressora?: string; documento?: string;
  paginas?: number; copias?: number; cor?: boolean; saldo?: number; limite?: string; aviso_entregue?: boolean };
const TIPOS_EV = ["bloqueio", "offline", "sem_paginas"];
const curto = (u: string | null) => (u ? u.split("\\").pop()!.trim().toLowerCase() : null);
const hostDe = (m: string | null) => (m ? m.replace(/^\\+/, "").split(".")[0].toUpperCase() : "");
const IP_OK = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const SHARE_OK = /^[A-Za-z0-9._ -]{1,80}$/;

// Fila central (agente 1.13+, computadores sem Auditech): { acao: "fila", maquina, maquina_id, estado } — guarda como está a
// impressão do computador e devolve se ele deve imprimir pela fila do servidor (e quais filas) ou voltar à impressora direta.
// deno-lint-ignore no-explicit-any
async function receberFila(db: any, clienteId: number, maquina: string, maquinaId: string | null, estado: unknown) {
  const host = hostDe(maquina);
  if (maquinaId && estado && typeof estado === "object") {
    const e = estado as Record<string, unknown>;
    const lista = (v: unknown) => (Array.isArray(v) ? v.slice(0, 30).map((x) => txt(x, 200)).filter(Boolean) : []);
    await db.from("ativos").update({ fila_estado: { ligado: e.ligado === true, servidor: txt(e.servidor, 80), conexoes: lista(e.conexoes), removidas: lista(e.removidas),
      erro: txt(e.erro, 400), aviso: e.aviso === true, em: new Date().toISOString() } }).eq("cliente_id", clienteId).eq("maquina_id", maquinaId);
  }
  const { data: c } = await db.from("clientes").select("fila_central, fila_servidor, fila_todos, fila_computadores, fila_aviso").eq("id", clienteId).single();
  const srv = c?.fila_servidor ?? null;
  if (c?.fila_central !== true || !srv || host === srv) return { ok: true, aplicar: false };
  const vale = c.fila_todos === true || (c.fila_computadores ?? []).includes(host);
  // filas compartilhadas pelo servidor escolhido (o agente dele informa a cada 15 minutos)
  const { data: ats } = await db.from("ativos").select("hostname, filas").eq("cliente_id", clienteId).not("filas", "is", null);
  const s = (ats ?? []).find((a: { hostname: string | null }) => hostDe(a.hostname) === srv);
  const filas = ((s?.filas ?? []) as { nome: string; share: string | null; ip: string }[]).filter((f) => f.share && SHARE_OK.test(f.share) && IP_OK.test(f.ip))
    .map((f) => ({ nome: f.nome, share: f.share, ip: f.ip }));
  // disponiveis (agente 1.15+): o técnico pode instalar qualquer fila do servidor pelo app, mesmo fora da lista automática
  const disponiveis = { servidor: srv, filas };
  if (!vale) return { ok: true, aplicar: false, disponiveis };
  // sem filas informadas ainda: não mexe em nada (nunca tira a impressora direta sem ter para onde ir)
  if (!filas.length) return { ok: true, aplicar: false, motivo: "o servidor ainda não informou as filas compartilhadas", disponiveis };
  return { ok: true, aplicar: true, servidor: srv, filas, aviso: c.fila_aviso !== false, disponiveis };
}
// deno-lint-ignore no-explicit-any
async function receberCotas(db: any, clienteId: number, servidor: string, eventos: unknown, maquinaId: string | null = null, copiasInfo: unknown = null, filas: unknown = null, avisos: unknown = null) {
  // recusas que o servidor não conseguiu avisar direto na tela (agente 1.20+): o agente do computador de quem imprimiu mostra
  const avs = (Array.isArray(avisos) ? avisos : []).slice(0, 50).map((a: Record<string, unknown>) => ({ cliente_id: clienteId, computador: hostDe(txt(a.computador, 120)), texto: txt(a.texto, 600) }))
    .filter((a) => a.computador && a.texto);
  if (avs.length) await db.from("cota_avisos").insert(avs);
  // impressoras de rede do servidor e como estão compartilhadas (agente 1.13+): base da fila central
  if (maquinaId && Array.isArray(filas)) {
    const fl = filas.slice(0, 50).map((f: Record<string, unknown>) => ({ nome: txt(f.nome, 200), share: txt(f.share, 80), ip: txt(f.ip, 45), driver: txt(f.driver, 200) }))
      .filter((f) => f.nome && f.ip && IP_OK.test(f.ip));
    await db.from("ativos").update({ filas: fl }).eq("cliente_id", clienteId).eq("maquina_id", maquinaId);
  }
  // resumo da pasta de cópias deste servidor (só números: o conteúdo dos documentos nunca sai do servidor)
  if (maquinaId && copiasInfo && typeof copiasInfo === "object") {
    const ci = copiasInfo as Record<string, unknown>;
    await db.from("ativos").update({ copias_info: { arquivos: num(ci.arquivos), bytes: num(ci.bytes), ultima: txt(ci.ultima, 40), erro: txt(ci.erro, 300),
      pasta: txt(ci.pasta, 200), pdf: num(ci.pdf), outros: num(ci.outros), em: new Date().toISOString() } }).eq("cliente_id", clienteId).eq("maquina_id", maquinaId);
  }
  const evs = (Array.isArray(eventos) ? eventos : []).slice(0, 2000) as Ev[];
  const linhas = [];
  for (const e of evs) {
    const em = typeof e.em === "string" ? new Date(e.em) : null;
    if (!em || isNaN(+em) || !TIPOS_EV.includes(String(e.tipo))) continue;
    const pag = num(e.paginas), cop = num(e.copias), saldo = typeof e.saldo === "number" && Number.isFinite(e.saldo) ? Math.round(e.saldo) : null;
    linhas.push({ cliente_id: clienteId, tipo: e.tipo, em: em.toISOString(), servidor, usuario: txt(e.usuario, 120),
      computador: txt(e.computador, 120)?.replace(/^\\+/, "").split(".")[0] ?? null, setor: txt(e.setor, 120), impressora: txt(e.impressora, 200),
      documento: txt(e.documento, 400) ?? "", paginas: pag !== null && pag < 1e6 ? pag : null, copias: cop !== null && cop < 10000 ? cop : null,
      cor: typeof e.cor === "boolean" ? e.cor : null, saldo, limite: e.limite === "computador" || e.limite === "setor" || e.limite === "desconhecido" ? e.limite : null, aviso_entregue: typeof e.aviso_entregue === "boolean" ? e.aviso_entregue : null });
  }
  let gravados = 0;
  if (linhas.length) {
    const { data, error } = await db.from("cota_eventos").upsert(linhas, { onConflict: "cliente_id,servidor,em,documento,usuario", ignoreDuplicates: true }).select("id, tipo, setor, computador, limite");
    if (error) return { ok: false, erro: "Falha ao gravar o histórico das cotas: " + error.message };
    gravados = data?.length ?? 0;
    // aviso no portal para o gestor: setores com trabalho recusado (no máximo um aviso por setor a cada 6 horas)
    const setores = [...new Set((data ?? []).filter((d: { tipo: string }) => d.tipo === "bloqueio")
      .filter((d: { limite: string | null }) => d.limite !== "desconhecido")
      .map((d: { setor: string | null; computador: string | null; limite: string | null }) => d.limite === "computador" ? `do computador ${d.computador ?? "?"}` : `do setor ${d.setor ?? "sem setor"}`))];
    if (setores.length) {
      const { data: gest } = await db.from("usuarios").select("user_id, papel, permissoes").eq("cliente_id", clienteId).eq("ativo", true);
      const { data: pf } = await db.from("perfis").select("chave, permissoes");
      const pfMap = new Map((pf ?? []).map((p: { chave: string; permissoes: Record<string, boolean> }) => [p.chave, p.permissoes ?? {}]));
      const alvos = (gest ?? []).filter((u: { papel: string; permissoes: Record<string, boolean> | null }) =>
        (u.permissoes?.["portal.cotas"] ?? (pfMap.get(u.papel) as Record<string, boolean> | undefined)?.["portal.cotas"]) === true).map((u: { user_id: string }) => u.user_id);
      const desde = new Date(Date.now() - 6 * 36e5).toISOString();
      for (const s of setores) {
        const titulo = `Cota ${s} esgotada`;
        const { data: ja } = await db.from("notificacoes").select("user_id").eq("tipo", "cota").eq("titulo", titulo).gte("created_at", desde).in("user_id", alvos.length ? alvos : ["00000000-0000-0000-0000-000000000000"]);
        const jaSet = new Set((ja ?? []).map((n: { user_id: string }) => n.user_id));
        const novos = alvos.filter((u: string) => !jaSet.has(u)).map((u: string) => ({ user_id: u, tipo: "cota", titulo,
          texto: "O servidor de impressão recusou documentos porque a cota do mês acabou. Você pode liberar páginas extras no Auditech.", link: "#/auditech?aba=cotas" }));
        if (novos.length) await db.from("notificacoes").insert(novos);
      }
    }
  }

  const { data: c } = await db.from("clientes").select("cotas_ligadas, copias_ligadas, copias_dias, copias_usuario, fila_central, fila_servidor, cotas_desconhecidos, canal_aviso").eq("id", clienteId).single();
  // cópia dos documentos (agente 1.12+): guardada só no servidor, aberta só pelo usuário do Windows do gestor
  const copias = { ligadas: c?.copias_ligadas === true, dias: c?.copias_dias ?? 15, usuario: c?.copias_usuario ?? null };
  // fila central (agente 1.13+): este é o servidor escolhido? então compartilha as impressoras de rede
  const fila = { compartilhar: c?.fila_central === true && !!c?.fila_servidor && c.fila_servidor === hostDe(servidor) };
  if (!c?.cotas_ligadas) return { ok: true, gravados, ligadas: false, copias, fila };
  // computadores sem agente (agente 1.18+): com a opção ligada, o vigia recusa quem não está nesta lista
  const [{ data: saldo, error: e1 }, { data: ats }, { data: exc }, { data: pcs, error: e2 }, { data: conh }] = await Promise.all([
    db.rpc("cotas_saldo", { c: clienteId }),
    db.from("ativos").select("hostname, setor").eq("cliente_id", clienteId).not("hostname", "is", null).not("setor", "is", null),
    db.from("cotas_excecoes").select("usuario").eq("cliente_id", clienteId),
    db.rpc("cotas_saldo_computador", { c: clienteId }),
    c.cotas_desconhecidos === true ? db.from("ativos").select("hostname").eq("cliente_id", clienteId).not("maquina_id", "is", null).not("hostname", "is", null) : Promise.resolve({ data: null }),
  ]);
  if (e1 || e2) return { ok: false, erro: "Falha ao calcular as cotas: " + (e1 ?? e2).message };
  const resto = (lim: number | null, extra: number, usado: number) => (lim === null ? null : Math.max(0, lim + extra) - usado);
  const computadores: Record<string, string> = {};
  for (const a of ats ?? []) computadores[String(a.hostname).split(".")[0].toUpperCase()] = a.setor;
  return {
    ok: true, gravados, ligadas: true, gerado_em: new Date().toISOString(), copias, fila,
    periodo_de: saldo?.[0]?.periodo_de ?? null,
    setores: (saldo ?? []).map((s: { setor: string; limite_pb: number | null; limite_cor: number | null; extra_pb: number; extra_cor: number; usado_pb: number; usado_cor: number }) =>
      ({ setor: s.setor, pb: resto(s.limite_pb, s.extra_pb, s.usado_pb), cor: resto(s.limite_cor, s.extra_cor, s.usado_cor) })),
    maquinas: (pcs ?? []).filter((p: { limite_pb: number | null; limite_cor: number | null }) => p.limite_pb !== null || p.limite_cor !== null)
      .map((p: { computador: string; limite_pb: number | null; limite_cor: number | null; extra_pb: number; extra_cor: number; usado_pb: number; usado_cor: number }) =>
        ({ computador: p.computador, pb: resto(p.limite_pb, p.extra_pb, p.usado_pb), cor: resto(p.limite_cor, p.extra_cor, p.usado_cor) })),
    computadores,
    excecoes: (exc ?? []).map((x: { usuario: string }) => curto(x.usuario)).filter(Boolean),
    desconhecidos: c.cotas_desconhecidos === true ? "bloquear" : "liberar",
    conhecidos: conh ? [...new Set([hostDe(servidor), ...conh.map((a: { hostname: string }) => hostDe(a.hostname))].filter(Boolean))] : null,
    // canal de avisos (agente 1.19+): o banco avisa "mudou" quando uma regra muda e o vigia busca na hora
    aviso: c.canal_aviso ? { topico: `ap-${c.canal_aviso}`, chave: Deno.env.get("SUPABASE_ANON_KEY") ?? null } : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const token = (req.headers.get("x-agente-token") ?? "").trim();
  if (!token) return json({ erro: "Token do agente ausente ou inválido." }, 401);

  let b: { acao?: string; maquina?: string; maquina_id?: string; versao?: string; redes?: string[]; impressoras?: Imp[]; trabalhos?: Trab[]; eventos?: Ev[]; copias?: unknown; filas?: unknown; estado?: unknown; avisos?: unknown };
  try { b = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const au = await autenticar(db, token, txt(b.maquina_id, 80));
  if (!au.cli) {
    // Central de Segurança: guarda a tentativa recusada (IP, motivo, computador)
    await db.from("agente_recusas").insert({ rota: "coleta", motivo: au.erro, maquina_id: txt(b.maquina_id, 80),
      ip: (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || null,
      user_agent: (req.headers.get("user-agent") ?? "").slice(0, 160) || null });
    return json({ erro: au.erro }, au.status);
  }
  const cli = au.cli;
  if (!cli.ativo) return json({ erro: "Cliente inativo no AssisPrint." }, 403);

  // Configuração definida no painel: faixa principal (rede do próprio computador) + faixas extras
  if (b.acao === "config") {
    const redes = (Array.isArray(b.redes) ? b.redes : []).map((r) => txt(r, 40)).filter((r): r is string => !!r && FAIXA.test(r)).slice(0, 20);
    if (au.tokenId) await db.from("agente_tokens").update({ redes }).eq("id", au.tokenId);
    return json({ ok: true, usar_principal: au.tk ? au.tk.usar_principal !== false : true, faixas: au.tk ? (au.tk.faixas ?? []).filter((f: string) => FAIXA.test(f)) : [] });
  }

  // Auditech: impressões lidas do registro do Windows no servidor de impressão
  if (b.acao === "auditech") return json(await receberAuditech(db, cli.id, au.tokenId, txt(b.maquina, 80) ?? "?", txt(b.maquina_id, 80), b.trabalhos));
  // Cotas por setor: histórico de bloqueios e saldo atual de cada setor para o servidor de impressão
  if (b.acao === "cotas") return json(await receberCotas(db, cli.id, txt(b.maquina, 80) ?? "?", b.eventos, txt(b.maquina_id, 80), b.copias, b.filas, b.avisos));
  // Fila central: o computador pergunta se deve imprimir pela fila do servidor de impressão
  if (b.acao === "fila") {
    const r = await receberFila(db, cli.id, txt(b.maquina, 80) ?? "", txt(b.maquina_id, 80), b.estado);
    // canal de avisos (agente 1.20+): o agente deste computador ouve e mostra na tela os documentos recusados pelo servidor
    const { data: cc } = await db.from("clientes").select("cotas_ligadas, canal_aviso").eq("id", cli.id).single();
    return json({ ...r, recusas: cc?.cotas_ligadas === true && cc.canal_aviso ? { topico: `ap-${cc.canal_aviso}`, chave: Deno.env.get("SUPABASE_ANON_KEY") ?? null } : null });
  }
  // avisos de documento recusado para este computador (agente 1.20+): entrega uma vez, só os dos últimos 15 minutos
  if (b.acao === "avisos") {
    const host = hostDe(txt(b.maquina, 80));
    const { data } = await db.from("cota_avisos").update({ entregue_em: new Date().toISOString() }).eq("cliente_id", cli.id).eq("computador", host)
      .is("entregue_em", null).gte("criado_em", new Date(Date.now() - 15 * 60e3).toISOString()).select("texto, criado_em");
    await db.from("cota_avisos").delete().eq("cliente_id", cli.id).lt("criado_em", new Date(Date.now() - 864e5).toISOString());
    return json({ ok: true, avisos: (data ?? []).sort((x: { criado_em: string }, y: { criado_em: string }) => x.criado_em.localeCompare(y.criado_em)).map((a: { texto: string }) => ({ texto: a.texto })) });
  }

  const lista = Array.isArray(b.impressoras) ? b.impressoras.slice(0, 500) : [];
  const agora = new Date().toISOString();
  await db.from("clientes").update({ agente_visto_em: agora, agente_versao: txt(b.versao, 30), agente_maquina: txt(b.maquina, 80) }).eq("id", cli.id);

  const { data: existentes } = await db.from("equipamentos")
    .select("id, serie, ip, mac, colorida, ativo, monitorar, alerta_toner, alerta_cilindro, limite_toner, limite_cilindro").eq("cliente_id", cli.id);
  const todos = existentes ?? [];
  let novas = 0, leituras = 0, ignoradas = 0;

  for (const p of lista) {
    const serie = txt(p.serie, 60), ip = txt(p.ip, 45), mac = txt(p.mac, 30)?.toUpperCase() ?? null;
    if (!serie && !ip) continue;
    // Mesmo equipamento: pela série; sem série, pelo MAC ou IP
    let eq = (serie && todos.find((e) => e.serie === serie))
      || (!serie && mac && todos.find((e) => e.mac === mac))
      || (!serie && ip && todos.find((e) => e.ip === ip && !e.serie))
      || null;
    // Marcada no painel como "não monitorar": não grava nada dela
    if (eq && eq.monitorar === false) { ignoradas++; continue; }

    const total = num(p.total), pb = num(p.pb), cor = num(p.cor);
    // A3: o agente detecta pelo tamanho máximo de papel; contadores A3 quando o fabricante informa
    const a3pb = num(p.a3_pb), a3cor = num(p.a3_cor), a3 = p.a3 === true || a3pb !== null || a3cor !== null;
    const sups = (Array.isArray(p.suprimentos) ? p.suprimentos : []).slice(0, 20).map((s) => {
      const nivel = typeof s.nivel === "number" ? s.nivel : null, cap = typeof s.capacidade === "number" ? s.capacidade : null;
      // SNMP: -3 = "ainda tem", -2 = desconhecido; só calcula % com valores reais
      const pct = nivel !== null && cap && cap > 0 && nivel >= 0 ? Math.max(0, Math.min(100, Math.round((nivel / cap) * 100))) : null;
      return { nome: txt(s.nome, 80) ?? "Suprimento", cor: txt(s.cor, 20), nivel, capacidade: cap, percentual: pct };
    });
    const colorida = (cor ?? 0) > 0 || sups.some((s) => s.cor && s.cor !== "preto");
    const status = STATUS.includes(String(p.status)) ? String(p.status) : "desconhecido";

    const campos: Record<string, unknown> = {
      status, status_texto: txt(p.status_texto, 200), ultima_leitura_em: agora,
      ...(txt(p.fabricante) ? { fabricante: txt(p.fabricante) } : {}),
      ...(txt(p.modelo) ? { modelo: txt(p.modelo) } : {}),
      ...(serie ? { serie } : {}), ...(ip ? { ip } : {}), ...(mac ? { mac } : {}),
      ...(total !== null ? { contador_total: total } : {}),
      ...(pb !== null ? { contador_pb: pb } : {}),
      ...(cor !== null ? { contador_cor: cor } : {}),
      ...(colorida ? { colorida: true } : {}),
      ...(a3 ? { a3: true, a3_auto: true } : {}),
      ...(a3pb !== null ? { contador_a3_pb: a3pb } : {}),
      ...(a3cor !== null ? { contador_a3_cor: a3cor } : {}),
    };

    const COLS = "id, serie, ip, mac, colorida, ativo, monitorar, alerta_toner, alerta_cilindro, limite_toner, limite_cilindro";
    let nova = false;
    if (!eq) {
      // Nova: fica "a confirmar" (de quem é, se monitora, de qual filial); a filial vem da faixa de IP, se ligada a uma
      const ff = (au.tk?.faixas_filial ?? {}) as Record<string, number>;
      const faixaFil = ip ? Object.keys(ff).find((f) => ipNaFaixa(ip, f)) : undefined;
      const { data: novo, error } = await db.from("equipamentos")
        .insert({ cliente_id: cli.id, apelido: txt(p.modelo) ?? "Impressora", ...campos, confirmar: true, ...(faixaFil ? { filial_id: ff[faixaFil] } : {}) }).select(COLS).single();
      if (error || !novo) continue;
      eq = novo; todos.push(novo); novas++; nova = true;
    } else {
      await db.from("equipamentos").update(campos).eq("id", eq.id);
      if (ip) eq.ip = ip;
    }

    // Alertas abertos deste equipamento: abre o que falta e fecha o que já foi resolvido
    const { data: abertosDb } = await db.from("alertas").select("id, tipo, mensagem").eq("equipamento_id", eq.id).is("resolvido_em", null);
    const abertos = abertosDb ?? [];
    const queroAbertos: { tipo: string; mensagem: string }[] = [];

    // Impressora nova num IP que já é de outra impressora ativa do cliente: provavelmente uma troca
    if (ip) {
      const mesmoIp = todos.filter((e) => e.id !== eq!.id && e.ip === ip && e.ativo !== false && e.monitorar !== false);
      if (mesmoIp.length && (nova || abertos.some((a) => a.tipo === "troca"))) {
        queroAbertos.push({ tipo: "troca", mensagem: `Nova impressora no IP ${ip}, que era de outra impressora. Confirme se foi troca.` });
      }
    }

    // Leitura: grava quando o contador mudou ou a última tem mais de 6 h (evita milhares de linhas iguais)
    if (total !== null) {
      const { data: ult } = await db.from("leituras").select("total, lida_em").eq("equipamento_id", eq.id).order("lida_em", { ascending: false }).limit(1).maybeSingle();
      const velha = !ult || Date.now() - new Date(ult.lida_em).getTime() > 6 * 3600e3;
      if (!ult || ult.total !== total || velha) {
        await db.from("leituras").insert({ equipamento_id: eq.id, total, pb, cor, a3_pb: a3pb, a3_cor: a3cor, origem: "agente", lida_em: agora });
        leituras++;
      }
    }

    const limToner = eq.limite_toner ?? 10, limCil = eq.limite_cilindro ?? 10;
    // Suprimentos: toner baixo e cilindro no fim (cada um pode ser desligado na impressora)
    if (sups.length) {
      await db.from("suprimentos").upsert(sups.map((s) => ({ equipamento_id: eq!.id, ...s, atualizado_em: agora })), { onConflict: "equipamento_id,nome" });
      for (const s of sups) {
        if (s.percentual === null) continue;
        if (CILINDRO.test(s.nome)) { if (eq.alerta_cilindro !== false && s.percentual < limCil) queroAbertos.push({ tipo: "cilindro_baixo", mensagem: `${s.nome} abaixo de ${limCil}%` }); }
        else if (eq.alerta_toner !== false && s.percentual < limToner) queroAbertos.push({ tipo: "toner_baixo", mensagem: `${s.nome} abaixo de ${limToner}%` });
      }
    }
    // Impressora avisa "Toner baixo"/"Sem toner" sem informar % (comum em HP com cartucho compatível)
    const avisoToner = /sem toner|toner baixo/i.exec(p.status_texto ?? "");
    if (eq.alerta_toner !== false && avisoToner && !queroAbertos.some((a) => a.tipo === "toner_baixo")) {
      queroAbertos.push({ tipo: "toner_baixo", mensagem: /sem toner/i.test(avisoToner[0]) ? "Sem toner (aviso da impressora)" : "Toner baixo (aviso da impressora)" });
    }
    // Erro (papel atolado, tampa aberta…)
    if (status === "erro") queroAbertos.push({ tipo: "erro", mensagem: txt(p.status_texto, 200) ?? "Impressora com erro" });

    for (const a of queroAbertos) {
      if (!abertos.some((x) => x.tipo === a.tipo && x.mensagem === a.mensagem)) await db.from("alertas").insert({ equipamento_id: eq.id, ...a });
    }
    const resolver = abertos.filter((x) => {
      if (queroAbertos.some((a) => a.tipo === x.tipo && a.mensagem === x.mensagem)) return false;
      if (x.tipo === "erro") return true;
      if (x.tipo === "toner_baixo") return eq!.alerta_toner === false || !!(sups.length || p.status_texto);
      if (x.tipo === "cilindro_baixo") return eq!.alerta_cilindro === false || sups.length > 0;
      if (x.tipo === "troca") return !queroAbertos.some((a) => a.tipo === "troca");
      return false;
    }).map((x) => x.id);
    if (resolver.length) await db.from("alertas").update({ resolvido_em: agora }).in("id", resolver);
  }

  // Impressoras novas: avisa os administradores no sino para confirmarem (Assistech ou cliente, monitorar, filial)
  if (novas) {
    const { data: adms } = await db.from("usuarios").select("user_id").eq("ativo", true).eq("papel", "admin");
    if (adms?.length) {
      await db.from("notificacoes").insert(adms.map((u: { user_id: string }) => ({
        user_id: u.user_id, tipo: "impressora",
        titulo: `${novas} impressora${novas > 1 ? "s" : ""} nova${novas > 1 ? "s" : ""} em ${cli.nome ?? "cliente"}`,
        texto: "O agente encontrou na rede. Confirme se é da Assistech ou do cliente, se vai monitorar e de qual filial é.",
        link: `#/cliente?id=${cli.id}&aba=agente`,
      })));
    }
  }

  return json({ ok: true, recebidas: lista.length, novas, leituras, ignoradas });
});
