// AssisPrint usa o projeto Supabase "assisprint", separado do sistema dos funcionários.
// A chave "publishable" é pública por natureza: o acesso aos dados é protegido pelo login e pelas regras (RLS) do banco.
window.AP_CONFIG = {
  SUPABASE_URL: 'https://oixkzrwjpxxlhuymethx.supabase.co',
  SUPABASE_KEY: 'sb_publishable_2iPVrojpRWkB97-_XSMz1w_LeqOFOg1',
  SEM_COMUNICACAO_HORAS: 2,   // sem leitura há mais tempo que isso = "sem comunicação"
  // Cabeçalho dos relatórios (prestador do serviço)
  EMPRESA: {
    nome: 'Assistech Service',
    razao: '15.510.887/0001-35 - MARIO CARLOS DA SILVA PIERRE - ME',
    endereco: 'DALLAS, QD- E, Nº 27 - Bairro PARQUE 10 DE NOVEMBRO',
    cidade: 'Manaus - AM',
    telefone: '(92) 3611-2063',
  },
};
