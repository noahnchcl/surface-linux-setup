#!/bin/bash
# SPDX-License-Identifier: MIT
# Menu for the fixes a Surface Pro 9 (Intel) needs on Ubuntu.  ./setup.sh
set -uo pipefail
cd "$(dirname "$(readlink -f "$0")")" || exit 1
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/surface-linux-setup"
GH=https://github.com/noahnchcl
# Fixed versions: exactly what was tested together
SOUND_REV=c00ca195acce4bf8213578ecdd08286058130107
CAMERA_REV=8cfc04933706461dd9340546ae7551503a20ff04
case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in de*) DE=1;; *) DE=0;; esac
t() { if [ $DE = 1 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }

usage() { cat <<U
./setup.sh                      $(t "Auswahlmenü" "menu")
./setup.sh sound cameras        $(t "ohne Menü installieren" "install without the menu")
./setup.sh --remove cameras     $(t "wieder entfernen" "remove again")

sound          $(t "Lautsprecher-Klang wie unter Windows" "speaker sound as on Windows")
cameras        $(t "Front- und Rückkamera" "front and rear camera")
infrared       $(t "Kameras samt Infrarotkamera (experimentell)" "cameras including infrared (experimental)")
face-unlock    $(t "Anmelden mit Gesicht, braucht infrared (experimentell)" "log in with your face, needs infrared (experimental)")
panel          $(t "Temperatur, CPU, RAM, Akku und Leistungsprofil in der Leiste" "temperature, CPU, memory, battery and power profile in the panel")
U
}
[ "$(id -u)" != 0 ] || { t "Bitte ohne sudo starten, das Passwort wird bei Bedarf abgefragt." "Please run without sudo, it asks for the password when needed."; echo; exit 1; }

fetch() { # name revision -> directory
	local d="$CACHE/$1"
	command -v git >/dev/null || sudo apt-get install -y git >&2
	[ -d "$d/.git" ] || git clone -q "$GH/$1.git" "$d" >&2 || return 1
	git -C "$d" cat-file -e "$2^{commit}" 2>/dev/null || git -C "$d" fetch -q origin >&2 || return 1
	git -C "$d" checkout -q --detach "$2" >&2 && printf '%s' "$d"
}
install_part() {
	local d
	case "$1" in
		sound)
			d="$(fetch surface-speaker-tuning "$SOUND_REV")" || return 1
			sudo apt-get install -y build-essential python3 7zip pipewire wireplumber || return 1
			(cd "$d" && ./install.sh) && ~/.local/bin/surface-sound on;;
		cameras) d="$(fetch surface-camera-linux "$CAMERA_REV")" && sudo "$d/install.sh";;
		infrared) d="$(fetch surface-camera-linux "$CAMERA_REV")" && sudo "$d/install.sh" --infrared;;
		face-unlock) sudo "parts/$1/install.sh";;
		panel) parts/panel/install.sh;;
	esac
}
remove_part() {
	local d
	case "$1" in
		sound) d="$(fetch surface-speaker-tuning "$SOUND_REV")" && (cd "$d" && ./uninstall.sh);;
		cameras|infrared) d="$(fetch surface-camera-linux "$CAMERA_REV")" && sudo "$d/uninstall.sh";;
		face-unlock) sudo "parts/$1/install.sh" --remove;;
		panel) parts/panel/install.sh --remove;;
	esac
}

ACTION=install PARTS=()
for a in "$@"; do
	case "$a" in
		--remove) ACTION=remove;;
		sound|cameras|infrared|face-unlock|panel) PARTS+=("$a");;
		-h|--help) usage; exit 0;;
		*) usage >&2; exit 2;;
	esac
done
if [ ${#PARTS[@]} = 0 ]; then
	command -v whiptail >/dev/null || sudo apt-get install -y whiptail
	if [ $ACTION = install ]; then
		TITLE="$(t "Was soll eingerichtet werden? Leertaste wählt aus, Enter startet." "What should be set up? Space selects, Enter starts.")"
	else
		TITLE="$(t "Was soll entfernt werden?" "What should be removed?")"
	fi
	mapfile -t PARTS < <(whiptail --title "Surface Pro 9 + Ubuntu" --separate-output --checklist "$TITLE" 16 78 5 \
		sound "$(t "Klang der Lautsprecher wie unter Windows" "Speaker sound as on Windows")" OFF \
		cameras "$(t "Front- und Rückkamera" "Front and rear camera")" OFF \
		infrared "$(t "Kameras + Infrarotkamera (experimentell)" "Cameras + infrared camera (experimental)")" OFF \
		face-unlock "$(t "Anmelden mit Gesicht (experimentell)" "Log in with your face (experimental)")" OFF \
		panel "$(t "Systemwerte und Leistung in der Leiste" "System values and power in the panel")" OFF 3>&1 1>&2 2>&3)
	[ ${#PARTS[@]} != 0 ] || { t "Nichts ausgewählt, nichts geändert." "Nothing selected, nothing changed."; echo; exit 0; }
fi
# Infrared already contains both normal cameras
case " ${PARTS[*]} " in *" infrared "*) K=(); for p in "${PARTS[@]}"; do [ "$p" = cameras ] || K+=("$p"); done; PARTS=("${K[@]}");; esac
# Face unlock needs the running infrared camera, a new one runs only after a restart
LATER=0
has() { local p; for p in "${PARTS[@]}"; do [ "$p" != "$1" ] || return 0; done; return 1; }
if [ $ACTION = install ] && has infrared && has face-unlock && [ ! -e /dev/video52 ]; then
	LATER=1 K=(); for p in "${PARTS[@]}"; do [ "$p" = face-unlock ] || K+=("$p"); done; PARTS=("${K[@]}")
fi

OK=() BAD=()
for p in "${PARTS[@]}"; do
	printf '\n\033[1m=== %s ===\033[0m\n' "$p"
	if "${ACTION}_part" "$p"; then OK+=("$p"); else BAD+=("$p"); fi
done
echo
[ ${#OK[@]} = 0 ] || echo "$(t "Erledigt:" "Done:") ${OK[*]}"
[ ${#BAD[@]} = 0 ] || echo "$(t "Nicht geklappt (Meldung siehe oben):" "Failed (see the message above):") ${BAD[*]}"
case " ${OK[*]:-} " in *" cameras "*|*" infrared "*) t "Bitte den Rechner neu starten." "Please restart the computer."; echo;; *" panel "*) t "Bitte einmal ab- und wieder anmelden." "Please log out and in again."; echo;; esac
[ $LATER = 0 ] || { t "Danach ./setup.sh face-unlock starten: Die Gesichtserkennung braucht die laufende Infrarotkamera." "Then run ./setup.sh face-unlock: face recognition needs the running infrared camera."; echo; }
[ ${#BAD[@]} = 0 ]
