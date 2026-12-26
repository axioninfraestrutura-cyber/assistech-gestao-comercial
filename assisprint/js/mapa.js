/* AssisPrint — Mapa (OpenStreetMap, gratuito e sem chave)
   - Leaflet desenha o mapa com os mapas do OpenStreetMap.
   - Nominatim transforma o endereço em ponto no mapa (uma vez; o ponto fica guardado na empresa/filial).
   - OSRM calcula a rota pelas ruas e a melhor ordem das paradas.
   Usado pela Logística (site), pelo app do motorista e pelo chamado do cliente (motorista a caminho). */

const Mapa = {
  _leaflet: null,
  carregar() {
    if (window.L) return Promise.resolve(window.L);
    if (this._leaflet) return this._leaflet;
    this._leaflet = new Promise((ok, falhou) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='; css.crossOrigin = '';
      document.head.appendChild(css);
      const js = document.createElement('script'); js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      js.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='; js.crossOrigin = '';
      js.onload = () => ok(window.L); js.onerror = () => { this._leaflet = null; falhou(new Error('Não consegui abrir o mapa. Confira a internet.')); };
      document.head.appendChild(js);
    });
    return this._leaflet;
  },
  async criar(el, { centro = [-23.55, -46.63], zoom = 11 } = {}) {
    const L = await this.carregar();
    if (el._mapa) { el._mapa.remove(); el._mapa = null; }
    const m = L.map(el, { zoomControl: false, attributionControl: false }).setView(centro, zoom);
    L.control.zoom({ position: 'bottomright', zoomInTitle: 'Aproximar', zoomOutTitle: 'Afastar' }).addTo(m);
    // crédito dos mapas: obrigatório pela licença do OpenStreetMap, por isso fica pequeno no canto
    L.control.attribution({ position: 'bottomleft', prefix: false }).addAttribution('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>').addTo(m);
    // mapa do OpenStreetMap com as cores suavizadas pelo estilo (css: .mp-mapa), para a rota e as pessoas aparecerem mais
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(m);
    el.classList.add('mp-mapa');
    el._mapa = m;
    setTimeout(() => m.invalidateSize(), 120);
    return m;
  },
  // alfinete numerado (parada), com cor; "pessoa" para motorista/técnico
  icone(texto, cor = '#2B1FB0', tipo = 'parada') {
    return window.L.divIcon({ className: 'mp-icone', iconSize: tipo === 'pessoa' ? [34, 34] : [30, 30], iconAnchor: tipo === 'pessoa' ? [17, 17] : [15, 30],
      html: tipo === 'pessoa' ? `<span class="mp-pessoa" style="background:${cor}">${esc(texto)}</span>` : `<span class="mp-pino" style="background:${cor}"><b>${esc(texto)}</b></span>` });
  },
  // caminho da rota: linha da cor com contorno branco
  caminho(coords, cor = '#2B1FB0') {
    const ll = coords.map(([lng, lat]) => [lat, lng]);
    return window.L.layerGroup([window.L.polyline(ll, { color: '#fff', weight: 10, opacity: .95, lineCap: 'round', lineJoin: 'round' }),
      window.L.polyline(ll, { color: cor, weight: 5.5, opacity: 1, lineCap: 'round', lineJoin: 'round' })]);
  },
  linha(m, coords, cor = '#2B1FB0') { return this.caminho(coords, cor).addTo(m); },
  // símbolo da Assistech (aparece no lugar da foto de quem ainda não pôs foto no perfil)
  SIMBOLO: new URL('../../assets/simbolo.svg', document.currentScript?.src || location.href).href,
  // iniciais do nome (primeiro e último), para quem não tem foto no perfil
  iniciais: n => String(n || '?').trim().split(/\s+/).filter(Boolean).filter((p, i, l) => i === 0 || i === l.length - 1).map(p => p[0]).join('').toUpperCase() || '?',
  // motorista ou técnico no mapa: a foto do perfil (ou as iniciais do nome) num círculo com a cor e o selo
  pessoa({ foto = '', nome = '', tipo = 'motorista', andando = false } = {}) {
    const cor = tipo === 'motorista' ? '#059669' : '#2B1FB0', sigla = esc(this.iniciais(nome));
    const img = foto ? `<img src="${esc(foto)}" alt="" onerror="this.outerHTML='<b>${sigla}</b>'">` : `<b>${sigla}</b>`;
    return window.L.divIcon({ className: 'mp-icone', iconSize: [48, 48], iconAnchor: [24, 24], tooltipAnchor: [0, -26],
      html: `<span class="mp-avatar${andando ? ' andando' : ''}" style="--c:${cor}">${img}<i>${tipo === 'motorista' ? '🚚' : '🔧'}</i></span>` });
  },
  // local da entrega (empresa do cliente)
  destino() {
    return window.L.divIcon({ className: 'mp-icone', iconSize: [40, 40], iconAnchor: [20, 40], tooltipAnchor: [0, -38], html: '<span class="mp-destino">🏢</span>' });
  },
  enquadrar(m, pontos) {
    const v = pontos.filter(p => p && p[0] != null && p[1] != null);
    if (v.length === 1) m.setView(v[0], 15); else if (v.length) m.fitBounds(v, { padding: [64, 64], maxZoom: 16 });
  },

  // ---------- endereço -> ponto (Nominatim: no máximo 1 pedido por segundo) ----------
  _ultimo: 0,
  async _esperar() { const falta = this._ultimo + 1100 - Date.now(); if (falta > 0) await new Promise(r => setTimeout(r, falta)); this._ultimo = Date.now(); },
  textoEndereco(e) {
    if (!e) return '';
    const rua = [e.logradouro, e.numero].filter(Boolean).join(', ');
    return [rua, e.bairro, e.cidade && e.uf ? `${e.cidade} - ${e.uf}` : e.cidade || e.uf, e.cep].filter(Boolean).join(', ') || e.texto || '';
  },
  async geocodificar(e) {
    const tentativas = [];
    if (e.logradouro && e.cidade) tentativas.push({ street: [e.numero, e.logradouro].filter(Boolean).join(' '), city: e.cidade, state: e.uf || '', postalcode: (e.cep || '').replace(/\D/g, '') });
    if (e.texto) tentativas.push({ q: e.texto });
    if (e.cep) tentativas.push({ postalcode: e.cep.replace(/\D/g, ''), country: 'Brasil' });
    if (e.cidade) tentativas.push({ city: e.cidade, state: e.uf || '' });
    for (const t of tentativas) {
      await this._esperar();
      const qs = new URLSearchParams({ format: 'jsonv2', limit: '1', countrycodes: 'br', 'accept-language': 'pt-BR', ...Object.fromEntries(Object.entries(t).filter(([, v]) => v)) });
      try {
        const r = await fetch('https://nominatim.openstreetmap.org/search?' + qs, { headers: { Accept: 'application/json' } });
        if (!r.ok) continue;
        const l = await r.json();
        if (l[0]) return { lat: +l[0].lat, lng: +l[0].lon, aprox: !t.street };
      } catch { /* tenta a próxima forma */ }
    }
    return null;
  },

  // ---------- rotas pelas ruas (OSRM) ----------
  OSRM: 'https://router.project-osrm.org',
  _coords: pts => pts.map(p => `${(+p.lng).toFixed(6)},${(+p.lat).toFixed(6)}`).join(';'),
  async _osrm(caminho) {
    const r = await fetch(this.OSRM + caminho);
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.code !== 'Ok') throw new Error('Não consegui calcular a rota agora (serviço de mapas). Tente de novo em instantes.');
    return j;
  },
  // rota na ordem dada: { distancia, duracao, geometria: [[lng,lat]...], trechos: [{distancia, duracao}] }
  async rota(pts) {
    if (pts.length < 2) return { distancia: 0, duracao: 0, geometria: pts.map(p => [p.lng, p.lat]), trechos: [] };
    const j = await this._osrm(`/route/v1/driving/${this._coords(pts)}?overview=full&geometries=geojson&steps=false`);
    const rt = j.routes[0];
    return { distancia: Math.round(rt.distance), duracao: Math.round(rt.duration), geometria: rt.geometry.coordinates, trechos: rt.legs.map(l => ({ distancia: l.distance, duracao: l.duration })) };
  },
  // melhor ordem das paradas; com início (onde o motorista está) a rota sai dele. Devolve os índices das paradas na ordem.
  async ordenar(paradas, inicio) {
    if (paradas.length < 2) return paradas.map((_, i) => i);
    if (inicio) {
      const j = await this._osrm(`/trip/v1/driving/${this._coords([inicio, ...paradas])}?source=first&roundtrip=false&destination=any&overview=false`);
      return paradas.map((_, i) => i).sort((a, b) => j.waypoints[a + 1].waypoint_index - j.waypoints[b + 1].waypoint_index);
    }
    // sem início: volta completa e tira o trecho mais longo (começa logo depois dele)
    const j = await this._osrm(`/trip/v1/driving/${this._coords(paradas)}?roundtrip=true&overview=false`);
    const ciclo = paradas.map((_, i) => i).sort((a, b) => j.waypoints[a].waypoint_index - j.waypoints[b].waypoint_index);
    const legs = j.trips[0].legs; let maior = 0;
    legs.forEach((l, i) => { if (l.distance > legs[maior].distance) maior = i; });
    return [...ciclo.slice(maior + 1), ...ciclo.slice(0, maior + 1)];
  },
  // planos: "rapida" (melhor ordem de todas) e "prioridade" (as prioritárias primeiro, depois as outras)
  async planejar(paradas, inicio, modo) {
    let ordem;
    if (modo === 'prioridade' && paradas.some(p => p.prioridade) && paradas.some(p => !p.prioridade)) {
      const pri = paradas.map((p, i) => i).filter(i => paradas[i].prioridade), resto = paradas.map((p, i) => i).filter(i => !paradas[i].prioridade);
      const o1 = (await this.ordenar(pri.map(i => paradas[i]), inicio)).map(k => pri[k]);
      const ultimo = paradas[o1[o1.length - 1]];
      const o2 = (await this.ordenar(resto.map(i => paradas[i]), ultimo)).map(k => resto[k]);
      ordem = [...o1, ...o2];
    } else ordem = await this.ordenar(paradas, inicio);
    const seq = ordem.map(i => paradas[i]);
    const rt = await this.rota(inicio ? [inicio, ...seq] : seq);
    return { modo, ordem, ...rt };
  },
  km: m => m == null ? '—' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`,
  tempo: s => { if (s == null) return '—'; const min = Math.round(s / 60); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`; },
  // link de navegação (abre o Google Maps ou Waze no celular)
  navegar: p => `https://www.google.com/maps/dir/?api=1&destination=${(+p.lat).toFixed(6)},${(+p.lng).toFixed(6)}&travelmode=driving`,
};

