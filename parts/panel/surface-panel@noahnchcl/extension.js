// SPDX-License-Identifier: MIT
// Surface Panel: system values in the panel, each one can be shown or hidden
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const INTERVAL = 2;   // seconds between measurements
const WARM = 80;      // °C: yellow
const HOT = 95;       // °C: red
const MAX_SPACING = 30; // pixels, as in the settings schema
// Follows the system language: German, otherwise English
const DE = GLib.get_language_names()[0].startsWith('de');
const t = (de, en) => DE ? de : en;
const num = n => DE ? n.toFixed(1).replace('.', ',') : n.toFixed(1);

const KEYS = ['temp', 'cpu', 'core', 'ram', 'fan', 'battery', 'profile'];
const PROFILES = {
    'power-saver': [t('Energiesparen', 'Power saver'), 'power-profile-power-saver-symbolic'],
    'balanced': [t('Ausbalanciert', 'Balanced'), 'power-profile-balanced-symbolic'],
    'performance': [t('Leistung', 'Performance'), 'power-profile-performance-symbolic'],
};
const BATTERY = {
    'Charging': t('lädt', 'charging'), 'Discharging': t('entlädt', 'discharging'),
    'Not charging': t('Laden angehalten', 'charging paused'), 'Full': t('voll', 'full'), 'Unknown': t('Zustand unbekannt', 'state unknown'),
};
// Speaker sound switch: [command, on, off]
const SOUND = [['surface-sound', 'on', 'off'], ['surface-klang', 'an', 'aus']]
    .map(([c, on, off]) => [`${GLib.get_home_dir()}/.local/bin/${c}`, on, off])
    .find(([c]) => GLib.file_test(c, GLib.FileTest.IS_EXECUTABLE));

const PowerProxy = Gio.DBusProxy.makeProxyWrapper(`<node><interface name="net.hadess.PowerProfiles">
<property name="ActiveProfile" type="s" access="readwrite"/>
<property name="Profiles" type="aa{sv}" access="read"/></interface></node>`);

function read(path) {
    try {
        const [ok, data] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(data).trim() : null;
    } catch {
        return null;
    }
}

// Sensor numbers can change on every start, so look them up by name
function find(dir, prefix, file, name) {
    for (let i = 0; i < 40; i++) {
        if (read(`${dir}/${prefix}${i}/${file}`) === name)
            return `${dir}/${prefix}${i}`;
    }
    return null;
}

