// AssisPrint — valida a chave de instalação do agente (uma por cliente, vista no painel do administrador).
// O instalador (.exe) chama esta função para:
//   instalar: { acao: "instalar", chave, maquina, maquina_id }  -> devolve o token interno do cliente
//   remover:  { acao: "remover",  chave, maquina, maquina_id }  + cabeçalho x-agente-token do agente instalado
// Chave errada: espera um pouco antes de responder (atrapalha tentativas em série) e registra a recusa.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-agente-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const txt = (v: unknown, max = 120) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
// aceita com ou sem traços/espaços e em minúsculas: ap7y44y9txdvgk -> AP-7Y44-Y9TX-DVGK
const normalizar = (s: string) => {
  const t = s.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^AP/, "");
  return t.length === 12 ? `AP-${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8)}` : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }
  const acao = b?.acao === "remover" ? "remover" : b?.acao === "instalar" ? "instalar" : null;
  if (!acao) return json({ erro: "Ação inválida" }, 400);
  const chave = normalizar(txt(b?.chave, 40) ?? "");
  const maquina = txt(b?.maquina, 80), maquinaId = txt(b?.maquina_id, 80);
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || null;

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: k } = chave ? await db.from("agente_chaves").select("cliente_id").eq("chave", chave).maybeSingle() : { data: null };

  // na remoção, a chave tem que ser do mesmo cliente do agente instalado neste computador
  let clienteAgente: number | null = null;
  if (acao === "remover") {
    const tk = req.headers.get("x-agente-token") ?? "";
    if (/^[0-9a-f-]{36}$/i.test(tk)) {
      const { data: c } = await db.from("clientes").select("id").eq("token_agente", tk).maybeSingle();
      clienteAgente = c?.id ?? null;
    }
  }
  const valida = !!k && (acao === "instalar" || clienteAgente === null || clienteAgente === k.cliente_id);
  if (!valida) {
    await db.from("agente_eventos").insert({ cliente_id: clienteAgente ?? k?.cliente_id ?? null, acao: "recusado", maquina, maquina_id: maquinaId, ip,
      detalhe: `Chave errada ao ${acao === "instalar" ? "instalar" : "desinstalar"}` });
    await espera(1500);
    return json({ erro: "Chave de instalação incorreta. Confira com a Assistech." }, 403);
  }

  const { data: cli } = await db.from("clientes").select("id, nome, ativo, token_agente").eq("id", k!.cliente_id).single();
  if (acao === "instalar" && !cli?.ativo) return json({ erro: "Cliente inativo no AssisPrint." }, 403);

  // instalação: guarda o aceite do termo de uso e privacidade (versão, quem aceitou no Windows e quando)
  const termo = acao === "instalar" && b?.termo && typeof b.termo === "object"
    ? `Termo de uso e privacidade v${txt(b.termo.versao, 20) ?? "?"} aceito por ${txt(b.termo.usuario, 80) ?? "?"} em ${txt(b.termo.aceito_em, 40) ?? "?"}`
      + (b.termo.autorizado ? " (declarou estar autorizado pela empresa e que os usuários foram informados)" : "")
    : null;
  await db.from("agente_eventos").insert({ cliente_id: cli!.id, acao: acao === "instalar" ? "instalado" : "removido", maquina, maquina_id: maquinaId, ip, detalhe: termo });
  if (acao === "remover") {
    if (maquinaId) {
      const { data: a } = await db.from("ativos").select("id").eq("cliente_id", cli!.id).eq("maquina_id", maquinaId).maybeSingle();
      if (a) await db.from("ativo_historico").insert({ ativo_id: a.id, tipo: "agente", texto: "Agente desinstalado com a chave do cliente" });
    }
    return json({ ok: true, cliente: cli!.nome });
  }

  // já existe um computador procurando as impressoras deste cliente? (para sugerir sim/não no instalador)
  const { data: c2 } = await db.from("clientes").select("agente_visto_em, agente_maquina").eq("id", cli!.id).single();
  const recente = c2?.agente_visto_em && Date.now() - new Date(c2.agente_visto_em).getTime() < 2 * 864e5;
  const outroColetor = recente && c2?.agente_maquina && c2.agente_maquina.toUpperCase() !== (maquina ?? "").toUpperCase() ? c2.agente_maquina : null;
  return json({ ok: true, cliente: cli!.nome, token: cli!.token_agente, url: Deno.env.get("SUPABASE_URL"), coletor_impressoras: outroColetor });
});
