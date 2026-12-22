#!/bin/bash
# AssisPrint Agente para macOS e Linux (Assistech)
#
# Um só arquivo: instala, coleta e remove. Faz o inventário deste computador (Parque de TI / "Meus equipamentos")
# e, se marcado, procura as impressoras da rede (SNMP) para ler contadores, status e níveis de toner.
# Roda em segundo plano a cada 15 minutos (launchd no Mac, systemd ou cron no Linux), como administrador.
#
# Instalar (no Terminal):
#   curl -fsSL https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/assisprint/agente/assisprint-agente.sh -o /tmp/assisprint-agente.sh
#   sudo bash /tmp/assisprint-agente.sh instalar --chave AP-XXXX-XXXX-XXXX
# Opções da instalação: --impressoras sim|nao   --sem-inventario   --aceito (termo já aceito, para instalação em massa)
#                       --comunidade public (SNMP)
# Outros comandos: sudo bash assisprint-agente.sh testar | status | atualizar | remover --chave AP-XXXX-XXXX-XXXX
#
# Funciona no bash 3.2 do macOS: sem vetores associativos e sem ${x^^}.

VERSAO='1.0.0'
URL_PADRAO='https://oixkzrwjpxxlhuymethx.supabase.co'
URL_SCRIPT='https://axioninfraestrutura-cyber.github.io/assistech-gestao-comercial/assisprint/agente/assisprint-agente.sh'
TERMO_VERSAO='1.0 (dez/2026)'
PASTA='/opt/assisprint'
CFG="$PASTA/config"
LOG="$PASTA/agente.log"
ESTADO="$PASTA/inventario-estado"
ROTULO='br.com.assistech.assisprint-agente'
HORAS_COMPLETO=6
SO=$(uname -s)
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH"
export LC_ALL=C

# ============================== Utilidades ==============================
INTERATIVO=''
diga() { printf '%s\n' "$*"; }
log() {
  [ -d "$PASTA" ] && printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG" 2>/dev/null
  [ -n "$INTERATIVO" ] && printf '%s\n' "$*"
  return 0
}
tem() { command -v "$1" >/dev/null 2>&1; }
agora_iso() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }
iso_epoch() {
  [ -z "$1" ] && return
  if [ "$SO" = Darwin ]; then date -u -r "$1" '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null; else date -u -d "@$1" '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null; fi
}
mtime() { if [ "$SO" = Darwin ]; then stat -f %m "$1" 2>/dev/null; else stat -c %Y "$1" 2>/dev/null; fi; }

# JSON: js = texto, jn = número, jb = verdadeiro/falso, o = objeto (pares nome valor), a = lista
js() {
  local t
  t=$(printf '%s' "$1" | tr '\t\r\n' '   ' | tr -d '\000-\037' | sed -e 's/^ *//' -e 's/ *$//' -e 's/\\/\\\\/g' -e 's/"/\\"/g')
  if [ -z "$t" ]; then printf 'null'; else printf '"%s"' "$t"; fi
}
jn() { awk -v v="$1" 'BEGIN { if (v ~ /^-?[0-9]+(\.[0-9]+)?$/) printf "%s", v + 0; else printf "null" }'; }
jb() { case "$1" in 1|sim|yes|true|on) printf 'true' ;; 0|nao|no|false|off) printf 'false' ;; *) printf 'null' ;; esac; }
o() { local s='' ; while [ $# -gt 1 ]; do s="${s:+$s,}\"$1\":$2"; shift 2; done; printf '{%s}' "$s"; }
a() { local s='' x; for x in "$@"; do [ -n "$x" ] && s="${s:+$s,}$x"; done; printf '[%s]' "$s"; }
# linhas de um arquivo (cada uma já em JSON) -> lista
lista_arq() { if [ -s "$1" ]; then printf '[%s]' "$(paste -sd, "$1")"; else printf '[]'; fi; }
gb() { awk -v b="$1" 'BEGIN { if (b ~ /^[0-9]+(\.[0-9]+)?$/ && b > 0) printf "%.1f", b / 1073741824 }'; }
ler() { [ -r "$1" ] && tr -d '\000' < "$1" 2>/dev/null | head -c 300 | tr '\n' ' ' | sed 's/ *$//'; }
limpo() {
  local t; t=$(printf '%s' "$1" | tr -s ' \t' '  ' | sed -e 's/^ *//' -e 's/ *$//')
  printf '%s' "$t" | grep -Eiq '^(to be filled by o\.?e\.?m\.?|default string|system (serial number|product name|manufacturer|version)|none|0+|not applicable|n/?a|invalid|chassis serial number|123456789|not specified|unknown)$' && return
  printf '%s' "$t"
}
maiusc() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }

TMP=''
limpar_tmp() { [ -n "$TMP" ] && rm -rf "$TMP"; }
criar_tmp() { TMP=$(mktemp -d "${TMPDIR:-/tmp}/assisprint.XXXXXX") || exit 1; trap limpar_tmp EXIT; }

# POST para uma função do AssisPrint: post funcao arquivo_json -> COD (status HTTP) e RESP (corpo)
COD=''; RESP=''
post() {
  local h=()
  [ -n "$TOKEN" ] && h=(-H "x-agente-token: $TOKEN")
  COD=$(curl -sS --max-time 90 -o "$TMP/resp" -w '%{http_code}' -X POST "${URL%/}/functions/v1/$1" \
    -H 'Content-Type: application/json; charset=utf-8' "${h[@]}" --data-binary @"$2" 2>"$TMP/curl-erro") || COD=000
  RESP=$(cat "$TMP/resp" 2>/dev/null)
  [ "$COD" = 000 ] && RESP="{\"erro\":$(js "Sem conexão com o AssisPrint: $(head -c 200 "$TMP/curl-erro")")}"
  return 0
}
campo() { printf '%s' "$RESP" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1; }
erro_resp() { local e; e=$(campo erro); [ -n "$e" ] && printf '%s' "$e" || printf 'resposta %s do servidor' "$COD"; }

id_maquina() {
  local u
  if [ "$SO" = Darwin ]; then
    u=$(ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | awk -F'"' '/IOPlatformUUID/ { print $4; exit }')
    [ -n "$u" ] && { printf 'mac:%s' "$u"; return; }
  else
    for f in /etc/machine-id /var/lib/dbus/machine-id; do
      [ -s "$f" ] && { printf 'lnx:%s' "$(tr -d ' \n' < "$f")"; return; }
    done
  fi
  printf 'nome:%s' "$(hostname)"
}
nome_pc() {
  local n=''
  [ "$SO" = Darwin ] && n=$(scutil --get ComputerName 2>/dev/null)
  [ -z "$n" ] && n=$(hostname -s 2>/dev/null || hostname)
  printf '%s' "$n"
}

# ============================== Inventário: macOS ==============================
sp_json() { system_profiler "$1" -json 2>/dev/null; }
# valor de uma chave num JSON simples (primeira ocorrência)
jval() { printf '%s' "$2" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1; }

mac_coletar() {
  local hw; hw=$(sp_json SPHardwareDataType)
  NOME_MAQ=$(jval machine_name "$hw"); local ident; ident=$(sysctl -n hw.model 2>/dev/null)
  MARCA='Apple'; MODELO="${NOME_MAQ:-Mac}${ident:+ ($ident)}"
  SERIE=$(ioreg -rd1 -c IOPlatformExpertDevice 2>/dev/null | awk -F'"' '/IOPlatformSerialNumber/ { print $4; exit }')
  case "$NOME_MAQ" in *Book*) TIPO=notebook ;; *iMac*) TIPO=all_in_one ;; *) TIPO=desktop ;; esac
  local v nome; v=$(sw_vers -productVersion 2>/dev/null)
  case "${v%%.*}" in 11) nome='Big Sur' ;; 12) nome='Monterey' ;; 13) nome='Ventura' ;; 14) nome='Sonoma' ;; 15) nome='Sequoia' ;; 26) nome='Tahoe' ;; *) nome='' ;; esac
  SO_TXT="macOS $v${nome:+ $nome}"; SO_VERSAO="$v"; SO_BUILD=$(sw_vers -buildVersion 2>/dev/null); SO_NOME="macOS${nome:+ $nome}"
  CPU=$(sysctl -n machdep.cpu.brand_string 2>/dev/null)
  RAM_B=$(sysctl -n hw.memsize 2>/dev/null)
  DISCO_B=$(diskutil info -plist disk0 2>/dev/null | plutil -extract TotalSize raw - 2>/dev/null)
  [ -z "$DISCO_B" ] && DISCO_B=$(df -k / | awk 'NR==2 { printf "%.0f\n", $2 * 1024 }')
  local bt; bt=$(sysctl -n kern.boottime 2>/dev/null | sed -n 's/.*sec = \([0-9]*\).*/\1/p'); LIGADO=$(iso_epoch "$bt")
  # sessão: quem está na tela, há quanto tempo sem mexer e se a tela está bloqueada
  USUARIO=$(stat -f %Su /dev/console 2>/dev/null); [ "$USUARIO" = root ] && USUARIO=''
  if [ -n "$USUARIO" ]; then
    OCIOSO=$(ioreg -c IOHIDSystem 2>/dev/null | awk '/HIDIdleTime/ { printf "%d", $NF / 1000000000; exit }')
    SESSAO=ativo; ioreg -n Root -d1 2>/dev/null | grep -q 'CGSSessionScreenIsLocked' && SESSAO=bloqueado
  fi
  # rede
  local rt; rt=$(route -n get default 2>/dev/null)
  IFACE=$(printf '%s' "$rt" | awk '/interface:/ { print $2; exit }'); GATEWAY=$(printf '%s' "$rt" | awk '/gateway:/ { print $2; exit }')
  [ -n "$IFACE" ] && { IP=$(ipconfig getifaddr "$IFACE" 2>/dev/null); MAC=$(ifconfig "$IFACE" 2>/dev/null | awk '/ether / { print $2; exit }'); }
  DNS=$(scutil --dns 2>/dev/null | awk '/nameserver\[/ { print $3 }' | awk '!v[$0]++' | head -3 | paste -sd, - | sed 's/,/, /g')
  local wdev; wdev=$(networksetup -listallhardwareports 2>/dev/null | awk '/Hardware Port: (Wi-Fi|AirPort)/ { getline; print $2; exit }')
  CONEXAO=Cabo
  if [ -n "$wdev" ] && [ "$wdev" = "$IFACE" ]; then
    CONEXAO=Wi-Fi
    WIFI=$(ipconfig getsummary "$wdev" 2>/dev/null | awk -F' SSID : ' '/ SSID : / { print $2; exit }')
    [ -z "$WIFI" ] && WIFI=$(networksetup -getairportnetwork "$wdev" 2>/dev/null | sed -n 's/^Current Wi-Fi Network: //p')
  fi
  # uso agora
  CPU_PCT=$(top -l 2 -n 0 -s 1 2>/dev/null | awk '/CPU usage/ { for (i = 1; i <= NF; i++) if ($i ~ /idle/) id = $(i-1) } END { gsub(/%/, "", id); if (id != "") printf "%d", 100 - id + 0.5 }')
  RAM_PCT=$(vm_stat 2>/dev/null | awk -v tot="$RAM_B" '/page size of/ { for (i = 1; i <= NF; i++) if ($i == "of") ps = $(i+1) }
    /Pages active/ { gsub(/\./, "", $NF); u += $NF } /Pages wired/ { gsub(/\./, "", $NF); u += $NF } /occupied by compressor/ { gsub(/\./, "", $NF); u += $NF }
    END { if (tot > 0 && ps > 0) printf "%d", 100 * u * ps / tot + 0.5 }')
  local raiz=/; [ -d /System/Volumes/Data ] && raiz=/System/Volumes/Data
  read -r D_TOT D_LIVRE <<EOF
$(df -k "$raiz" | awk 'NR==2 { printf "%.0f %.0f\n", $2 * 1024, $4 * 1024 }')
EOF
  local pb; pb=$(pmset -g batt 2>/dev/null)
  BAT_PCT=$(printf '%s' "$pb" | sed -n 's/.*[^0-9]\([0-9][0-9]*\)%;.*/\1/p' | head -1)
  [ -n "$BAT_PCT" ] && { printf '%s' "$pb" | grep -q "AC Power" && NA_TOMADA=1 || NA_TOMADA=0; }
}

