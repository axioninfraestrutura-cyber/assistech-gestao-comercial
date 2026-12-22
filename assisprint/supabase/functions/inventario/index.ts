// AssisPrint — recebe o inventário dos computadores do cliente (Parque de TI / "Meus equipamentos").
// O agente instalado em cada computador se identifica com o token do cliente (cabeçalho x-agente-token), sem login.
// A cada coleta (15 min) vem o "pulso" (usuário, ociosidade, rede, navegadores); a cada 6 h, o inventário completo
// (hardware, sistema, segurança, programas e monitores ligados).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-agente-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const txt = (v: unknown, max = 160) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown, max = 1e9) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < max ? v : null);
const data = (v: unknown) => { const s = txt(v, 40); if (!s) return null; const d = new Date(s); return isNaN(+d) || d.getFullYear() < 2000 ? null : d.toISOString(); };
const TIPOS = ["desktop", "notebook", "all_in_one", "servidor", "tablet", "outro"];
const INTERVALO_MAX = 60;

// token do agente: um por computador (instalações 1.5 em diante; o banco guarda só o hash) ou, nas instalações
// antigas, o token do cliente
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
// deno-lint-ignore no-explicit-any
async function autenticar(db: any, token: string, maquinaId: string | null) {
  if (/^[0-9a-f]{64}$/i.test(token)) {
    const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.toLowerCase())));
    const { data: t } = await db.from("agente_tokens").select("id, cliente_id, maquina_id, bloqueado_em").eq("token_hash", h).maybeSingle();
    if (!t) return { erro: "Token não reconhecido. Instale o agente de novo.", status: 401 };
    if (t.bloqueado_em) return { erro: "Este computador foi bloqueado no AssisPrint.", status: 403 };
    if (maquinaId && /^(win|mac|lnx):/.test(maquinaId) && maquinaId.split(":")[0] === String(t.maquina_id).split(":")[0] && maquinaId !== t.maquina_id)
      return { erro: "Este token é de outro computador.", status: 403 };
    const { data: cli } = await db.from("clientes").select("id, ativo").eq("id", t.cliente_id).single();
    return { cli, tokenId: t.id as number };
  }
  if (/^[0-9a-f-]{36}$/i.test(token)) {
    const { data: cli } = await db.from("clientes").select("id, ativo").eq("token_agente", token).maybeSingle();
    if (cli) return { cli, tokenId: null };
  }
  return { erro: "Token do agente ausente ou inválido.", status: 401 };
}

