// Assistente comercial Assistech — Supabase Edge Function
// Recebe a conversa do chat, consulta o CRM com as permissões do próprio usuário (RLS)
// e responde usando o Claude. A chave ANTHROPIC_API_KEY fica nos Secrets do Supabase.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MODEL = "claude-opus-5-5";
const ETAPAS = ["Prospecção", "Novo Lead", "Contato", "Qualificado", "Reunião", "Proposta", "Negociação", "Fechado", "Perdido"];
const COLS = "id,empresa,nome_fantasia,cnpj,segmento,categoria,etapa,situacao,prioridade,score,qualificacao,score_motivos,contato_nome,contato_cargo,telefone,email,bairro,cidade,proxima_acao,data_proxima_acao,data_ultimo_contato,valor_estimado,responsavel_nome,rf_porte,rf_capital_social,rf_data_abertura,rf_natureza_juridica,rf_cnae_principal,rf_situacao,rf_mei";

const SYSTEM = `Você é o assistente comercial da Assistech Outsourcing de TI (Manaus/AM), dentro do sistema de gestão comercial da empresa.
A Assistech vende: outsourcing de impressão, locação de notebooks e desktops, suprimentos (toner, papel, cartuchos, cilindros), peças para impressoras (fusores, unidades de imagem, reveladores, roletes), scanners, etiquetas e coletores, gestão de ativos de TI e suporte técnico. Marcas: HP, Kyocera, Brother, Canon, Samsung.
Funil de vendas: ${ETAPAS.join(" → ")}.
Cada lead tem uma pontuação de qualificação (score 0–100, faixas A ≥70, B ≥55, C ≥40, D <40) calculada com dados públicos do CNPJ (porte, capital social, tempo de mercado, natureza jurídica, CNAE), aderência do segmento e dados de contato.

Como trabalhar:
- Responda sempre em português do Brasil, de forma direta e prática, pensando no vendedor que vai ligar para o cliente.
- Use as ferramentas para consultar dados reais antes de afirmar números ou fatos sobre leads. Nunca invente leads, contatos ou valores.
- Ao listar leads, mostre empresa, etapa, score/faixa e a próxima ação; cite o ID para o usuário abrir a ficha.
- Ao sugerir abordagem, conecte o segmento do cliente às ofertas da Assistech e sugira um roteiro curto de ligação ou mensagem.
- Só altere dados (etapa, próxima ação, observações, agenda) quando o usuário pedir claramente; depois confirme o que foi alterado.
- Use listas curtas e markdown simples. Seja conciso.`;