mac_completo() {
  local hw disp pw
  hw=$(sp_json SPHardwareDataType)
  local cores threads mhz
  cores=$(sysctl -n hw.physicalcpu 2>/dev/null); threads=$(sysctl -n hw.logicalcpu 2>/dev/null)
  mhz=$(sysctl -n hw.cpufrequency_max 2>/dev/null); [ -n "$mhz" ] && mhz=$((mhz / 1000000))
  local fuso; fuso=$(readlink /etc/localtime 2>/dev/null | sed 's#.*zoneinfo/##')
  SPEC_SISTEMA=$(o nome "$(js "$SO_NOME")" versao "$(js "$SO_VERSAO")" build "$(js "$SO_BUILD")" arquitetura "$(js "$(uname -m)")" fuso "$(js "$fuso")")
  SPEC_BIOS=$(o fabricante '"Apple"' versao "$(js "$(jval boot_rom_version "$hw")")" uefi true)
  SPEC_PLACA='null'
  SPEC_CPU=$(a "$(o nome "$(js "$CPU")" nucleos "$(jn "$cores")" threads "$(jn "$threads")" mhz "$(jn "$mhz")")")
  SPEC_MEM=$(o total_gb "$(jn "$(gb "$RAM_B")")" pentes '[]')
  # discos internos
  : > "$TMP/discos"
  for d in $(diskutil list internal physical 2>/dev/null | awk '/^\/dev\/disk/ { sub("/dev/", "", $1); print $1 }'); do
    local inf; inf=$(diskutil info "$d" 2>/dev/null)
    local mod tam ssd prot
    mod=$(printf '%s' "$inf" | sed -n 's/^ *Device \/ Media Name: *//p' | head -1)
    tam=$(printf '%s' "$inf" | sed -n 's/^ *Disk Size:.*(\([0-9]*\) Bytes).*/\1/p' | head -1)
    ssd=$(printf '%s' "$inf" | sed -n 's/^ *Solid State: *//p' | head -1)
    prot=$(printf '%s' "$inf" | sed -n 's/^ *Protocol: *//p' | head -1)
    [ "$ssd" = Yes ] && ssd=SSD || ssd=HD
    o modelo "$(js "$mod")" gb "$(jn "$(gb "$tam")")" tipo "$(js "$ssd")" interface "$(js "$prot")" >> "$TMP/discos"; echo >> "$TMP/discos"
  done
  SPEC_DISCOS=$(grep -v '^$' "$TMP/discos" > "$TMP/discos2"; lista_arq "$TMP/discos2")
  : > "$TMP/vols"
  df -k 2>/dev/null | awk 'NR > 1 && ($NF == "/" || $NF == "/System/Volumes/Data" || $NF ~ /^\/Volumes\//) { printf "%.0f %.0f %s\n", $2 * 1024, $4 * 1024, $NF }' | while read -r t l m; do
    o letra "$(js "$m")" gb "$(jn "$(gb "$t")")" livre_gb "$(jn "$(gb "$l")")" sistema_arquivos '"APFS"' >> "$TMP/vols"; echo >> "$TMP/vols"
  done
  grep -v '^$' "$TMP/vols" > "$TMP/vols2"; SPEC_VOLS=$(lista_arq "$TMP/vols2")
  disp=$(sp_json SPDisplaysDataType)
  : > "$TMP/video"
  printf '%s' "$disp" | sed -n 's/.*"sppci_model"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | while read -r n; do o nome "$(js "$n")" >> "$TMP/video"; echo >> "$TMP/video"; done
  grep -v '^$' "$TMP/video" > "$TMP/video2"; SPEC_VIDEO=$(lista_arq "$TMP/video2")
  SPEC_BAT='null'
  if [ "$TIPO" = notebook ]; then
    pw=$(sp_json SPPowerDataType)
    local ciclos saude
    ciclos=$(printf '%s' "$pw" | sed -n 's/.*"sppower_battery_cycle_count"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p' | head -1)
    saude=$(printf '%s' "$pw" | sed -n 's/.*"sppower_battery_health_maximum_capacity"[[:space:]]*:[[:space:]]*"\([0-9]*\)%".*/\1/p' | head -1)
    SPEC_BAT=$(o nome '"Bateria interna"' saude_pct "$(jn "$saude")" ciclos "$(jn "$ciclos")")
  fi
  : > "$TMP/nics"
  networksetup -listallhardwareports 2>/dev/null | awk '/^Hardware Port:/ { sub(/^Hardware Port: /, ""); n = $0 } /^Device:/ { d = $2 } /^Ethernet Address:/ { print d "\t" $3 "\t" n }' |
  while IFS="$(printf '\t')" read -r d m n; do
    local con=false; ifconfig "$d" 2>/dev/null | grep -q 'status: active' && con=true
    o nome "$(js "$n ($d)")" mac "$(js "$m")" conectada "$con" >> "$TMP/nics"; echo >> "$TMP/nics"
  done
  grep -v '^$' "$TMP/nics" > "$TMP/nics2"; SPEC_NICS=$(lista_arq "$TMP/nics2")
  # segurança
  local fw fv sip gk
  fw=$(/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate 2>/dev/null | grep -qi 'enabled' && echo true || echo false)
  fv=$(fdesetup status 2>/dev/null | grep -q 'FileVault is On' && echo Ligado || echo Desligado)
  sip=$(csrutil status 2>/dev/null | grep -qi 'enabled' && echo true || echo false)
  gk=$(spctl --status 2>/dev/null | grep -q 'enabled' && echo true || echo false)
  local av='[]'
  [ -d /Library/Apple/System/Library/CoreServices/XProtect.bundle ] && av="[$(o nome '"XProtect (proteção do macOS)"' ligado true atualizado true)]"
  local upd; upd=$(mtime /Library/Receipts/InstallHistory.plist)
  SPEC_SEG=$(o antivirus "$av" firewall "[$(o perfil '"macOS"' ligado "$fw")]" bitlocker "$(js "$fv")" criptografia '"FileVault"' secure_boot "$sip" gatekeeper "$gk" ultima_atualizacao "$(js "$(iso_epoch "$upd")")")
  # programas instalados (pasta Aplicativos)
  : > "$TMP/progs"
  for app in /Applications/*.app /Applications/Utilities/*.app; do
    [ -d "$app" ] || continue
    local nm ver dt
    nm=$(basename "$app" .app)
    ver=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist" 2>/dev/null)
    dt=$(stat -f %SB -t %Y-%m-%d "$app" 2>/dev/null)
    o nome "$(js "$nm")" versao "$(js "$ver")" editora null instalado "$(js "$dt")" >> "$TMP/progs"; echo >> "$TMP/progs"
  done
  grep -v '^$' "$TMP/progs" | head -600 > "$TMP/progs2"; SPEC_PROGS=$(lista_arq "$TMP/progs2")
  : > "$TMP/usu"
  dscl . list /Users UniqueID 2>/dev/null | awk '$2 >= 500 && $1 !~ /^_/ { print $1 }' | while read -r u; do
    o nome "$(js "$u")" ultimo_uso "$(js "$(iso_epoch "$(mtime "/Users/$u")")")" >> "$TMP/usu"; echo >> "$TMP/usu"
  done
  grep -v '^$' "$TMP/usu" > "$TMP/usu2"; SPEC_USU=$(lista_arq "$TMP/usu2")
}

# ============================== Inventário: Linux ==============================
dmi() { limpo "$(ler "/sys/class/dmi/id/$1")"; }
lin_coletar() {
  local vend prod ver
  vend=$(dmi sys_vendor); prod=$(dmi product_name); ver=$(dmi product_version)
  case "$vend" in LENOVO) MARCA=Lenovo; [ -n "$ver" ] && prod="$ver ($prod)" ;; 'Dell Inc.'*) MARCA=Dell ;; Hewlett-Packard|'HP Inc.'*|HP) MARCA=HP ;; ASUSTeK*) MARCA=ASUS ;; *) MARCA="$vend" ;; esac
  MODELO="$prod"; [ -n "$MARCA" ] && MODELO=$(printf '%s' "$MODELO" | sed "s/^$MARCA  *//")
  SERIE=$(dmi product_serial)
  TIPO=desktop
  case "$(ler /sys/class/dmi/id/chassis_type)" in 8|9|10|11|12|14|18|21|31|32) TIPO=notebook ;; 13) TIPO=all_in_one ;; 30) TIPO=tablet ;; 17|23|25|28|29) TIPO=servidor ;; esac
  local pretty; pretty=$(. /etc/os-release 2>/dev/null; printf '%s' "${PRETTY_NAME:-$NAME $VERSION}")
  SO_TXT="${pretty:-Linux}"; SO_NOME="$SO_TXT"; SO_VERSAO=$(. /etc/os-release 2>/dev/null; printf '%s' "$VERSION_ID"); SO_BUILD=$(uname -r)
  CPU=$(awk -F': *' '/^model name/ { print $2; exit }' /proc/cpuinfo 2>/dev/null)
  [ -z "$CPU" ] && tem lscpu && CPU=$(lscpu 2>/dev/null | sed -n 's/^Model name: *//p' | head -1)
  RAM_B=$(awk '/^MemTotal:/ { printf "%.0f\n", $2 * 1024 }' /proc/meminfo)
  DISCO_B=0
  if tem lsblk; then DISCO_B=$(lsblk -b -d -n -o NAME,SIZE,TYPE 2>/dev/null | awk '$3 == "disk" && $1 !~ /^(loop|zram|ram|sr|fd)/ { s += $2 } END { printf "%.0f", s }'); fi
  local bt; bt=$(awk '/^btime/ { print $2 }' /proc/stat); LIGADO=$(iso_epoch "$bt")
  # sessão (systemd-logind): usuário da tela, ociosidade e bloqueio
  USUARIO=''; SESSAO=''; OCIOSO=''
  if tem loginctl; then
    local s info nm ty act idle since lock cls
    for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk '{ print $1 }'); do
      info=$(loginctl show-session "$s" -p Name -p Type -p Active -p IdleHint -p IdleSinceHint -p LockedHint -p Class 2>/dev/null)
      cls=$(printf '%s\n' "$info" | sed -n 's/^Class=//p'); [ "$cls" = user ] || continue
      nm=$(printf '%s\n' "$info" | sed -n 's/^Name=//p'); ty=$(printf '%s\n' "$info" | sed -n 's/^Type=//p'); act=$(printf '%s\n' "$info" | sed -n 's/^Active=//p')
      [ -n "$USUARIO" ] && ! { [ "$act" = yes ] && [ "$ty" != tty ]; } && continue
      USUARIO="$nm"; idle=$(printf '%s\n' "$info" | sed -n 's/^IdleHint=//p'); since=$(printf '%s\n' "$info" | sed -n 's/^IdleSinceHint=//p'); lock=$(printf '%s\n' "$info" | sed -n 's/^LockedHint=//p')
      SESSAO=ativo; [ "$act" = yes ] || SESSAO=desconectado; [ "$lock" = yes ] && SESSAO=bloqueado
      OCIOSO=0; [ "$idle" = yes ] && [ -n "$since" ] && [ "$since" -gt 0 ] 2>/dev/null && OCIOSO=$(( $(date +%s) - since / 1000000 ))
    done
  fi
  [ -z "$USUARIO" ] && USUARIO=$(who 2>/dev/null | awk 'NR == 1 { print $1 }') && [ -n "$USUARIO" ] && SESSAO=ativo
  # rede
  local rt; rt=$(ip route show default 2>/dev/null | head -1)
  IFACE=$(printf '%s' "$rt" | awk '{ for (i = 1; i <= NF; i++) if ($i == "dev") print $(i+1) }'); GATEWAY=$(printf '%s' "$rt" | awk '{ for (i = 1; i <= NF; i++) if ($i == "via") print $(i+1) }')
  if [ -n "$IFACE" ]; then
    IP=$(ip -4 -o addr show dev "$IFACE" 2>/dev/null | awk '{ print $4 }' | cut -d/ -f1 | head -1); MAC=$(ler "/sys/class/net/$IFACE/address")
  fi
  DNS=$(awk '/^nameserver/ { print $2 }' /etc/resolv.conf 2>/dev/null | head -3 | paste -sd, - | sed 's/,/, /g')
  CONEXAO=Cabo
  if [ -n "$IFACE" ] && [ -d "/sys/class/net/$IFACE/wireless" ]; then
    CONEXAO=Wi-Fi
    tem iwgetid && WIFI=$(iwgetid -r 2>/dev/null)
    [ -z "$WIFI" ] && tem nmcli && WIFI=$(nmcli -t -f active,ssid dev wifi 2>/dev/null | sed -n 's/^yes://p' | head -1)
  fi
  # uso agora
  local a1 b1 c1 d1 e1 f1 g1 h1 a2 b2 c2 d2 e2 f2 g2 h2 x
  read -r x a1 b1 c1 d1 e1 f1 g1 h1 x < /proc/stat; sleep 1; read -r x a2 b2 c2 d2 e2 f2 g2 h2 x < /proc/stat
  local tt=$(( (a2+b2+c2+d2+e2+f2+g2+h2) - (a1+b1+c1+d1+e1+f1+g1+h1) )) ti=$(( (d2+e2) - (d1+e1) ))
  [ "$tt" -gt 0 ] && CPU_PCT=$(( 100 * (tt - ti) / tt ))
  RAM_PCT=$(awk '/^MemTotal:/ { t = $2 } /^MemAvailable:/ { l = $2; av = 1 } /^(MemFree|Buffers|Cached):/ { f += $2 } END { if (!av) l = f; if (t > 0) printf "%d", 100 * (1 - l / t) + 0.5 }' /proc/meminfo)
  read -r D_TOT D_LIVRE <<EOF