// localização aproximada pelo IP público (só quando o Windows não informou a posição)
async function geoPorIp(ip: string) {
  try {
    const c = new AbortController(); const t = setTimeout(() => c.abort(), 3500);
    const r = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}?fields=success,city,region,region_code,country,latitude,longitude,connection`, { signal: c.signal });
    clearTimeout(t);
    const j = await r.json();
    if (!j?.success) return null;
    return { fonte: "ip", cidade: txt(j.city, 80), uf: txt(j.region_code, 10) ?? txt(j.region, 40), pais: txt(j.country, 40),
      lat: typeof j.latitude === "number" ? j.latitude : null, lon: typeof j.longitude === "number" ? j.longitude : null, provedor: txt(j.connection?.isp, 80), precisao_m: 5000, em: new Date().toISOString() };
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const token = (req.headers.get("x-agente-token") ?? "").trim();
  if (!token) return json({ erro: "Token do agente ausente ou inválido." }, 401);

  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }
  const pc = b?.computador ?? {};
  const maquinaId = txt(b?.maquina_id, 80);
  if (!maquinaId) return json({ erro: "Computador sem identificação." }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const au = await autenticar(db, token, maquinaId);
  if (!au.cli) {
    // Central de Segurança: guarda a tentativa recusada (IP, motivo, computador)
    await db.from("agente_recusas").insert({ rota: "inventario", motivo: au.erro, maquina_id: maquinaId,
      ip: (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || null,
      user_agent: (req.headers.get("user-agent") ?? "").slice(0, 160) || null });
    return json({ erro: au.erro }, au.status);
  }
  const cli = au.cli;
  if (!cli.ativo) return json({ erro: "Cliente inativo no AssisPrint." }, 403);
  if (au.tokenId) await db.from("agente_tokens").update({ visto_em: new Date().toISOString(), versao: txt(b?.versao, 30), maquina: txt(pc.hostname, 80) }).eq("id", au.tokenId);

  const agora = new Date();
  const ipPublico = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || null;
  const serie = txt(pc.serie, 80);

  // mesmo computador: pelo id do Windows; se ainda não existe, liga a um cadastro manual com a mesma série
  let { data: atual } = await db.from("ativos").select("*").eq("cliente_id", cli.id).eq("maquina_id", maquinaId).maybeSingle();
  if (!atual && serie && !/^(0|none|default|to be filled|system serial)/i.test(serie)) {
    const { data: manual } = await db.from("ativos").select("*").eq("cliente_id", cli.id).is("maquina_id", null).eq("serie", serie).neq("tipo", "monitor").limit(1).maybeSingle();
    atual = manual;
  }
  const hist: { tipo: string; texto: string }[] = [];

  const campos: Record<string, unknown> = {
    maquina_id: maquinaId, origem: "agente", ultimo_contato: agora.toISOString(), agente_versao: txt(b?.versao, 30),
    hostname: txt(pc.hostname, 80), usuario_logado: txt(pc.usuario, 120), sessao_estado: txt(pc.sessao_estado, 30),
    ocioso_seg: num(pc.ocioso_seg, 1e8) !== null ? Math.round(pc.ocioso_seg) : null,
    ultima_atividade: data(pc.ultima_atividade), ligado_desde: data(pc.ligado_desde),
    ip_local: txt(pc.ip_local, 45), mac: txt(pc.mac, 30), ip_publico: ipPublico,
    navegador: pc.navegador && typeof pc.navegador === "object" ? pc.navegador : null,
    estado: pc.agora && typeof pc.agora === "object" ? { ...pc.agora, em: agora.toISOString() } : null,
  };
  // identificação e resumo (vem sempre; o agente só manda o que conseguiu ler)
  const tipo = TIPOS.includes(pc.tipo) ? pc.tipo : null;
  if (tipo && (!atual || atual.origem === "agente" || !atual.tipo)) campos.tipo = tipo;
  for (const [k, v] of Object.entries({ marca: txt(pc.marca, 80), modelo: txt(pc.modelo, 120), serie, so: txt(pc.so, 120), cpu: txt(pc.cpu, 160) })) {
    if (v) campos[k] = v;
  }
  const ram = num(pc.ram_gb, 1e5), disco = num(pc.disco_gb, 1e7);
  if (ram !== null) campos.ram_gb = Math.round(ram * 10) / 10;
  if (disco !== null) campos.disco_gb = Math.round(disco * 10) / 10;

  // inventário completo
  if (pc.specs && typeof pc.specs === "object") {
    campos.specs = pc.specs; campos.inventario_em = agora.toISOString();
  }

  // localização: posição do Windows (mais precisa) ou aproximada pelo IP público
  const locWin = pc.localizacao;
  if (locWin && typeof locWin.lat === "number" && typeof locWin.lon === "number") {
    campos.localizacao = { fonte: "windows", lat: locWin.lat, lon: locWin.lon, precisao_m: num(locWin.precisao_m, 1e7), em: agora.toISOString(),
      cidade: atual?.localizacao?.cidade ?? null, uf: atual?.localizacao?.uf ?? null, provedor: atual?.localizacao?.provedor ?? null };
  } else if (ipPublico && (ipPublico !== atual?.ip_publico || !atual?.localizacao || Date.now() - new Date(atual.localizacao.em ?? 0).getTime() > 864e5)) {
    const g = await geoPorIp(ipPublico);
    if (g) campos.localizacao = g;
  }

  // o que mudou
  if (atual) {
    if (campos.usuario_logado && atual.usuario_logado && campos.usuario_logado !== atual.usuario_logado) hist.push({ tipo: "usuario", texto: `Usuário mudou de ${atual.usuario_logado} para ${campos.usuario_logado}` });
    if (ipPublico && atual.ip_publico && ipPublico !== atual.ip_publico) {
      // deno-lint-ignore no-explicit-any
      const l = campos.localizacao as any;
      hist.push({ tipo: "rede", texto: `Conectou de outra internet (IP ${ipPublico}${l?.cidade ? ` · ${l.cidade}${l.uf ? "/" + l.uf : ""}` : ""})` });
    }
    if (campos.ram_gb && atual.ram_gb && Number(campos.ram_gb) !== Number(atual.ram_gb)) hist.push({ tipo: "hardware", texto: `Memória mudou de ${atual.ram_gb} GB para ${campos.ram_gb} GB` });
    if (campos.disco_gb && atual.disco_gb && Math.abs(Number(campos.disco_gb) - Number(atual.disco_gb)) > 5) hist.push({ tipo: "hardware", texto: `Armazenamento mudou de ${atual.disco_gb} GB para ${campos.disco_gb} GB` });
    if (campos.cpu && atual.cpu && campos.cpu !== atual.cpu) hist.push({ tipo: "hardware", texto: `Processador mudou para ${campos.cpu}` });
    if (campos.so && atual.so && campos.so !== atual.so) hist.push({ tipo: "sistema", texto: `Sistema atualizado para ${campos.so}` });
    if (atual.origem === "manual") hist.push({ tipo: "agente", texto: "Agente instalado: os dados passam a ser coletados automaticamente" });
  }

  let ativoId: number;
  if (atual) {
    const { error } = await db.from("ativos").update(campos).eq("id", atual.id);
    if (error) return json({ erro: error.message }, 500);
    ativoId = atual.id;
  } else {
    const { data: novo, error } = await db.from("ativos").insert({ cliente_id: cli.id, tipo: tipo ?? "desktop", ...campos }).select("id").single();
    if (error) return json({ erro: error.message }, 500);
    ativoId = novo.id; hist.push({ tipo: "agente", texto: "Computador encontrado pelo agente" });
  }

  // uso: minutos desde a última coleta (no máximo o intervalo do agente); "em uso" = alguém mexeu no computador nesse tempo
  const intervalo = Math.min(INTERVALO_MAX, Math.max(1, Math.round(num(b?.intervalo_min, 1000) ?? 15)));
  let ligado = intervalo;
  if (atual?.ultimo_contato) ligado = Math.min(intervalo, Math.max(1, Math.round((agora.getTime() - new Date(atual.ultimo_contato).getTime()) / 60000)));
  const ocioso = num(pc.ocioso_seg, 1e8);
  const uso = campos.usuario_logado && ocioso !== null ? Math.max(0, Math.min(ligado, Math.round(ligado - ocioso / 60))) : 0;
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Manaus" }).format(agora);
  await db.rpc("ativo_somar_uso", { p_ativo: ativoId, p_dia: dia, p_ligado: ligado, p_uso: uso, p_em: agora.toISOString() });

  // monitores ligados a este computador (só no inventário completo)
  let monitores = 0;
  if (Array.isArray(b?.monitores)) {
    const { data: antes } = await db.from("ativos").select("id, maquina_id, modelo, pai_id").eq("cliente_id", cli.id).eq("tipo", "monitor").eq("pai_id", ativoId);
    const vistos = new Set<number>();
    for (const m of b.monitores.slice(0, 8)) {
      const chave = txt(m?.chave, 120); if (!chave) continue;
      const mid = "monitor:" + chave;
      const dados = { tipo: "monitor", origem: "agente", maquina_id: mid, pai_id: ativoId, marca: txt(m.marca, 60), modelo: txt(m.modelo, 120),
        serie: txt(m.serie, 80), ultimo_contato: agora.toISOString(), inventario_em: agora.toISOString(),
        specs: { polegadas: num(m.polegadas, 200), conexao: txt(m.conexao, 40), ano: num(m.ano, 3000), semana: num(m.semana, 60),
          codigo_fabricante: txt(m.codigo_fabricante, 10), codigo_produto: txt(m.codigo_produto, 20), resolucao: txt(m.resolucao, 30) } };
      const { data: ex } = await db.from("ativos").select("id, pai_id, setor").eq("cliente_id", cli.id).eq("maquina_id", mid).maybeSingle();
      let id: number;
      if (ex) {
        await db.from("ativos").update(dados).eq("id", ex.id); id = ex.id;
        if (ex.pai_id !== ativoId) await db.from("ativo_historico").insert({ ativo_id: ex.id, tipo: "conexao", texto: `Ligado ao computador ${campos.hostname ?? ""}`.trim() });
      } else {
        const setorPc = atual?.setor ?? null;
        const { data: n } = await db.from("ativos").insert({ cliente_id: cli.id, setor: setorPc, ...dados }).select("id").single();
        id = n!.id; await db.from("ativo_historico").insert({ ativo_id: id, tipo: "agente", texto: `Monitor encontrado ligado ao computador ${campos.hostname ?? ""}`.trim() });
      }
      vistos.add(id); monitores++;
    }
    for (const m of antes ?? []) if (!vistos.has(m.id)) {
      await db.from("ativos").update({ pai_id: null }).eq("id", m.id);
      await db.from("ativo_historico").insert({ ativo_id: m.id, tipo: "conexao", texto: `Desligado do computador ${campos.hostname ?? ""}`.trim() });
      hist.push({ tipo: "conexao", texto: `Monitor ${m.modelo ?? ""} não está mais ligado`.trim() });
    }
  }
  if (hist.length) await db.from("ativo_historico").insert(hist.map((h) => ({ ativo_id: ativoId, ...h })));

  // janela "Toner acabando" no Windows: só nos computadores com a chave ligada (029_aviso_toner_tela)
  let toner = null;
  if (atual?.aviso_toner_tela) { const { data: tt } = await db.rpc("toner_tela", { p_ativo: ativoId }); toner = tt ?? null; }
  return json({ ok: true, ativo: ativoId, monitores, completo: !!campos.specs, toner: toner ?? { ligado: false } });
});
