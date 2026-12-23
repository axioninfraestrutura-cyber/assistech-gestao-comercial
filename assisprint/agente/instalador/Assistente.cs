// Telas do instalador (assistente "Avançar > Avançar > Instalar"), no visual da Assistech.
// Instalar:    Boas-vindas > Termo de uso e privacidade > Chave > Opções > Instalação > Concluído
// Desinstalar: Chave > Remoção > Concluído
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class Assistente : Form
{
    static readonly Color Roxo = Color.FromArgb(0x4A, 0x1F, 0xE0), RoxoClaro = Color.FromArgb(0xF3, 0xF0, 0xFF),
        Titulo = Color.FromArgb(0x1C, 0x16, 0x45), Cinza = Color.FromArgb(0x66, 0x62, 0x7D), Borda = Color.FromArgb(0xE2, 0xDE, 0xEE),
        Verde = Color.FromArgb(0x11, 0x84, 0x48), Vermelho = Color.FromArgb(0xC2, 0x26, 0x26), Amarelo = Color.FromArgb(0x9A, 0x5B, 0x00);
    const string FONTE = "Segoe UI";
    const int W = 560, H = 460, M = 40, LARG = W - 2 * M;   // área de conteúdo e margens

    public int Codigo = 1;
    readonly bool remover; readonly string faixas, impressorasArg, computadorArg;
    readonly string[] passos; readonly List<Panel> paginas = new List<Panel>();
    int atual; bool ocupado, terminou;
    Panel lateral, conteudo, rodape; Button btVoltar, btAvancar, btCancelar;
    Image logo;

    // estado
    Dictionary<string, object> resp; string chaveOk; int tentativas;
    bool instaladoAntes; string clienteAntes;

    // páginas e controles
    Panel pgBoas, pgTermo, pgChave, pgOpcoes, pgProgresso, pgFim;
    CheckBox ckLi, ckAut, ckMostrar, ckImpressoras, ckComputador, ckAuditech;
    CheckBox ckArea, ckBandeja, ckAbrir; bool opcoesAplicadas;
    TextBox txChave, txLog; Label lbChaveSt, lbCliente, lbOutro, lbEtapa, lbFimTit, lbFimTxt; LinkLabel lkLog;
    RichTextBox rtTermo; ProgressBar barra; int fimTipo;   // 1 ok, 2 aviso, 3 erro

    public Assistente(bool remover, string chave, string faixas, string impressoras, string computador)
    {
        this.remover = remover; this.faixas = faixas; this.impressorasArg = impressoras; this.computadorArg = computador;
        passos = remover ? new[] { "Chave de instalação", "Remoção", "Concluído" }
                         : new[] { "Boas-vindas", "Termo de uso", "Chave de instalação", "Opções", "Instalação", "Concluído" };
        instaladoAntes = Instalador.Instalado(); clienteAntes = Instalador.ClienteInstalado();

        SuspendLayout();
        AutoScaleDimensions = new SizeF(96f, 96f); AutoScaleMode = AutoScaleMode.Dpi;
        Font = new Font(FONTE, 9.75f);
        Text = remover ? "Desinstalar AssisPrint Agente" : "Instalar AssisPrint Agente";
        FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(240 + W, H + 64); BackColor = Color.White;
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        try
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("icone.png"))
            { var ms = new MemoryStream(); s.CopyTo(ms); logo = Image.FromStream(ms); }
        }
        catch { }

        lateral = new Panel { Bounds = new Rectangle(0, 0, 240, H + 64) };
        lateral.Paint += PintarLateral;
        typeof(Panel).GetProperty("DoubleBuffered", BindingFlags.Instance | BindingFlags.NonPublic).SetValue(lateral, true, null);
        conteudo = new Panel { Bounds = new Rectangle(240, 0, W, H), BackColor = Color.White };
        rodape = new Panel { Bounds = new Rectangle(240, H, W, 64), BackColor = Color.FromArgb(0xFA, 0xF9, 0xFD) };
        rodape.Paint += delegate(object o, PaintEventArgs e) { using (var p = new Pen(Borda)) e.Graphics.DrawLine(p, 0, 0, rodape.Width, 0); };
        btCancelar = Botao("Cancelar", W - M - 104, false); btCancelar.Click += delegate { Close(); };
        btAvancar = Botao("Avançar", W - M - 104 - 12 - 120, true); btAvancar.Width = 120; btAvancar.Click += delegate { Avancar(); };
        btVoltar = Botao("Voltar", W - M - 104 - 12 - 120 - 8 - 104, false); btVoltar.Click += delegate { if (!ocupado && atual > 0) Ir(atual - 1); };
        Controls.Add(conteudo); Controls.Add(rodape); Controls.Add(lateral);
        AcceptButton = btAvancar;

        if (remover) { MontarRemoverChave(chave); MontarProgresso("Removendo o agente", "Aguarde alguns segundos."); MontarFim(); }
        else { MontarBoas(); MontarTermo(); MontarChave(chave); MontarOpcoes(); MontarProgresso("Instalando", "Aguarde. A primeira leitura leva cerca de 1 minuto."); MontarFim(); }
        ResumeLayout(false);
        Ir(0);
    }

    // ------------------------------------------------------------------ montagem das páginas
    Panel Pagina(string titulo, string sub)
    {
        var p = new Panel { Bounds = new Rectangle(0, 0, W, H), BackColor = Color.White, Visible = false };
        Rotulo(p, titulo, M, 34, LARG, 36, 16f, FontStyle.Bold, Titulo);
        if (sub != null) Rotulo(p, sub, M, 72, LARG, 42, 10f, FontStyle.Regular, Cinza);
        conteudo.Controls.Add(p); paginas.Add(p);
        return p;
    }
    static Label Rotulo(Control pai, string t, int x, int y, int w, int h, float tam, FontStyle st, Color cor)
    {
        var l = new Label { Text = t, Bounds = new Rectangle(x, y, w, h), Font = new Font(FONTE, tam, st), ForeColor = cor, BackColor = Color.Transparent, UseMnemonic = false };
        pai.Controls.Add(l); return l;
    }
    Button Botao(string t, int x, bool principal)
    {
        var b = new Button { Text = t, Bounds = new Rectangle(x, 14, 104, 36), FlatStyle = FlatStyle.Flat, Font = new Font(FONTE, 10f, principal ? FontStyle.Bold : FontStyle.Regular), Cursor = Cursors.Hand, UseVisualStyleBackColor = false };
        b.FlatAppearance.BorderColor = principal ? Roxo : Color.FromArgb(0xCF, 0xCA, 0xE0);
        b.BackColor = principal ? Roxo : Color.White; b.ForeColor = principal ? Color.White : Titulo;
        b.EnabledChanged += delegate { if (principal) { b.BackColor = b.Enabled ? Roxo : Color.FromArgb(0xB9, 0xAE, 0xF2); b.FlatAppearance.BorderColor = b.BackColor; } };
        rodape.Controls.Add(b); return b;
    }
    // caixa de destaque (fundo lilás) com texto
    static Panel Caixa(Control pai, int x, int y, int w, int h, Color fundo, Color barraCor)
    {
        var c = new Panel { Bounds = new Rectangle(x, y, w, h), BackColor = fundo };
        c.Paint += delegate(object o, PaintEventArgs e) { using (var b = new SolidBrush(barraCor)) e.Graphics.FillRectangle(b, 0, 0, 4, c.Height); };
        pai.Controls.Add(c); return c;
    }

    void MontarBoas()
    {
        pgBoas = Pagina("Bem-vindo ao AssisPrint Agente", "Este assistente vai instalar o agente de inventário da Assistech neste computador.");
        Rotulo(pgBoas, "O que o agente faz", M, 128, LARG, 22, 10.5f, FontStyle.Bold, Titulo);
        Rotulo(pgBoas,
            "•  Envia ao AssisPrint o inventário deste computador e dos monitores ligados nele.\n" +
            "•  Mostra se o equipamento está ligado e em uso, para agilizar o suporte técnico.\n" +
            "•  Pode também encontrar as impressoras da rede (contadores e níveis de toner).\n" +
            "•  Você escolhe o que coletar: este computador, as impressoras ou os dois.\n" +
            "•  Roda em segundo plano, sem janelas, a cada 15 minutos.",
            M, 154, LARG, 106, 10f, FontStyle.Regular, Titulo);
        var c = Caixa(pgBoas, M, 262, LARG, 74, RoxoClaro, Roxo);
        Rotulo(c, "Você vai precisar da chave de instalação da empresa (formato AP-XXXX-XXXX-XXXX), fornecida pela Assistech. Na próxima tela você lê e aceita o termo de uso e privacidade.",
            16, 10, LARG - 28, 56, 9.75f, FontStyle.Regular, Titulo);
        if (instaladoAntes)
        {
            var a = Caixa(pgBoas, M, 348, LARG, 50, Color.FromArgb(0xFF, 0xF7, 0xE6), Color.FromArgb(0xE0, 0x9A, 0x1A));
            Rotulo(a, "O agente já está instalado aqui" + (clienteAntes != null ? " (" + clienteAntes + ")" : "") + ". Continuar atualiza para a versão " + Instalador.VERSAO + " e mantém a configuração.",
                16, 8, LARG - 28, 38, 9.5f, FontStyle.Regular, Titulo);
        }
        Rotulo(pgBoas, "Computador: " + Environment.MachineName, M, H - 34, LARG, 20, 9f, FontStyle.Regular, Cinza);
    }

    void MontarTermo()
    {
        pgTermo = Pagina("Termo de uso e privacidade", "Leia com atenção. Para continuar, marque as duas confirmações no final.");
        var moldura = new Panel { Bounds = new Rectangle(M, 112, LARG, 222), BackColor = Borda, Padding = new Padding(1) };
        rtTermo = new RichTextBox { Dock = DockStyle.Fill, ReadOnly = true, BorderStyle = BorderStyle.None, BackColor = Color.White, ScrollBars = RichTextBoxScrollBars.Vertical, DetectUrls = false, TabStop = true };
        var interno = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Padding = new Padding(12, 10, 4, 10) };
        interno.Controls.Add(rtTermo); moldura.Controls.Add(interno); pgTermo.Controls.Add(moldura);
        var fT = new Font(FONTE, 10f, FontStyle.Bold); var fN = new Font(FONTE, 9.5f);
        rtTermo.SelectionFont = new Font(FONTE, 11f, FontStyle.Bold); rtTermo.SelectionColor = Titulo;
        rtTermo.AppendText("AssisPrint Agente - Termo de uso e privacidade (LGPD)\n");
        rtTermo.SelectionFont = new Font(FONTE, 8.5f); rtTermo.SelectionColor = Cinza; rtTermo.AppendText("Versão " + Termo.VERSAO + "\n\n");
        foreach (string[] s in Termo.Secoes)
        {
            if (s[0].Length > 0) { rtTermo.SelectionFont = fT; rtTermo.SelectionColor = Titulo; rtTermo.AppendText(s[0] + "\n"); }
            rtTermo.SelectionFont = fN; rtTermo.SelectionColor = Color.FromArgb(0x33, 0x30, 0x48); rtTermo.AppendText(s[1] + "\n\n");
        }
        rtTermo.SelectionStart = 0; rtTermo.ScrollToCaret();

        var salvar = new LinkLabel { Text = "Salvar uma cópia do termo", Bounds = new Rectangle(M, 338, 220, 20), LinkColor = Roxo, ActiveLinkColor = Roxo, Font = new Font(FONTE, 9f) };
        salvar.LinkClicked += delegate { SalvarTermo(); };
        pgTermo.Controls.Add(salvar);
        ckLi = new CheckBox { Text = "Li e aceito o termo de uso e privacidade.", Bounds = new Rectangle(M, 362, LARG, 26), Font = new Font(FONTE, 9.75f, FontStyle.Bold), ForeColor = Titulo };
        ckAut = new CheckBox { Text = "Declaro que estou autorizado pela empresa a instalar o agente neste computador e que os usuários dele foram informados do monitoramento.", Bounds = new Rectangle(M, 390, LARG, 44), Font = new Font(FONTE, 9.5f), ForeColor = Titulo, CheckAlign = ContentAlignment.TopLeft, TextAlign = ContentAlignment.TopLeft };
        ckLi.CheckedChanged += delegate { Botoes(); }; ckAut.CheckedChanged += delegate { Botoes(); };
        pgTermo.Controls.Add(ckLi); pgTermo.Controls.Add(ckAut);
    }

    void CampoChave(Panel p, int y, string chave)
    {
        Rotulo(p, "Chave de instalação", M, y, LARG, 22, 10f, FontStyle.Bold, Titulo);
        txChave = new TextBox { Bounds = new Rectangle(M, y + 26, 300, 34), Font = new Font("Consolas", 15f), CharacterCasing = CharacterCasing.Upper, MaxLength = 24, UseSystemPasswordChar = true, Text = chave ?? "" };
        txChave.TextChanged += delegate { lbChaveSt.Text = ""; Botoes(); };
        p.Controls.Add(txChave);
        ckMostrar = new CheckBox { Text = "Mostrar", Bounds = new Rectangle(M + 312, y + 31, 100, 24), ForeColor = Cinza };
        ckMostrar.CheckedChanged += delegate { txChave.UseSystemPasswordChar = !ckMostrar.Checked; };
        p.Controls.Add(ckMostrar);
        Rotulo(p, "Formato AP-XXXX-XXXX-XXXX (pode digitar sem os traços). O administrador encontra a chave no AssisPrint, em Clientes > (empresa) > Agente coletor.",
            M, y + 70, LARG, 40, 9f, FontStyle.Regular, Cinza);
        lbChaveSt = Rotulo(p, "", M, y + 116, LARG, 46, 9.75f, FontStyle.Bold, Cinza);
    }

    void MontarChave(string chave)
    {
        pgChave = Pagina("Chave de instalação", "Digite a chave da empresa. Ela é a mesma para todos os computadores da empresa.");
        CampoChave(pgChave, 128, chave);
    }

    void MontarRemoverChave(string chave)
    {
        pgChave = Pagina("Desinstalar o AssisPrint Agente", "Para remover o agente deste computador é preciso a chave de instalação da empresa.");
        var c = Caixa(pgChave, M, 124, LARG, 58, RoxoClaro, Roxo);
        Rotulo(c, "Empresa:  " + (clienteAntes ?? "não identificada") + "\nComputador:  " + Environment.MachineName, 16, 8, LARG - 28, 44, 9.75f, FontStyle.Regular, Titulo);
        CampoChave(pgChave, 200, chave);
        if (!instaladoAntes) { txChave.Enabled = false; ckMostrar.Enabled = false; lbChaveSt.ForeColor = Cinza; lbChaveSt.Text = "O agente não está instalado neste computador. Não há nada para remover."; }
    }

    void MontarOpcoes()
    {
        pgOpcoes = Pagina("Pronto para instalar", "Confira os dados e escolha as opções deste computador.");
        var c = Caixa(pgOpcoes, M, 122, LARG, 96, RoxoClaro, Roxo);
        Rotulo(c, "Empresa", 16, 10, 110, 22, 9f, FontStyle.Regular, Cinza);
        lbCliente = Rotulo(c, "", 126, 8, LARG - 140, 24, 11f, FontStyle.Bold, Titulo);
        Rotulo(c, "Computador", 16, 38, 110, 22, 9f, FontStyle.Regular, Cinza);
        Rotulo(c, Environment.MachineName, 126, 37, LARG - 140, 22, 9.75f, FontStyle.Regular, Titulo);
        Rotulo(c, "Instalar em", 16, 64, 110, 22, 9f, FontStyle.Regular, Cinza);
        Rotulo(c, Instalador.PastaProg, 126, 63, LARG - 140, 22, 9.75f, FontStyle.Regular, Titulo);
        Rotulo(pgOpcoes, "O que este agente vai coletar:", M, 228, LARG, 22, 9.25f, FontStyle.Bold, Cinza);
        ckComputador = new CheckBox { Text = "Informações deste computador", Bounds = new Rectangle(M, 252, LARG, 26), Font = new Font(FONTE, 10f, FontStyle.Bold), ForeColor = Titulo, Checked = true };
        pgOpcoes.Controls.Add(ckComputador);
        Rotulo(pgOpcoes, "Hardware, programas, rede, uso e os monitores ligados nele.", M + 20, 278, LARG - 20, 22, 9.25f, FontStyle.Regular, Cinza);
        ckImpressoras = new CheckBox { Text = "Impressoras da rede (contadores e níveis de toner)", Bounds = new Rectangle(M, 308, LARG, 26), Font = new Font(FONTE, 10f, FontStyle.Bold), ForeColor = Titulo };
        pgOpcoes.Controls.Add(ckImpressoras);
        lbOutro = Rotulo(pgOpcoes, "", M + 20, 334, LARG - 20, 46, 9.25f, FontStyle.Regular, Cinza);
        ckAuditech = new CheckBox { Text = "Auditar impressões (Auditech)", Bounds = new Rectangle(M, 382, LARG, 26), Font = new Font(FONTE, 10f, FontStyle.Bold), ForeColor = Titulo };
        pgOpcoes.Controls.Add(ckAuditech);
        Rotulo(pgOpcoes, "Só no servidor de impressão: registra quem imprimiu, de qual computador, o nome do documento, as páginas, a data e a hora.", M + 20, 408, LARG - 20, 40, 9.25f, FontStyle.Regular, Cinza);
    }

    void MontarProgresso(string titulo, string sub)
    {
        pgProgresso = Pagina(titulo, sub);
        lbEtapa = Rotulo(pgProgresso, "Preparando…", M, 122, LARG, 24, 10.5f, FontStyle.Bold, Roxo);
        barra = new ProgressBar { Bounds = new Rectangle(M, 150, LARG, 8), Style = ProgressBarStyle.Marquee, MarqueeAnimationSpeed = 28 };
        pgProgresso.Controls.Add(barra);
        var moldura = new Panel { Bounds = new Rectangle(M, 174, LARG, H - 174 - 28), BackColor = Color.FromArgb(0xF7, 0xF6, 0xFB), Padding = new Padding(10, 8, 4, 8) };
        txLog = new TextBox { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true, BorderStyle = BorderStyle.None, BackColor = moldura.BackColor, ScrollBars = ScrollBars.Vertical, Font = new Font("Consolas", 8.75f), ForeColor = Color.FromArgb(0x3A, 0x37, 0x52), TabStop = false };
        moldura.Controls.Add(txLog); pgProgresso.Controls.Add(moldura);
    }

    void MontarFim()
    {
        pgFim = Pagina("", null);
        pgFim.Paint += PintarSelo;
        lbFimTit = Rotulo(pgFim, "", M, 128, LARG, 36, 16f, FontStyle.Bold, Titulo);
        lbFimTxt = Rotulo(pgFim, "", M, 172, LARG, 200, 10f, FontStyle.Regular, Titulo);
        lkLog = new LinkLabel { Text = "Ver o registro do agente", Bounds = new Rectangle(M, 384, 240, 22), LinkColor = Roxo, ActiveLinkColor = Roxo, Visible = false };
        lkLog.LinkClicked += delegate { try { Process.Start("notepad.exe", "\"" + Instalador.Log + "\""); } catch { } };
        pgFim.Controls.Add(lkLog);
        // app do agente: atalhos e abrir agora (aplicados ao clicar em Concluir)
        ckArea = new CheckBox { Text = "Criar atalho do app AssisPrint Agente na área de trabalho", Bounds = new Rectangle(M, 300, LARG, 26), ForeColor = Titulo, Checked = true, Visible = false };
        ckBandeja = new CheckBox { Text = "Mostrar o ícone do agente ao lado do relógio (para todos os usuários)", Bounds = new Rectangle(M, 328, LARG, 26), ForeColor = Titulo, Visible = false };
        ckAbrir = new CheckBox { Text = "Abrir o app agora", Bounds = new Rectangle(M, 356, LARG, 26), ForeColor = Titulo, Checked = true, Visible = false };
        pgFim.Controls.AddRange(new Control[] { ckArea, ckBandeja, ckAbrir });
    }

    // ------------------------------------------------------------------ navegação
    void Ir(int i)
    {
        atual = i;
        for (int k = 0; k < paginas.Count; k++) paginas[k].Visible = k == i;
        Panel p = paginas[i];
        if (p == pgChave && txChave.Enabled) { if (IsHandleCreated) BeginInvoke((MethodInvoker)delegate { txChave.Focus(); txChave.SelectionStart = txChave.Text.Length; }); else ActiveControl = txChave; }
        if (p == pgOpcoes) btAvancar.Focus();
        Botoes(); lateral.Invalidate();
    }

    void Botoes()
    {
        Panel p = paginas[atual];
        bool fim = p == pgFim, prog = p == pgProgresso;
        btVoltar.Visible = !fim && !prog && atual > 0;
        btVoltar.Enabled = !ocupado;
        btCancelar.Visible = !fim;
        btCancelar.Enabled = !prog;
        btAvancar.Visible = !prog;
        if (fim) btAvancar.Left = btCancelar.Right - btAvancar.Width;
        btAvancar.Text = fim ? "Concluir" : p == pgOpcoes ? "Instalar" : (remover && p == pgChave) ? (instaladoAntes ? "Desinstalar" : "Fechar") : "Avançar";
        bool pode = !ocupado;
        if (p == pgTermo) pode = pode && ckLi.Checked && ckAut.Checked;
        if (p == pgChave && txChave.Enabled) pode = pode && txChave.Text.Trim().Length > 0;
        if (p == pgChave && !txChave.Enabled && !remover) pode = false;
        btAvancar.Enabled = pode;
    }

    void Avancar()
    {
        if (ocupado || !btAvancar.Enabled) return;
        Panel p = paginas[atual];
        if (p == pgFim) { AplicarOpcoesFim(); Close(); return; }
        if (p == pgChave) { if (remover && !instaladoAntes) { Instalador.LimparRegistro(); Codigo = 0; terminou = true; Close(); } else ConferirChave(); return; }
        if (p == pgOpcoes) { Instalar(); return; }
        Ir(atual + 1);
    }

    // ------------------------------------------------------------------ ações
    void EmSegundoPlano(ThreadStart trabalho)
    {
        ocupado = true; Botoes(); UseWaitCursor = true;
        new Thread(trabalho) { IsBackground = true }.Start();
    }
    void NaTela(MethodInvoker a) { try { if (IsHandleCreated && !IsDisposed) BeginInvoke(a); } catch { } }
    void Livre() { ocupado = false; UseWaitCursor = false; Botoes(); }

    void StatusChave(string t, Color cor) { lbChaveSt.ForeColor = cor; lbChaveSt.Text = t; }

    void ConferirChave()
    {
        string n = Instalador.Normalizar(txChave.Text);
        if (n == null) { StatusChave("A chave tem o formato AP-XXXX-XXXX-XXXX. Confira e tente de novo.", Amarelo); txChave.Focus(); return; }
        StatusChave("Conferindo a chave no AssisPrint…", Cinza);
        if (remover)
        {
            EmSegundoPlano(delegate
            {
                string msg; bool ok;
                try { ok = Instalador.ConferirRemocao(n, out msg); } catch (Exception e) { ok = false; msg = e.Message; }
                NaTela(delegate
                {
                    Livre();
                    if (!ok) { ChaveRecusada(msg); return; }
                    Ir(paginas.IndexOf(pgProgresso));
                    if (msg != null) Relatar(msg, 2);
                    Executar(delegate { return Instalador.RemoverCom(Relatar); });
                });
            });
            return;
        }
        Dictionary<string, object> termo = Instalador.DadosTermo(ckAut.Checked, null);
        EmSegundoPlano(delegate
        {
            int st; Dictionary<string, object> r;
            try { r = Instalador.ConferirChave(n, termo, out st); } catch (Exception e) { st = -1; r = new Dictionary<string, object> { { "erro", e.Message } }; }
            NaTela(delegate
            {
                Livre();
                if (st != 200) { ChaveRecusada(st == 0 ? "Sem conexão com o AssisPrint. Confira a internet deste computador e tente de novo." : (Instalador.Texto(r, "erro") ?? "Chave recusada.")); return; }
                resp = r; chaveOk = n; StatusChave("", Cinza);
                PrepararOpcoes();
                Ir(paginas.IndexOf(pgOpcoes));
            });
        });
    }

    void ChaveRecusada(string msg)
    {
        tentativas++;
        if (tentativas >= 5) { msg += " Muitas tentativas: feche o instalador e confira a chave com a Assistech."; txChave.Enabled = false; ckMostrar.Enabled = false; }
        StatusChave(msg, Vermelho); Botoes();
        if (txChave.Enabled) { txChave.Focus(); txChave.SelectAll(); }
    }

    void PrepararOpcoes()
    {
        lbCliente.Text = Instalador.Texto(resp, "cliente") ?? "";
        string outro = Instalador.Texto(resp, "coletor_impressoras");
        bool padrao = outro == null || string.Equals(outro, Environment.MachineName, StringComparison.OrdinalIgnoreCase);
        if (impressorasArg != null) padrao = impressorasArg.StartsWith("s") || impressorasArg == "1" || impressorasArg.StartsWith("y");
        ckImpressoras.Checked = padrao;
        if (computadorArg != null) ckComputador.Checked = Instalador.Sim(computadorArg);
        ckAuditech.Checked = Instalador.AuditechArg != null ? Instalador.Sim(Instalador.AuditechArg) : Instalador.AuditechInstalado();
        lbOutro.Text = outro != null && !string.Equals(outro, Environment.MachineName, StringComparison.OrdinalIgnoreCase)
            ? "O computador " + outro + " já procura as impressoras desta empresa. Só marque se este computador for fazer isso no lugar dele."
            : "Marque em apenas um computador por rede, de preferência um que fique ligado o dia todo. As impressoras precisam estar com o SNMP ativo (comunidade \"public\").";
    }

    void Instalar()
    {
        bool buscar = ckImpressoras.Checked, inventario = ckComputador.Checked, auditech = ckAuditech.Checked;
        if (!buscar && !inventario && !auditech) { MessageBox.Show(this, "Marque ao menos uma opção: as informações deste computador, as impressoras da rede ou a auditoria de impressões.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
        Ir(paginas.IndexOf(pgProgresso));
        Executar(delegate { return Instalador.InstalarCom(resp, chaveOk, buscar, inventario, auditech, faixas, Relatar); });
    }

    delegate int Trabalho();
    void Executar(Trabalho t)
    {
        EmSegundoPlano(delegate
        {
            int r;
            try { r = t(); }
            catch (Exception e) { Relatar(e.Message, 3); r = 1; }
            NaTela(delegate { Livre(); Concluir(r); });
        });
    }

    void Relatar(string texto, int tipo)
    {
        NaTela(delegate
        {
            if (tipo == 4) { lbEtapa.Text = texto + "…"; txLog.AppendText((txLog.TextLength > 0 ? "\r\n" : "") + "› " + texto + "\r\n"); return; }
            txLog.AppendText((tipo == 1 ? "  √ " : tipo == 2 ? "  ! " : tipo == 3 ? "  × " : "    ") + texto + "\r\n");
            if (tipo == 3) ultimoErro = texto;
        });
    }
    string ultimoErro;

    void Concluir(int r)
    {
        Codigo = r; terminou = true;
        fimTipo = r == 0 ? 1 : r == 2 ? 2 : 3;
        string cli = remover ? clienteAntes : Instalador.Texto(resp, "cliente");
        if (remover)
        {
            lbFimTit.Text = r == 0 ? "Agente removido" : "Não foi possível remover";
            lbFimTxt.Text = r == 0 ? "O AssisPrint Agente foi desinstalado deste computador. Ele deixa de enviar informações ao AssisPrint." + (cli != null ? "\n\nO equipamento continua no cadastro de " + cli + " no AssisPrint, com o último inventário recebido." : "")
                                   : "Algo deu errado: " + (ultimoErro ?? "erro desconhecido") + "\n\nTente de novo ou fale com a Assistech.";
        }
        else if (r == 0)
        {
            lbFimTit.Text = "Tudo pronto!";
            lbFimTxt.Text = "O agente foi instalado e já enviou o inventário deste computador" + (cli != null ? " para " + cli : "") + ". Ele roda sozinho a cada 15 minutos, mesmo sem ninguém usar o computador.\n\n" +
                "Para ver se está tudo certo, abra o app \"AssisPrint Agente\" (menu Iniciar ou pesquisa do Windows).";
        }
        else if (r == 2)
        {
            lbFimTit.Text = "Instalado, falta conectar";
            lbFimTxt.Text = "O agente foi instalado, mas a primeira leitura não chegou ao AssisPrint. Confira a internet deste computador.\n\nNão precisa instalar de novo: o agente tenta outra vez sozinho a cada 15 minutos.";
            lkLog.Visible = File.Exists(Instalador.Log);
        }
        else
        {
            lbFimTit.Text = "Não foi possível instalar";
            lbFimTxt.Text = "Algo deu errado: " + (ultimoErro ?? "erro desconhecido") + "\n\nTente de novo. Se continuar, fale com a Assistech.";
            lkLog.Visible = File.Exists(Instalador.Log);
        }
        // opções do app só quando o agente ficou instalado
        bool comApp = !remover && r != 1 && File.Exists(Instalador.ExePainel);
#if DEMO
        comApp = !remover && r != 1;
#endif
        ckArea.Visible = ckBandeja.Visible = ckAbrir.Visible = comApp;
        if (comApp) { float z = lbFimTxt.Width / (float)LARG; lbFimTxt.Height = (int)(124 * z); lkLog.Top = ckAbrir.Bottom + (int)(6 * z); }
        barra.Style = ProgressBarStyle.Continuous; barra.Value = 100;
        Ir(paginas.IndexOf(pgFim));
        pgFim.Invalidate();
        btAvancar.Focus();
    }

    void AplicarOpcoesFim()
    {
        if (opcoesAplicadas || !ckArea.Visible) return;
        opcoesAplicadas = true;
        Instalador.OpcoesPainel(ckArea.Checked, ckBandeja.Checked);
        if (ckAbrir.Checked) Instalador.AbrirPainel();
    }

    void SalvarTermo()
    {
        using (var d = new SaveFileDialog { FileName = "Termo de uso e privacidade - AssisPrint Agente.txt", Filter = "Texto (*.txt)|*.txt", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) })
        {
            if (d.ShowDialog(this) != DialogResult.OK) return;
            try { File.WriteAllText(d.FileName, Termo.TextoSimples(), new UTF8Encoding(true)); }
            catch (Exception e) { MessageBox.Show(this, "Não consegui salvar: " + e.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (terminou) AplicarOpcoesFim();
        if (ocupado && paginas[atual] == pgProgresso) { e.Cancel = true; MessageBox.Show(this, "Aguarde terminar. Leva no máximo 1 a 2 minutos.", Text, MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
        if (!terminou && e.CloseReason == CloseReason.UserClosing)
        {
            string q = remover ? "Cancelar a desinstalação?" : "Cancelar a instalação do AssisPrint Agente?";
            if (MessageBox.Show(this, q, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) != DialogResult.Yes) { e.Cancel = true; return; }
        }
        base.OnFormClosing(e);
    }

    // ------------------------------------------------------------------ desenho
    void PintarLateral(object o, PaintEventArgs e)
    {
        Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        Rectangle r = lateral.ClientRectangle;
        float s = r.Width / 240f;   // escala (telas com zoom)
        using (var b = new LinearGradientBrush(r, Color.FromArgb(0x3A, 0x16, 0xC8), Color.FromArgb(0x16, 0x0B, 0x52), 70f)) g.FillRectangle(b, r);
        using (var b = new SolidBrush(Color.FromArgb(18, 255, 255, 255))) { g.FillEllipse(b, -60 * s, r.Height - 170 * s, 230 * s, 230 * s); g.FillEllipse(b, 150 * s, -70 * s, 160 * s, 160 * s); }
        if (logo != null) g.DrawImage(logo, 26 * s, 30 * s, 44 * s, 44 * s);
        using (var f = new Font(FONTE, 14f, FontStyle.Bold)) g.DrawString("AssisPrint", f, Brushes.White, 78 * s, 29 * s);
        using (var f = new Font(FONTE, 8.75f)) using (var b = new SolidBrush(Color.FromArgb(200, 255, 255, 255))) g.DrawString("Agente · Assistech", f, b, 80 * s, 55 * s);

        float y = 118 * s;
        using (var fN = new Font(FONTE, 9.5f)) using (var fA = new Font(FONTE, 9.5f, FontStyle.Bold)) using (var fNum = new Font(FONTE, 8.25f, FontStyle.Bold))
        using (var claro = new SolidBrush(Color.FromArgb(150, 255, 255, 255))) using (var meio = new SolidBrush(Color.FromArgb(225, 255, 255, 255)))
        using (var linha = new Pen(Color.FromArgb(70, 255, 255, 255), 1.5f * s))
        {
            for (int i = 0; i < passos.Length; i++)
            {
                var c = new RectangleF(28 * s, y, 24 * s, 24 * s);
                bool feito = i < atual || (terminou && i == atual), agora = i == atual && !feito;
                if (i < passos.Length - 1) g.DrawLine(linha, c.X + c.Width / 2, c.Bottom + 3 * s, c.X + c.Width / 2, c.Bottom + 17 * s);
                if (agora) { g.FillEllipse(Brushes.White, c); }
                else if (feito) { using (var b = new SolidBrush(Color.FromArgb(70, 255, 255, 255))) g.FillEllipse(b, c); }
                else using (var p = new Pen(Color.FromArgb(120, 255, 255, 255), 1.5f * s)) g.DrawEllipse(p, c);
                var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
                if (feito)
                    using (var p = new Pen(Color.White, 2f * s) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                        g.DrawLines(p, new[] { new PointF(c.X + 7 * s, c.Y + 12.5f * s), new PointF(c.X + 10.5f * s, c.Y + 16 * s), new PointF(c.X + 17 * s, c.Y + 8.5f * s) });
                else
                    using (var b = new SolidBrush(agora ? Roxo : Color.FromArgb(170, 255, 255, 255))) g.DrawString((i + 1).ToString(), fNum, b, c, sf);
                g.DrawString(passos[i], agora ? fA : fN, agora ? Brushes.White : feito ? meio : claro, 62 * s, y + 3 * s);
                y += 44 * s;
            }
        }
        using (var f = new Font(FONTE, 8f)) using (var b = new SolidBrush(Color.FromArgb(140, 255, 255, 255)))
            g.DrawString("Versão " + Instalador.VERSAO, f, b, 28 * s, r.Height - 34 * s);
    }

    void PintarSelo(object o, PaintEventArgs e)
    {
        if (fimTipo == 0) return;
        Graphics g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        float s = pgFim.Width / (float)W;
        var c = new RectangleF(M * s, 44 * s, 64 * s, 64 * s);
        Color cor = fimTipo == 1 ? Verde : fimTipo == 2 ? Color.FromArgb(0xE0, 0x9A, 0x1A) : Vermelho;
        using (var b = new SolidBrush(Color.FromArgb(36, cor))) g.FillEllipse(b, c);
        using (var p = new Pen(cor, 4.5f * s) { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            float x = c.X, y = c.Y;
            if (fimTipo == 1) g.DrawLines(p, new[] { new PointF(x + 19 * s, y + 33 * s), new PointF(x + 28 * s, y + 42 * s), new PointF(x + 46 * s, y + 23 * s) });
            else if (fimTipo == 2) { g.DrawLine(p, x + 32 * s, y + 18 * s, x + 32 * s, y + 36 * s); g.DrawLine(p, x + 32 * s, y + 46 * s, x + 32 * s, y + 46.5f * s); }
            else { g.DrawLine(p, x + 22 * s, y + 22 * s, x + 42 * s, y + 42 * s); g.DrawLine(p, x + 42 * s, y + 22 * s, x + 22 * s, y + 42 * s); }
        }
    }

#if DEMO
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, int f);
    // Só na versão de teste (compilar.ps1 -Demo): grava imagens de cada tela, sem instalar nada.
    public void Fotografar(string pasta)
    {
        Show(); Application.DoEvents();
        Action<string> foto = delegate(string nome) {
            Application.DoEvents(); lateral.Invalidate(); Refresh(); Application.DoEvents();
            using (var bmp = new Bitmap(Width, Height)) { using (Graphics g = Graphics.FromImage(bmp)) { IntPtr dc = g.GetHdc(); PrintWindow(Handle, dc, 2); g.ReleaseHdc(dc); } bmp.Save(Path.Combine(pasta, nome + ".png")); }
        };
        if (!remover)
        {
            foto("1-boas-vindas"); Ir(1); foto("2-termo"); ckLi.Checked = true; ckAut.Checked = true; foto("2b-termo-aceito");
            Ir(2); txChave.Text = "ap7y44"; StatusChave("Chave de instalação incorreta. Confira com a Assistech.", Vermelho); foto("3-chave");
            resp = new Dictionary<string, object> { { "cliente", "Clínica Exemplo" }, { "coletor_impressoras", "RECEPCAO-01" } }; PrepararOpcoes(); Ir(3); foto("4-opcoes");
            Ir(4); ocupado = true; Botoes();
            Relatar("Copiando arquivos", 4); Relatar("Programa: " + Instalador.PastaProg, 0); Relatar("Dados: " + Instalador.Pasta, 0); Relatar("Arquivos e configuração gravados.", 1);
            Relatar("Lendo este computador e enviando ao AssisPrint", 4); Relatar("Isso leva cerca de 40 segundos.", 0); foto("5-instalando");
            ocupado = false; Concluir(0); foto("6-concluido"); Concluir(2); foto("6b-aviso");
        }
        else { foto("r1-chave"); Ir(1); Relatar("Removendo a tarefa agendada", 4); foto("r2-removendo"); Concluir(0); foto("r3-concluido"); }
        terminou = true; Close();
    }
#endif
}