$(df -kP / | awk 'NR==2 { printf "%.0f %.0f\n", $2 * 1024, $4 * 1024 }')
EOF
  local bat; bat=$(ls -d /sys/class/power_supply/BAT* 2>/dev/null | head -1)
  if [ -n "$bat" ]; then
    BAT_PCT=$(ler "$bat/capacity"); NA_TOMADA=0
    for ac in /sys/class/power_supply/A* /sys/class/power_supply/*AC*; do [ "$(ler "$ac/online")" = 1 ] && NA_TOMADA=1; done
  fi
}

lin_completo() {
  local fuso; fuso=$(readlink /etc/localtime 2>/dev/null | sed 's#.*zoneinfo/##')
  SPEC_SISTEMA=$(o nome "$(js "$SO_NOME")" versao "$(js "$SO_VERSAO")" build "$(js "$SO_BUILD")" arquitetura "$(js "$(uname -m)")" fuso "$(js "$fuso")")
  local uefi=false; [ -d /sys/firmware/efi ] && uefi=true
  SPEC_BIOS=$(o fabricante "$(js "$(dmi bios_vendor)")" versao "$(js "$(dmi bios_version)")" data "$(js "$(dmi bios_date)")" uefi "$uefi")
  SPEC_PLACA=$(o fabricante "$(js "$(dmi board_vendor)")" modelo "$(js "$(dmi board_name)")" serie "$(js "$(dmi board_serial)")")
  local cores threads mhz soq
  threads=$(nproc 2>/dev/null)
  if tem lscpu; then
    local l; l=$(lscpu 2>/dev/null)
    cores=$(printf '%s\n' "$l" | awk -F': *' '/^Core\(s\) per socket/ { c = $2 } /^Socket\(s\)/ { s = $2 } END { if (c && s) print c * s }')
    mhz=$(printf '%s\n' "$l" | awk -F': *' '/^CPU max MHz/ { printf "%d", $2 }')
  fi
  SPEC_CPU=$(a "$(o nome "$(js "$CPU")" nucleos "$(jn "$cores")" threads "$(jn "$threads")" mhz "$(jn "$mhz")")")
  # pentes de memória (dmidecode, quando instalado)
  : > "$TMP/pentes"
  if tem dmidecode; then
    dmidecode -t memory 2>/dev/null | awk -F': *' '
      function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); return s }
      function q(s) { return (s == "" || s ~ /^(Unknown|Not Specified|None|NO DIMM)$/) ? "null" : "\"" esc(s) "\"" }
      function sai() { if (dev && tam > 0) printf "{\"slot\":%s,\"gb\":%s,\"tipo\":%s,\"mhz\":%s,\"fabricante\":%s,\"peca\":%s}\n", q(loc), tam, q(tp), (vel ~ /^[0-9]+$/ ? vel : "null"), q(fab), q(pn) }
      /^Memory Device/ { sai(); dev = 1; tam = 0; loc = tp = vel = fab = pn = ""; next }
      /^Handle/ { sai(); dev = 0 }
      dev && /^\tSize:/ { if ($2 ~ /GB/) tam = $2 + 0; else if ($2 ~ /MB/) tam = ($2 + 0) / 1024 }
      dev && /^\tLocator:/ { loc = $2 } dev && /^\tType:/ { tp = $2 } dev && /^\tManufacturer:/ { fab = $2 } dev && /^\tPart Number:/ { pn = $2; gsub(/ +$/, "", pn) }
      dev && /^\t(Configured Memory Speed|Configured Clock Speed):/ { split($2, v, " "); vel = v[1] }
      END { sai() }' > "$TMP/pentes"
  fi
  SPEC_MEM=$(o total_gb "$(jn "$(gb "$RAM_B")")" pentes "$(lista_arq "$TMP/pentes")")
  : > "$TMP/discos"
  if tem lsblk; then
    lsblk -b -d -n -P -o NAME,SIZE,TYPE,ROTA,MODEL,TRAN,SERIAL 2>/dev/null | awk '
      function v(k,   r) { if (match($0, k "=\"[^\"]*\"")) { r = substr($0, RSTART + length(k) + 2, RLENGTH - length(k) - 3); gsub(/\\/, "\\\\", r); gsub(/"/, "\\\"", r); gsub(/ +$/, "", r); return r } return "" }
      function q(s) { return s == "" ? "null" : "\"" s "\"" }
      v("TYPE") == "disk" && v("NAME") !~ /^(loop|zram|ram|sr|fd)/ {
        tp = v("ROTA") == "1" ? "HD" : "SSD"; if (v("NAME") ~ /^nvme/) tp = "SSD"
        printf "{\"modelo\":%s,\"gb\":%.1f,\"tipo\":\"%s\",\"interface\":%s,\"serie\":%s}\n", q(v("MODEL")), v("SIZE") / 1073741824, tp, q(toupper(v("TRAN"))), q(v("SERIAL")) }' > "$TMP/discos"
  fi
  SPEC_DISCOS=$(lista_arq "$TMP/discos")
  df -kPT -x tmpfs -x devtmpfs -x squashfs -x overlay -x efivarfs 2>/dev/null | awk 'NR > 1 && $1 ~ /^\// && $7 !~ /^\/(boot|snap)/ {
      m = $7; gsub(/"/, "", m); printf "{\"letra\":\"%s\",\"gb\":%.1f,\"livre_gb\":%.1f,\"sistema_arquivos\":\"%s\"}\n", m, $3 / 1048576, $5 / 1048576, $2 }' > "$TMP/vols"
  SPEC_VOLS=$(lista_arq "$TMP/vols")
  : > "$TMP/video"
  tem lspci && lspci 2>/dev/null | grep -Ei 'vga|3d controller|display' | sed 's/^[^:]*: *[^:]*: *//' | while read -r n; do o nome "$(js "$n")" >> "$TMP/video"; echo >> "$TMP/video"; done
  grep -v '^$' "$TMP/video" > "$TMP/video2"; SPEC_VIDEO=$(lista_arq "$TMP/video2")
  SPEC_BAT='null'
  local bat; bat=$(ls -d /sys/class/power_supply/BAT* 2>/dev/null | head -1)
  if [ -n "$bat" ]; then
    local cheio proj saude
    cheio=$(ler "$bat/energy_full"); proj=$(ler "$bat/energy_full_design")
    [ -z "$cheio" ] && { cheio=$(ler "$bat/charge_full"); proj=$(ler "$bat/charge_full_design"); }
    saude=$(awk -v a="$cheio" -v p="$proj" 'BEGIN { if (a > 0 && p > 0) { s = 100 * a / p; if (s > 100) s = 100; printf "%d", s + 0.5 } }')
    SPEC_BAT=$(o nome "$(js "$(ler "$bat/model_name")")" saude_pct "$(jn "$saude")" ciclos "$(jn "$(ler "$bat/cycle_count")")")
  fi
  : > "$TMP/nics"
  for n in /sys/class/net/*; do
    [ -e "$n" ] || continue
    local d; d=$(basename "$n"); [ "$d" = lo ] && continue
    case "$(readlink -f "$n")" in */virtual/*) continue ;; esac
    local con=false vel; [ "$(ler "$n/operstate")" = up ] && con=true; vel=$(ler "$n/speed"); [ "${vel:-0}" -gt 0 ] 2>/dev/null || vel=''
    o nome "$(js "$d")" mac "$(js "$(ler "$n/address")")" conectada "$con" velocidade_mbps "$(jn "$vel")" >> "$TMP/nics"; echo >> "$TMP/nics"
  done
  grep -v '^$' "$TMP/nics" > "$TMP/nics2"; SPEC_NICS=$(lista_arq "$TMP/nics2")
  # segurança
  local fw=null fwn='' luks=Desligado sb=null upd='' rb=false
  if tem ufw; then fwn=ufw; ufw status 2>/dev/null | grep -qi 'Status: active' && fw=true || fw=false
  elif tem firewall-cmd; then fwn=firewalld; firewall-cmd --state 2>/dev/null | grep -q running && fw=true || fw=false
  elif tem nft; then fwn=nftables; [ -n "$(nft list ruleset 2>/dev/null | head -1)" ] && fw=true || fw=false; fi
  tem lsblk && lsblk -n -o TYPE 2>/dev/null | grep -q crypt && luks=Ligado
  tem mokutil && { mokutil --sb-state 2>/dev/null | grep -qi 'enabled' && sb=true || sb=false; }
  [ -f /var/run/reboot-required ] && rb=true
  if [ -f /var/lib/dpkg/status ]; then upd=$(iso_epoch "$(mtime /var/lib/dpkg/status)")
  elif tem rpm; then upd=$(iso_epoch "$(rpm -qa --qf '%{INSTALLTIME}\n' 2>/dev/null | sort -n | tail -1)"); fi
  local fwj='[]'; [ -n "$fwn" ] && fwj="[$(o perfil "$(js "$fwn")" ligado "$fw")]"
  SPEC_SEG=$(o antivirus '[]' firewall "$fwj" bitlocker "$(js "$luks")" criptografia '"LUKS"' secure_boot "$sb" reinicio_pendente "$rb" ultima_atualizacao "$(js "$upd")")
  # programas: aplicativos com ícone no menu (e a versão do pacote de onde vieram)
  : > "$TMP/progs"
  for f in /usr/share/applications/*.desktop /var/lib/flatpak/exports/share/applications/*.desktop /var/lib/snapd/desktop/applications/*.desktop; do
    [ -f "$f" ] || continue
    grep -qi '^NoDisplay=true' "$f" && continue
    local nm ver='' pk
    nm=$(sed -n 's/^Name=//p' "$f" | head -1); [ -z "$nm" ] && continue
    if tem dpkg-query; then pk=$(dpkg -S "$f" 2>/dev/null | head -1 | cut -d: -f1); [ -n "$pk" ] && ver=$(dpkg-query -W -f='${Version}' "$pk" 2>/dev/null)
    elif tem rpm; then ver=$(rpm -qf --qf '%{VERSION}' "$f" 2>/dev/null | grep -v 'not owned'); fi
    o nome "$(js "$nm")" versao "$(js "$ver")" editora null instalado "$(js "$(date -u -d "@$(mtime "$f")" +%Y-%m-%d 2>/dev/null)")" >> "$TMP/progs"; echo >> "$TMP/progs"
  done
  grep -v '^$' "$TMP/progs" | sort -u | head -600 > "$TMP/progs2"; SPEC_PROGS=$(lista_arq "$TMP/progs2")
  : > "$TMP/usu"
  getent passwd 2>/dev/null | awk -F: '$3 >= 1000 && $3 < 60000 { print $1 ":" $6 }' | while IFS=: read -r u h; do
    o nome "$(js "$u")" ultimo_uso "$(js "$(iso_epoch "$(mtime "$h")")")" >> "$TMP/usu"; echo >> "$TMP/usu"
  done
  grep -v '^$' "$TMP/usu" > "$TMP/usu2"; SPEC_USU=$(lista_arq "$TMP/usu2")
}

impressoras_instaladas() {
  : > "$TMP/imps-pc"
  tem lpstat || { printf '[]'; return; }
  local padrao; padrao=$(lpstat -d 2>/dev/null | sed -n 's/.*: *//p')
  lpstat -v 2>/dev/null | sed -n 's/^device for \([^:]*\): *\(.*\)$/\1\t\2/p' | while IFS="$(printf '\t')" read -r n u; do
    local rede=false p=false; case "$u" in ipp*|http*|socket*|lpd*|dnssd*|smb*) rede=true ;; esac; [ "$n" = "$padrao" ] && p=true
    o nome "$(js "$n")" porta "$(js "$u")" padrao "$p" rede "$rede" >> "$TMP/imps-pc"; echo >> "$TMP/imps-pc"
  done
  grep -v '^$' "$TMP/imps-pc" > "$TMP/imps-pc2"; lista_arq "$TMP/imps-pc2"
}

