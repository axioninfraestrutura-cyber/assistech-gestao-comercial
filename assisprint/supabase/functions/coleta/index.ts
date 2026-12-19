// AssisPrint — recebe as leituras do agente coletor instalado na rede do cliente.
// O agente se identifica com o token do cliente (cabeçalho x-agente-token). Não usa login.
// Corpo: { maquina, versao, impressoras: [{ ip, mac, fabricante, modelo, serie, total, pb, cor, status, status_texto,
//          suprimentos: [{ nome, cor, nivel, capacidade }] }] }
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
  total?: number; pb?: number; cor?: number; status?: string; status_texto?: string; suprimentos?: Sup[];
};

const txt = (v: unknown, max = 120) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e12 ? Math.round(v) : null);
const STATUS = ["ok", "aviso", "erro", "offline", "desconhecido"];
const LIMITE_TONER = 10; // % abaixo do qual abre alerta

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
    if (maquinaId && maquinaId.startsWith("win:") && t.maquina_id.startsWith("win:") && maquinaId !== t.maquina_id)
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const token = (req.headers.get("x-agente-token") ?? "").trim();
  if (!token) return json({ erro: "Token do agente ausente ou inválido." }, 401);

  let b: { maquina?: string; maquina_id?: string; versao?: string; impressoras?: Imp[] };
  try { b = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }
  const lista = Array.isArray(b.impressoras) ? b.impressoras.slice(0, 300) : [];

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const au = await autenticar(db, token, txt(b.maquina_id, 80));
  if (!au.cli) return json({ erro: au.erro }, au.status);
  const cli = au.cli;
  if (!cli.ativo) return json({ erro: "Cliente inativo no AssisPrint." }, 403);

  const agora = new Date().toISOString();
  await db.from("clientes").update({ agente_visto_em: agora, agente_versao: txt(b.versao, 30), agente_maquina: txt(b.maquina, 80) }).eq("id", cli.id);

  const { data: existentes } = await db.from("equipamentos").select("id, serie, ip, mac, colorida").eq("cliente_id", cli.id);
  const todos = existentes ?? [];
  let novas = 0, leituras = 0;

  for (const p of lista) {
    const serie = txt(p.serie, 60), ip = txt(p.ip, 45), mac = txt(p.mac, 30)?.toUpperCase() ?? null;
    if (!serie && !ip) continue;
    // Mesmo equipamento: pela série; sem série, pelo MAC ou IP
    let eq = (serie && todos.find((e) => e.serie === serie))
      || (!serie && mac && todos.find((e) => e.mac === mac))
      || (!serie && ip && todos.find((e) => e.ip === ip && !e.serie))
      || null;

    const total = num(p.total), pb = num(p.pb), cor = num(p.cor);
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
    };

    if (!eq) {
      const { data: novo, error } = await db.from("equipamentos")
        .insert({ cliente_id: cli.id, apelido: txt(p.modelo) ?? "Impressora", ...campos }).select("id, serie, ip, mac, colorida").single();
      if (error || !novo) continue;
      eq = novo; todos.push(novo); novas++;
    } else {
      await db.from("equipamentos").update(campos).eq("id", eq.id);
    }

    // Leitura: grava quando o contador mudou ou a última tem mais de 6 h (evita milhares de linhas iguais)
    if (total !== null) {
      const { data: ult } = await db.from("leituras").select("total, lida_em").eq("equipamento_id", eq.id).order("lida_em", { ascending: false }).limit(1).maybeSingle();
      const velha = !ult || Date.now() - new Date(ult.lida_em).getTime() > 6 * 3600e3;
      if (!ult || ult.total !== total || velha) {
        await db.from("leituras").insert({ equipamento_id: eq.id, total, pb, cor, origem: "agente", lida_em: agora });
        leituras++;
      }
    }

    // Alertas abertos deste equipamento: abre o que falta e fecha o que já foi resolvido
    const { data: abertosDb } = await db.from("alertas").select("id, tipo, mensagem").eq("equipamento_id", eq.id).is("resolvido_em", null);
    const abertos = abertosDb ?? [];
    const queroAbertos: { tipo: string; mensagem: string }[] = [];

    // Suprimentos (toner baixo)
    if (sups.length) {
      await db.from("suprimentos").upsert(sups.map((s) => ({ equipamento_id: eq!.id, ...s, atualizado_em: agora })), { onConflict: "equipamento_id,nome" });
      for (const s of sups) if (s.percentual !== null && s.percentual < LIMITE_TONER) queroAbertos.push({ tipo: "toner_baixo", mensagem: `${s.nome} abaixo de ${LIMITE_TONER}%` });
    }
    // Impressora avisa "Toner baixo"/"Sem toner" sem informar % (comum em HP com cartucho compatível)
    const avisoToner = /sem toner|toner baixo/i.exec(p.status_texto ?? "");
    if (avisoToner && !queroAbertos.some((a) => a.tipo === "toner_baixo")) {
      queroAbertos.push({ tipo: "toner_baixo", mensagem: /sem toner/i.test(avisoToner[0]) ? "Sem toner (aviso da impressora)" : "Toner baixo (aviso da impressora)" });
    }
    // Erro (papel atolado, tampa aberta…)
    if (status === "erro") queroAbertos.push({ tipo: "erro", mensagem: txt(p.status_texto, 200) ?? "Impressora com erro" });

    for (const a of queroAbertos) {
      if (!abertos.some((x) => x.tipo === a.tipo && x.mensagem === a.mensagem)) await db.from("alertas").insert({ equipamento_id: eq.id, ...a });
    }
    const resolver = abertos.filter((x) => (x.tipo === "erro" || (x.tipo === "toner_baixo" && (sups.length || p.status_texto)))
      && !queroAbertos.some((a) => a.tipo === x.tipo && a.mensagem === x.mensagem)).map((x) => x.id);
    if (resolver.length) await db.from("alertas").update({ resolvido_em: agora }).in("id", resolver);
  }

  return json({ ok: true, recebidas: lista.length, novas, leituras });
});
