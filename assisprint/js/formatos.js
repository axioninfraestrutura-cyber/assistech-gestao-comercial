// AssisPrint — máscaras e validação de campos (CNPJ/CPF, telefone, e-mail, IP).
// Uso: <input data-fmt="cnpj|telefone|email|ip">; ligarFormatos(raiz) ao abrir o formulário e validarFormatos(raiz) antes de salvar.
// A máscara põe a pontuação sozinha; se faltar ou passar número, aparece a mensagem em vermelho embaixo do campo e o salvamento é bloqueado.

const digitosFmt = v => String(v || '').replace(/\D/g, '');

function digitoCnpjOk(d) {
  if (/^(\d)\1{13}$/.test(d)) return false;
  const calc = n => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = pesos.reduce((t, p, i) => t + p * +d[i], 0) % 11; return s < 2 ? 0 : 11 - s; };
  return calc(12) === +d[12] && calc(13) === +d[13];
}
function digitoCpfOk(d) {
  if (/^(\d)\1{10}$/.test(d)) return false;
  const calc = n => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === +d[9] && calc(10) === +d[10];
}

const FORMATOS = {
  cnpj: {
    max: 14,
    mascara(v) {
      const d = digitosFmt(v).slice(0, 14);
      if (d.length <= 11) return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
      return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{0,2}).*/, (m, a, b, c, e, f) => `${a}.${b}.${c}/${e}${f ? '-' + f : ''}`)
        .replace(/^(\d{2})(\d{3})(\d{3})(\d{1,4})$/, '$1.$2.$3/$4');
    },
    validar(v) {
      const d = digitosFmt(v);
      if (d.length === 14) return digitoCnpjOk(d) ? '' : 'CNPJ inválido: os dígitos verificadores não conferem. Confira o número.';
      if (d.length === 11) return digitoCpfOk(d) ? '' : 'CPF inválido: os dígitos verificadores não conferem. Confira o número.';
      if (d.length > 14) return `Passou: o CNPJ tem 14 números e foram digitados ${d.length}.`;
      if (d.length > 11) return `Faltam ${14 - d.length} número(s): o CNPJ tem 14 números (00.000.000/0000-00).`;
      return `Faltam números: o CNPJ tem 14 números (00.000.000/0000-00) e o CPF tem 11 (000.000.000-00). Foram digitados ${d.length}.`;
    },
  },
  telefone: {
    max: 11,
    mascara(v) {
      const d = digitosFmt(v).slice(0, 11);
      if (d.length <= 2) return d ? `(${d}` : '';
      const ddd = d.slice(0, 2), n = d.slice(2);
      if (n.length <= 4) return `(${ddd}) ${n}`;
      // celular: (92) 9 8577-5000 · fixo: (92) 3611-2063
      return d.length === 11 ? `(${ddd}) ${n[0]} ${n.slice(1, 5)}-${n.slice(5)}` : `(${ddd}) ${n.slice(0, 4)}-${n.slice(4)}`;
    },
    validar(v) {
      const d = digitosFmt(v);
      if (d.length > 11) return `Passou: o telefone tem no máximo 11 números com o DDD e foram digitados ${d.length}.`;
      if (d.length < 10) return `Faltam ${10 - d.length} número(s): informe o DDD + o número, ex.: (92) 3611-2063 ou (92) 9 8577-5000.`;
      if (+d.slice(0, 2) < 11) return 'DDD inválido: use dois números de 11 a 99, ex.: (92).';
      if (d.length === 11 && d[2] !== '9') return 'Celular com 11 números precisa começar com 9 depois do DDD, ex.: (92) 9 8577-5000.';
      return '';
    },
  },
  cep: {
    max: 8,
    mascara(v) { const d = digitosFmt(v).slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; },
    validar(v) { const d = digitosFmt(v); return d.length === 8 ? '' : `O CEP tem 8 números (00000-000) e foram digitados ${d.length}.`; },
  },
  // Contato: aceita nome ou telefone; se for só número, formata como telefone
  contato: {
    soNumero: v => /\d/.test(v) && /^[\d\s()+-]*$/.test(String(v)),
    mascara(v) { return this.soNumero(v) ? FORMATOS.telefone.mascara(v) : String(v || ''); },
    validar(v) { return this.soNumero(v) ? FORMATOS.telefone.validar(v) : ''; },
  },
  // Valor em reais digitado como no caixa: 123 → 1,23 (data-casas="3" para preço por página: 12 → 0,012)
  moeda: {
    mascara(v, inp) {
      const casas = +(inp?.dataset.casas || 2), d = digitosFmt(v).replace(/^0+/, '').slice(0, 15);
      if (!d) return '';
      const p = d.padStart(casas + 1, '0'), int = p.slice(0, p.length - casas), dec = p.slice(p.length - casas);
      return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (casas ? ',' + dec : '');
    },
    // valor salvo (ex.: "150" ou "0,0125") → com as casas certas, sem perder precisão
    inicial(v, inp) {
      let s = String(v).trim(); if (!s) return '';
      if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
      const n = Number(s); if (!isFinite(n)) return v;
      const tem = (String(n).split('.')[1] || '').length;
      if (tem > +(inp.dataset.casas || 2)) inp.dataset.casas = Math.min(tem, 6);
      return n ? n.toLocaleString('pt-BR', { minimumFractionDigits: +inp.dataset.casas || 2, maximumFractionDigits: +inp.dataset.casas || 2 }) : '';
    },
    validar: () => '',
  },
  email: {
    mascara: v => String(v || '').replace(/\s+/g, '').toLowerCase(),
    validar: v => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v) ? '' : 'E-mail inválido: use o formato nome@empresa.com.br.',
  },
  ip: {
    mascara: v => String(v || '').replace(/[^\d.]/g, '').replace(/\.{2,}/g, '.').slice(0, 15),
    validar(v) {
      const p = v.split('.');
      if (p.length !== 4 || p.some(x => x === '')) return 'IP incompleto: são 4 números separados por ponto, ex.: 192.168.0.46.';
      if (p.some(x => +x > 255 || x.length > 3)) return 'IP inválido: cada parte vai de 0 a 255, ex.: 192.168.0.46.';
      return '';
    },
  },
};