enviar_inventario() {
  local TIPO='' MARCA='' MODELO='' SERIE='' SO_TXT='' SO_NOME='' SO_VERSAO='' SO_BUILD='' CPU='' RAM_B='' DISCO_B='' LIGADO='' USUARIO='' SESSAO='' OCIOSO=''
  local IFACE='' IP='' MAC='' GATEWAY='' DNS='' CONEXAO='' WIFI='' CPU_PCT='' RAM_PCT='' D_TOT='' D_LIVRE='' BAT_PCT='' NA_TOMADA='' NOME_MAQ=''
  if [ "$SO" = Darwin ]; then mac_coletar; else lin_coletar; fi
  local host ram disco; host=$(nome_pc); ram=$(gb "$RAM_B"); disco=$(gb "$DISCO_B")
  local ultima=null; [ -n "$OCIOSO" ] && [ "$SESSAO" = ativo ] && ultima=$(js "$(iso_epoch $(( $(date +%s) - OCIOSO )))")
  local dpct=''; [ -n "$D_TOT" ] && [ "$D_TOT" -gt 0 ] 2>/dev/null && dpct=$(awk -v t="$D_TOT" -v l="$D_LIVRE" 'BEGIN { printf "%d", 100 * (1 - l / t) + 0.5 }')
  local tomada=null; [ -n "$NA_TOMADA" ] && tomada=$(jb "$NA_TOMADA")
  local uso; uso=$(o cpu_pct "$(jn "$CPU_PCT")" ram_pct "$(jn "$RAM_PCT")" disco_livre_gb "$(jn "$(gb "$D_LIVRE")")" disco_total_gb "$(jn "$(gb "$D_TOT")")" disco_pct "$(jn "$dpct")" bateria_pct "$(jn "$BAT_PCT")" na_tomada "$tomada")
  local rede; rede=$(o ip "$(js "$IP")" mac "$(js "$MAC")" gateway "$(js "$GATEWAY")" dns "$(js "$DNS")" placa "$(js "$IFACE")" conexao "$(js "$CONEXAO")" wifi "$(js "$WIFI")")
  # inventário completo a cada 6 horas ou quando muda a memória ou o nome
  local ult_c='' ult_ram='' ult_host='' completo=''
  [ -f "$ESTADO" ] && { read -r ult_c ult_ram ult_host < "$ESTADO"; }
  if [ -n "$TESTAR" ] || [ -z "$ult_c" ] || [ $(( $(date +%s) - ult_c )) -ge $(( HORAS_COMPLETO * 3600 )) ] || [ "$ult_ram" != "$ram" ] || [ "$ult_host" != "$(printf '%s' "$host" | tr ' ' '_')" ]; then completo=1; fi
  local specs=''
  if [ -n "$completo" ]; then
    local SPEC_SISTEMA SPEC_BIOS SPEC_PLACA SPEC_CPU SPEC_MEM SPEC_DISCOS SPEC_VOLS SPEC_VIDEO SPEC_BAT SPEC_NICS SPEC_SEG SPEC_PROGS SPEC_USU
    if [ "$SO" = Darwin ]; then mac_completo; else lin_completo; fi
    specs=$(o sistema "$SPEC_SISTEMA" bios "$SPEC_BIOS" placa_mae "$SPEC_PLACA" processador "$SPEC_CPU" memoria "$SPEC_MEM" discos "$SPEC_DISCOS" volumes "$SPEC_VOLS" \
      video "$SPEC_VIDEO" bateria "$SPEC_BAT" placas_rede "$SPEC_NICS" impressoras "$(impressoras_instaladas)" seguranca "$SPEC_SEG" programas "$SPEC_PROGS" usuarios_locais "$SPEC_USU")
  fi
  local pc
  pc=$(o hostname "$(js "$host")" tipo "$(js "$TIPO")" marca "$(js "$MARCA")" modelo "$(js "$MODELO")" serie "$(js "$SERIE")" so "$(js "$SO_TXT")" cpu "$(js "$CPU")" \
    ram_gb "$(jn "$ram")" disco_gb "$(jn "$disco")" usuario "$(js "$USUARIO")" sessao_estado "$(js "$SESSAO")" ocioso_seg "$(jn "$OCIOSO")" ultima_atividade "$ultima" \
    ligado_desde "$(js "$LIGADO")" ip_local "$(js "$IP")" mac "$(js "$MAC")" agora "$(o uso "$uso" rede "$rede")" ${specs:+specs "$specs"})
  o maquina_id "$(js "$(id_maquina)")" versao "$(js "$VERSAO")" intervalo_min 15 computador "$pc" > "$TMP/inventario.json"
  if [ -n "$TESTAR" ]; then
    cp "$TMP/inventario.json" /tmp/assisprint-inventario-teste.json 2>/dev/null
    diga ''; diga '--- Este computador ---'
    diga "$MARCA $MODELO ($TIPO)  série ${SERIE:-—}"
    diga "$SO_TXT · ${CPU:-—} · ${ram:-?} GB de memória · ${disco:-?} GB de disco"
    diga "Usuário: ${USUARIO:-ninguém} (${SESSAO:-—}, sem mexer há ${OCIOSO:-?} s) · IP ${IP:-—} · $CONEXAO${WIFI:+ ($WIFI)}"
    diga "Tudo o que seria enviado: /tmp/assisprint-inventario-teste.json"
    return 0
  fi
  post inventario "$TMP/inventario.json"
  if [ "$COD" != 200 ]; then log "ERRO (inventário): $(erro_resp)"; return 1; fi
  log "Inventário enviado: $host $([ -n "$completo" ] && echo completo || echo resumo)"
  [ -n "$completo" ] && printf '%s %s %s\n' "$(date +%s)" "$ram" "$(printf '%s' "$host" | tr ' ' '_')" > "$ESTADO"
  return 0
}

