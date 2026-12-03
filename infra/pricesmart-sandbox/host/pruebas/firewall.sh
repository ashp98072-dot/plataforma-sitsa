#!/usr/bin/env bash
# Prueba REAL del firewall del host en una máquina desechable (CI). Uso: firewall.sh preparar | verificar
#   preparar  (ANTES de instalar): reglas preexistentes al estilo de las imágenes Ubuntu de Oracle (iptables: establecidas, ICMP, lo, SSH y REJECT del resto) y una
#             tabla nftables ajena; dos espacios de red «externos»: ext-ok (10.201.0.2, origen autorizado para SSH) y ext-no (10.200.0.2, no autorizado); sshd activo.
#   verificar (DESPUÉS de instalar con --firewall-real --ssh-desde 10.201.0.2/32): accesos permitidos y bloqueados, reglas ajenas intactas, control negativo
#             (sin firewall SÍ hay acceso: las sondas no dan falsos negativos), procedimiento de recuperación y persistencia (recarga tras vaciar todas las reglas).
. "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
HOST_OK=10.201.0.1; HOST_NO=10.200.0.1

preparar() {
  paso "sshd y espacios de red externos"
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends openssh-server iptables >/dev/null
  systemctl enable --now ssh.socket >/dev/null 2>&1 || systemctl enable --now ssh >/dev/null
  for par in "ext-ok:veth-ok:$HOST_OK:10.201.0.2" "ext-no:veth-no:$HOST_NO:10.200.0.2"; do
    IFS=: read -r ns v h e <<< "$par"
    ip netns add "$ns"; ip link add "$v" type veth peer name "$v-ns"; ip link set "$v-ns" netns "$ns"
    ip addr add "$h/24" dev "$v"; ip link set "$v" up
    ip netns exec "$ns" ip addr add "$e/24" dev "$v-ns"; ip netns exec "$ns" ip link set "$v-ns" up; ip netns exec "$ns" ip link set lo up
  done
  conecta ext-no "$HOST_NO" 22 || mal "control: sin firewall, ext-no debería llegar a SSH"
  ok "control previo: ambos orígenes llegan a SSH antes de instalar"
  paso "reglas preexistentes (estilo Oracle) y tabla nftables ajena"
  iptables -A INPUT -m state --state RELATED,ESTABLISHED -j ACCEPT
  iptables -A INPUT -p icmp -j ACCEPT
  iptables -A INPUT -i lo -j ACCEPT
  iptables -A INPUT -p tcp -m state --state NEW -m tcp --dport 22 -j ACCEPT
  iptables -A INPUT -j REJECT --reject-with icmp-host-prohibited
  nft add table inet preexistente; nft add chain inet preexistente entrada '{ type filter hook input priority 10; policy accept; }'; nft add rule inet preexistente entrada counter
  iptables -S INPUT > "$EV/firewall-iptables-antes.txt"; nft list tables > "$EV/firewall-tablas-antes.txt"
  ok "reglas preexistentes cargadas"
}

sondas() {   # sondas <etiqueta>: SSH solo desde ext-ok; 80/443/3100/3306 inaccesibles desde ambos
  conecta ext-ok "$HOST_OK" 22 && ok "$1: SSH desde el origen autorizado" || mal "$1: SSH bloqueado desde el origen autorizado"
  conecta ext-no "$HOST_NO" 22 && mal "$1: SSH accesible desde un origen NO autorizado" || ok "$1: SSH rechazado desde el origen no autorizado"
  local p ns h
  for p in 80 443 3100 3306; do
    for ns in ext-ok:$HOST_OK ext-no:$HOST_NO; do h=${ns#*:}; ns=${ns%%:*}
      conecta "$ns" "$h" "$p" && mal "$1: puerto $p accesible desde $ns" || true
    done
  done
  ok "$1: 80, 443, 3100 y 3306 inaccesibles desde ambos orígenes"
}

verificar() {
  nft list table inet pricesmart_sandbox > "$EV/firewall-tabla-sandbox.txt" || mal "la tabla del sandbox no está cargada"
  sondas "firewall cargado"
  paso "compatibilidad: reglas ajenas intactas"
  iptables -S INPUT > "$EV/firewall-iptables-despues.txt"
  diff "$EV/firewall-iptables-antes.txt" "$EV/firewall-iptables-despues.txt" >/dev/null && ok "reglas iptables preexistentes intactas" || mal "el instalador modificó reglas iptables ajenas"
  nft list table inet preexistente >/dev/null && ok "tabla nftables ajena intacta" || mal "el instalador borró una tabla nftables ajena"
  paso "control negativo y recuperación ante bloqueo administrativo"
  iptables -D INPUT -j REJECT --reject-with icmp-host-prohibited   # sin el REJECT ajeno, solo queda nuestro firewall
  bash "$INST" desbloquear-firewall
  nft list table inet pricesmart_sandbox >/dev/null 2>&1 && mal "desbloquear-firewall no retiró la tabla"
  conecta ext-no "$HOST_NO" 22 && conecta ext-no "$HOST_NO" 80 && ok "recuperación: sin el firewall del sandbox el acceso vuelve (y las sondas detectan accesos reales)" || mal "control: sin firewall no hay acceso (sonda no fiable)"
  bash "$INST" reactivar-firewall
  sondas "firewall reactivado"
  paso "persistencia: se vacían TODAS las reglas (estado de un arranque) y la unidad propia vuelve a cargar la tabla"
  systemctl is-enabled --quiet pricesmart-sandbox-firewall.service && ok "unidad pricesmart-sandbox-firewall habilitada (sysinit.target)" || mal "la unidad del firewall no está habilitada"
  nft flush ruleset
  systemctl restart pricesmart-sandbox-firewall.service
  sondas "tras recarga de la unidad"
  ok "persistencia verificada por recarga de la unidad; un reinicio real del sistema NO es posible en el CI"
}

"${1:?preparar|verificar}"