const tools: Anthropic.Beta.BetaTool[] = [
  {
    name: "buscar_leads",
    description: "Busca leads no CRM com filtros. Use para listar, encontrar empresas ou montar listas de prioridade. Retorna até 'limite' leads.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Parte do nome da empresa, CNPJ, contato ou segmento." },
        etapa: { type: "string", enum: ETAPAS },
        categoria: { type: "string", enum: ["Saúde", "Indústria (PIM)", "Empresas Ativas (Varejo)", "CRM"] },
        qualificacao: { type: "string", enum: ["A", "B", "C", "D"] },
        prioridade: { type: "string", enum: ["A", "B", "C"] },
        follow_up_vencido: { type: "boolean", description: "Somente leads com próxima ação atrasada." },
        ordenar_por: { type: "string", enum: ["score", "data_proxima_acao", "updated_at", "empresa"], description: "Padrão: score (maior primeiro)." },
        limite: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "resumo_crm",
    description: "Números gerais do CRM: quantidade por etapa, por faixa de qualificação, por base, follow-ups vencidos e atividades da semana.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "detalhe_lead",
    description: "Ficha completa de um lead: dados, dados da Receita, contatos, últimas observações e atividades.",
    input_schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"], additionalProperties: false },
  },
  {
    name: "agenda",
    description: "Lista atividades agendadas (ligações, reuniões, visitas…) num período a partir de hoje, incluindo as atrasadas.",
    input_schema: { type: "object", properties: { dias: { type: "integer", minimum: 1, maximum: 60, description: "Quantos dias à frente. Padrão 7." } }, additionalProperties: false },
  },
  {
    name: "atualizar_lead",
    description: "Altera etapa, situação, prioridade ou próxima ação de um lead. Use apenas quando o usuário pedir.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "integer" },
        etapa: { type: "string", enum: ETAPAS },
        situacao: { type: "string", enum: ["Pendente", "Não atendeu", "Aguardando retorno", "Em andamento", "Concluído", "Sem interesse", "Sem contato válido"] },
        prioridade: { type: "string", enum: ["A", "B", "C"] },
        proxima_acao: { type: "string" },
        data_proxima_acao: { type: "string", description: "Data e hora ISO 8601 com fuso de Manaus (-04:00)." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "registrar_observacao",
    description: "Registra uma observação no histórico do lead. Use apenas quando o usuário pedir.",
    input_schema: { type: "object", properties: { id: { type: "integer" }, texto: { type: "string" } }, required: ["id", "texto"], additionalProperties: false },
  },
  {
    name: "agendar_atividade",
    description: "Agenda uma atividade para um lead. Use apenas quando o usuário pedir.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "integer", description: "ID do lead" },
        tipo: { type: "string", enum: ["Ligação", "WhatsApp", "E-mail", "Reunião", "Visita", "Proposta", "Follow-up", "Tarefa"] },
        titulo: { type: "string" },
        data_hora: { type: "string", description: "ISO 8601 com fuso -04:00" },
      },
      required: ["id", "tipo", "titulo", "data_hora"],
      additionalProperties: false,
    },
  },
];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ erro: "O assistente ainda não foi configurado: falta a chave ANTHROPIC_API_KEY nos Secrets do Supabase." }, 503);

  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return json({ erro: "Faça login novamente." }, 401);
  const { data: perfil } = await sb.from("perfis").select("id,nome,aprovado").eq("id", u.user.id).maybeSingle();
  if (!perfil?.aprovado) return json({ erro: "Acesso não aprovado." }, 403);

  let corpo: { mensagens?: { role: string; content: string }[]; contexto?: string };
  try { corpo = await req.json(); } catch { return json({ erro: "Requisição inválida" }, 400); }
  const historico = (corpo.mensagens ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, 8000) }));
  if (!historico.length || historico[historico.length - 1].role !== "user") return json({ erro: "Envie uma mensagem." }, 400);

  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Manaus" });
  const system = SYSTEM + `\n\nUsuário: ${perfil.nome}. Agora em Manaus: ${agora}.` + (corpo.contexto ? `\nTela aberta: ${String(corpo.contexto).slice(0, 300)}` : "");

  // ---------- execução das ferramentas (sempre com o login do usuário, respeitando o RLS) ----------
  async function executar(nome: string, e: Record<string, unknown>): Promise<unknown> {
    switch (nome) {
      case "buscar_leads": {
        let q = sb.from("leads").select(COLS);
        const t = String(e.texto ?? "").replace(/[,()*%\\"]/g, " ").trim();
        if (t) q = q.or(["empresa", "nome_fantasia", "cnpj", "contato_nome", "segmento"].map((c) => `${c}.ilike."*${t}*"`).join(","));
        if (e.etapa) q = q.eq("etapa", e.etapa as string);
        if (e.categoria) q = q.eq("categoria", e.categoria as string);
        if (e.qualificacao) q = q.eq("qualificacao", e.qualificacao as string);
        if (e.prioridade) q = q.eq("prioridade", e.prioridade as string);
        if (e.follow_up_vencido) q = q.lt("data_proxima_acao", new Date().toISOString()).not("etapa", "in", '("Fechado","Perdido")');
        const ord = (e.ordenar_por as string) || "score";
        q = q.order(ord, { ascending: ord === "empresa" || ord === "data_proxima_acao", nullsFirst: false }).limit(Math.min(Number(e.limite) || 15, 50));
        const { data, error } = await q;
        if (error) throw error;
        return data;
      }
      case "resumo_crm": {
        const [funil, cats, venc, ativ, faixas] = await Promise.all([
          sb.from("v_funil").select("*"),
          sb.from("v_categorias").select("*"),
          sb.from("leads").select("id", { count: "exact", head: true }).lt("data_proxima_acao", new Date().toISOString()).not("etapa", "in", '("Fechado","Perdido")'),
          sb.from("atividades").select("id", { count: "exact", head: true }).eq("status", "Agendada").lte("data_hora", new Date(Date.now() + 7 * 864e5).toISOString()),
          Promise.all(["A", "B", "C", "D"].map(async (f) => [f, (await sb.from("leads").select("id", { count: "exact", head: true }).eq("qualificacao", f)).count])),
        ]);
        return { por_etapa: funil.data, por_base_e_etapa: cats.data, follow_ups_vencidos: venc.count, atividades_ate_7_dias: ativ.count, por_faixa_qualificacao: Object.fromEntries(faixas) };
      }
      case "detalhe_lead": {
        const id = Number(e.id);
        const [l, c, h, a] = await Promise.all([
          sb.from("leads").select("*").eq("id", id).maybeSingle(),
          sb.from("contatos").select("nome,cargo,telefone,email").eq("lead_id", id),
          sb.from("historico").select("tipo,descricao,created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(10),
          sb.from("atividades").select("tipo,titulo,data_hora,status,resultado").eq("lead_id", id).order("data_hora", { ascending: false }).limit(10),
        ]);
        if (!l.data) return { erro: "Lead não encontrado" };
        return { lead: l.data, contatos: c.data, historico: h.data, atividades: a.data };
      }
      case "agenda": {
        const fim = new Date(Date.now() + (Number(e.dias) || 7) * 864e5).toISOString();
        const { data, error } = await sb.from("atividades").select("id,tipo,titulo,data_hora,status,lead_id,leads(empresa,telefone)")
          .eq("status", "Agendada").lte("data_hora", fim).order("data_hora").limit(60);
        if (error) throw error;
        return data;
      }
      case "atualizar_lead": {
        const campos: Record<string, unknown> = {};
        for (const k of ["etapa", "situacao", "prioridade", "proxima_acao", "data_proxima_acao"]) if (e[k] !== undefined) campos[k] = e[k];
        if (!Object.keys(campos).length) return { erro: "Nada para alterar" };
        const { data, error } = await sb.from("leads").update(campos).eq("id", Number(e.id)).select("id,empresa,etapa,situacao,prioridade,proxima_acao,data_proxima_acao").single();
        if (error) throw error;
        await sb.from("historico").insert({ lead_id: Number(e.id), tipo: "Nota", descricao: "Alterado pelo assistente a pedido de " + perfil.nome + ": " + JSON.stringify(campos) });
        return { ok: true, lead: data };
      }
      case "registrar_observacao": {
        const { error } = await sb.from("historico").insert({ lead_id: Number(e.id), tipo: "Nota", descricao: String(e.texto) });
        if (error) throw error;
        return { ok: true };
      }
      case "agendar_atividade": {
        const { data, error } = await sb.from("atividades").insert({ lead_id: Number(e.id), tipo: e.tipo, titulo: e.titulo, data_hora: e.data_hora, responsavel_id: perfil.id }).select("id,tipo,titulo,data_hora").single();
        if (error) throw error;
        await sb.from("historico").insert({ lead_id: Number(e.id), tipo: "Atividade", descricao: `${e.tipo} agendado(a) pelo assistente: ${e.titulo}` });
        return { ok: true, atividade: data };
      }
    }
    return { erro: "Ferramenta desconhecida" };
  }

  // ---------- laço de ferramentas ----------
  const client = new Anthropic({ apiKey });
  const messages: Anthropic.Beta.BetaMessageParam[] = historico;
  let alterou = false;
  try {
    for (let volta = 0; volta < 8; volta++) {
      const resp = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system,
        tools,
        messages,
        output_config: { effort: "low" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      } as Anthropic.Beta.MessageCreateParamsNonStreaming);

      if (resp.stop_reason === "refusal") return json({ resposta: "Não posso ajudar com esse pedido.", alterou });
      if (resp.stop_reason !== "tool_use") {
        const texto = resp.content.filter((b) => b.type === "text").map((b) => (b as Anthropic.Beta.BetaTextBlock).text).join("\n").trim();
        return json({ resposta: texto || "(sem resposta)", alterou });
      }
      messages.push({ role: "assistant", content: resp.content as Anthropic.Beta.BetaContentBlockParam[] });
      const resultados: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const b of resp.content) {
        if (b.type !== "tool_use") continue;
        try {
          const r = await executar(b.name, (b.input ?? {}) as Record<string, unknown>);
          if (["atualizar_lead", "registrar_observacao", "agendar_atividade"].includes(b.name)) alterou = true;
          resultados.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(r).slice(0, 60000) });
        } catch (err) {
          resultados.push({ type: "tool_result", tool_use_id: b.id, content: "Erro: " + ((err as Error).message ?? String(err)), is_error: true });
        }
      }
      messages.push({ role: "user", content: resultados });
    }
    return json({ resposta: "A consulta ficou longa demais. Tente uma pergunta mais específica.", alterou });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return json({ erro: "Chave da Anthropic inválida. Confira o Secret ANTHROPIC_API_KEY." }, 502);
    if (err instanceof Anthropic.RateLimitError) return json({ erro: "Muitas perguntas seguidas. Aguarde alguns segundos." }, 429);
    if (err instanceof Anthropic.APIError) return json({ erro: "Erro no Claude: " + err.message }, 502);
    return json({ erro: "Erro: " + ((err as Error).message ?? String(err)) }, 500);
  }
});