# ============================== Impressoras (SNMP) ==============================
O_DESCR=1.3.6.1.2.1.1.1.0; O_MODELO=1.3.6.1.2.1.25.3.2.1.3.1; O_DEV=1.3.6.1.2.1.25.3.2.1.5.1; O_PRT=1.3.6.1.2.1.25.3.5.1.1.1
O_ERROS=1.3.6.1.2.1.25.3.5.1.2.1; O_SERIE=1.3.6.1.2.1.43.5.1.1.17.1; O_CONT=1.3.6.1.2.1.43.10.2.1.4.1.1; O_PAINEL=1.3.6.1.2.1.43.16.5.1.2.1.1
O_SUPN=1.3.6.1.2.1.43.11.1.1.6.1; O_SUPMAX=1.3.6.1.2.1.43.11.1.1.8.1; O_SUPNIV=1.3.6.1.2.1.43.11.1.1.9.1; O_MACS=1.3.6.1.2.1.2.2.1.6
FABRICANTES='HP|Hewlett|Brother|Ricoh|Kyocera|Samsung|Lexmark|Xerox|Canon|Epson|OKI|Konica|Sharp|Toshiba|Pantum|Elgin'

sget() { # ip oid [opções] -> valor
  snmpget -v2c -c "$COMUNIDADE" -t 2 -r 1 -Oqv $3 "$1" "$2" 2>/dev/null | head -1 | sed -e 's/^"//' -e 's/" *$//' | grep -Eiv '^(No Such|No more variables)'
}
swalk() { snmpwalk -v2c -c "$COMUNIDADE" -t 2 -r 1 -On -Oq $3 "$1" "$2" 2>/dev/null | grep -Eiv 'No Such|No more variables' | head -64; }

