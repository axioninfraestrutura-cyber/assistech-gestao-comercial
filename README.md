# Assistech • Gestão Comercial

Sistema web de gestão comercial da **Assistech Outsourcing de TI**: leads, funil de vendas, agenda de atividades, histórico de contatos, portais de fornecedor e plataformas de compras. Os dados ficam no **Supabase** e o acesso exige login.

## Funcionalidades

- **Dashboard**: total da base, leads em andamento, reuniões e propostas, fechamentos, taxa de conversão, follow-ups vencidos, leads sem próxima ação, agenda dos próximos 7 dias, carteira por responsável e últimas interações.
- **Funil de vendas (Kanban)**: colunas por etapa (Prospecção → Novo Lead → Contato → Qualificado → Reunião → Proposta → Negociação → Fechado/Perdido). Os cards podem ser arrastados entre as colunas e filtrados por base, responsável e nome.
- **Leads**: busca por empresa, CNPJ, contato, e-mail ou telefone, com filtros por etapa, base, prioridade, responsável, situação, segmento e prazo. Também tem ordenação, ações em lote (mudar etapa, atribuir responsável) e exportação para CSV (abre no Excel).
- **Ficha do lead**:
  - etapa do funil clicável (o "passo" de cada lead)
  - próximo passo: situação, responsável, próxima ação com data, prioridade e valor estimado
  - botões de ligar, WhatsApp e e-mail
  - *Registrar contato*, que grava a observação, atualiza a situação e a etapa e agenda o follow-up
  - histórico automático de mudanças de etapa, situação e responsável
  - observações e vários contatos por empresa
- **Agenda**: calendário mensal com ligações, WhatsApp, e-mails, reuniões, visitas, propostas, follow-ups e tarefas. Mostra as atividades atrasadas, e ao concluir uma atividade você registra o resultado e já define a próxima ação.
- **Portais de fornecedor** e **Plataformas de compras**: controle dos cadastros em grandes compradores (Petrobras, Eneva, Cotanex, SAP Ariba, Bionexo…).
- **Equipe**: o primeiro usuário cadastrado vira administrador. Os demais se cadastram e aguardam aprovação.

## Bases importadas

As planilhas da pasta `SETOR COMERCIAL/LEADS` foram lidas a partir de **cópias** (os originais não foram alterados). Os nomes repetidos foram unificados.

| Base | Origem |
|---|---|
| CRM | `CRM_Leads_Assistech_Funil.xlsx` (abas *CRM Leads* e *FELIPE*) |
| Saúde | `base_leads_saude_manaus_assistech.xlsx` |
| Indústria (PIM) | `leads_industrias_polo_industrial_manaus_ampliada.xlsx` |
| Empresas Ativas (Varejo) | `Empresas_Ativas_Manaus_Segmento_2026-09-16 - venda varejo.xlsx` |
| Portais / Plataformas | abas *Planilha1* e *Planilha2* do CRM |

Os leads que já estavam no CRM entram como **Novo Lead** ou **Contato**, conforme as anotações. As empresas das outras bases entram em **Prospecção**.

## Como usar

**Online:** https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/ (GitHub Pages)

**No computador:** rode o servidor local e abra http://localhost:8080:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\servidor.ps1
```

## Estrutura

```
index.html            página única do sistema
css/style.css         identidade visual Assistech
js/config.js          URL e chave pública do Supabase
js/util.js            constantes (etapas, situações…) e utilidades
js/dados.js           acesso ao Supabase
js/views.js           dashboard, funil, leads, agenda, portais, equipe
js/lead.js            ficha do lead, agenda e cadastros
supabase/001_schema.sql  tabelas, gatilhos e regras de segurança (RLS)
assets/               logo e ícones
```

## Segurança

- A chave em `js/config.js` é a chave **publicável** do Supabase, que é pública por natureza.
- Todas as tabelas usam *Row Level Security*: só usuários logados **e aprovados** leem ou alteram dados.
- Nenhum dado de lead fica neste repositório.

## Supabase

Projeto: `assistech-gestao-comercial` (região São Paulo, `sa-east-1`).

Para os links de confirmação de e-mail e de troca de senha abrirem o sistema, configure em *Authentication → URL Configuration*:

- **Site URL**: o endereço do GitHub Pages
- **Redirect URLs**: o endereço do GitHub Pages e `http://localhost:8080`
