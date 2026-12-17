// Cadastro e remoção de membros da equipe — Supabase Edge Function (somente administradores)
// Cadastrar: cria o acesso com senha provisória definida pelo administrador, ou envia convite por e-mail.
//   Se o e-mail já tem login mas ficou sem perfil (pessoa removida antes), o login é reaproveitado.
// Excluir (acao: "excluir"): apaga o login da pessoa; o perfil sai junto e o e-mail fica livre para novo cadastro.
// Editar (acao: "editar"): nome, e-mail, nova senha, papel, sistemas e acesso liberado/bloqueado.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const MODULOS = ["comercial", "quadros", "logistica", "compras", "financeiro", "helpdesk"];
const limite = (m: string) => /rate limit/i.test(m)
  ? "Limite de e-mails do Supabase atingido (cerca de 2 por hora). Use a opção de senha provisória ou tente mais tarde." : m;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  // Quem chama precisa ser administrador aprovado
  const usuario = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u } = await usuario.auth.getUser();
  if (!u?.user) return json({ erro: "Faça login novamente." }, 401);
  const { data: eu } = await usuario.from("perfis").select("papel,aprovado").eq("id", u.user.id).maybeSingle();
  if (!eu?.aprovado || eu.papel !== "admin") return json({ erro: "Apenas administradores podem gerenciar a equipe." }, 403);

  let b: { acao?: string; id?: string; nome?: string; email?: string; papel?: string; modo?: string; senha?: string; site?: string; modulos?: string[]; aprovado?: boolean };
  try { b = await req.json(); } catch { return json({ erro: "Requisição inválida" }, 400); }
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const site = typeof b.site === "string" && /^https:\/\//.test(b.site) ? b.site : undefined;

  if (b.acao === "excluir") {
    const id = String(b.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: "Pessoa inválida." }, 400);
    if (id === u.user.id) return json({ erro: "Você não pode remover o seu próprio acesso." }, 400);
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error && !/not found/i.test(error.message)) return json({ erro: error.message }, 400);
    await admin.from("perfis").delete().eq("id", id); // caso o login já não existisse
    return json({ ok: true });
  }

  if (b.acao === "editar") {
    const id = String(b.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: "Pessoa inválida." }, 400);
    const proprio = id === u.user.id;
    const nome = String(b.nome ?? "").trim();
    const email = String(b.email ?? "").trim().toLowerCase();
    const senha = String(b.senha ?? "");
    if (!nome) return json({ erro: "Informe o nome." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ erro: "E-mail inválido." }, 400);
    if (senha && senha.length < 8) return json({ erro: "A nova senha precisa ter pelo menos 8 caracteres." }, 400);
    const { data: atual, error: e0 } = await admin.auth.admin.getUserById(id);
    if (e0 || !atual?.user) return json({ erro: "Login da pessoa não encontrado." }, 404);
    const mudar: Record<string, unknown> = {};
    if (senha) mudar.password = senha;
    if (email !== (atual.user.email ?? "").toLowerCase()) { mudar.email = email; mudar.email_confirm = true; }
    if (Object.keys(mudar).length) {
      const { error } = await admin.auth.admin.updateUserById(id, mudar);
      if (error) return json({ erro: /already|registered|exists/i.test(error.message) ? "Este e-mail já é usado por outra pessoa." : error.message }, 400);
    }
    const perfil: Record<string, unknown> = { nome, email };
    if (!proprio) { // ninguém tira o próprio acesso de administrador
      perfil.papel = b.papel === "admin" ? "admin" : "vendedor";
      perfil.modulos = Array.isArray(b.modulos) ? [...new Set(b.modulos.filter((m) => MODULOS.includes(m)))] : [];
      perfil.aprovado = b.aprovado !== false;
    }
    const { error: e1 } = await admin.from("perfis").update(perfil).eq("id", id);
    if (e1) return json({ erro: e1.message }, 500);
    return json({ ok: true, senha: !!senha, email: !!mudar.email });
  }

  const nome = String(b.nome ?? "").trim();
  const email = String(b.email ?? "").trim().toLowerCase();
  const papel = b.papel === "admin" ? "admin" : "vendedor";
  const modulos = Array.isArray(b.modulos) ? [...new Set(b.modulos.filter((m) => MODULOS.includes(m)))] : [];
  const convite = b.modo === "convite";
  const senha = String(b.senha ?? "");
  if (!nome) return json({ erro: "Informe o nome." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ erro: "E-mail inválido." }, 400);
  if (!convite && senha.length < 8) return json({ erro: "A senha provisória precisa ter pelo menos 8 caracteres." }, 400);

  // Já existe login com este e-mail?
  let existente: { id: string } | undefined;
  for (let pagina = 1; pagina <= 20 && !existente; pagina++) {
    const { data, error } = await admin.auth.admin.listUsers({ page: pagina, perPage: 200 });
    if (error) return json({ erro: error.message }, 500);
    existente = data.users.find((x) => (x.email ?? "").toLowerCase() === email);
    if (data.users.length < 200) break;
  }

  let id: string | undefined;
  let reaproveitado = false;
  if (existente) {
    const { data: perfil } = await admin.from("perfis").select("id").eq("id", existente.id).maybeSingle();
    if (perfil) return json({ erro: "Este e-mail já tem cadastro. Ele aparece na lista de usuários." }, 400);
    id = existente.id; reaproveitado = true;
    if (convite) {
      // A pessoa já confirmou o e-mail antes: envia o link de criar senha
      const publico = createClient(url, anon, { auth: { persistSession: false } });
      const { error } = await publico.auth.resetPasswordForEmail(email, { redirectTo: site });
      if (error) return json({ erro: limite(error.message) }, 400);
    } else {
      const { error } = await admin.auth.admin.updateUserById(id, { password: senha, email_confirm: true, user_metadata: { nome } });
      if (error) return json({ erro: error.message }, 400);
    }
    const { error: e1 } = await admin.from("perfis").insert({ id, nome, email, papel, aprovado: true, modulos });
    if (e1) return json({ erro: "Não consegui recriar o perfil: " + e1.message }, 500);
    return json({ ok: true, id, modo: convite ? "convite" : "senha", reaproveitado });
  }

  if (convite) {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { nome }, redirectTo: site });
    if (error) return json({ erro: /already|registered|exists/i.test(error.message) ? "Este e-mail já tem cadastro." : limite(error.message) }, 400);
    id = data.user?.id;
  } else {
    const { data, error } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { nome } });
    if (error) return json({ erro: /already|registered|exists/i.test(error.message) ? "Este e-mail já tem cadastro." : error.message }, 400);
    id = data.user?.id;
  }
  if (!id) return json({ erro: "Não foi possível criar o acesso." }, 500);

  // O gatilho do banco cria o perfil; aqui ele já é liberado com o nome, o papel e os sistemas escolhidos
  const { error: e2 } = await admin.from("perfis").update({ nome, papel, aprovado: true, modulos }).eq("id", id);
  if (e2) return json({ erro: "Acesso criado, mas não consegui liberar o perfil: " + e2.message }, 500);
  return json({ ok: true, id, modo: convite ? "convite" : "senha", reaproveitado });
});
