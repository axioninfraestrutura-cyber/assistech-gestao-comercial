// AssisPrint — ponte de login com o Sistema Assistech (banco separado)
// Quem já está logado no Sistema Assistech entra no AssisPrint sem digitar outra senha, nas telas do Sistema que
// leem o AssisPrint (Relatórios e Fechamentos, Logística, Central de Segurança). Regras:
//   • o login do Sistema é conferido no próprio banco do Sistema (o token precisa ser válido lá);
//   • a conta do Sistema precisa estar aprovada e ter o módulo pedido (o Administrador do Sistema tem todos;
//     a Central de Segurança é só para o Administrador do Sistema);
//   • no AssisPrint precisa existir um acesso ATIVO com o MESMO e-mail; o que a pessoa vê lá continua sendo
//     o que o perfil dela no AssisPrint permite;
//   • nenhuma senha passa de um banco para o outro: a função devolve um código de entrada de uso único do AssisPrint.
// corpo: { modulo: "fechamentos" | "logistica" | "seguranca" }   cabeçalho: Authorization: Bearer <token do Sistema>
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// Sistema Assistech: endereço e chave pública (publishable) — os mesmos que ficam no site
const SISTEMA_URL = "https://obhheycovxuejftuiwpx.supabase.co";
const SISTEMA_CHAVE = "sb_publishable__PURXOqNaKXj_sucRjRMsw_F4uwjlha";
const MODULOS = ["fechamentos", "logistica", "seguranca"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!/^Bearer\s+\S+$/.test(auth)) return json({ erro: "Faça login no Sistema Assistech novamente." }, 401);
  let modulo = "";
  try { modulo = String((await req.json())?.modulo ?? ""); } catch { /* sem corpo */ }
  if (!MODULOS.includes(modulo)) return json({ erro: "Tela desconhecida." }, 400);

  // 1) quem é, no Sistema Assistech
  const h = { apikey: SISTEMA_CHAVE, Authorization: auth };
  const ru = await fetch(`${SISTEMA_URL}/auth/v1/user`, { headers: h });
  if (!ru.ok) return json({ erro: "Seu login do Sistema Assistech expirou. Entre de novo." }, 401);
  const usuario = await ru.json();
  const email = String(usuario?.email ?? "").trim().toLowerCase();
  if (!usuario?.id || !email) return json({ erro: "Seu login do Sistema Assistech não tem e-mail." }, 401);

  // 2) aprovado e com o módulo, no Sistema Assistech
  const rp = await fetch(`${SISTEMA_URL}/rest/v1/perfis?id=eq.${encodeURIComponent(usuario.id)}&select=papel,aprovado,modulos`, { headers: h });
  const perfil = rp.ok ? (await rp.json())?.[0] : null;
  const admSistema = perfil?.papel === "admin";
  const temModulo = admSistema || (modulo !== "seguranca" && Array.isArray(perfil?.modulos) && perfil.modulos.includes(modulo));
  if (!perfil?.aprovado || !temModulo) return json({ erro: "Seu acesso do Sistema Assistech não tem esta tela. Peça ao Administrador." }, 403);

  // 3) acesso ativo com o mesmo e-mail, no AssisPrint
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: lista } = await admin.from("usuarios").select("user_id, ativo").ilike("email", email.replace(/[\\%_]/g, (c) => "\\" + c));
  let alvo: { user_id: string } | null = null;
  for (const u of lista ?? []) {
    if (!u.ativo) continue;
    const { data: au } = await admin.auth.admin.getUserById(u.user_id);
    if (String(au?.user?.email ?? "").toLowerCase() === email && !au?.user?.banned_until) { alvo = u; break; }
  }
  if (!alvo) return json({ erro: `O e-mail ${email} não tem um acesso ativo no AssisPrint. Peça ao administrador do AssisPrint para criar.`, sem_acesso: true }, 403);

  // 4) código de entrada de uso único (não manda e-mail)
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const token_hash = link?.properties?.hashed_token;
  if (error || !token_hash) return json({ erro: "Não foi possível entrar no AssisPrint agora. Tente de novo." }, 500);
  return json({ token_hash });
});
