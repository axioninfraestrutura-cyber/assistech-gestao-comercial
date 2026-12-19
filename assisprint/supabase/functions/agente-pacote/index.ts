// AssisPrint — entrega o agente (criptografado e assinado) só a quem tem direito:
//   consultar: { acao: "consultar", versao, maquina_id } + cabeçalho x-agente-token do computador
//              -> a versão mais nova liberada para este computador, ou { nada: true }
//   instalar:  { acao: "instalar", maquina_id } + o token que a instalação acabou de receber
//              -> a versão mais nova liberada para todos (ou a mais nova, se nenhuma estiver em 100%)
//   publicar:  { acao: "publicar", versao, percentual, sha256, dados, assinatura }
//              só aceita se a assinatura RSA conferir com a chave pública da Assistech (a privada nunca sai do
//              computador da Assistech): sem ela, ninguém publica uma versão.
// O que é assinado: "AssisPrint-Agente|versao|percentual|sha256" (sha256 dos bytes criptografados).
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
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (d: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", d));
const de64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const url64 = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const partes = (v: string) => v.split(".").map((n) => parseInt(n, 10) || 0);
const maior = (a: string, b: string) => { const x = partes(a), y = partes(b); for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };

// chave PÚBLICA de atualização do agente (a mesma que o agente usa para conferir)
const MODULO = "6FdcxOvOOx2Fx1akHIrQUslC8Fy9mbpeCt5CxY5MyJ6gfmfz6YCEOhKMFGmD8bT5PNExNg3BDNZoGMysQ3We99lcwqzlXBZ2K96ZirSl2dYovkpUkv6KuJWDqEDWowMBZXsluU8hlyjXGuzRH5kwyJhNAeHawjkdOF3N74eLqjyISo71Jc8r80p07j00SnUSYwNtPBc7lmYF3K1i9Tcrsh9FrvIaeoL0aVw7iOEoV1BehkSSm4FZMilANBtDY6++1pRqtSdkI+lM7tc4FCiKBr29wKA9GxCGjaliT1LuJmBMoCnr3sLoO9pdqxgSsMNCRv5HOLguYe5ytUyyi0YrlbdYHCSgZux9To+A30abRGu2uHICiOh+PgVfS07pdt+aNAFtWRtVQH4DVWc+rxdCkMgNKUgAqJOcbtDJHXr3ARdRg6MmNogUjvStDemrwD51xPv6s1j/FZd0KiycBlx6DoYpNc6HvNuKVHgEPh74Sp9g7rBukGA+PYYmDOVCgnUR";
let chavePub: CryptoKey | null = null;
async function conferir(texto: string, assinatura: string) {
  chavePub ??= await crypto.subtle.importKey("jwk", { kty: "RSA", n: url64(MODULO), e: "AQAB", alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  try { return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", chavePub, de64(assinatura), new TextEncoder().encode(texto)); } catch { return false; }
}

// deno-lint-ignore no-explicit-any
async function tokenValido(db: any, token: string, maquinaId: string | null) {
  if (!/^[0-9a-f]{64}$/i.test(token)) return null;
  const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token.toLowerCase())));
  const { data: t } = await db.from("agente_tokens").select("id, cliente_id, maquina_id, bloqueado_em").eq("token_hash", h).maybeSingle();
  if (!t || t.bloqueado_em) return null;
  if (maquinaId && maquinaId.startsWith("win:") && t.maquina_id.startsWith("win:") && maquinaId !== t.maquina_id) return null;
  const { data: cli } = await db.from("clientes").select("ativo").eq("id", t.cliente_id).single();
  return cli?.ativo ? t : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  // deno-lint-ignore no-explicit-any
  let b: any;
  try { b = await req.json(); } catch { return json({ erro: "JSON inválido" }, 400); }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  if (b?.acao === "publicar") {
    const versao = txt(b.versao, 20), sha = txt(b.sha256, 64), dados = typeof b.dados === "string" ? b.dados : "", ass = txt(b.assinatura, 2000);
    const pct = Number.isInteger(b.percentual) ? Math.max(0, Math.min(100, b.percentual)) : -1;
    if (!versao || !/^\d+\.\d+\.\d+$/.test(versao) || !sha || !dados || !ass || pct < 0 || dados.length > 4e6) return json({ erro: "Dados incompletos." }, 400);
    if (!(await conferir(`AssisPrint-Agente|${versao}|${pct}|${sha}`, ass))) return json({ erro: "Assinatura inválida." }, 403);
    if ((await sha256(de64(dados))) !== sha) return json({ erro: "O pacote não confere com a assinatura." }, 400);
    const { data: todas } = await db.from("agente_versoes").select("versao");
    const maisNova = (todas ?? []).map((v: { versao: string }) => v.versao).reduce((m: string | null, v: string) => (!m || maior(v, m) ? v : m), null);
    if (maisNova && maior(maisNova, versao)) return json({ erro: `Já existe a versão ${maisNova}, mais nova.` }, 409);
    const { error } = await db.from("agente_versoes").upsert({ versao, percentual: pct, sha256: sha, dados, assinatura: ass, publicado_em: new Date().toISOString() });
    if (error) return json({ erro: error.message }, 500);
    return json({ ok: true, versao, percentual: pct });
  }

  const acao = b?.acao === "instalar" ? "instalar" : b?.acao === "consultar" ? "consultar" : null;
  if (!acao) return json({ erro: "Ação inválida" }, 400);
  const maquinaId = txt(b?.maquina_id, 80);
  const t = await tokenValido(db, (req.headers.get("x-agente-token") ?? "").trim(), maquinaId);
  if (!t) return json({ erro: "Não autorizado." }, 401);

  const { data: lista } = await db.from("agente_versoes").select("versao, percentual");
  const vs = (lista ?? []) as { versao: string; percentual: number }[];
  const nova = (filtro: (v: { versao: string; percentual: number }) => boolean) =>
    vs.filter(filtro).reduce((m: { versao: string } | null, v) => (!m || maior(v.versao, m.versao) ? v : m), null);
  let escolhida: { versao: string } | null;
  if (acao === "instalar") escolhida = nova((v) => v.percentual >= 100) ?? nova(() => true);
  else {
    // liberação aos poucos: cada computador cai sempre na mesma faixa de 0 a 99
    const faixa = parseInt((await sha256(new TextEncoder().encode(t.maquina_id))).slice(0, 8), 16) % 100;
    escolhida = nova((v) => faixa < v.percentual);
    const atual = txt(b?.versao, 20) ?? "0.0.0";
    if (!escolhida || !maior(escolhida.versao, atual)) return json({ nada: true });
  }
  if (!escolhida) return json({ erro: "Nenhuma versão do agente publicada." }, 404);
  const { data: p } = await db.from("agente_versoes").select("versao, percentual, sha256, dados, assinatura").eq("versao", escolhida.versao).single();
  return json(p);
});
