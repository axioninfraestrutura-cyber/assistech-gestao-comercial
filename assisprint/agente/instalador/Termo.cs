// Termo de uso e privacidade (LGPD) mostrado no instalador. O aceite fica registrado no AssisPrint
// (versão, usuário do Windows, data e computador) junto com a instalação.
// Ao mudar o texto, troque a VERSAO.
static class Termo
{
    public const string VERSAO = "1.1 (dez/2026)";

    // cada item: título (em negrito) e parágrafo; título vazio = só parágrafo
    public static readonly string[][] Secoes = new string[][]
    {
        new[] { "", "Este termo regula a instalação e o uso do AssisPrint Agente, software da ASSISTECH fornecido como parte do contrato de prestação de serviços (locação, outsourcing e suporte de equipamentos de TI e impressão) firmado entre a Assistech e a empresa CONTRATANTE. Leia com atenção antes de continuar." },

        new[] { "1. Para que serve", "O agente faz o inventário e o acompanhamento dos equipamentos atendidos pela Assistech: identifica o computador e os monitores ligados nele, acompanha o estado de funcionamento e, se esta opção for marcada, encontra as impressoras da rede para leitura de contadores e níveis de toner. No servidor de impressão, se a opção Auditech for marcada, registra as impressões feitas por meio dele, para auditoria e controle de custos da CONTRATANTE. As informações aparecem no AssisPrint, para a Assistech e para a CONTRATANTE, e servem para suporte técnico, manutenção, controle de patrimônio, segurança e faturamento do contrato." },

        new[] { "2. Informações coletadas", "• Equipamento: fabricante, modelo, número de série, processador, memória, discos, placa-mãe, BIOS e bateria.\n• Sistema: versão do Windows, atualizações, antivírus, firewall, criptografia de disco e programas instalados (nome e versão).\n• Monitores ligados: marca, modelo, número de série, tamanho e resolução.\n• Rede: nome do computador, endereço IP e MAC, rede Wi-Fi conectada e intensidade do sinal.\n• Uso: nome do usuário conectado ao Windows, se a sessão está ativa ou bloqueada, tempo sem uso, horário de ligar e desligar, uso de processador, memória e disco, nomes dos programas abertos e navegadores instalados com o horário do último uso.\n• Localização aproximada do equipamento, pelo serviço de localização do Windows (quando ligado) ou pelo endereço IP da internet.\n• Impressoras da rede (se marcado): modelo, número de série, contadores de páginas, status e níveis de toner.\n• Auditech (se marcado, no servidor de impressão): para cada impressão, data e hora, usuário do Windows, computador de origem, impressora, nome do documento, número de páginas e de cópias. O conteúdo dos documentos não é coletado." },

        new[] { "3. O que NÃO é coletado", "O agente não lê nem envia o conteúdo de arquivos, documentos, e-mails ou mensagens; não captura imagens da tela nem o que é digitado; não registra senhas; não grava os endereços dos sites visitados nem o conteúdo da navegação; não acessa câmera nem microfone." },

        new[] { "4. Finalidade e base legal (LGPD)", "Os dados são tratados exclusivamente para as finalidades do item 1, com fundamento na execução do contrato (art. 7º, V, da Lei 13.709/2018 - LGPD) e no legítimo interesse da CONTRATANTE e da Assistech na proteção, manutenção e controle dos equipamentos (art. 7º, IX). Os dados não são vendidos nem usados para publicidade." },

        new[] { "5. Papéis e responsabilidades", "A CONTRATANTE é a CONTROLADORA dos dados pessoais de seus colaboradores e usuários. A Assistech atua como OPERADORA, tratando os dados conforme as instruções da CONTRATANTE e este termo. Cabe à CONTRATANTE informar seus colaboradores e usuários, de forma clara e prévia, que os equipamentos de trabalho são monitorados nos termos deste documento (por exemplo, em política interna, contrato de trabalho ou comunicado)." },

        new[] { "6. Armazenamento, segurança e acesso", "As informações são enviadas por conexão criptografada (HTTPS) e guardadas em banco de dados com controle de acesso. Cada empresa vê somente os próprios equipamentos. Na Assistech, o acesso é restrito à equipe técnica e administrativa responsável pelo contrato." },

        new[] { "7. Por quanto tempo", "Os dados são mantidos enquanto durar o contrato e, depois do seu término, pelo prazo necessário ao cumprimento de obrigações legais e contratuais, sendo então excluídos ou anonimizados. O histórico detalhado de uso é guardado pelo período necessário ao suporte e às análises do contrato." },

        new[] { "8. Direitos dos titulares", "Os usuários podem solicitar confirmação, acesso, correção, anonimização ou eliminação de seus dados, e informações sobre o tratamento (art. 18 da LGPD), preferencialmente por meio da CONTRATANTE ou diretamente à Assistech pelos canais de atendimento." },

        new[] { "9. Instalação e remoção", "O agente roda em segundo plano, sem janelas, a cada 15 minutos. Ele só pode ser instalado e removido com a chave de instalação da CONTRATANTE, fornecida pela Assistech. A instalação, o aceite deste termo e a remoção ficam registrados no AssisPrint (data, computador, usuário do Windows e endereço IP)." },

        new[] { "10. Aceite", "Ao marcar as opções abaixo e continuar, você declara que leu e concorda com este termo e que está autorizado pela CONTRATANTE a instalar o agente neste equipamento. Dúvidas: fale com a Assistech pelos canais de atendimento do contrato." },
    };

    public static string TextoSimples()
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine("ASSISPRINT AGENTE - TERMO DE USO E PRIVACIDADE (LGPD)");
        sb.AppendLine("Versão " + VERSAO);
        sb.AppendLine();
        foreach (string[] s in Secoes)
        {
            if (s[0].Length > 0) sb.AppendLine(s[0].ToUpperInvariant());
            sb.AppendLine(s[1]);
            sb.AppendLine();
        }
        return sb.ToString();
    }
}
