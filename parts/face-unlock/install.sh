#!/bin/bash
# SPDX-License-Identifier: MIT
# Face recognition with Howdy and the infrared camera. The password always keeps working.
set -euo pipefail
DEVICE=/dev/video52 CONF=/etc/howdy/config.ini DLIB=19.24.6
die() { echo "Stopped: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "please run with sudo"
WHO="${SUDO_USER:-}"
[ -n "$WHO" ] && [ "$WHO" != root ] || die "please run with sudo from your normal account"
if [ "${1:-}" = --remove ]; then
	apt-get remove -y howdy howdy-gtk || true
	pip3 uninstall -y --break-system-packages dlib 2>/dev/null || true
	echo "Removed."; exit 0
fi
[ "$(cat "/sys/class/video4linux/${DEVICE#/dev/}/name" 2>/dev/null)" = "Surface Infrared Camera" ] ||
	die "the infrared camera is not running. Install it first (menu: cameras with infrared), then restart."
if ! dpkg -s howdy >/dev/null 2>&1; then
	add-apt-repository -y ppa:boltgolt/howdy
	apt-get install -y howdy
fi
if ! python3 -c 'import dlib' 2>/dev/null; then
	echo "Building the face recognition library, this takes a few minutes ..."
	apt-get install -y --no-install-recommends python3-venv python3-pip python3-dev cmake g++
	W="$(sudo -u "$WHO" mktemp -d /var/tmp/dlib.XXXXXX)"; trap 'rm -rf "${W:?}"' EXIT
	sudo -u "$WHO" -H bash -c 'cd "$1" && python3 -m venv v && v/bin/pip -q install wheel setuptools && v/bin/pip wheel -q --no-deps -w w "dlib==$2"' _ "$W" "$DLIB"
	pip3 install --break-system-packages --no-deps --no-index "$W"/w/dlib-*.whl
fi
[ -e "$CONF.before-surface" ] || cp -p "$CONF" "$CONF.before-surface"
sed -i "s|^device_path *=.*|device_path = $DEVICE|" "$CONF"
# Ask for a nod, so that a program cannot get administrator rights just because you sit in front of the screen
sed -i '/^\[rubberstamps\]/,/^\[debug\]/s/^enabled *=.*/enabled = true/' "$CONF"
echo
echo "Look straight at the camera. Your face is stored only on this computer."
howdy -U "$WHO" add
echo
echo "Done. Test it in a new terminal with: sudo -k; sudo true"
echo "Look at the camera and nod to confirm. Shake your head to get the password prompt."
echo "A face is more convenient than a password, but less secure. Your password always keeps working."