// Menu row that shows or hides a value; the menu stays open
const ToggleRow = GObject.registerClass(
class ToggleRow extends PopupMenu.PopupMenuItem {
    _init(text, settings, key) {
        super._init(text);
        this._settings = settings;
        this._key = key;
        this._changed = settings.connect(`changed::${key}`, () => this._mark());
        this.connect('destroy', () => settings.disconnect(this._changed));
        this._mark();
    }

    _mark() {
        this.setOrnament(this._settings.get_boolean(this._key)
            ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
    }

    activate() {
        this._settings.set_boolean(this._key, !this._settings.get_boolean(this._key));
    }
});

// Menu row with a slider for the space between the values
const SpacingRow = GObject.registerClass(
class SpacingRow extends PopupMenu.PopupBaseMenuItem {
    _init(settings) {
        super._init({activate: false});
        this._label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        this._slider = new Slider(0);
        this._slider.x_expand = true;
        this._slider.accessible_name = t('Abstand', 'Spacing');
        this.add_child(this._label);
        this.add_child(this._slider);
        const show = () => {
            const n = settings.get_int('spacing');
            this._label.text = `${t('Abstand', 'Spacing')}: ${n}`;
            if (Math.round(this._slider.value * MAX_SPACING) !== n)
                this._slider.value = n / MAX_SPACING;
        };
        show();
        this._slider.connect('notify::value', () => {
            const n = Math.round(this._slider.value * MAX_SPACING);
            if (n !== settings.get_int('spacing'))
                settings.set_int('spacing', n);
        });
        const id = settings.connect('changed::spacing', show);
        this.connect('destroy', () => settings.disconnect(id));
        this.connect('key-press-event', (_a, event) => this._slider.emit('key-press-event', event));
    }
});

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Surface Panel');
        this.add_style_class_name('surface-panel-button');
        this._dir = extension.path;
        this._settings = extension.getSettings();
        this._last = {};
        this._v = {};

        const box = new St.BoxLayout({style_class: 'surface-panel-box'});
        this.add_child(box);
        this._box = box;
        this._items = {};
        this._lines = {};
        for (const k of KEYS) {
            this._lines[k] = new St.Widget({style_class: 'surface-panel-line', y_align: Clutter.ActorAlign.CENTER});
            box.add_child(this._lines[k]);
            this._items[k] = this._item(box, k);
        }
        // Stands in when every value is hidden, so that the menu can still be opened
        this._empty = new St.Icon({icon_name: 'utilities-system-monitor-symbolic', style_class: 'surface-panel-icon'});
        box.add_child(this._empty);

        this._buildMenu();
        this._settingsId = this._settings.connect('changed', () => this._visible());
        this._visible();

        this._power = new PowerProxy(Gio.DBus.system, 'net.hadess.PowerProfiles',
            '/net/hadess/PowerProfiles', (_p, e) => {
                if (e)
                    console.warn(`Surface Panel: ${e.message}`);
                if (!this._gone)
                    this._show();
            });
        this._powerId = this._power.connect('g-properties-changed', () => this._show());

        this._measure();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, INTERVAL, () => {
            this._measure();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _item(box, key) {
        const b = new St.BoxLayout({style_class: 'surface-panel-item'});
        const own = `${this._dir}/icons/${key}-symbolic.svg`;
        const names = {fan: 'weather-windy-symbolic', battery: 'battery-good-symbolic', profile: PROFILES.balanced[1]};
        let icon = null;
        if (key !== 'core') {
            icon = new St.Icon({style_class: 'surface-panel-icon', y_align: Clutter.ActorAlign.CENTER});
            if (names[key])
                icon.icon_name = names[key];
            else
                icon.gicon = Gio.icon_new_for_string(own);
            b.add_child(icon);
        }
        const label = new St.Label({
            style_class: 'surface-panel-value', y_expand: true, y_align: Clutter.ActorAlign.CENTER,
            visible: key !== 'profile',
        });
        b.add_child(label);
        box.add_child(b);
        return {box: b, icon, label};
    }

    _buildMenu() {
        if (SOUND) {
            this._sound = new PopupMenu.PopupSwitchMenuItem(t('Surface-Klang', 'Surface sound'), false);
            this._sound.connect('toggled', (_i, on) => this._soundSet(on));
            this.menu.addMenuItem(this._sound);
        }
        this._profile = new PopupMenu.PopupSubMenuMenuItem('', true);
        this._profileRows = {};
        for (const [id, [name, icon]] of Object.entries(PROFILES)) {
            const row = new PopupMenu.PopupImageMenuItem(name, icon);
            row.connect('activate', () => this._setProfile(id));
            this._profile.menu.addMenuItem(row);
            this._profileRows[id] = row;
        }
        this.menu.addMenuItem(this._profile);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(t('In der Leiste anzeigen', 'Show in the panel')));
        this._rows = {};
        for (const k of KEYS) {
            this._rows[k] = new ToggleRow('', this._settings, `show-${k}`);
            this.menu.addMenuItem(this._rows[k]);
        }
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const look = new PopupMenu.PopupSubMenuMenuItem(t('Aussehen', 'Appearance'), true);
        look.icon.icon_name = 'preferences-desktop-appearance-symbolic';
        look.menu.addMenuItem(new SpacingRow(this._settings));
        const lines = new PopupMenu.PopupSwitchMenuItem(t('Trennstriche', 'Separator lines'),
            this._settings.get_boolean('separators'));
        // Without 'activate' the menu stays open
        lines.activate = () => lines.toggle();
        lines.connect('toggled', (_i, on) => this._settings.set_boolean('separators', on));
        look.menu.addMenuItem(lines);
        this._look = look;
        this._linesRow = lines;
        this.menu.addMenuItem(look);
        this.menu.addAction(t('Systemüberwachung öffnen', 'Open system monitor'), () => {
            Shell.AppSystem.get_default().lookup_app('org.gnome.SystemMonitor.desktop')?.activate();
        });
        this.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._measure();
                this._soundRefresh();
            }
        });
    }

    _visible() {
        const lines = this._settings.get_boolean('separators');
        const gap = this._settings.get_int('spacing');
        // With lines the space is split between both sides, so the total stays the same
        this._box.style = `spacing: ${lines ? Math.round(gap / 2) : gap}px;`;
        if (this._linesRow.state !== lines)
            this._linesRow.setToggleState(lines);
        let any = false;
        for (const k of KEYS) {
            const on = this._settings.get_boolean(`show-${k}`);
            this._lines[k].visible = lines && on && any;
            this._items[k].box.visible = on;
            any ||= on;
        }
        this._empty.visible = !any;
    }

    _setProfile(id) {
        Gio.DBus.system.call('net.hadess.PowerProfiles', '/net/hadess/PowerProfiles',
            'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', ['net.hadess.PowerProfiles', 'ActiveProfile', new GLib.Variant('s', id)]),
            null, Gio.DBusCallFlags.NONE, -1, null, (c, r) => {
                try {
                    c.call_finish(r);
                } catch (e) {
                    Main.notifyError('Surface Panel', e.message);
                }
            });
    }

    _soundRun(command, done) {
        try {
            const p = Gio.Subprocess.new([SOUND[0], command],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            p.communicate_utf8_async(null, null, (q, r) => {
                let ok = false, out = '';
                try {
                    [, out] = q.communicate_utf8_finish(r);
                    ok = q.get_successful();
                } catch (e) {
                    logError(e, 'Surface Panel');
                }
                if (!this._gone)
                    done(ok, out ?? '');
            });
        } catch (e) {
            logError(e, 'Surface Panel');
            done(false, '');
        }
    }

    _soundRefresh() {
        if (!this._sound || this._soundBusy)
            return;
        this._soundRun('status', (_ok, out) => {
            if (!this._soundBusy)
                this._sound.setToggleState(out.split('\n')[0].trim() === 'active');
        });
    }

    _soundSet(on) {
        this._soundBusy = true;
        this._sound.setSensitive(false);
        this._soundRun(on ? SOUND[1] : SOUND[2], ok => {
            this._soundBusy = false;
            this._sound.setSensitive(true);
            if (!ok)
                Main.notifyError('Surface Panel', t('Klang konnte nicht umgeschaltet werden.', 'Could not switch the sound.'));
            this._soundRefresh();
        });
    }

    _measure() {
        const v = this._v;
        this._tempDir ??= find('/sys/class/thermal', 'thermal_zone', 'type', 'x86_pkg_temp');
        const raw = parseInt(read(`${this._tempDir}/temp`));
        v.temp = Number.isNaN(raw) ? null : Math.round(raw / 1000);

        // "cpu" = all together, "cpu0", "cpu1", … = single logical cores
        let max = null;
        for (const line of (read('/proc/stat') ?? '').split('\n')) {
            if (!line.startsWith('cpu'))
                break;
            const [name, ...rest] = line.split(/\s+/);
            const z = rest.slice(0, 8).map(Number);
            const all = z.reduce((a, b) => a + b, 0), idle = z[3] + z[4];
            const old = this._last[name];
            if (old && all <= old[0])
                continue;
            this._last[name] = [all, idle];
            if (!old)
                continue;
            const p = Math.min(100, Math.max(0, Math.round(100 * (1 - (idle - old[1]) / (all - old[0])))));
            if (name === 'cpu')
                v.cpu = p;
            else if (max === null || p > max)
                [max, v.coreNo] = [p, Number(name.slice(3))];
        }
        if (max !== null)
            v.core = max;

        const mem = read('/proc/meminfo') ?? '';
        const kb = n => Number(mem.match(new RegExp(`^${n}:\\s+(\\d+)`, 'm'))?.[1]);
        v.ramAll = kb('MemTotal') / 1048576;
        v.ramUsed = v.ramAll - kb('MemAvailable') / 1048576;

        this._fanDir ??= find('/sys/class/hwmon', 'hwmon', 'name', 'surface_fan');
        v.fan = this._fanDir ? read(`${this._fanDir}/fan1_input`) : null;
        const bat = '/sys/class/power_supply/BAT1';
        v.battery = read(`${bat}/capacity`);
        v.batState = read(`${bat}/status`);
        v.batPower = Number(read(`${bat}/power_now`) ?? 0) / 1e6;
        this._show();
    }

    _show() {
        const v = this._v, i = this._items, r = this._rows;
        const pc = n => n === undefined || n === null ? '–' : `${n}%`;
        const ram = v.ramAll ? Math.round(100 * v.ramUsed / v.ramAll) : null;
        const id = this._power?.ActiveProfile;
        const [profile, icon] = PROFILES[id] ?? ['–', PROFILES.balanced[1]];

        i.temp.label.text = v.temp === null ? '–' : `${v.temp}°`;
        i.cpu.label.text = pc(v.cpu);
        i.core.label.text = `↑${pc(v.core)}`;
        i.ram.label.text = pc(ram);
        i.fan.label.text = v.fan ?? '–';
        i.battery.label.text = pc(v.battery);
        i.profile.icon.icon_name = icon;
        for (const [cls, on] of [['surface-panel-hot', v.temp >= HOT],
            ['surface-panel-warm', v.temp >= WARM && v.temp < HOT]]) {
            if (on)
                i.temp.label.add_style_class_name(cls);
            else
                i.temp.label.remove_style_class_name(cls);
        }

        r.temp.label.text = `${t('CPU-Temperatur', 'CPU temperature')}: ${v.temp ?? '–'} °C`;
        r.cpu.label.text = `${t('CPU-Auslastung', 'CPU load')}: ${pc(v.cpu)}`;
        r.core.label.text = `${t('Stärkster Kern', 'Busiest core')}: ${pc(v.core)}${v.core === undefined ? '' : ` (${t('Kern', 'core')} ${v.coreNo + 1})`}`;
        r.ram.label.text = `RAM: ${num(v.ramUsed ?? 0)} ${t('von', 'of')} ${num(v.ramAll ?? 0)} GB (${pc(ram)})`;
        r.fan.label.text = `${t('Lüfter', 'Fan')}: ${v.fan ?? '–'} ${t('U/min', 'rpm')}`;
        const power = v.batPower >= 0.1 ? `, ${num(v.batPower)} W` : '';
        r.battery.label.text = `${t('Akku', 'Battery')}: ${pc(v.battery)} (${BATTERY[v.batState] ?? '–'}${power})`;
        r.profile.label.text = `${t('Profil-Symbol', 'Profile icon')}: ${profile}`;
        this._profile.label.text = `${t('Leistung', 'Power')}: ${profile}`;
        this._profile.icon.icon_name = icon;
        for (const [k, row] of Object.entries(this._profileRows))
            row.setOrnament(k === id ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
    }

    destroy() {
        this._gone = true;
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = null;
        this._settings.disconnect(this._settingsId);
        this._power.disconnect(this._powerId);
        super.destroy();
    }
});

export default class SurfacePanel extends Extension {
    enable() {
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