function mostrarErroCampo(inp, msg) {
  const rotulo = inp.closest('.campo') || inp.parentElement;
  let el = rotulo.querySelector('.campo-erro');
  if (!msg) { el?.remove(); inp.classList.remove('invalido'); inp.removeAttribute('aria-invalid'); return; }
  if (!el) { el = document.createElement('small'); el.className = 'campo-erro'; rotulo.appendChild(el); }
  el.textContent = msg; inp.classList.add('invalido'); inp.setAttribute('aria-invalid', 'true');
}

function ligarFormatos(raiz = document) {
  $$('input[data-fmt]', raiz).forEach(inp => {
    const f = FORMATOS[inp.dataset.fmt]; if (!f || inp._fmtLigado) return;
    inp._fmtLigado = true;
    if (inp.value) inp.value = f.inicial ? f.inicial(inp.value, inp) : f.mascara(inp.value, inp);
    inp.addEventListener('input', () => {
      const bruto = inp.value, d = digitosFmt(bruto);
      inp.value = f.mascara(bruto, inp);
      // passou do tamanho (ex.: colou um número maior): avisa na hora em vez de cortar calado
      if (f.max && d.length > f.max) mostrarErroCampo(inp, f.validar(bruto));
      else if (inp.classList.contains('invalido')) mostrarErroCampo(inp, inp.value ? f.validar(inp.value) : '');
    });
    inp.addEventListener('blur', () => mostrarErroCampo(inp, inp.value.trim() ? f.validar(inp.value.trim()) : ''));
  });
}

// Confere todos os campos com formato; marca os errados e para o salvamento com a primeira mensagem
function validarFormatos(raiz = document) {
  let primeiro = null;
  $$('input[data-fmt]', raiz).forEach(inp => {
    const f = FORMATOS[inp.dataset.fmt], v = inp.value.trim();
    const msg = v ? f.validar(v) : (inp.required ? 'Campo obrigatório.' : '');
    mostrarErroCampo(inp, msg);
    if (msg && !primeiro) primeiro = { inp, msg };
  });
  if (primeiro) {
    primeiro.inp.focus();
    const nome = (primeiro.inp.closest('.campo')?.firstChild?.textContent || '').replace('*', '').trim();
    throw new Error((nome ? nome + ': ' : '') + primeiro.msg);
  }
}

// Liga as máscaras sozinho em todo formulário que abrir na janela (modal)
document.addEventListener('DOMContentLoaded', () => {
  const m = document.getElementById('modal'); if (!m) return;
  new MutationObserver(() => ligarFormatos(m)).observe(m, { childList: true, subtree: true });
});
