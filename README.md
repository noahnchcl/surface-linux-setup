# surface-linux-setup

**One menu for the fixes a Surface Pro 9 (Intel) needs on Ubuntu.** *([Deutsch](#deutsch))*

> **Test phase (beta).** Developed on one Surface Pro 9 with Ubuntu 24.04 and the
> [linux-surface](https://github.com/linux-surface/linux-surface) kernel 7.3. Use at your own risk, there is no warranty.

```bash
git clone https://github.com/noahnchcl/surface-linux-setup.git
cd surface-linux-setup
./setup.sh
```

Select with the space bar, start with Enter. `./setup.sh --remove` opens the same menu for removing.

| Entry | What it does |
|---|---|
| sound | Speaker sound as on Windows, from [surface-speaker-tuning](https://github.com/noahnchcl/surface-speaker-tuning). Needs the mounted Windows partition or the official driver package, see there. |
| cameras | Front and rear camera as webcams, from [surface-camera-linux](https://github.com/noahnchcl/surface-camera-linux) |
| infrared | the same plus the infrared camera (experimental) |
| face-unlock | Log in with your face through [Howdy](https://github.com/boltgolt/howdy). Install `infrared` and restart first (experimental). You confirm with a nod. Less secure than a password; the password always keeps working. |
| panel | Temperature, CPU, memory, fan, battery and power profile in the GNOME panel. Click a value in the menu to show or hide it; the menu also switches the power profile and sets the spacing and separator lines. German or English, following the system language. GNOME 46. Log out and in afterwards. |

## Deutsch

**Ein Menü für alles, was ein Surface Pro 9 (Intel) unter Ubuntu noch braucht.** Testphase, Nutzung auf eigene Gefahr, ohne Gewähr.
Befehle wie oben: Mit der Leertaste auswählen, mit Enter starten. `./setup.sh --remove` entfernt wieder.
Für die Gesichtserkennung zuerst `infrared` einrichten und neu starten. Das Passwort funktioniert immer weiter.
`panel` zeigt Systemwerte in der Leiste: Im Menü blendet ein Klick jeden Wert einzeln ein oder aus, dort lassen sich auch die Leistung, der Abstand und Trennstriche einstellen.

## Licence

[MIT](LICENSE) for this menu, the projects it installs have their own licences. Contains no Microsoft files. Not affiliated with Microsoft; Surface is a trademark of Microsoft.
Created with the help of Claude (AI).
