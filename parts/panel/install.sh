#!/bin/bash
# SPDX-License-Identifier: MIT
# Installs the panel extension for the current user.  ./install.sh [--remove]   (without sudo)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
ID=surface-panel@noahnchcl
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$ID"
[ "$(id -u)" != 0 ] || { echo "Please run without sudo." >&2; exit 1; }
enabled() { # add|remove: edits the list directly, a new extension is unknown to the running GNOME Shell
	python3 -I - "$1" "$ID" "$(gsettings get org.gnome.shell enabled-extensions)" <<'P'
import ast, subprocess, sys
what, name, now = sys.argv[1:]
items = [x for x in ast.literal_eval(now.removeprefix("@as ")) if x != name]
if what == "add": items.append(name)
subprocess.run(["gsettings", "set", "org.gnome.shell", "enabled-extensions", str(items)], check=True)
P
}
if [ "${1:-}" = --remove ]; then
	enabled remove
	rm -rf "${DEST:?}"
	echo "Removed."
	exit 0
fi
command -v glib-compile-schemas >/dev/null || sudo apt-get install -y libglib2.0-bin
VER="$(gnome-shell --version | grep -oE '[0-9]+' | head -1)"
[ "$VER" = 46 ] || { echo "Tested with GNOME 46 only, this is GNOME ${VER:-?}. Nothing was changed." >&2; exit 1; }
rm -rf "${DEST:?}"
mkdir -p "$DEST"
cp -r "$ID/." "$DEST/"
glib-compile-schemas --strict "$DEST/schemas"
enabled add
echo "Installed. Log out and in again to see it."