// ---------- Localização do aparelho (app dos técnicos e motoristas) ----------
// No app Android, o serviço do aparelho manda a localização mesmo com a tela desligada; no navegador, só com a tela aberta.
const Gps = {
  vigia: null, ultimoEnvio: 0, modo: null,
  // app instalado sem a localização (versão antiga, até 1.0.8): precisa atualizar
  appAntigo: () => !!window.AssisPrintNativo && typeof window.AssisPrintNativo.gpsLigar !== 'function',
  avisoAtualizar: () => Gps.appAntigo() ? `<div class="card card-pad en-aviso"><b>Atualize o aplicativo para a localização funcionar</b>
    <span class="small">Esta versão do AssisPrint Técnicos não manda a sua localização, e o cliente e a Logística não veem você no mapa. Baixe a versão nova, instale por cima e permita a localização quando o app pedir.</span>
    <a class="btn btn-primario" href="https://github.com/axioninfraestrutura-cyber/assistech-gestao-comercial/releases/latest/download/AssisPrint-Tecnicos.apk">Baixar a versão nova</a></div>` : '',
  ligar(modo = 'trabalho') {
    const nat = window.AssisPrintNativo;
    if (nat && nat.gpsLigar) { try { nat.gpsLigar(modo); this.modo = modo; return; } catch { /* app antigo: usa o da tela */ } }
    if (!navigator.geolocation || this.vigia !== null) { this.modo = modo; return; }
    this.modo = modo;
    this.vigia = navigator.geolocation.watchPosition(p => {
      const intervalo = this.modo === 'rota' ? 15000 : 60000;
      if (Date.now() - this.ultimoEnvio < intervalo) return;
      this.ultimoEnvio = Date.now();
      sb.rpc('loc_enviar_logado', { p_lat: p.coords.latitude, p_lng: p.coords.longitude, p_precisao: p.coords.accuracy }).then(() => {}, () => {});
    }, () => {}, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  },
  desligar() {
    const nat = window.AssisPrintNativo;
    if (nat && nat.gpsDesligar) try { nat.gpsDesligar(); } catch { }
    if (this.vigia !== null) { navigator.geolocation.clearWatch(this.vigia); this.vigia = null; }
    this.modo = null;
  },
  // posição atual (para refazer a rota a partir de onde o motorista está)
  agora(espera = 15000) {
    return new Promise(ok => {
      if (!navigator.geolocation) return ok(null);
      navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { enableHighAccuracy: true, timeout: espera, maximumAge: 30000 });
    });
  },
};
