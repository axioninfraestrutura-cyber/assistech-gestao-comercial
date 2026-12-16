// Cadastro de membros da equipe — Supabase Edge Function (somente administradores)
// Cria o acesso com uma senha provisória definida pelo administrador, ou envia um convite por e-mail.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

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

  const url = Deno.env.get("SUPABASE_URL")!;
  // Quem chama precisa ser administrador aprovado
  const usuario = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u } = await usuario.auth.getUser();
  if (!u?.user) return json({ erro: "Faça login novamente." }, 401);
  const { data: eu } = await usuario.from("perfis").select("papel,aprovado").eq("id", u.user.id).maybeSingle();
  if (!eu?.aprovado || eu.papel !== "admin") return json({ erro: "Apenas administradores podem cadastrar pessoas na equipe." }, 403);

  let b: { nome?: string; email?: string; papel?: string; modo?: string; senha?: string; site?: string; modulos?: string[] };
  try { b = await req.json(); } catch { return json({ erro: "Requisição inválida" }, 400); }
  const nome = String(b.nome ?? "").trim();
  const email = String(b.email ?? "").trim().toLowerCase();
  const papel = b.papel === "admin" ? "admin" : "vendedor";
  const MODULOS = ["comercial", "logistica", "compras", "financeiro", "helpdesk"];
  const modulos = Array.isArray(b.modulos) ? [...new Set(b.modulos.filter((m) => MODULOS.includes(m)))] : [];
  if (!nome) return json({ erro: "Informe o nome." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ erro: "E-mail inválido." }, 400);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let id: string | undefined;
  if (b.modo === "convite") {
    const site = typeof b.site === "string" && /^https?:\/\//.test(b.site) ? b.site : undefined;
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { nome }, redirectTo: site });
    if (error) {
      const m = /rate limit/i.test(error.message) ? "Limite de e-mails do Supabase atingido (cerca de 2 por hora). Use a opção de senha provisória ou tente mais tarde." : error.message;
      return json({ erro: /already|registered|exists/i.test(error.message) ? "Este e-mail já tem cadastro." : m }, 400);
    }
    id = data.user?.id;
  } else {
    const senha = String(b.senha ?? "");
    if (senha.length < 8) return json({ erro: "A senha provisória precisa ter pelo menos 8 caracteres." }, 400);
    const { data, error } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { nome } });
    if (error) return json({ erro: /already|registered|exists/i.test(error.message) ? "Este e-mail já tem cadastro." : error.message }, 400);
    id = data.user?.id;
  }
  if (!id) return json({ erro: "Não foi possível criar o acesso." }, 500);

  // O gatilho do banco cria o perfil; aqui ele já é liberado com o nome, o papel e os sistemas escolhidos
  const { error: e2 } = await admin.from("perfis").update({ nome, papel, aprovado: true, modulos }).eq("id", id);
  if (e2) return json({ erro: "Acesso criado, mas não consegui liberar o perfil: " + e2.message }, 500);
  return json({ ok: true, id, modo: b.modo === "convite" ? "convite" : "senha" });
});