redes_locais() {
  if [ "$SO" = Darwin ]; then ifconfig 2>/dev/null | awk '/inet / && $2 != "127.0.0.1" { print $2 }'
  else ip -4 -o addr show scope global 2>/dev/null | awk '{ print $4 }' | cut -d/ -f1; fi | grep -v '^169\.254\.' | sed 's/\.[0-9]*$/.1-254/' | awk '!v[$0]++'
}
expandir() {
  local f="$1" base i a b
  case "$f" in
    *.*.*.*-*) base=${f%.*}; a=${f##*.}; b=${a#*-}; a=${a%-*}; i=$a; while [ "$i" -le "$b" ] 2>/dev/null; do echo "$base.$i"; i=$((i + 1)); done ;;
    */24) base=${f%/*}; base=${base%.*}; i=1; while [ $i -le 254 ]; do echo "$base.$i"; i=$((i + 1)); done ;;
    *.*.*.*) echo "$f" ;;
  esac
}
ler_config_painel() { # pergunta ao AssisPrint onde procurar e informa a rede deste computador
  local redes='' r
  while read -r r; do [ -n "$r" ] && redes="${redes:+$redes,}$(js "$r")"; done < "$TMP/locais"
  o acao '"config"' maquina_id "$(js "$(id_maquina)")" versao "$(js "$VERSAO")" redes "[$redes]" > "$TMP/cfgreq.json"
  post coleta "$TMP/cfgreq.json"
  if [ "$COD" = 200 ]; then printf '%s' "$RESP" > "$PASTA/config-painel.json" 2>/dev/null
  else log "Configuração do painel indisponível ($(erro_resp)); usando a última recebida"; RESP=$(cat "$PASTA/config-painel.json" 2>/dev/null); fi
  [ -z "$RESP" ] && return 1
  printf '%s' "$RESP" | grep -q '"usar_principal"[[:space:]]*:[[:space:]]*false' && USAR_PRINCIPAL=0
  printf '%s' "$RESP" | sed -n 's/.*"faixas"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p' | tr ',' '\n' | tr -d '" ' | grep -v '^$' > "$TMP/faixas-painel"
  return 0
}
descobrir() { # manda um GET para todos os IPs ao mesmo tempo (64 por vez): só quem tem contador de páginas é impressora
  : > "$TMP/achados"; local n=0 ip
  while read -r ip; do
    ( v=$(snmpget -v2c -c "$COMUNIDADE" -t 1 -r 0 -Oqv "$ip" "$O_CONT" 2>/dev/null | head -1); case "$v" in ''|*[!0-9]*) ;; *) echo "$ip" >> "$TMP/achados" ;; esac ) &
    n=$((n + 1)); [ $((n % 64)) -eq 0 ] && wait
  done < "$TMP/alvos"
  wait
}
ler_impressora() { # ip -> objeto JSON (ou nada)
  local ip="$1" descr modelo serie total dev prt erros painel fab status=ok textos=''
  descr=$(sget "$ip" "$O_DESCR"); total=$(sget "$ip" "$O_CONT")
  [ -z "$descr" ] && [ -z "$total" ] && return 1
  modelo=$(sget "$ip" "$O_MODELO"); [ -z "$modelo" ] && modelo="$descr"
  serie=$(sget "$ip" "$O_SERIE"); dev=$(sget "$ip" "$O_DEV"); prt=$(sget "$ip" "$O_PRT"); painel=$(sget "$ip" "$O_PAINEL")
  erros=$(sget "$ip" "$O_ERROS" -Ox | awk '{ print $1 }')
  fab=$(printf '%s %s' "$modelo" "$descr" | grep -Eio "$FABRICANTES" | head -1 | sed 's/^[Hh]ewlett$/HP/')
  case "$dev" in *3*|warning*) status=aviso ;; *5*|down*) status=erro ;; esac
  # bits do painel (hrPrinterDetectedErrorState)
  if printf '%s' "$erros" | grep -Eq '^[0-9A-Fa-f]{2}$'; then
    local b=$((0x$erros)) t
    for t in '128:Pouco papel' '64:Sem papel' '32:Toner baixo' '16:Sem toner' '8:Porta aberta' '4:Papel atolado' '2:Desligada/offline' '1:Precisa de manutenção'; do
      [ $((b & ${t%%:*})) -ne 0 ] && textos="${textos:+$textos, }${t#*:}"
    done
    if [ $((b & 0x5E)) -ne 0 ]; then status=erro; elif [ $((b & 0xA1)) -ne 0 ] && [ "$status" = ok ]; then status=aviso; fi
  fi
  [ -z "$textos" ] && textos="$painel"
  [ -z "$textos" ] && case "$prt" in *3*|idle*) textos=Pronta ;; *4*|printing*) textos=Imprimindo ;; *5*|warmup*) textos=Aquecendo ;; esac
  # suprimentos: nome, capacidade e nível de cada cartucho
  swalk "$ip" "$O_SUPN" > "$TMP/s_n"; swalk "$ip" "$O_SUPMAX" > "$TMP/s_m"; swalk "$ip" "$O_SUPNIV" > "$TMP/s_l"
  local sups temcor
  sups=$(awk -v N="$TMP/s_n" -v M="$TMP/s_m" -v L="$TMP/s_l" '
    function chave(o) { sub(/.*\./, "", o); return o }
    function resto(s) { sub(/^[^ ]+ /, "", s); gsub(/^"|"$/, "", s); return s }
    function esc(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); return s }
    function cor(n) { n = tolower(n); if (n ~ /cyan|ciano/) return "\"ciano\""; if (n ~ /magenta/) return "\"magenta\""; if (n ~ /yellow|amarel/) return "\"amarelo\""
      if (n ~ /black|preto|negro|(^|[^a-z])bk([^a-z]|$)|(^|[^a-z])k([^a-z]|$)/) return "\"preto\""; return "null" }
    function num(v) { return v ~ /^-?[0-9]+$/ ? v : "null" }
    FILENAME == N { k = chave($1); nome[k] = resto($0); ord[++c] = k; next }
    FILENAME == M { mx[chave($1)] = resto($0); next }
    FILENAME == L { nv[chave($1)] = resto($0); next }
    END { s = ""; for (i = 1; i <= c; i++) { k = ord[i]; if (nome[k] == "") continue
        s = s (s == "" ? "" : ",") "{\"nome\":\"" esc(nome[k]) "\",\"cor\":" cor(nome[k]) ",\"nivel\":" num(nv[k]) ",\"capacidade\":" num(mx[k]) "}" }
      printf "[%s]", s }' "$TMP/s_n" "$TMP/s_m" "$TMP/s_l" 2>/dev/null)
  [ -z "$sups" ] && sups='[]'
  printf '%s' "$sups" | grep -Eq '"cor":"(ciano|magenta|amarelo)"' && temcor=1
  # MAC: primeira interface com endereço físico de 6 bytes
  local mac
  mac=$(swalk "$ip" "$O_MACS" -Ox | awk '{ $1 = ""; sub(/^ /, ""); gsub(/"/, ""); if (NF == 6 && $0 !~ /^(00 ){5}00$/) { gsub(/ /, ":"); print toupper($0); exit } }')
  [ -z "$mac" ] && mac=$(arp -n "$ip" 2>/dev/null | grep -Eio '([0-9a-f]{1,2}:){5}[0-9a-f]{1,2}' | head -1 | tr '[:lower:]' '[:upper:]')
  # A3: maior papel aceito (caminhos de papel e bandejas) ou nome do papel da bandeja
  local a3=''
  local t u x y
  for t in '1.3.6.1.2.1.43.13.4.1.2 1.3.6.1.2.1.43.13.4.1.4 1.3.6.1.2.1.43.13.4.1.5' '1.3.6.1.2.1.43.8.2.1.3 1.3.6.1.2.1.43.8.2.1.6 1.3.6.1.2.1.43.8.2.1.7'; do
    set -- $t
    swalk "$ip" "$1" > "$TMP/a_u"; [ -s "$TMP/a_u" ] || continue
    swalk "$ip" "$2" > "$TMP/a_x"; swalk "$ip" "$3" > "$TMP/a_y"
    a3=$(awk -v U="$TMP/a_u" -v X="$TMP/a_x" -v Y="$TMP/a_y" '
      function chave(o) { sub(/.*\./, "", o); return o }
      function mm(v, un) { if (v !~ /^[0-9]+$/ || v <= 0) return -1; if (un == 3) return v * 25.4 / 10000; if (un == 4) return v / 1000; return -1 }
      FILENAME == U { un[chave($1)] = $2; next } FILENAME == X { xx[chave($1)] = $2; next } FILENAME == Y { yy[chave($1)] = $2; next }
      END { for (k in un) { a = mm(xx[k], un[k]); b = mm(yy[k], un[k]); if (a > 0 && b > 0) { M = a > b ? a : b; m = a > b ? b : a; if (M >= 400 && m >= 270) { print 1; exit } } } }' "$TMP/a_u" "$TMP/a_x" "$TMP/a_y")
    [ -n "$a3" ] && break
  done
  [ -z "$a3" ] && swalk "$ip" 1.3.6.1.2.1.43.8.2.1.12 | grep -Eiq '(^|[^a-z0-9])A3([^a-z0-9]|$)|11 ?x ?17|ledger|tabloid' && a3=1
  local pb=null; [ -z "$temcor" ] && [ -n "$(jn "$total" | grep -v null)" ] && pb=$(jn "$total")
  o ip "$(js "$ip")" mac "$(js "$mac")" fabricante "$(js "$fab")" modelo "$(js "$modelo")" serie "$(js "$serie")" total "$(jn "$total")" pb "$pb" \
    status "$(js "$status")" status_texto "$(js "$textos")" suprimentos "$sups" ${a3:+a3 true}
  log "  $ip  $modelo  série ${serie:-—}  contador ${total:-—}  $textos"
  return 0
}
coletar_impressoras() {
  if ! tem snmpget; then
    log "ERRO (impressoras): comando snmpget não encontrado. Instale o pacote net-snmp (Debian/Ubuntu: snmp; Fedora/RHEL: net-snmp-utils)."
    return 1
  fi
  redes_locais > "$TMP/locais"
  USAR_PRINCIPAL=1; : > "$TMP/faixas-painel"
  ler_config_painel || true
  { [ "$USAR_PRINCIPAL" = 1 ] && cat "$TMP/locais"; cat "$TMP/faixas-painel"; printf '%s\n' $FAIXAS; } | grep -v '^$' | awk '!v[$0]++' > "$TMP/faixas"
  : > "$TMP/alvos"
  while read -r f; do expandir "$f" >> "$TMP/alvos"; done < "$TMP/faixas"
  printf '%s\n' $IPS >> "$TMP/alvos"; grep -v '^$' "$TMP/alvos" | awk '!v[$0]++' > "$TMP/alvos2"; mv "$TMP/alvos2" "$TMP/alvos"
  log "Procurando impressoras em $(wc -l < "$TMP/alvos" | tr -d ' ') endereços ($(paste -sd, "$TMP/faixas" | sed 's/,/, /g'))"
  descobrir
  printf '%s\n' $IPS >> "$TMP/achados"
  : > "$TMP/imps"
  local ip
  for ip in $(grep -v '^$' "$TMP/achados" | awk '!v[$0]++'); do
    ler_impressora "$ip" >> "$TMP/imps" && echo >> "$TMP/imps" || log "  $ip não respondeu ao SNMP"
  done
  grep -v '^$' "$TMP/imps" > "$TMP/imps2"
  log "$(wc -l < "$TMP/imps2" | tr -d ' ') impressora(s) lida(s)"
  [ -n "$TESTAR" ] && { diga 'Modo teste: nada foi enviado.'; return 0; }
  o maquina "$(js "$(nome_pc)")" maquina_id "$(js "$(id_maquina)")" versao "$(js "$VERSAO")" impressoras "$(lista_arq "$TMP/imps2")" > "$TMP/coleta.json"
  post coleta "$TMP/coleta.json"
  if [ "$COD" != 200 ]; then log "ERRO (impressoras): $(erro_resp)"; return 1; fi
  log "Enviado ao AssisPrint: $(printf '%s' "$RESP" | sed -n 's/.*"recebidas"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p') recebida(s), $(printf '%s' "$RESP" | sed -n 's/.*"novas"[[:space:]]*:[[:space:]]*\([0-9]*\).*/\1/p') nova(s)"
}

