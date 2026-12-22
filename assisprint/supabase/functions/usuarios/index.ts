// AssisPrint — cadastro de acessos (somente administradores do AssisPrint)
// acao "criar":   { nome, email, papel: admin|tecnico|terceirizado|cliente, cliente_id?, modo: senha|convite, senha?, site? }
// acao "editar":  { user_id, nome, email, papel, cliente_id?, ativo, senha? }
// acao "excluir": { user_id }
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const PAPEIS = ["admin", "tecnico", "terceirizado", "cliente"];
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const jaExiste = (m: string) => /already|registered|exists/i.test(m);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const usuario = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u } = await usuario.auth.getUser();
  if (!u?.user) return json({ erro: "Faça login novamente." }, 401);
  const { data: eu } = await usuario.from("usuarios").select("papel, ativo").eq("user_id", u.user.id).maybeSingle();
  if (!eu?.ativo || eu.papel !== "admin") return json({ erro: "Apenas administradores do AssisPrint podem gerenciar acessos." }, 403);

  let b: { acao?: string; user_id?: string; nome?: string; email?: string; papel?: string; cliente_id?: number; modo?: string; senha?: string; site?: string; ativo?: boolean };
  try { b = await req.json(); } catch { return json({ erro: "Requisição inválida" }, 400); }
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const nome = String(b.nome ?? "").trim();
  const email = String(b.email ?? "").trim().toLowerCase();
  const papel = PAPEIS.includes(String(b.papel)) ? String(b.papel) : "cliente";
  const cliente_id = papel === "cliente" ? Number(b.cliente_id) || null : null;
  const senha = String(b.senha ?? "");

  if (b.acao === "excluir") {
    const id = String(b.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: "Usuário inválido." }, 400);
    if (id === u.user.id) return json({ erro: "Você não pode remover o seu próprio acesso." }, 400);
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error && !/not found/i.test(error.message)) return json({ erro: error.message }, 400);
    await admin.from("usuarios").delete().eq("user_id", id);
    return json({ ok: true });
  }

  if (!nome) return json({ erro: "Informe o nome." }, 400);
  if (!emailOk(email)) return json({ erro: "E-mail inválido." }, 400);
  if (papel === "cliente" && !cliente_id) return json({ erro: "Escolha o cliente deste acesso." }, 400);
  if (senha && senha.length < 8) return json({ erro: "A senha precisa ter pelo menos 8 caracteres." }, 400);

  if (b.acao === "editar") {
    const id = String(b.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: "Usuário inválido." }, 400);
    const proprio = id === u.user.id;
    const { data: atual } = await admin.auth.admin.getUserById(id);
    if (!atual?.user) return json({ erro: "Login não encontrado." }, 404);
    const mudar: Record<string, unknown> = {};
    if (senha) mudar.password = senha;
    if (email !== (atual.user.email ?? "").toLowerCase()) { mudar.email = email; mudar.email_confirm = true; }
    if (Object.keys(mudar).length) {
      const { error } = await admin.auth.admin.updateUserById(id, mudar);
      if (error) return json({ erro: jaExiste(error.message) ? "Este e-mail já é usado por outro acesso." : error.message }, 400);
    }
    const campos: Record<string, unknown> = { nome, email };
    if (!proprio) { campos.papel = papel; campos.cliente_id = cliente_id; campos.ativo = b.ativo !== false; }
    const { error } = await admin.from("usuarios").update(campos).eq("user_id", id);
    if (error) return json({ erro: error.message }, 500);
    return json({ ok: true, senha: !!senha, email: !!mudar.email });
  }

  // criar
  const convite = b.modo === "convite";
  if (!convite && !senha) return json({ erro: "Defina uma senha provisória (mínimo 8 caracteres)." }, 400);
  const site = typeof b.site === "string" && /^https:\/\//.test(b.site) ? b.site : undefined;
  let id: string | undefined;
  if (convite) {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { nome }, redirectTo: site });
    if (error) return json({ erro: jaExiste(error.message) ? "Este e-mail já tem acesso." : /rate limit/i.test(error.message) ? "Limite de e-mails atingido (cerca de 2 por hora). Use a senha provisória." : error.message }, 400);
    id = data.user?.id;
  } else {
    const { data, error } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { nome } });
    if (error) return json({ erro: jaExiste(error.message) ? "Este e-mail já tem acesso." : error.message }, 400);
    id = data.user?.id;
  }
  if (!id) return json({ erro: "Não foi possível criar o acesso." }, 500);
  const { error } = await admin.from("usuarios").upsert({ user_id: id, nome, email, papel, cliente_id, ativo: true });
  if (error) return json({ erro: "Login criado, mas não consegui liberar o acesso: " + error.message }, 500);
  return json({ ok: true, id, modo: convite ? "convite" : "senha" });
});
