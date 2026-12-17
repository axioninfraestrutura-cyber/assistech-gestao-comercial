// Configuração do Supabase.
// A chave "publishable" é pública por natureza: o acesso aos dados é protegido
// pelo login e pelas regras de segurança (RLS) do banco.
window.APP_CONFIG = {
  SUPABASE_URL: 'https://obhheycovxuejftuiwpx.supabase.co',
  SUPABASE_KEY: 'sb_publishable__PURXOqNaKXj_sucRjRMsw_F4uwjlha'
};
// Chegou pelo link de convite? (lido antes do Supabase limpar o endereço)
window.VEIO_DE_CONVITE = /type=invite/.test(location.hash);