# ============================== Coleta (a cada 15 minutos) ==============================
carregar_config() {
  [ -f "$CFG" ] || { diga "O agente não está instalado neste computador (falta $CFG)."; exit 1; }
  TOKEN=''; URL="$URL_PADRAO"; IMPRESSORAS=1; INVENTARIO=1; COMUNIDADE=public; FAIXAS=''; IPS=''
  . "$CFG"
}
coletar() {
  carregar_config; criar_tmp
  # uma coleta por vez
  if ! mkdir "$PASTA/.rodando" 2>/dev/null; then
    [ -n "$(find "$PASTA/.rodando" -maxdepth 0 -mmin +30 2>/dev/null)" ] && rmdir "$PASTA/.rodando" 2>/dev/null && mkdir "$PASTA/.rodando" 2>/dev/null || exit 0
  fi
  trap 'rmdir "$PASTA/.rodando" 2>/dev/null; limpar_tmp' EXIT
  [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1048576 ] && mv -f "$LOG" "$LOG.1"
  local falhou=''
  [ "$IMPRESSORAS" = 1 ] && { coletar_impressoras || falhou=1; }
  [ "$INVENTARIO" = 1 ] && { enviar_inventario || falhou=1; }
  [ -n "$falhou" ] && exit 1
  exit 0
}

# ============================== Instalação e remoção ==============================
TERMO='ASSISPRINT AGENTE - TERMO DE USO E PRIVACIDADE (LGPD) - versão '"$TERMO_VERSAO"'

1. Para que serve: inventário e acompanhamento dos equipamentos atendidos pela Assistech (este computador e,
   se marcado, as impressoras da rede: contadores, status e níveis de toner), para suporte técnico, manutenção,
   controle de patrimônio, segurança e faturamento do contrato. As informações aparecem no AssisPrint, para a
   Assistech e para a empresa CONTRATANTE.
2. Informações coletadas: fabricante, modelo, número de série, processador, memória, discos, bateria; versão do
   sistema, firewall, criptografia de disco e aplicativos instalados (nome e versão); nome do computador, IP, MAC
   e rede Wi-Fi; usuário conectado, se a sessão está ativa ou bloqueada, tempo sem uso, horário em que ligou e
   uso de processador, memória e disco; localização aproximada pelo IP da internet; impressoras da rede (se
   marcado): modelo, série, contadores, status e toner.
3. O que NÃO é coletado: conteúdo de arquivos, documentos, e-mails ou mensagens; imagens da tela; o que é
   digitado; senhas; endereços dos sites visitados; câmera e microfone.
4. Base legal (LGPD): execução do contrato (art. 7º, V) e legítimo interesse na proteção, manutenção e controle
   dos equipamentos (art. 7º, IX). Os dados não são vendidos nem usados para publicidade.
5. A CONTRATANTE é a controladora dos dados de seus colaboradores e a Assistech atua como operadora. Cabe à
   CONTRATANTE informar seus colaboradores de forma clara e prévia que os equipamentos são monitorados.
6. Envio por conexão criptografada (HTTPS); cada empresa vê somente os próprios equipamentos.
7. Os dados ficam enquanto durar o contrato e, depois, pelo prazo das obrigações legais e contratuais.
8. Os usuários podem pedir acesso, correção ou eliminação dos seus dados (art. 18 da LGPD) pela CONTRATANTE
   ou diretamente à Assistech.
9. O agente roda em segundo plano a cada 15 minutos e só é instalado e removido com a chave de instalação da
   CONTRATANTE. Instalação, aceite e remoção ficam registrados no AssisPrint.
10. Ao aceitar, você declara que leu e concorda com este termo e que está autorizado pela CONTRATANTE a instalar
   o agente neste equipamento.'

pergunta() { # texto -> resposta (lida do terminal, também quando o script vem por "curl | bash")
  local r=''; printf '%s' "$1" > /dev/tty 2>/dev/null || printf '%s' "$1"
  read -r r < /dev/tty 2>/dev/null || read -r r
  printf '%s' "$r"
}
exigir_root() { [ "$(id -u)" = 0 ] || { diga 'Rode como administrador: sudo bash assisprint-agente.sh '"$1"; exit 1; }; }
salvar_config() {
  umask 077; mkdir -p "$PASTA"
  {
    echo "# AssisPrint Agente - configuração (gerada na instalação)"
    printf 'URL=%q\nTOKEN=%q\nCLIENTE=%q\nIMPRESSORAS=%q\nINVENTARIO=%q\nCOMUNIDADE=%q\nFAIXAS=%q\nIPS=%q\n' "$URL" "$TOKEN" "$CLIENTE" "$IMPRESSORAS" "$INVENTARIO" "$COMUNIDADE" "$FAIXAS" "$IPS"
  } > "$CFG"
  chmod 600 "$CFG"
}
copiar_script() {
  if [ -f "$0" ] && head -c 200 "$0" 2>/dev/null | grep -q 'AssisPrint Agente'; then
    [ "$0" != "$PASTA/assisprint-agente.sh" ] && cp "$0" "$PASTA/assisprint-agente.sh"
  else
    curl -fsSL "$URL_SCRIPT" -o "$PASTA/assisprint-agente.sh" || { diga 'Não consegui baixar o agente do site da Assistech.'; exit 1; }
  fi
  chmod 700 "$PASTA/assisprint-agente.sh"
}
agendar() {
  if [ "$SO" = Darwin ]; then
    local p="/Library/LaunchDaemons/$ROTULO.plist"
    cat > "$p" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$ROTULO</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$PASTA/assisprint-agente.sh</string><string>coletar</string></array>
  <key>StartInterval</key><integer>900</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
EOF
    chown root:wheel "$p"; chmod 644 "$p"
    launchctl bootout system/"$ROTULO" 2>/dev/null
    launchctl bootstrap system "$p" 2>/dev/null || launchctl load -w "$p"
  elif tem systemctl && [ -d /run/systemd/system ]; then
    cat > /etc/systemd/system/assisprint-agente.service <<EOF
[Unit]
Description=AssisPrint Agente (Assistech): inventário e impressoras
After=network-online.target
[Service]
Type=oneshot
ExecStart=/bin/bash $PASTA/assisprint-agente.sh coletar
Nice=10
EOF
    cat > /etc/systemd/system/assisprint-agente.timer <<EOF
[Unit]
Description=AssisPrint Agente a cada 15 minutos
[Timer]
OnBootSec=2min
OnUnitActiveSec=15min
Persistent=true
[Install]
WantedBy=timers.target
EOF
    systemctl daemon-reload && systemctl enable --now assisprint-agente.timer >/dev/null 2>&1
  else
    echo "*/15 * * * * root /bin/bash $PASTA/assisprint-agente.sh coletar >/dev/null 2>&1" > /etc/cron.d/assisprint-agente
    chmod 644 /etc/cron.d/assisprint-agente
  fi
}
desagendar() {
  if [ "$SO" = Darwin ]; then
    launchctl bootout system/"$ROTULO" 2>/dev/null || launchctl unload "/Library/LaunchDaemons/$ROTULO.plist" 2>/dev/null
    rm -f "/Library/LaunchDaemons/$ROTULO.plist"
  else
    if tem systemctl; then systemctl disable --now assisprint-agente.timer >/dev/null 2>&1; rm -f /etc/systemd/system/assisprint-agente.service /etc/systemd/system/assisprint-agente.timer; systemctl daemon-reload 2>/dev/null; fi
    rm -f /etc/cron.d/assisprint-agente
  fi
}
instalar_snmp() { # Linux: instala as ferramentas SNMP pelo gerenciador de pacotes do sistema
  tem snmpget && return 0
  [ "$SO" = Darwin ] && { diga 'Aviso: o comando snmpget não existe neste Mac; as impressoras não serão lidas.'; return 1; }
  diga 'Instalando as ferramentas SNMP (para ler as impressoras)...'
  if tem apt-get; then DEBIAN_FRONTEND=noninteractive apt-get install -y -qq snmp >/dev/null 2>&1
  elif tem dnf; then dnf install -y -q net-snmp-utils >/dev/null 2>&1
  elif tem yum; then yum install -y -q net-snmp-utils >/dev/null 2>&1
  elif tem zypper; then zypper -q -n install net-snmp >/dev/null 2>&1
  elif tem pacman; then pacman -S --noconfirm --needed net-snmp >/dev/null 2>&1; fi
  tem snmpget || { diga 'Aviso: não consegui instalar o pacote SNMP (net-snmp). Instale e rode a instalação de novo para ler as impressoras.'; return 1; }
}

