// AssisPrint — cadastro de acessos
// Quem pode usar:
//   • equipe interna com a permissão "acessos.editar" (o Administrador sempre);
//   • gestor do cliente (perfil do tipo cliente com "portal.acessos"), só para a própria empresa.
// Regras contra escalada de privilégio:
//   • só o Administrador cria, edita ou remove administradores e dá o perfil Administrador;
//   • ninguém dá um perfil ou ajuste individual com permissão que ele mesmo não tem;
//   • o gestor do cliente só dá perfis do tipo cliente, sempre na empresa dele;
//   • perfil próprio de uma empresa só é dado a acessos dessa empresa.
// acao "criar":   { nome, email, papel, cliente_id?, permissoes?, modo: senha|convite, senha?, site? }
// acao "editar":  { user_id, nome, email, papel, cliente_id?, permissoes?, ativo, senha? }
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
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const jaExiste = (m: string) => /already|registered|exists/i.test(m);
type Perms = Record<string, boolean>;
type Perfil = { chave: string; nome: string; tipo: string; permissoes: Perms; cliente_id: number | null };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const usuario = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u } = await usuario.auth.getUser();
  if (!u?.user) return json({ erro: "Faça login novamente." }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  const { data: perfisLista } = await admin.from("perfis").select("chave, nome, tipo, permissoes, cliente_id");
  const perfis = new Map<string, Perfil>((perfisLista ?? []).map((p: Perfil) => [p.chave, p]));
  const { data: eu } = await admin.from("usuarios").select("papel, ativo, cliente_id, permissoes").eq("user_id", u.user.id).maybeSingle();
  const meuPerfil = eu ? perfis.get(eu.papel) : undefined;
  if (!eu?.ativo || !meuPerfil) return json({ erro: "Seu acesso está desativado." }, 403);
  const souAdmin = eu.papel === "admin";
  const pode = (k: string) => souAdmin || ((eu.permissoes as Perms | null)?.[k] ?? meuPerfil.permissoes?.[k] ?? false) === true;
  const gestorCliente = meuPerfil.tipo === "cliente" && pode("portal.acessos") && !!eu.cliente_id;
  const equipe = meuPerfil.tipo === "equipe" && pode("acessos.editar");
  if (!equipe && !gestorCliente) return json({ erro: "Você não tem permissão para gerenciar acessos." }, 403);

  let b: { acao?: string; user_id?: string; nome?: string; email?: string; papel?: string; cliente_id?: number; permissoes?: unknown; modo?: string; senha?: string; site?: string; ativo?: boolean };
  try { b = await req.json(); } catch { return json({ erro: "Requisição inválida" }, 400); }

  // Pode mexer neste acesso? (o alvo já existente)
  const alvoOk = async (id: string) => {
    const { data: alvo } = await admin.from("usuarios").select("papel, cliente_id, permissoes").eq("user_id", id).maybeSingle();
    if (!alvo) return { ok: true, alvo: null };
    if (alvo.papel === "admin" && !souAdmin) return { ok: false, msg: "Somente um Administrador altera outro Administrador." };
    if (gestorCliente && !equipe) {
      const t = perfis.get(alvo.papel)?.tipo;
      if (t !== "cliente" || alvo.cliente_id !== eu.cliente_id) return { ok: false, msg: "Você só gerencia os acessos da sua empresa." };
    }
    return { ok: true, alvo };
  };

  if (b.acao === "excluir") {
    const id = String(b.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: "Usuário inválido." }, 400);
    if (id === u.user.id) return json({ erro: "Você não pode remover o seu próprio acesso." }, 400);
    const chk = await alvoOk(id);
    if (!chk.ok) return json({ erro: chk.msg }, 403);
    if (!chk.alvo && !souAdmin) return json({ erro: "Acesso não encontrado." }, 404);
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error && !/not found/i.test(error.message)) return json({ erro: error.message }, 400);
    await admin.from("usuarios").delete().eq("user_id", id);
    return json({ ok: true });
  }

  const nome = String(b.nome ?? "").trim();
  const email = String(b.email ?? "").trim().toLowerCase();
  const senha = String(b.senha ?? "");
  const papel = String(b.papel ?? "");
  const perfil = perfis.get(papel);
  if (!perfil) return json({ erro: "Escolha um perfil de acesso válido." }, 400);
  if (papel === "admin" && !souAdmin) return json({ erro: "Somente um Administrador dá o perfil Administrador." }, 403);
  if (gestorCliente && !equipe && perfil.tipo !== "cliente") return json({ erro: "Você só pode dar perfis de acesso do cliente." }, 403);

  // Empresa: o gestor do cliente sempre cria na própria empresa
  let cliente_id: number | null = perfil.tipo === "cliente" ? Number(b.cliente_id) || null : null;
  if (gestorCliente && !equipe) cliente_id = eu.cliente_id;
  // Perfil criado só para uma empresa vale só nela
  if (perfil.cliente_id && perfil.cliente_id !== cliente_id) return json({ erro: "Este perfil é de outra empresa." }, 400);

  // Ajustes individuais: { chave: true|false }, só chaves válidas
  let permissoes: Perms | null = null;
  if (b.permissoes && typeof b.permissoes === "object" && !Array.isArray(b.permissoes)) {
    permissoes = {};
    for (const [k, v] of Object.entries(b.permissoes as Record<string, unknown>)) {
      if (/^[a-z_]+\.[a-z_]+$/.test(k) && typeof v === "boolean") permissoes[k] = v;
    }
    if (!Object.keys(permissoes).length) permissoes = null;
  }
  if (papel === "admin") permissoes = null;
  // Ninguém concede o que não tem (perfil escolhido + ajustes)
  const semPermissao = () => {
    if (souAdmin) return null;
    const efetivas: Perms = { ...(perfil.permissoes ?? {}), ...(permissoes ?? {}) };
    const sem = Object.entries(efetivas).filter(([k, v]) => v === true && !pode(k)).map(([k]) => k);
    return sem.length ? json({ erro: "Você não pode conceder permissões que não tem: " + sem.join(", ") + "." }, 403) : null;
  };

  if (!nome) return json({ erro: "Informe o nome." }, 400);
  if (!emailOk(email)) return json({ erro: "E-mail inválido." }, 400);
  if (perfil.tipo === "cliente" && !cliente_id) return json({ erro: "Escolha o cliente deste acesso." }, 400);
  if (senha && senha.length < 8) return json({ erro: "A senha precisa ter pelo menos 8 caracteres." }, 400);

  if (b.acao === "editar") {
    const id = String(b.user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ erro: "Usuário inválido." }, 400);
    const proprio = id === u.user.id;
    const chk = await alvoOk(id);
    if (!chk.ok) return json({ erro: chk.msg }, 403);
    if (!chk.alvo && !souAdmin) return json({ erro: "Acesso não encontrado." }, 404);
    if (!proprio && (!chk.alvo || chk.alvo.papel !== papel || JSON.stringify(chk.alvo.permissoes ?? null) !== JSON.stringify(permissoes))) {
      const r = semPermissao(); if (r) return r;
    }
    const { data: atual } = await admin.auth.admin.getUserById(id);
    if (!atual?.user) return json({ erro: "Login não encontrado." }, 404);
    // Trocar a senha ou o e-mail de outra pessoa permite entrar como ela: só quem tem todas as permissões dela
    const trocaLogin = !!senha || email !== (atual.user.email ?? "").toLowerCase();
    if (trocaLogin && !proprio && !souAdmin && chk.alvo) {
      const dela: Perms = { ...(perfis.get(chk.alvo.papel)?.permissoes ?? {}), ...((chk.alvo.permissoes as Perms | null) ?? {}) };
      const falta = Object.entries(dela).filter(([k, v]) => v === true && !pode(k)).map(([k]) => k);
      if (falta.length) return json({ erro: "Você não pode trocar a senha ou o e-mail de quem tem permissões que você não tem (" + falta.join(", ") + "). Peça a um Administrador." }, 403);
    }
    const mudar: Record<string, unknown> = {};
    if (senha) mudar.password = senha;
    if (email !== (atual.user.email ?? "").toLowerCase()) { mudar.email = email; mudar.email_confirm = true; }
    if (Object.keys(mudar).length) {
      const { error } = await admin.auth.admin.updateUserById(id, mudar);
      if (error) return json({ erro: jaExiste(error.message) ? "Este e-mail já é usado por outro acesso." : error.message }, 400);
    }
    const campos: Record<string, unknown> = { nome, email };
    if (!proprio) { campos.papel = papel; campos.cliente_id = cliente_id; campos.permissoes = permissoes; campos.ativo = b.ativo !== false; }
    const { error } = await admin.from("usuarios").update(campos).eq("user_id", id);
    if (error) return json({ erro: error.message }, 500);
    return json({ ok: true, senha: !!senha, email: !!mudar.email });
  }

  // criar
  { const r = semPermissao(); if (r) return r; }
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
  const { error } = await admin.from("usuarios").upsert({ user_id: id, nome, email, papel, cliente_id, permissoes, ativo: true });
  if (error) return json({ erro: "Login criado, mas não consegui liberar o acesso: " + error.message }, 500);
  return json({ ok: true, id, modo: convite ? "convite" : "senha" });
});