instalar() {
  exigir_root instalar; tem curl || { diga 'Este computador precisa do comando curl.'; exit 1; }
  INTERATIVO=1; criar_tmp
  local chave='' imp='' aceito='' inv=1 com=public
  while [ $# -gt 0 ]; do
    case "$1" in
      --chave) chave="$2"; shift ;; --impressoras) imp="$2"; shift ;; --sem-inventario) inv=0 ;; --aceito) aceito=1 ;; --comunidade) com="$2"; shift ;;
      *) diga "Opção desconhecida: $1"; exit 1 ;;
    esac; shift
  done
  diga ''; diga "AssisPrint Agente $VERSAO para $([ "$SO" = Darwin ] && echo macOS || echo Linux) - Assistech"; diga ''
  [ -z "$chave" ] && chave=$(pergunta 'Chave de instalação da empresa (AP-XXXX-XXXX-XXXX): ')
  chave=$(maiusc "$chave" | tr -d ' ')
  [ -z "$chave" ] && { diga 'Informe a chave de instalação (está no AssisPrint, na página do cliente, aba Agente coletor).'; exit 1; }
  if [ -z "$aceito" ]; then
    diga "$TERMO"; diga ''
    local r; r=$(pergunta 'Para aceitar o termo e declarar que está autorizado pela empresa, digite SIM: ')
    [ "$(maiusc "$r")" = SIM ] || { diga 'Instalação cancelada: o termo não foi aceito.'; exit 1; }
  fi
  local quem="${SUDO_USER:-$(id -un)}"
  URL="$URL_PADRAO"; TOKEN=''
  o acao '"instalar"' chave "$(js "$chave")" maquina "$(js "$(nome_pc)")" maquina_id "$(js "$(id_maquina)")" \
    termo "$(o versao "$(js "$TERMO_VERSAO")" usuario "$(js "$quem")" aceito_em "$(js "$(agora_iso)")" autorizado true)" > "$TMP/inst.json"
  diga 'Conferindo a chave no AssisPrint...'
  post agente-chave "$TMP/inst.json"
  [ "$COD" = 200 ] || { diga "Não foi possível instalar: $(erro_resp)"; exit 1; }
  TOKEN=$(campo token); CLIENTE=$(campo cliente); local u; u=$(campo url); [ -n "$u" ] && URL="$u"
  [ -z "$TOKEN" ] && { diga 'Resposta inesperada do AssisPrint (sem token).'; exit 1; }
  local outro; outro=$(campo coletor_impressoras)
  if [ -z "$imp" ]; then
    if [ -n "$outro" ]; then
      diga "As impressoras desta empresa já são lidas pelo computador $outro."
      imp=$(pergunta 'Procurar as impressoras da rede também por este computador? (s/N): ')
    else imp=sim; fi
  fi
  case "$(maiusc "$imp")" in S*|Y*|1) IMPRESSORAS=1 ;; *) IMPRESSORAS=0 ;; esac
  INVENTARIO=$inv; COMUNIDADE="$com"; FAIXAS=''; IPS=''
  [ "$IMPRESSORAS" = 1 ] && { instalar_snmp || true; }
  salvar_config; copiar_script; agendar
  diga "Agente instalado para $CLIENTE. Primeira coleta:"
  INTERATIVO=1; TESTAR=''
  ( "$PASTA/assisprint-agente.sh" coletar-agora ) || diga 'A primeira coleta teve erro; veja o registro em '"$LOG"
  diga ''; diga "Pronto. O agente roda sozinho a cada 15 minutos. Registro: $LOG"
}

remover() {
  exigir_root remover; INTERATIVO=1; criar_tmp
  local chave=''
  while [ $# -gt 0 ]; do case "$1" in --chave) chave="$2"; shift ;; esac; shift; done
  carregar_config
  [ -z "$chave" ] && chave=$(pergunta 'Chave de instalação da empresa (AP-XXXX-XXXX-XXXX): ')
  chave=$(maiusc "$chave" | tr -d ' ')
  o acao '"remover"' chave "$(js "$chave")" maquina "$(js "$(nome_pc)")" maquina_id "$(js "$(id_maquina)")" > "$TMP/rem.json"
  post agente-chave "$TMP/rem.json"
  [ "$COD" = 200 ] || { diga "Não foi possível remover: $(erro_resp)"; exit 1; }
  desagendar; rm -rf "$PASTA"
  diga 'Agente removido deste computador.'
}

atualizar() { # baixa a versão publicada no site da Assistech e mantém a configuração
  exigir_root atualizar; carregar_config; criar_tmp
  curl -fsSL "$URL_SCRIPT" -o "$TMP/novo.sh" || { diga 'Não consegui baixar a versão nova.'; exit 1; }
  head -c 200 "$TMP/novo.sh" | grep -q 'AssisPrint Agente' && bash -n "$TMP/novo.sh" || { diga 'Arquivo baixado inválido; nada foi alterado.'; exit 1; }
  local v; v=$(sed -n "s/^VERSAO='\(.*\)'/\1/p" "$TMP/novo.sh" | head -1)
  cp "$TMP/novo.sh" "$PASTA/assisprint-agente.sh"; chmod 700 "$PASTA/assisprint-agente.sh"; agendar
  diga "Agente atualizado para a versão $v."
}

status() {
  carregar_config
  diga "AssisPrint Agente $VERSAO · empresa: ${CLIENTE:-?} · impressoras: $([ "$IMPRESSORAS" = 1 ] && echo sim || echo não) · inventário: $([ "$INVENTARIO" = 1 ] && echo sim || echo não)"
  diga "Computador: $(nome_pc) ($(id_maquina))"
  [ -f "$LOG" ] && { diga 'Últimas linhas do registro:'; tail -n 12 "$LOG"; }
}

# ============================== Entrada ==============================
TESTAR=''; TOKEN=''; URL="$URL_PADRAO"
cmd="${1:-ajuda}"; [ $# -gt 0 ] && shift
case "$cmd" in
  coletar) coletar ;;
  coletar-agora) INTERATIVO=1; coletar ;;
  testar) exigir_root testar; INTERATIVO=1; TESTAR=1; carregar_config 2>/dev/null || true; criar_tmp
    [ "$IMPRESSORAS" = 1 ] && coletar_impressoras; enviar_inventario ;;
  instalar) instalar "$@" ;;
  remover|desinstalar) remover "$@" ;;
  atualizar) atualizar ;;
  status) status ;;
  *) diga "AssisPrint Agente $VERSAO (macOS e Linux)"
     diga 'Uso: sudo bash assisprint-agente.sh instalar --chave AP-XXXX-XXXX-XXXX [--impressoras sim|nao] [--sem-inventario] [--aceito]'
     diga '     sudo bash assisprint-agente.sh testar | status | atualizar | remover --chave AP-XXXX-XXXX-XXXX' ;;
esac
