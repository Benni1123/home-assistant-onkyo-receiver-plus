const FEATURES = {
  volumeSet: 4,
  mute: 8,
  turnOn: 128,
  turnOff: 256,
  volumeStep: 1024,
  source: 2048,
  browse: 131072,
};
const ARTWORK_GRACE_MS = 3000;
const RADIO_ARTWORK_GRACE_MS = 23000;
const ARTWORK_RETRY_DELAYS_MS = [0, 350, 800, 1500, 2500, 4000, 6000, 7500];
const NET_SHORTCUTS = [
  ["TuneIn", "net_tunein", "radio"],
  ["Spotify", "net_spotify", "spotify"],
  ["Deezer", "net_deezer", "music"],
  ["TIDAL", "net_tidal", "waves"],
  ["Amazon Music", "net_amazon_music", "music-box-outline"],
  ["Music Server", "net_music_server", "server"],
  ["USB Front", "net_usb_front", "usb"],
  ["USB Rear", "net_usb_rear", "usb"],
];
const STREAM_HELP = {
  airplay: ["AirPlay", "cast-variant", "Öffne AirPlay auf deinem Apple-Gerät und wähle den Onkyo als Wiedergabeziel."],
  cast: ["Google Cast", "cast", "Tippe in einer Cast-fähigen App auf das Cast-Symbol und wähle den Onkyo als Wiedergabeziel."],
};
const SERVICE_OPTIONS = [
  ...NET_SHORTCUTS.map(([label, value]) => ({ value, label })),
  ...Object.entries(STREAM_HELP).map(([value, [label]]) => ({ value, label })),
];
const DEFAULT_SERVICES = SERVICE_OPTIONS.map(({ value }) => value);
const TUNEIN_TYPE = "onkyo_tunein";
const TUNEIN_ROOT = "tunein";
const FAVORITES_LIMIT = 12;
const INPUT_ICONS = [
  [/^hdmi\b/i, "hdmi-port"],
  [/\bxbox\b/i, "microsoft-xbox"],
  [/\b(?:playstation|ps[345])\b/i, "sony-playstation"],
  [/\b(?:nintendo|switch 2)\b/i, "nintendo-switch"],
  [/\b(?:google tv|chromecast)\b/i, "cast"],
  [/\b(?:apple tv|fire tv|roku|shield tv)\b/i, "television-play"],
  [/\b(?:game\d*|console)\b/i, "gamepad-variant-outline"],
  [/\b(?:pc|computer)\b/i, "desktop-tower-monitor"],
  [/\b(?:blu-ray|dvd|bd|sacd)\b/i, "disc-player"],
  [/\b(?:cd|phono)\b/i, "audio-input-rca"],
  [/\b(?:cbl|sat|satellite|xm|sirius)\b/i, "satellite-variant"],
  [/\b(?:strm box|streaming box)\b/i, "television-play"],
  [/\b(?:vcr|dvr)\b/i, "vhs"],
  [/\b(?:p4s|dlna|music server)\b/i, "server"],
  [/\binternet radio\b/i, "radio-tower"],
  [/\b(?:tape\d*|cassette)\b/i, "cassette"],
  [/\b(?:tv|earc|arc)\b/i, "television"],
  [/\b(?:dab|fm|am|tuner|tunein)\b/i, "radio"],
  [/\b(?:net|network)\b/i, "web"],
  [/\bairplay\b/i, "cast-variant"],
  [/\bbluetooth\b/i, "bluetooth"],
  [/\busb\b/i, "usb"],
  [/\b(?:line\d*|aux\d*|optical|coax(?:ial)?|analog|multi ch)\b/i, "audio-input-rca"],
  [/\buniversal port\b/i, "connection"],
  [/\bmain source\b/i, "import"],
];
const sourceIcon = name => INPUT_ICONS.find(([pattern]) => pattern.test(name.trim()))?.[1] ?? "video-input-component";

function dropdownItem(value, label, icon) {
  const item = document.createElement("ha-dropdown-item");
  item.setAttribute("value", value);
  if (icon) {
    const glyph = document.createElement("ha-icon");
    glyph.slot = "icon";
    glyph.setAttribute("icon", icon.includes(":") ? icon : `mdi:${icon}`);
    item.append(glyph);
  }
  item.append(label);
  return item;
}

const RIPPLE_STYLES = `
  button, a.action { position: relative; }
  .ripple-layer {
    position: absolute; inset: 0; overflow: hidden;
    border-radius: inherit; pointer-events: none;
  }
  .ripple-wave { position: absolute; border-radius: 50%; background: currentColor; }
`;

function showPressRipple(event) {
  const control = event.target.closest("button, a.action");
  if (!control || control.matches(":disabled, [aria-disabled='true']")) return;

  const bounds = control.getBoundingClientRect();
  const x = event.detail ? event.clientX - bounds.left : bounds.width / 2;
  const y = event.detail ? event.clientY - bounds.top : bounds.height / 2;
  const radius = Math.hypot(Math.max(x, bounds.width - x), Math.max(y, bounds.height - y));
  const layer = document.createElement("span");
  layer.className = "ripple-layer";
  layer.setAttribute("aria-hidden", "true");
  const wave = document.createElement("span");
  wave.className = "ripple-wave";
  Object.assign(wave.style, {
    left: `${x - radius}px`, top: `${y - radius}px`,
    width: `${2 * radius}px`, height: `${2 * radius}px`,
  });
  layer.append(wave);
  control.append(layer);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const animation = wave.animate(reducedMotion
    ? [{ opacity: 0.18 }, { opacity: 0 }]
    : [
      { transform: "scale(0)", opacity: 0.2 },
      { transform: "scale(0.8)", opacity: 0.16, offset: 0.45 },
      { transform: "scale(1)", opacity: 0 },
    ], { duration: reducedMotion ? 140 : 360, easing: "ease-out" });
  animation.finished.then(() => layer.remove(), () => layer.remove());
}

class OnkyoMaterialPlayer extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        ${RIPPLE_STYLES}
        :host {
          --mp-accent: var(--md-sys-color-primary, var(--primary-color));
          --mp-tonal: var(--md-sys-color-secondary-container, var(--secondary-background-color));
          --mp-on-tonal: var(--md-sys-color-on-secondary-container, var(--primary-text-color));
          --mp-muted: var(--md-sys-color-on-surface-variant, var(--secondary-text-color));
        }
        [hidden] { display: none !important; }
        ha-card {
          padding: 18px;
          border-radius: var(--ha-card-border-radius, 28px);
          container-type: inline-size;
        }
        header { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
        .breadcrumb { display: block; color: var(--mp-muted); font-size: 13px; }
        .header-actions { display: flex; align-items: center; flex-shrink: 0; margin-inline-start: auto; }
        .header-button {
          display: grid; place-items: center; width: 36px; height: 40px;
          padding: 0; border: 0; border-radius: 50%; background: none;
          color: var(--mp-muted); cursor: pointer;
        }
        .header-button:hover { background: var(--md-sys-color-surface-container-high, var(--mp-tonal)); }
        .art {
          --art-height: min(56.25cqi, 240px);
          height: var(--art-height);
          width: min(100%, calc(var(--art-height) * var(--art-ratio, 1)));
          margin: 24px auto; overflow: hidden; border-radius: 4px;
        }
        .art:empty { background: var(--mp-tonal); }
        .art img { display: block; width: 100%; height: 100%; object-fit: contain; }
        .art[hidden] + .subtitle { margin-top: 12px; }
        .heading { min-width: 0; }
        .name {
          max-width: 100%; padding: 0; border: 0; background: none;
          color: inherit; font: inherit; font-size: 20px; line-height: 1.25;
          text-align: left; cursor: pointer; overflow-wrap: anywhere;
        }
        .subtitle { display: block; font-size: 20px; font-weight: 600; overflow-wrap: anywhere; }
        .detail { color: var(--mp-muted); font-size: 13px; overflow-wrap: anywhere; }
        .current-input { display: block; }
         ha-dialog {
           --ha-dialog-width-lg: 800px;
           --ha-dialog-surface-background: var(--md-sys-color-surface-container-high, var(--card-background-color));
           --ha-dialog-border-radius: 28px;
           --popup-section: var(--md-sys-color-surface-container-low, var(--secondary-background-color));
           --popup-field: var(--md-sys-color-surface-container-highest, var(--secondary-background-color));
           color: var(--md-sys-color-on-surface, var(--primary-text-color));
         }
         ha-dialog h3 { color: var(--mp-muted); font-size: 14px; font-weight: 600; margin: 0 0 8px; }
         ha-dialog ul { list-style: none; margin: 0; padding: 0; }
         ha-dialog ul.popup-section { margin-block: 12px; padding: 14px; }
         ha-dialog li, .station-search { display: flex; gap: 8px; align-items: center; }
         ha-dialog li { min-height: 40px; justify-content: space-between; overflow-wrap: anywhere; }
         ha-dialog time { color: var(--mp-muted); flex-shrink: 0; }
         ha-dialog button {
           display: inline-flex; gap: 8px; align-items: center; justify-content: center;
           min-height: 44px; border: 0; border-radius: 24px; padding: 6px 16px;
           background: var(--mp-tonal); color: var(--mp-on-tonal); font: inherit; cursor: pointer;
         }
         ha-dialog button.primary { background: var(--mp-accent); color: var(--md-sys-color-on-primary, var(--text-primary-color)); }
         ha-dialog button:not(:disabled):hover { filter: brightness(1.08); }
         ha-dialog button:disabled { opacity: .48; cursor: default; }
         ha-dialog button ha-icon { flex-shrink: 0; --mdc-icon-size: 20px; }
         ha-dialog :is(input, select) {
           box-sizing: border-box; min-width: 0; width: 100%; min-height: 48px;
           background: var(--popup-field); color: inherit; border: 0; border-radius: 14px;
           padding: 8px 14px; font: inherit; accent-color: var(--mp-accent);
         }
         .station-search { flex-wrap: wrap; }
         .station-search input { flex: 1 1 145px; }
         .popup-section { background: var(--popup-section); border-radius: 24px; padding: 14px; margin-block: 12px; }
         :is(.favorite-status, .fm-status, .recent-status):empty { display: none; }
         ha-dropdown::part(menu) {
           box-sizing: border-box; min-width: min(340px, calc(var(--safe-width, 100vw) - 32px));
         }
         ha-dropdown-item { border-radius: 16px; }
         ha-dropdown-item::part(label) { white-space: normal; overflow-wrap: anywhere; }
         .fm-controls, .radio-save { display: grid; gap: 10px; }
         .fm-controls label, .radio-save label, .dab-controls label {
           display: grid; gap: 5px; min-width: 0; color: var(--mp-muted); font-size: 13px;
         }
         .fm-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
         .radio-save button { justify-self: start; }
         .radio-replace { justify-self: start; min-height: 44px; align-content: center; }
         .dab-controls label { margin-block: 12px 8px; }
         .dab-stations { max-height: min(360px, 42dvh); overflow-y: auto; }
         .station-row { min-height: 48px; gap: 12px; }
         .station-name { min-width: 0; padding-block: 6px; line-height: 1.3; }
         .station-row .station-name { display: flex; align-items: center; gap: 12px;
           justify-content: start; flex: 1; background: transparent; color: inherit; text-align: start;
           border: 0; border-radius: 16px; padding-inline: 8px; min-height: 48px; font: inherit; cursor: pointer; }
         .station-row .station-name:hover { background: var(--mp-tonal); }
        .station-play { display: grid; place-items: center; flex: 0 0 32px; height: 32px;
          border-radius: 50%; color: var(--mp-accent); background: var(--mp-tonal); }
        .station-play ha-icon { --mdc-icon-size: 20px; }
        .station-label { min-width: 0; overflow-wrap: anywhere; }
         .station-region summary { cursor: pointer; padding-block: 8px; }
         .station-region select { margin-block-end: 8px; }
        .station-genre { display: block; margin-top: 2px; color: var(--mp-muted); font-size: 12px; }
        .favorites-dialog .station-action {
          display: inline-grid; place-items: center; flex: 0 0 44px;
          width: 44px; height: 44px; padding: 0; border-radius: 50%;
          background: transparent; color: var(--mp-muted);
        }
        .station-action:not(:disabled):hover { background: var(--mp-tonal); }
        .favorites-dialog .station-action.is-saved { color: var(--mp-accent); opacity: 1; }
        .saved-stations .empty { margin: 4px 0; min-height: 0; }
        .recent-dialog .recent-tracks li {
          gap: 8px 20px; min-height: 56px; padding: 8px 0;
          border-bottom: 1px solid var(--divider-color);
          font-size: 16px;
        }
        .recent-dialog time { font-size: 13px; white-space: nowrap; }
        .recent-source { display: block; margin-top: 3px; }
        .full-history { margin-top: 16px; }
        @media (max-width: 500px) {
          .recent-dialog .recent-tracks li { align-items: flex-start; flex-direction: column; }
        }
        .volume {
          display: flex; gap: 5px; align-items: center; flex-wrap: wrap;
          margin-top: 16px;
        }
        .round, .action {
          display: inline-flex; align-items: center; justify-content: center;
          border: 0; background: var(--md-sys-color-surface, var(--secondary-background-color)); color: var(--mp-muted);
          cursor: pointer; font: inherit; text-decoration: none; box-sizing: border-box;
          -webkit-tap-highlight-color: transparent;
        }
        .round { width: 40px; height: 40px; flex: 0 0 40px; border-radius: 50%; }
        .action { width: 44px; height: 44px; border-radius: 50%; }
        .round:disabled, .action:disabled { opacity: .38; cursor: default; }
        .round[aria-pressed="true"], .action.active {
          background: var(--mp-accent);
          color: var(--md-sys-color-on-primary, var(--text-primary-color));
        }
        .round:not(:disabled):hover, .action:not(:disabled):hover { filter: brightness(1.12); }
        .header-actions .power {
          flex: 0 0 44px; margin-inline-start: 4px;
          background: var(--ha-color-fill-danger-loud-resting, #c62828);
          color: var(--ha-color-on-fill-danger-loud, #fff);
        }
        :is(button, input, a, select):focus-visible { outline: 2px solid var(--mp-accent); outline-offset: 3px; }
        ha-icon { --mdc-icon-size: 22px; }
        input[type="range"] {
          appearance: none; flex: 1 1 38px; min-width: 38px; height: 16px; margin: 0 3px;
          border-radius: 12px; cursor: pointer;
          background: linear-gradient(to right, var(--mp-accent) var(--fill, 0%), var(--mp-tonal) var(--fill, 0%));
        }
        input:disabled { opacity: .38; cursor: default; }
        input::-webkit-slider-thumb {
          appearance: none; width: 10px; height: 28px; border-radius: 8px;
          background: var(--mp-accent);
        }
        input::-moz-range-thumb { width: 10px; height: 28px; border: 0; border-radius: 8px; background: var(--mp-accent); }
        output { margin-left: auto; min-width: 36px; text-align: right; color: var(--mp-muted); font-variant-numeric: tabular-nums; }
        .actions { display: flex; justify-content: space-evenly; gap: 6px; flex-wrap: wrap; margin-top: 14px; }
        :is(.source, .net-menu) ha-dropdown-item[selected] {
          background-color: var(--md-sys-color-tertiary-container, var(--ha-color-fill-primary-quiet-resting));
          color: var(--md-sys-color-on-tertiary-container, var(--primary-color));
        }
        .error { margin: 10px 0 0; color: var(--error-color); }
        ha-card.compact {
          display: grid; grid-template-columns: minmax(0, 1fr) auto;
          align-items: center; column-gap: 12px;
        }
         .compact :is(.settings, .menu, .art, .subtitle, .detail, .volume, .browse, .radio-browse, .fm-radio, .tunein, .source, .net-menu) { display: none; }
        .compact .name:disabled { cursor: default; }
        .compact .actions { grid-column: 2; margin: 0; }
        .compact.power-in-header header { grid-column: 1 / -1; }
        .compact .error { grid-column: 1 / -1; }
      </style>
      <ha-card>
        <header>
          <div class="heading">
            <span class="breadcrumb"></span>
            <button type="button" class="name" title="Gerätedetails"></button>
            <span class="breadcrumb standby-label" hidden>Aus</span>
          </div>
          <div class="header-actions">
            <button type="button" class="header-button history" aria-label="Verlauf" title="Verlauf"><ha-icon icon="mdi:chart-box-outline"></ha-icon></button>
            <button type="button" class="header-button settings" aria-label="Einstellungen" title="Einstellungen"><ha-icon icon="mdi:cog-outline"></ha-icon></button>
            <ha-dropdown class="menu" placement="bottom-end">
              <button type="button" slot="trigger" class="header-button" aria-label="Menü" title="Menü"><ha-icon icon="mdi:dots-vertical"></ha-icon></button>
              <ha-dropdown-item value="add_to"><ha-icon slot="icon" icon="mdi:plus-box-multiple-outline"></ha-icon>Hinzufügen zu …</ha-dropdown-item>
              <ha-dropdown-item value="device"><ha-icon slot="icon" icon="mdi:devices"></ha-icon>Geräte-Informationen</ha-dropdown-item>
              <ha-dropdown-item value="related"><ha-icon slot="icon" icon="mdi:link-variant"></ha-icon>Zugehörig</ha-dropdown-item>
              <ha-dropdown-item value="details"><ha-icon slot="icon" icon="mdi:information-outline"></ha-icon>Details</ha-dropdown-item>
            </ha-dropdown>
          </div>
        </header>
        <div class="art" hidden></div>
        <span class="subtitle"></span>
        <div class="detail artist" hidden></div>
        <div class="detail current-input" hidden></div>
        <div class="volume">
          <button type="button" class="round mute" aria-label="Stummschalten" title="Stummschalten"><ha-icon></ha-icon></button>
          <button type="button" class="round down" aria-label="Leiser" title="Leiser"><ha-icon icon="mdi:minus"></ha-icon></button>
          <input type="range" min="0" max="100" step="1" aria-label="Lautstärke">
          <button type="button" class="round up" aria-label="Lauter" title="Lauter"><ha-icon icon="mdi:plus"></ha-icon></button>
          <output></output>
        </div>
        <div class="actions">
          <a class="action browse" aria-label="Medien durchsuchen" title="Medien durchsuchen"><ha-icon icon="mdi:play-box-multiple-outline"></ha-icon></a>
          <ha-dropdown class="source" placement="bottom">
            <button type="button" slot="trigger" class="action" aria-label="Eingang wählen" title="Eingang wählen"><ha-icon icon="mdi:import"></ha-icon></button>
          </ha-dropdown>
           <button type="button" class="action tunein" aria-label="TuneIn: Suche und Favoriten" title="TuneIn: Suche und Favoriten" hidden><ha-icon icon="mdi:radio"></ha-icon></button>
           <button type="button" class="action fm-radio" aria-label="UKW-Radio" title="UKW-Radio" hidden><ha-icon icon="mdi:radio"></ha-icon></button>
          <a class="action radio-browse" hidden><ha-icon icon="mdi:radio"></ha-icon></a>
          <ha-dropdown class="net-menu" placement="bottom" hidden>
            <button type="button" slot="trigger" class="action net-toggle" aria-label="Dienste" title="Dienste"><ha-icon icon="mdi:apps"></ha-icon></button>
          </ha-dropdown>
          <button type="button" class="action power" aria-label="Einschalten" title="Einschalten"><ha-icon icon="mdi:power"></ha-icon></button>
        </div>
         <ha-dialog class="favorites-dialog" header-title="TuneIn" width="large">
          <form class="station-search">
            <input type="search" aria-label="Sendername" placeholder="Sendername" required>
            <button type="submit" class="primary"><ha-icon icon="mdi:magnify"></ha-icon>Suchen</button>
          </form>
          <details class="station-region popup-section">
            <summary>Nach Region suchen</summary>
            <p class="detail region-path"></p>
             <select aria-label="Region auswählen"></select>
             <button type="button" class="region-back">Eine Ebene zurück</button>
             <section class="region-stations" hidden><h3>Sender in dieser Region</h3><ul></ul></section>
          </details>
           <p class="detail">Sendername: abspielen. Stern: speichern.</p>
          <p class="favorite-status detail" role="status"></p>
          <section class="popup-section"><h3>Meine Favoriten</h3><ul class="saved-stations"></ul></section>
          <section class="search-results popup-section" hidden><h3>Suchergebnisse</h3><ul></ul></section>
        </ha-dialog>
          <ha-dialog class="fm-dialog" header-title="Radio" width="large">
            <form class="fm-controls popup-section">
              <label><span>Frequenz (MHz)</span><input class="fm-frequency" type="number" min="87.5" max="108" step="0.05" inputmode="decimal" required></label>
              <div class="fm-buttons">
                <button type="button" data-fm-action="down"><ha-icon icon="mdi:arrow-down"></ha-icon>Abwärts suchen</button>
                <button type="button" data-fm-action="up"><ha-icon icon="mdi:arrow-up"></ha-icon>Aufwärts suchen</button>
                <button type="submit" class="primary"><ha-icon icon="mdi:radio-tower"></ha-icon>Frequenz einstellen</button>
              </div>
              <span class="fm-hint detail">Suchlauf bei „TunMode: Auto“, einzelne Schritte bei „Manual“. Den Modus stellst du mit MODE auf der AVR-Fernbedienung ein.</span>
            </form>
            <section class="dab-controls popup-section" hidden>
              <p class="dab-current"></p>
              <div class="fm-buttons">
                <button type="button" data-dab-action="down"><ha-icon icon="mdi:skip-previous"></ha-icon>Vorheriger Sender</button>
                <button type="button" data-dab-action="up"><ha-icon icon="mdi:skip-next"></ha-icon>Nächster Sender</button>
                <button type="button" data-dab-action="scan"><ha-icon icon="mdi:refresh"></ha-icon>AVR-Senderliste neu einlesen</button>
              </div>
              <label><span>DAB-Sender suchen</span><input class="dab-filter" type="search"></label>
              <ul class="dab-stations"></ul>
            </section>
            <p class="fm-status detail" role="status"></p>
            <section class="popup-section">
              <h3>Meine Sender</h3><ul class="fm-stations"></ul>
              <div class="radio-save">
                <label><span>Sendername für Home Assistant</span><input class="fm-name" maxlength="64"></label>
                <button type="button" data-fm-save><ha-icon icon="mdi:star-outline"></ha-icon>In Meine Sender speichern</button>
              </div>
            </section>
            <section class="popup-section">
              <h3>Auf dem AVR gespeichert</h3><ul class="fm-presets"></ul>
              <div class="radio-save">
                <label><span>AVR-Speicherplatz</span><select class="radio-slot"></select></label>
                <ha-checkbox class="radio-replace" hidden>Belegten Platz überschreiben</ha-checkbox>
                <button type="button" data-radio-store><ha-icon icon="mdi:content-save-outline"></ha-icon>Aktuellen Sender auf dem AVR speichern</button>
              </div>
            </section>
         </ha-dialog>
         <ha-dialog class="recent-dialog" header-title="Zuletzt gehört" width="large">
          <p class="recent-status detail" role="status"></p>
          <ul class="recent-tracks popup-section"></ul>
          <button type="button" class="full-history"><ha-icon icon="mdi:history"></ha-icon>Titelverlauf öffnen</button>
        </ha-dialog>
         <ha-dialog class="stream-dialog" width="large">
          <p class="popup-section"></p>
         </ha-dialog>
         <p class="detail net-status" role="status" hidden>TuneIn wird geöffnet …</p>
         <p class="error" role="alert" hidden></p>
      </ha-card>`;

    const find = (selector) => this.shadowRoot.querySelector(selector);
    this.ui = {
      card: find("ha-card"), header: find("header"), heading: find(".heading"),
      name: find(".name"), subtitle: find(".subtitle"), artist: find(".artist"),
      input: find(".current-input"),
       netMenu: find(".net-menu"), tunein: find(".tunein"), radioBrowse: find(".radio-browse"),
      favorites: find(".favorites-dialog"), favoriteStatus: find(".favorite-status"), savedStations: find(".saved-stations"),
      search: find(".station-search"), results: find(".search-results"),
      region: find(".station-region"), regionSelect: find(".station-region select"),
       regionPath: find(".region-path"), regionBack: find(".region-back"),
       regionStations: find(".region-stations"),
      recent: find(".recent-dialog"), recentStatus: find(".recent-status"), tracks: find(".recent-tracks"),
       stream: find(".stream-dialog"),
       fmRadio: find(".fm-radio"), fm: find(".fm-dialog"),
       fmForm: find(".fm-controls"), fmFrequency: find(".fm-frequency"), fmName: find(".fm-name"),
       fmStatus: find(".fm-status"), fmStations: find(".fm-stations"), fmPresets: find(".fm-presets"),
      area: find(".breadcrumb"), history: find(".history"), settings: find(".settings"), menu: find(".menu"),
      art: find(".art"),
      volume: find(".volume"), slider: find('input[type="range"]'), level: find("output"),
      mute: find(".mute"), down: find(".down"), up: find(".up"),
      actions: find(".actions"), browse: find(".browse"), source: find(".source"),
      power: find(".power"),
      error: find(".error"),
    };
    const ui = this.ui;
     for (const dialog of [ui.favorites, ui.recent, ui.stream, ui.fm]) {
      dialog.addEventListener("closed", (event) => {
        if (event.target === dialog) dialog.open = false;
      });
    }
    ui.card.addEventListener("click", showPressRipple, { capture: true });
    ui.name.onclick = () => this.showMoreInfo();
    ui.history.onclick = () => this.trackSensor ? this.openRecentTracks() : this.showMoreInfo("history");
    find(".full-history").onclick = () => {
      const sensor = this.trackSensor;
      if (!sensor) return;
      ui.recent.addEventListener("closed", () => this.showMoreInfo(undefined, sensor), { once: true });
      ui.recent.open = false;
    };
    ui.settings.onclick = () => this.showMoreInfo("settings");
    ui.menu.addEventListener("wa-select", (event) => {
      const { value } = event.detail.item;
      if (value === "device" && this.deviceId) {
        window.location.assign(`/config/devices/device/${encodeURIComponent(this.deviceId)}`);
      } else {
        this.showMoreInfo(value);
      }
    });
    ui.mute.onclick = () => this.call("volume_mute", { is_volume_muted: !this.attributes.is_volume_muted });
    ui.down.onclick = () => this.step(-1);
    ui.up.onclick = () => this.step(1);
    ui.slider.oninput = () => {
      this.volumePreview = ui.slider.valueAsNumber;
      this.renderVolume();
    };
    ui.slider.onchange = () => this.setVolume(ui.slider.valueAsNumber);
    ui.slider.onblur = () => {
      this.volumePreview = undefined;
      this.renderVolume();
    };
    ui.slider.onpointercancel = ui.slider.onblur;
    ui.source.addEventListener("wa-select", (event) => {
      const source = event.detail.item.value;
      if (source !== this.attributes.source) this.call("select_source", { source });
    });
     ui.tunein.onclick = () => {
       ui.favorites.open = true;
       this.refreshFavorites();
       if (this.regionIncomplete) this.loadRegions(this.regions);
     };
    ui.netMenu.addEventListener("wa-select", (event) => this.selectNetItem(event.detail.item.value));
    ui.netShortcuts = NET_SHORTCUTS.map(([name, command, icon]) => {
       const item = dropdownItem(command, name, icon);
       ui.netMenu.append(item);
      return { item, name, command };
    });
    ui.streamItems = Object.entries(STREAM_HELP).map(([key, [name, icon]]) => {
      const item = dropdownItem(key, name, icon);
       ui.netMenu.append(item);
      return { item, key, name };
    });
    ui.search.onsubmit = (event) => {
      event.preventDefault();
      this.searchStations();
    };
     ui.region.ontoggle = () => {
       if (ui.region.open && !this.regions) this.loadRegions([]);
    };
    ui.regionSelect.onchange = () => {
      const next = this.regionOptions?.find(item => item.media_content_id === ui.regionSelect.value);
      if (next) this.loadRegions([...(this.regions ?? []), next]);
    };
     ui.regionBack.onclick = () => this.loadRegions((this.regions ?? []).slice(0, -1));
     ui.fmRadio.onclick = () => this.openRadio(ui.fmRadio.dataset.band);
     ui.fmFrequency.oninput = () => { this.fmFrequencyEdited = true; };
     const slot = find(".radio-slot");
     const replace = find(".radio-replace");
     slot.onchange = () => {
       replace.hidden = !this.fmPresets?.some(preset => preset.number === Number(slot.value));
       replace.checked = false;
     };
     find(".dab-filter").oninput = () => this.renderDabStations();
     for (const button of ui.fm.querySelectorAll("[data-dab-action]")) {
       button.onclick = () => this.runFm(async () => {
         const action = button.dataset.dabAction;
         const result = await this.fmControl(action);
         if (action === "scan") await this.refreshFm(true);
         else this.setDabStation(result.station);
       });
     }
     ui.fmForm.onsubmit = (event) => {
       event.preventDefault();
       this.runFm(async () => {
         const { frequency } = await this.fmControl("tune", { frequency: ui.fmFrequency.valueAsNumber });
         this.setFmFrequency(frequency, ui.fmName.value);
       });
     };
     for (const button of ui.fmForm.querySelectorAll("[data-fm-action]")) {
       button.onclick = () => this.runFm(async () => {
          const { frequency } = await this.fmControl(button.dataset.fmAction);
          this.setFmFrequency(frequency);
        }, "Warte auf die Frequenz vom AVR …");
     }
     find("[data-fm-save]").onclick = () => {
       if (this.radioBand === "FM" && !ui.fmForm.reportValidity()) return;
       const name = ui.fmName.value.trim();
       if (!name) {
         ui.fmName.focus();
         ui.fmStatus.textContent = "Gib einen Sendernamen ein.";
         return;
       }
       this.runFm(async () => {
         if (this.radioBand === "FM") {
           await this._hass.callService("onkyo_receiver_plus", "save_fm_station", {
             entity_id: this.config.entity, name, frequency: ui.fmFrequency.valueAsNumber,
           });
         } else {
           await this.fmControl("save", { name, station: this.dabStation });
         }
         await this.refreshFm(false);
         ui.fmStatus.textContent = `${name} gespeichert.`;
       });
     };
     find("[data-radio-store]").onclick = () => {
       const number = Number(slot.value);
       if (!number) {
         ui.fmStatus.textContent = "Wähle einen AVR-Speicherplatz.";
         return;
       }
       const occupied = this.fmPresets?.find(preset => preset.number === number);
       if (occupied && !replace.checked) {
         ui.fmStatus.textContent = "Bestätige, dass du den belegten Platz überschreiben willst.";
         return;
       }
       if (this.radioBand === "FM" && !ui.fmForm.reportValidity()) return;
       this.runFm(async () => {
         const data = this.radioBand === "FM"
           ? { frequency: ui.fmFrequency.valueAsNumber } : { station: this.dabStation };
         await this.fmControl("store_preset", { ...data, preset: number, ...(occupied && { replace: occupied.identity }) });
         await this.refreshFm(false);
         ui.fmStatus.textContent = `Platz ${number} auf dem AVR gespeichert.`;
       });
     };
     ui.power.onclick = () => this.call(this.isOff ? "turn_on" : "turn_off");
   }

   async fmControl(action, data = {}) {
     const { response } = await this._hass.callWS({
       type: "call_service", domain: "onkyo_receiver_plus", service: "radio_control", return_response: true,
       service_data: { entity_id: this.config.entity, band: this.radioBand, action, ...data },
     });
     return response;
   }

    async runFm(operation, pending = "Bitte warten …") {
     if (this.fmBusy) return;
     const { fm, fmStatus } = this.ui;
     this.fmBusy = true;
      fmStatus.textContent = pending;
     fm.querySelectorAll("button, input, select, ha-checkbox").forEach(control => { control.disabled = true; });
     try {
       await operation();
        if (fmStatus.textContent === pending) fmStatus.textContent = "";
     } catch (error) {
       fmStatus.textContent = error.message || "UKW-Aktion fehlgeschlagen.";
     } finally {
       fm.querySelectorAll("button, input, select, ha-checkbox").forEach(control => { control.disabled = false; });
       this.fmBusy = false;
       this.flushFmReconnect();
     }
   }

   setFmFrequency(frequency, name) {
     const { fmFrequency, fmName } = this.ui;
     this.fmFrequencyEdited = false;
     this.fmReconnect = null;
     fmFrequency.value = frequency ?? "";
     const known = this.fmStations?.find(station => station.freq === frequency)
       ?? this.fmPresets?.find(preset => preset.freq === frequency);
     fmName.value = name ?? known?.name ?? "";
   }

   openRadio(band) {
     this.setRadioBand(band);
     this.ui.fm.open = true;
     this.fmConnection = this.fmConnectionKey;
     this.fmReconnect = null;
     if (band === "FM") this.setFmFrequency(null);
     this.runFm(() => this.refreshFm(true));
   }

   get fmConnectionKey() {
     return isActive(this.entity?.state) && /^fm$/i.test(this.attributes.source?.trim())
       ? this.config.entity : null;
   }

   watchFmConnection() {
     if (!this.ui.fm.open || this.radioBand !== "FM") return;
     const connection = this.fmConnectionKey;
     if (connection === this.fmConnection) return;
     this.fmConnection = connection;
     this.fmReconnect = connection ? {} : null;
     if (!connection && !this.fmFrequencyEdited) this.ui.fmFrequency.value = "";
     this.flushFmReconnect();
   }

   async flushFmReconnect() {
     const request = this.fmReconnect;
     if (!request || request.started || this.fmFrequencyEdited || this.fmBusy || !this.ui.fm.open || this.radioBand !== "FM") return;
     request.started = true;
     const stillCurrent = () => this.fmReconnect === request && this.ui.fm.open && this.radioBand === "FM";
     try {
       const { frequency, receiver_error } = await this.fmControl("info");
       if (!stillCurrent()) return;
       if (!this.fmFrequencyEdited) this.ui.fmFrequency.value = frequency ?? "";
       if (receiver_error && !this.ui.fmStatus.textContent) this.ui.fmStatus.textContent = receiver_error;
     } catch (error) {
       if (stillCurrent() && !this.ui.fmStatus.textContent) {
         this.ui.fmStatus.textContent = error.message || "Die UKW-Frequenz konnte nicht gelesen werden.";
       }
     }
   }

   setRadioBand(band) {
     if (band !== this.radioBand) {
       this.fmFrequencyEdited = false;
       this.fmReconnect = null;
       this.fmConnection = this.fmConnectionKey;
     }
     this.radioBand = band;
     const dab = band === "DAB";
     const { fm, fmForm } = this.ui;
     fm.headerTitle = dab ? "DAB+ Radio" : "UKW-Radio";
     fmForm.hidden = fm.querySelector(".fm-hint").hidden = dab;
     fm.querySelector(".dab-controls").hidden = !dab;
   }

   setDabStation(station, name) {
     this.dabStation = station;
     this.ui.fm.querySelector(".dab-current").textContent = station || "Kein DAB-Sender bestätigt.";
     this.ui.fmName.value = name ?? station ?? "";
   }

   renderDabStations() {
     const { fm } = this.ui;
     const filter = fm.querySelector(".dab-filter").value.trim().toLocaleLowerCase();
     const stations = (this.dabStations ?? []).filter(station => station.toLocaleLowerCase().includes(filter));
     this.renderFmList(fm.querySelector(".dab-stations"), stations.map(station => ({ name: station, station })),
       filter ? "Keine passenden Sender." : "Lies die Senderliste vom AVR ein.");
   }

   presetLabel(entry) {
     const frequency = entry.freq == null ? "" : `${entry.freq.toLocaleString("de-DE")} MHz`;
     const title = [entry.name, frequency].filter(Boolean).join(" · ") || "Belegt";
     return `${entry.number}. ${title}${entry.band ? ` (${entry.band})` : ""}`;
   }

   async refreshFm(fillForm) {
     const { fm, fmStations, fmPresets, fmStatus } = this.ui;
     const connection = this.fmConnection;
     const reconnect = this.fmReconnect;
     const result = await this.fmControl("info");
     this.fmStations = result.stations;
     this.fmPresets = result.presets;
     if (this.radioBand === "DAB") {
       this.dabStations = result.stations;
       this.renderDabStations();
       if (fillForm) this.setDabStation(result.station);
       this.renderFmList(fmStations, result.favorites, "Noch keine eigenen DAB-Sender gespeichert.");
       if (/^(starting|reading)/.test(result.scan_status)) {
         fmStatus.textContent = "AVR-Senderliste wird eingelesen …";
         clearTimeout(this.radioScanTimer);
         this.radioScanTimer = setTimeout(() => {
           if (fm.open && this.radioBand === "DAB") this.runFm(() => this.refreshFm(true));
         }, 2500);
       } else if (result.scan_status?.startsWith("error:")) {
         fmStatus.textContent = result.scan_status;
       }
     } else {
       if (fillForm && !this.fmFrequencyEdited && connection === this.fmConnection && reconnect === this.fmReconnect) {
         this.setFmFrequency(result.frequency);
       }
       this.renderFmList(fmStations, result.stations, "Noch keine eigenen UKW-Sender gespeichert.");
     }
     this.renderFmList(fmPresets, result.presets, result.presets
       ? "Auf dem AVR sind keine Sender gespeichert." : "Die AVR-Presets konnten nicht gelesen werden.");
     const slot = fm.querySelector(".radio-slot");
     const occupied = new Map((result.presets ?? []).map(entry => [entry.number, entry]));
     const numbers = [...occupied.keys(), ...(result.free_presets ?? [])].sort((a, b) => a - b);
     slot.replaceChildren(new Option("Speicherplatz wählen", ""), ...numbers.map(number =>
       new Option(occupied.has(number) ? this.presetLabel(occupied.get(number)) : `${number}. Frei`, number)));
     slot.onchange();
     if (result.receiver_error) fmStatus.textContent = result.receiver_error;
   }

   renderFmList(list, entries, emptyLabel) {
     list.replaceChildren();
     if (!entries?.length) {
       const empty = document.createElement("li");
       empty.className = "detail";
       empty.textContent = emptyLabel;
       list.append(empty);
       return;
     }
     for (const entry of entries) {
       const row = document.createElement("li");
       row.className = "station-row";
       const button = document.createElement("button");
       button.type = "button";
       button.className = "station-name";
       const play = document.createElement("ha-icon");
       play.setAttribute("icon", "mdi:play");
       const title = document.createElement("span");
       const frequency = entry.freq == null ? "" : `${entry.freq.toLocaleString("de-DE")} MHz`;
       title.textContent = entry.number ? this.presetLabel(entry) : [entry.name, frequency].filter(Boolean).join(" · ");
       const playBadge = document.createElement("span");
       playBadge.className = "station-play";
       playBadge.append(play);
       button.append(playBadge, title);
       button.onclick = () => this.runFm(async () => {
         if (entry.number) {
           if (!entry.band) return;
           await this.fmControl("preset", { preset: entry.number, preset_band: entry.band });
           this.setRadioBand(entry.band);
           await this.refreshFm(true);
         } else if (entry.station) {
           const result = await this.fmControl("tune", { station: entry.station });
           this.setDabStation(result.station, entry.name);
         } else {
           const result = await this.fmControl("tune", { frequency: entry.freq });
           this.setFmFrequency(result.frequency, entry.name);
         }
       });
       if (entry.number && !entry.band) button.setAttribute("aria-disabled", "true");
       row.append(button);
       list.append(row);
     }
   }

  setConfig(config) {
    if (!config.entity?.startsWith("media_player.")) {
      throw new Error("Bitte eine media_player-Entität angeben.");
    }
    const max = config.volume_max ?? 100;
    const step = config.volume_step ?? 1;
    if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(step) || step <= 0 || step > max) {
      throw new Error("volume_max und volume_step müssen gültige Lautstärkewerte sein.");
    }
    this.config = config;
    this.ui.slider.max = max;
    this.ui.slider.step = step;
    this.volumePreview = undefined;
    this.ui.browse.href = `/media-browser/${encodeURIComponent(config.entity)}`;
    this.render();
  }

  set hass(hass) {
    this._hass = hass;
    this.render();
  }

  get entity() {
    return this._hass?.states[this.config?.entity];
  }

  get attributes() {
    return this.entity?.attributes ?? {};
  }

  get deviceId() {
    return this._hass?.entities?.[this.config.entity]?.device_id;
  }

  get netRemote() {
    if (this.config.remote) return this.config.remote;
    if (!this.deviceId) return undefined;
    return Object.entries(this._hass?.entities ?? {}).find(([id, entity]) =>
      id.startsWith("remote.") && entity.device_id === this.deviceId &&
      entity.platform === "onkyo_receiver_plus")?.[0];
  }

  selectNetService(command) {
    this.call("send_command", { command: [command] }, "remote", this.netRemote);
  }

  renderNetOptions(inactive) {
    const ui = this.ui;
    const enabled = this.config.net_services ?? DEFAULT_SERVICES;
    const remote = this._hass?.states?.[this.netRemote];
    const commands = remote?.attributes.commands;
    for (const { item, name, command } of ui.netShortcuts) {
      item.hidden = inactive || !enabled.includes(command) || !isActive(remote?.state) || !commands?.includes(command);
      item.toggleAttribute("selected", this.attributes.net_service === name);
      if (command === "net_tunein") {
        const icon = this.inputIcon(name);
        item.querySelector("ha-icon").setAttribute("icon", icon.includes(":") ? icon : `mdi:${icon}`);
      }
    }
    for (const { item, key, name } of ui.streamItems) {
      item.hidden = inactive || !enabled.includes(key);
      const service = this.attributes.net_service ?? "";
      item.toggleAttribute("selected", service === name || (key === "cast" && service.startsWith("Casting ")));
    }
    ui.netMenu.hidden = [...ui.netMenu.querySelectorAll("ha-dropdown-item")].every(item => item.hidden);
  }

  async selectNetItem(value) {
    const ui = this.ui;
    const item = [...ui.netMenu.querySelectorAll("ha-dropdown-item")].find(entry => entry.value === value);
    if (!item || item.hidden) return;
    if (Object.hasOwn(STREAM_HELP, value)) {
      const [name, , help] = STREAM_HELP[value];
      ui.stream.headerTitle = name;
      ui.stream.querySelector("p").textContent = help;
      ui.stream.open = true;
    } else if (value === "net_tunein") {
      if (this.attributes.net_service === "TuneIn") {
        ui.tunein.click();
        return;
      }
      if (this.tuneInOpening) return;
      this.tuneInOpening = true;
      ui.error.hidden = true;
      const progress = this.shadowRoot.querySelector(".net-status");
      progress.hidden = false;
      try {
        // The browser verifies the NET input before selecting TuneIn.
        await this.browseTuneIn(TUNEIN_ROOT);
      } catch (error) {
        ui.error.textContent = error.message || "TuneIn konnte nicht geöffnet werden.";
        ui.error.hidden = false;
      } finally {
        progress.hidden = true;
        this.tuneInOpening = false;
      }
    } else {
      this.selectNetService(value);
    }
  }

  get favoritesKey() {
    return `onkyo_receiver_plus_tunein_${this.deviceId ?? this.config.entity}`;
  }

  async refreshFavorites() {
    const key = this.favoritesKey;
    if (this.favoritesBusy || this.favoritesLoading) return;
    this.favoritesLoading = true;
    try {
      const { value } = await this._hass.callWS({ type: "frontend/get_user_data", key });
      if (key !== this.favoritesKey) return;
      this.favorites = (Array.isArray(value) ? value : []).filter(station =>
        typeof station?.id === "string" && typeof station?.title === "string").slice(0, FAVORITES_LIMIT);
      this.renderFavorites();
    } catch (error) {
      this.ui.favoriteStatus.textContent = error.message || "Favoriten konnten nicht geladen werden.";
    } finally {
      this.favoritesLoading = false;
    }
  }

  async saveFavorites(stations) {
    const key = this.favoritesKey;
    if (this.favoritesBusy || this.favoritesLoading) return;
    this.favoritesBusy = true;
    try {
      await this._hass.callWS({ type: "frontend/set_user_data", key, value: stations });
      if (key === this.favoritesKey) {
        this.favorites = stations;
        this.ui.favoriteStatus.textContent = "Favoriten gespeichert.";
      }
    } catch (error) {
      this.ui.favoriteStatus.textContent = error.message || "Favoriten konnten nicht gespeichert werden.";
    } finally {
      this.favoritesBusy = false;
      this.renderFavorites();
    }
  }

  browseTuneIn(media_content_id) {
    return this._hass.callWS({
      type: "media_player/browse_media", entity_id: this.config.entity,
      media_content_type: TUNEIN_TYPE, media_content_id,
    });
  }

  async loadRegions(path) {
    const ui = this.ui;
    const current = path.at(-1);
    ui.regionSelect.disabled = ui.regionBack.disabled = true;
    this.regionStations = [];
    this.renderFavorites();
    const options = [];
    const pending = [current?.media_content_id ?? TUNEIN_ROOT];
    const read = new Set();
    this.regionIncomplete = false;
    ui.regionPath.textContent = "Region wird geladen …";
    try {
      this.regions = path;
      this.regionOptions = options;
      const location = current ? `Suchbereich: ${path.map(item => item.title).join(" › ")}` : "Suchbereich: TuneIn";
      do {
        const page = pending.shift();
        if (read.has(page)) continue;
        read.add(page);
        const { children } = await this.browseTuneIn(page);
        const folders = children.filter(item => item.can_expand);
        const regionFolder = current
          ? item => !/^(find by name|by genre|most popular|more stations|nach name suchen|nach genre|beliebteste sender|weitere sender)/i.test(item.title)
          : item => /^(by location|nach ort|nach standort|nach region|local radio|lokales radio)$/i.test(item.title);
        options.push(...folders.filter(regionFolder));
        this.regionStations.push(...children.filter(item => item.can_play && item.media_content_type === TUNEIN_TYPE)
          .map(item => ({ id: item.media_content_id, title: item.title })));
        this.renderFavorites();
        pending.push(...folders.filter(item => /^(more stations|weitere sender)(?: \(\d+–\d+\))?$/i.test(item.title))
          .map(item => item.media_content_id));
        ui.regionPath.textContent = location;
      } while (pending.length && ui.favorites.open && !this.stationBusy);
      this.regionIncomplete = pending.length > 0;
      ui.regionPath.textContent = location;
    } catch (error) {
      ui.regionPath.textContent = error.message || "Regionen konnten nicht geladen werden.";
    } finally {
      ui.regionSelect.replaceChildren(new Option(options.length ? "Region wählen …" : "Keine weiteren Regionen", ""));
      for (const item of options) ui.regionSelect.append(new Option(item.title, item.media_content_id));
      ui.regionSelect.disabled = !options.length;
      ui.regionBack.disabled = !path.length;
    }
  }

  async findStations(words, scope = TUNEIN_ROOT) {
    const { result } = await this._hass.callWS({
      type: "media_player/search_media", entity_id: this.config.entity,
      media_content_id: scope, media_content_type: TUNEIN_TYPE, search_query: words,
    });
    return result.filter(item => item.can_play && item.media_content_type === TUNEIN_TYPE)
      .map(item => ({ id: item.media_content_id, title: item.title }));
  }

  async playStation(station, favorite = null) {
    if (this.stationBusy) return;
    this.stationBusy = true;
    const ui = this.ui;
    const play = (id) => this._hass.callService("media_player", "play_media", {
      media_content_id: id, media_content_type: TUNEIN_TYPE,
    }, { entity_id: this.config.entity });
    try {
      await play(station.id);
      if (favorite && favorite.id !== station.id) {
        await this.saveFavorites(this.favorites.map(entry => entry.id === favorite.id ? station : entry));
      }
      ui.favorites.open = false;
    } catch (error) {
      ui.favorites.open = true;
      const message = error.message || "Sender konnte nicht abgespielt werden.";
      ui.favoriteStatus.textContent = message;
      if (!favorite || !message.includes("The TuneIn list changed")) return;
      ui.favoriteStatus.textContent = "Der Favorit ist umgezogen. Suche den Sender …";
      try {
        const words = favorite.title.replace(/\s+\([^()]*\)$/, "");
        const candidates = (await this.findStations(words))
          .filter(item => item.title.toLowerCase() === favorite.title.toLowerCase());
        if (candidates.length === 1) {
          await play(candidates[0].id);
          await this.saveFavorites(this.favorites.map(entry => entry.id === favorite.id ? candidates[0] : entry));
          ui.favorites.open = false;
        } else {
          this.stationResults = candidates;
          this.recoveringFavorite = candidates.length ? favorite : null;
          this.renderFavorites();
          ui.favoriteStatus.textContent = candidates.length
            ? "Mehrere passende Sender gefunden. Bitte den richtigen antippen."
            : "Kein eindeutiger Treffer. Suche nach dem Sender oder wähle eine Region.";
        }
      } catch (searchError) {
        ui.favoriteStatus.textContent = searchError.message || "Der Favorit konnte nicht gefunden werden.";
      }
    } finally {
      this.stationBusy = false;
    }
  }

  async searchStations() {
    const ui = this.ui;
    const words = ui.search.querySelector("input").value.trim();
    const submit = ui.search.querySelector("button");
    if (!words || submit.disabled) return;
    submit.disabled = true;
    ui.results.hidden = true;
    this.recoveringFavorite = null;
    ui.favoriteStatus.textContent = "Suche läuft …";
    try {
      this.stationResults = await this.findStations(words, ui.region.open ? this.regions?.at(-1)?.media_content_id : undefined);
      ui.favoriteStatus.textContent = this.stationResults.length ? "" : "Keine Sender gefunden.";
      this.renderFavorites();
    } catch (error) {
      ui.favoriteStatus.textContent = error.message || "Sendersuche fehlgeschlagen.";
    } finally {
      submit.disabled = false;
    }
  }

  renderFavorites() {
    const ui = this.ui;
    const stations = this.favorites ?? [];
    const row = (station, icon, label, action, saved = false, favorite = null, hint = "") => {
      const li = document.createElement("li");
      li.className = "station-row";
      const name = document.createElement("button");
      name.type = "button";
      name.className = "station-name";
      name.onclick = () => this.playStation(station, favorite);
      name.setAttribute("aria-label", `${station.title}: Abspielen`);
      const play = document.createElement("span");
      play.className = "station-play";
      play.setAttribute("aria-hidden", "true");
      const glyph = document.createElement("ha-icon");
      glyph.setAttribute("icon", "mdi:play");
      play.append(glyph);
      const text = document.createElement("span");
      text.className = "station-label";
      const parts = /^(.*?)\s+\(([^()]*)\)$/.exec(station.title);
      text.textContent = parts?.[1] ?? station.title;
      if (parts || hint) {
        const genre = document.createElement("span");
        genre.className = "station-genre";
        genre.textContent = hint || parts[2];
        text.append(genre);
      }
      name.append(play, text);
      const button = keyButton(icon, `${station.title}: ${label}`, action);
      button.className = saved ? "station-action is-saved" : "station-action";
      button.disabled = !action;
      li.append(name, button);
      return li;
    };
    ui.savedStations.replaceChildren(...stations.map(station => row(station, "star-off-outline", "Entfernen",
      () => this.saveFavorites(stations.filter(entry => entry.id !== station.id)), false, station)));
    if (!stations.length) {
      const empty = document.createElement("li");
      empty.className = "empty detail";
      empty.textContent = "Noch keine Favoriten.";
      ui.savedStations.append(empty);
    }
    const savedTitles = new Set(stations.map(station => station.title.trim().toLowerCase()));
    const stationRow = (station, favorite = null, hint = "") => {
      const saved = savedTitles.has(station.title.trim().toLowerCase());
      const full = stations.length >= FAVORITES_LIMIT;
      return row(station, saved ? "star" : "star-outline",
        saved ? "Gespeichert" : full ? "Limit erreicht" : "Speichern",
        saved || full ? null : () => this.saveFavorites([...stations, station]), saved, favorite, hint);
    };
    const regional = this.regionStations ?? [];
    ui.regionStations.hidden = !regional.length;
    ui.regionStations.querySelector("ul").replaceChildren(...regional.map(station => stationRow(station)));
    const results = new Map();
    for (const station of this.stationResults ?? []) {
      const title = station.title.trim().toLowerCase();
      const key = this.recoveringFavorite ? station.id : title;
      if (!results.has(key)) results.set(key, station);
    }
    ui.results.hidden = !results.size;
    ui.results.querySelector("ul").replaceChildren(...[...results.values()].map((station, index) =>
      stationRow(station, this.recoveringFavorite, this.recoveringFavorite ? this.stationLocation(station.id, index) : "")));
  }

  stationLocation(id, index) {
    try {
      const token = id.split(":")[1].replace(/-/g, "+").replace(/_/g, "/");
      const raw = Uint8Array.from(atob(token), char => char.charCodeAt(0));
      const [, path] = JSON.parse(new TextDecoder().decode(raw));
      const folders = path.slice(0, -1).map(([, title]) => title).join(" › ");
      return `${folders} · Eintrag ${path.at(-1)[0] + 1}`;
    } catch {
      return `Treffer ${index + 1}`;
    }
  }

  get trackSensor() {
    if (!this.deviceId) return undefined;
    return Object.entries(this._hass?.entities ?? {}).find(([id, entity]) =>
      id.startsWith("sensor.") && entity.device_id === this.deviceId &&
      entity.platform === "onkyo_receiver_plus" && entity.translation_key === "last_played_track")?.[0];
  }

  async openRecentTracks() {
    const ui = this.ui;
    const now = Date.now();
    const start = new Date(now - 30 * 86400000).toISOString();
    const query = new URLSearchParams({
      filter_entity_id: this.trackSensor,
      end_time: new Date(now).toISOString(),
      skip_initial_state: "",
    });
    ui.tracks.replaceChildren();
    ui.recentStatus.textContent = "Verlauf wird geladen …";
    ui.recent.open = true;
    try {
      const data = await this._hass.callApi("GET",
        `history/period/${start}?${query}`);
      const format = new Intl.DateTimeFormat(this._hass.language, { dateStyle: "short", timeStyle: "short" });
      const states = (data[0] ?? []).filter(entry => entry.state && !["unknown", "unavailable"].includes(entry.state));
      const tracks = states.filter((entry, index) => entry.state !== states[index - 1]?.state).slice(-5).reverse();
      ui.tracks.replaceChildren(...tracks.map(entry => {
        const row = document.createElement("li");
        const time = document.createElement("time");
        time.dateTime = entry.last_changed;
        time.textContent = format.format(new Date(entry.last_changed));
        const label = document.createElement("span");
        const { title, artist, source } = entry.attributes ?? {};
        label.textContent = title ? [title, artist].filter(Boolean).join(" — ") : entry.state;
        if (source && title) {
          const detail = document.createElement("span");
          detail.className = "detail recent-source";
          detail.textContent = source;
          label.append(detail);
        }
        row.append(label, time);
        return row;
      }));
      ui.recentStatus.textContent = tracks.length ? "" : "Keine Titel in den letzten 30 Tagen aufgezeichnet.";
    } catch (error) {
      ui.recentStatus.textContent = error.message || "Verlauf konnte nicht geladen werden.";
    }
  }

  showMoreInfo(view, entityId = this.config.entity) {
    this.dispatchEvent(new CustomEvent("hass-more-info", {
      bubbles: true, composed: true, detail: { entityId, view },
    }));
  }

  get isOff() {
    return ["off", "standby"].includes(this.entity?.state);
  }

  supports(feature) {
    return Boolean(this.attributes.supported_features & FEATURES[feature]);
  }

  getCardSize() {
    return this.isOff ? 1 : (this.ui.art.hidden ? 3 : 6);
  }

  _clearArtwork() {
    clearTimeout(this._artTimeout);
    this._artTimeout = undefined;
    this.ui.art.hidden = true;
    this.ui.art.replaceChildren();
  }

  async _updateArtwork(source, picture, isTuneIn) {
    const art = this.ui.art;
    const previous = this._artRequest;
    if (previous?.source === source && previous.picture === picture) return;
    const request = { source, picture };
    this._artRequest = request;

    if (previous?.source !== source) {
      this._clearArtwork();
      art.style.removeProperty("--art-ratio");
    }
    if (!picture) {
      // The receiver can briefly omit the URL between tracks on the same input.
      if (!art.hidden && this._artTimeout === undefined) {
        const grace = isTuneIn ? RADIO_ARTWORK_GRACE_MS : ARTWORK_GRACE_MS;
        this._artTimeout = setTimeout(() => this._clearArtwork(), grace);
      }
      return;
    }
    clearTimeout(this._artTimeout);
    this._artTimeout = undefined;
    // Radio metadata can change while the station's image stays the same.
    // Keep the decoded image visible until a replacement is ready.
    if (!isTuneIn || !art.firstElementChild) {
      art.replaceChildren();
      art.hidden = !art.style.getPropertyValue("--art-ratio");
    }

    for (const delay of ARTWORK_RETRY_DELAYS_MS) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (this._artRequest !== request) return;
      const url = new URL(picture, document.baseURI);
      // The HA proxy can return 404 until the receiver finishes preparing artwork.
      if (delay) url.searchParams.set("_onkyo_art_retry", `${Date.now()}-${delay}`);
      const image = document.createElement("img");
      image.alt = "";
      image.src = url.href;
      try {
        await image.decode();
      } catch {
        continue;
      }
      if (this._artRequest !== request) return;
      if (!image.naturalWidth) continue;

      art.style.setProperty("--art-ratio", image.naturalWidth / image.naturalHeight);
      art.replaceChildren(image);
      art.hidden = false;
      return;
    }
    if (this._artRequest === request) this._clearArtwork();
  }

  render() {
    if (!this.config) return;
    const ui = this.ui;
    const state = this.entity?.state;
    const attr = this.attributes;
    const off = this.isOff;
    const unavailable = !state || ["unavailable", "unknown"].includes(state);
    const inactive = unavailable || off;
    const stateLabel = !state || state === "unavailable" ? "Nicht verfügbar"
      : off ? "Aus" : this._hass?.formatEntityState?.(this.entity) ?? state;
    const powerInHeader = this.config.power_in_header === true;
    const powerRow = powerInHeader ? ui.header.querySelector(".header-actions") : ui.actions;
    if (ui.power.parentElement !== powerRow) powerRow.append(ui.power);
    ui.power.hidden = !this.supports("turnOn") && !this.supports("turnOff");
    ui.card.classList.toggle("power-in-header", powerInHeader);
    ui.card.classList.toggle("compact", off);
    ui.name.disabled = off;
    ui.name.title = off ? "" : "Gerätedetails";
    const areaId = this._hass?.entities?.[this.config.entity]?.area_id
      ?? this._hass?.devices?.[this.deviceId]?.area_id;
    const areaName = this._hass?.areas?.[areaId]?.name;
    ui.area.textContent = areaName ?? "";
    ui.area.hidden = this.config.show_room_name === false || !areaName;
    ui.name.hidden = this.config.show_device_name === false;
    const standby = ui.heading.querySelector(".standby-label");
    standby.hidden = !off || !powerInHeader;
    ui.heading.hidden = ui.area.hidden && ui.name.hidden && standby.hidden;
    const admin = this._hass?.user?.is_admin;
    ui.history.hidden = this.config.show_history_button === false || !this.entity;
    ui.settings.hidden = this.config.show_settings_button === false || !admin;
    ui.menu.hidden = this.config.show_menu_button === false || !admin;
    ui.header.hidden = ui.heading.hidden && (!powerInHeader || ui.power.hidden)
      && (off || (ui.history.hidden && ui.settings.hidden && ui.menu.hidden));
    ui.menu.querySelector('[value="device"]').hidden = !this.deviceId;
    ui.name.textContent = this.config.name ?? attr.friendly_name ?? this.config.entity;
    ui.subtitle.textContent = inactive ? stateLabel : attr.media_title || attr.source || stateLabel;
    ui.artist.textContent = !inactive ? attr.media_artist ?? "" : "";
    ui.artist.hidden = !ui.artist.textContent;
    ui.input.textContent = !inactive && (attr.net_service || attr.media_title !== attr.source)
      ? [attr.source, attr.net_service].filter(Boolean).join(" · ") : "";
    this.renderNetOptions(inactive);
    ui.input.hidden = !ui.input.textContent;

    const artSource = inactive ? null : JSON.stringify([this.config.entity, attr.source, attr.net_service]);
    this._updateArtwork(artSource, inactive ? null : (attr.entity_picture || null), attr.net_service === "TuneIn");

    const hasLevel = typeof attr.volume_level === "number";
    const canSet = this.supports("volumeSet");
    const canStep = this.supports("volumeStep") || (canSet && hasLevel);
    ui.slider.hidden = !canSet;
    ui.slider.disabled = inactive || !hasLevel;
    ui.down.hidden = ui.up.hidden = !canStep;
    ui.down.disabled = ui.up.disabled = inactive;
    ui.mute.hidden = !this.supports("mute");
    ui.mute.disabled = inactive || typeof attr.is_volume_muted !== "boolean";
    ui.mute.setAttribute("aria-pressed", String(attr.is_volume_muted === true));
    ui.mute.title = attr.is_volume_muted ? "Ton einschalten" : "Stummschalten";
    ui.mute.setAttribute("aria-label", ui.mute.title);
    ui.mute.firstElementChild.setAttribute("icon", attr.is_volume_muted ? "mdi:volume-off" : "mdi:volume-high");
    ui.volume.hidden = ui.slider.hidden && ui.down.hidden && ui.mute.hidden && !hasLevel;
    if (ui.slider.disabled) this.volumePreview = undefined;
    this.renderVolume();

    ui.browse.hidden = unavailable || !this.supports("browse");
    const canBrowseRadio = !inactive && this.supports("browse");
    ui.tunein.hidden = !canBrowseRadio || attr.net_service !== "TuneIn"
      || !(this.config.net_services ?? DEFAULT_SERVICES).includes("net_tunein");
     const tuner = /^(fm|dab)\+?$/i.exec(attr.source?.trim())?.[1].toLowerCase();
     this.watchFmConnection();
    const hasRadioDialog = tuner && Boolean(this._hass.services?.onkyo_receiver_plus?.radio_control);
    ui.fmRadio.dataset.band = tuner?.toUpperCase() ?? "";
    ui.fmRadio.title = tuner === "dab" ? "DAB+ Radio" : "UKW-Radio";
    ui.fmRadio.setAttribute("aria-label", ui.fmRadio.title);
    ui.fmRadio.hidden = !canBrowseRadio || !hasRadioDialog;
    ui.radioBrowse.hidden = !canBrowseRadio || !tuner || hasRadioDialog;
    if (!ui.radioBrowse.hidden) {
      const label = tuner === "fm" ? "UKW: Eigene Sender" : "DAB+: Sender durchsuchen";
      ui.radioBrowse.title = label;
      ui.radioBrowse.setAttribute("aria-label", label);
      ui.radioBrowse.href = `${ui.browse.getAttribute("href")}/${encodeURIComponent(`onkyo_${tuner},${tuner}`)}`;
    }
    this.renderSources(inactive);
    ui.power.disabled = unavailable || !this.supports(off ? "turnOn" : "turnOff");
    ui.power.title = off ? "Einschalten" : "Ausschalten";
    ui.power.setAttribute("aria-label", ui.name.hidden
      ? `${ui.name.textContent}: ${ui.power.title}` : ui.power.title);
    ui.power.classList.toggle("active", !inactive);
    ui.actions.hidden = off ? powerInHeader || ui.power.hidden
      : [...ui.actions.children].every((action) => action.hidden);
  }

  renderVolume() {
    const { slider, level } = this.ui;
    const volume = this.attributes.volume_level;
    const max = Number(slider.max);
    const step = Number(slider.step);
    const value = this.volumePreview ?? (typeof volume === "number" ? Math.round(volume * max / step) * step : undefined);
    if (this.volumePreview === undefined) slider.value = value ?? 0;
    slider.style.setProperty("--fill", `${(value ?? 0) / max * 100}%`);
    const text = value?.toLocaleString(this._hass?.locale?.language, { maximumFractionDigits: 3 });
    const label = text === undefined ? "" : `${text}${this.config.volume_max === undefined ? " %" : ""}`;
    level.textContent = label;
    level.hidden = value === undefined;
    slider.setAttribute("aria-valuetext", label);
  }

  step(direction) {
    if (this.supports("volumeStep")) {
      this.call(direction < 0 ? "volume_down" : "volume_up");
    } else {
      this.setVolume(this.ui.slider.valueAsNumber + direction * Number(this.ui.slider.step));
    }
  }

  async setVolume(value) {
    const max = Number(this.ui.slider.max);
    this.volumePreview = Math.min(max, Math.max(0, value));
    const requested = this.volumePreview;
    this.ui.slider.value = requested;
    this.renderVolume();
    await this.call("volume_set", { volume_level: requested / max });
    if (this.volumePreview === requested) this.volumePreview = undefined;
    this.renderVolume();
  }

  inputIcon(name) {
    const overrides = this.config.source_icons ?? {};
    return Object.hasOwn(overrides, name) && typeof overrides[name] === "string" && overrides[name].trim()
      ? overrides[name].trim() : sourceIcon(name);
  }

  renderSources(inactive) {
    const dropdown = this.ui.source;
    const { source: current, source_list: options = [] } = this.attributes;
    dropdown.hidden = !this.supports("source");
    dropdown.firstElementChild.disabled = inactive || !options.length;
    const icons = options.map(name => this.inputIcon(name));
    const key = JSON.stringify([current, options, icons]);
    if (key === dropdown.dataset.options) return;
    dropdown.dataset.options = key;
    dropdown.querySelectorAll("ha-dropdown-item").forEach((item) => item.remove());
    for (const [index, option] of options.entries()) {
      const item = dropdownItem(option, option, icons[index]);
      item.toggleAttribute("selected", option === current);
      dropdown.append(item);
    }
  }

  async call(service, data = {}, domain = "media_player", entity = this.config.entity) {
    this.ui.error.hidden = true;
    try {
      await this._hass.callService(domain, service, data, { entity_id: entity });
    } catch (error) {
      this.ui.error.textContent = error.message || "Aktion konnte nicht ausgeführt werden.";
      this.ui.error.hidden = false;
    }
  }
}


const KEYS = {
  standby: ["Standby / Ein", "power"],
  mute: ["Mute", "volume-mute"],
  quick_menu: ["Q.Menu", "menu-open"],
  up: ["Hoch", "chevron-up"],
  info: ["Info", "information-outline"],
  left: ["Links", "chevron-left"],
  ok: ["Enter", "check"],
  right: ["Rechts", "chevron-right"],
  setup: ["Setup", "cog"],
  down: ["Runter", "chevron-down"],
  back: ["Return", "arrow-u-left-top"],
  source_previous: ["SEL −", "skip-previous"],
  source_next: ["SEL +", "skip-next"],
  volume_down: ["VOL −", "volume-minus"],
  volume_up: ["VOL +", "volume-plus"],
  movie_tv: ["Movie/TV", "movie-open-outline"],
  music: ["Music", "music"],
  game: ["Game", "gamepad-variant-outline"],
  sound_mode: ["Tonmodus", "surround-sound"],
  play_pause: ["Play/Pause", "play-pause"],
  play: ["Play", "play"],
  pause: ["Pause", "pause"],
  stop: ["Stop", "stop"],
  previous_track: ["Vorheriger Titel", "skip-previous"],
  next_track: ["Nächster Titel", "skip-next"],
};

const ZONE_2 = [
  "standby", "spacer", "mute",
  "source_previous", "spacer", "source_next",
  "volume_down", "spacer", "volume_up",
];
const MAIN = [
  "quick_menu", "up", "info",
  "left", "ok", "right",
  "setup", "down", "back",
  "source_previous", "spacer", "source_next",
  "movie_tv", "music", "game",
];
const REMOTE_MAIN = [
  "standby", "spacer", "mute",
  ...MAIN,
  "volume_down", "spacer", "volume_up",
];
const DIRECTION_KEYS = new Set(["up", "down", "left", "right", "ok"]);
const DEFAULT_REPEAT_BUTTONS = [
  ...DIRECTION_KEYS, "back", "volume_down", "volume_up", "source_previous", "source_next",
  "previous_track", "next_track",
];
const REPEAT_INTERVAL = { min: 0.2, max: 3, step: 0.1 };
const INACTIVE = new Set(["off", "standby", "unknown", "unavailable"]);
const disconnectMessage = "Fernbedienung nicht verfügbar";
const BUTTON_SIZES = {
  auto: "Automatisch (größer auf Touch-Geräten)",
  compact: "Kompakt (39 px)",
  medium: "Mittel (48 px)",
  large: "Groß (56 px)",
};
const EDIT_DEFAULTS = {
  player_style: "standard",
  net_services: DEFAULT_SERVICES,
  columns: 3,
  button_size: "auto",
  repeat_buttons: DEFAULT_REPEAT_BUTTONS,
  repeat_interval: 0.5,
  show_room_name: true,
  show_device_name: true,
  show_section_dividers: true,
  show_remote_title: true,
  show_history_button: true,
  power_in_header: false,
  show_settings_button: true,
  show_menu_button: true,
};
const CARD_MODES = {
  combined: { label: "Player und Fernbedienung", show_player: true, show_remote: true },
  player: { label: "Nur Player", show_player: true, show_remote: false },
  remote: { label: "Nur Fernbedienung", show_player: false, show_remote: true },
};
const MODE_EDIT_FIELD = { name: "card_mode", selector: { select: { options:
  Object.entries(CARD_MODES).map(([value, { label }]) => ({ value, label })),
} } };
const EDIT_FIELDS = [
  MODE_EDIT_FIELD,
  { name: "entity", selector: { entity: { filter: [{ domain: "media_player" }] } } },
  { name: "player_style", selector: { select: { options: [
    { value: "standard", label: "Home Assistant" },
    { value: "material_you", label: "Material You" },
  ] } } },
];
const SERVICE_EDIT_FIELDS = [
  { name: "net_services", selector: { select: { multiple: true, options: SERVICE_OPTIONS } } },
];
const REMOTE_EDIT_FIELDS = [
  { name: "remote", selector: { entity: { filter: [{ domain: "remote" }] } } },
  { name: "columns", selector: { number: { min: 2, max: 5, mode: "box" } } },
  { name: "button_size", selector: { select: { options:
    Object.entries(BUTTON_SIZES).map(([value, label]) => ({ value, label })),
  } } },
  { name: "repeat_buttons", selector: { select: { multiple: true, options:
    Object.entries(KEYS).filter(([key]) => key !== "sound_mode")
      .map(([value, [label]]) => ({ value, label })),
  } } },
  { name: "repeat_interval", selector: { number: { ...REPEAT_INTERVAL, mode: "box" } } },
];
const EDIT_LABELS = {
  card_mode: "Kartenmodus", entity: "Media Player", remote: "Onkyo-Fernbedienung", player_style: "Design",
  columns: "Spalten für die Fernbedienung",
  button_size: "Tastengröße",
  repeat_buttons: "Tasten mit Haltewiederholung",
  repeat_interval: "Wiederholintervall beim Halten (Sekunden)",
  net_services: "Dienste im Popup",
};
const EXTRA_POSITIONS = {
  above_player: "Über dem Player", below_player: "Unter dem Player",
  above_remote: "Über der Fernbedienung", below_remote: "Unter der Fernbedienung",
};
const EXTRA_STYLES = { list: "Kompakte Liste", tiles: "Kacheln", chips: "Kleine Statusanzeigen" };
const EXTRA_VISIBILITY = { always: "Immer", active: "Wenn der Receiver aktiv ist", on: "Nur im Zustand Ein" };
const extraSelect = options => ({ select: {
  options: Object.entries(options).map(([value, label]) => ({ value, label })),
} });
const EXTRA_FIELDS = [
  { name: "title", selector: { text: {} } },
  { name: "position", selector: extraSelect(EXTRA_POSITIONS) },
  { name: "design", selector: extraSelect(EXTRA_STYLES) },
  { name: "visibility", selector: extraSelect(EXTRA_VISIBILITY) },
  { name: "entities", selector: { entity: { multiple: true } } },
];
const EXTRA_LABELS = { title: "Überschrift (optional)", position: "Position",
  design: "Darstellung", visibility: "Sichtbarkeit", entities: "Entitäten" };
const extraEntityId = entry => typeof entry === "string" ? entry : entry.entity;
const isExtraNumber = entity => /^(?:number|input_number)\./.test(entity);
const numericStyleField = entity => `${entity}:numeric_style`;

function extraTile(entry) {
  const entity = extraEntityId(entry);
  const config = { type: "tile", entity };
  if (typeof entry !== "string") {
    if (entry.name) config.name = entry.name;
    if (entry.icon) config.icon = entry.icon;
  }
  const domain = entity.split(".")[0];
  if (["switch", "input_boolean", "light", "fan"].includes(domain)) {
    config.icon_tap_action = { action: "toggle" };
  } else if (isExtraNumber(entity)) {
    config.features = [{ type: "numeric-input", style: "slider" }];
  }
  return config;
}

function extraVisible(group, state) {
  if (group.visibility === "on") return state === "on";
  if (group.visibility === "active") return isActive(state);
  return true;
}

function isActive(state) {
  return Boolean(state && !INACTIVE.has(state));
}

function showsRemote(config) {
  return config?.show_remote !== false;
}

function showsPlayer(config) {
  return config?.show_player !== false;
}

function cardMode(config) {
  if (!showsPlayer(config)) return "remote";
  return showsRemote(config) ? "combined" : "player";
}

function layout(config, zone) {
  return zone === "main"
    ? (config.buttons ?? (showsPlayer(config) ? MAIN : REMOTE_MAIN))
    : (config.zone2_buttons ?? ZONE_2);
}

function keyButton(icon, label, action, showLabel = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  const glyph = document.createElement("ha-icon");
  glyph.setAttribute("icon", `mdi:${icon}`);
  button.append(glyph);
  if (showLabel) {
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
  }
  button.addEventListener("click", action);
  return button;
}

class OnkyoReceiverCard extends HTMLElement {
  static getStubConfig(hass) {
    const remote = Object.keys(hass?.states ?? {}).find(id => id.startsWith("remote.") &&
      hass?.entities?.[id]?.platform === "onkyo_receiver_plus");
    const device = hass?.entities?.[remote]?.device_id;
    const entity = Object.keys(hass?.states ?? {}).find(id => id.startsWith("media_player.") &&
      (!remote || hass?.entities?.[id]?.device_id === device) &&
      hass?.entities?.[id]?.platform === "onkyo_receiver_plus" && !id.includes("_zone_"));
    if (!remote) return { entity: entity ?? "", show_remote: false };
    return entity ? { entity, remote } : { remote, show_player: false };
  }

  static getConfigElement() {
    return document.createElement("onkyo-receiver-card-editor");
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        ${RIPPLE_STYLES}
        :host { display: block; }
        [hidden] { display: none !important; }
         .card { overflow: clip; }
         .card.section-dividers { --section-divider: var(--divider-color); }
         .card.material-you.section-dividers {
           --section-divider: color-mix(in srgb, var(--divider-color) 60%, transparent);
         }
         .section-dividers > :not([hidden]) ~ :not([hidden]),
         .section-dividers .extra-group:not([hidden]) ~ .extra-group:not([hidden]) {
           border-top: 1px solid var(--section-divider);
         }
         .player {
          --ha-card-background: transparent;
          --ha-card-border-width: 0px;
          --ha-card-border-radius: 0px;
          --ha-card-box-shadow: none;
        }
        .remote {
          --key-height: 39px; --key-gap: 4px;
           padding: 12px 16px 16px;
         }
        @media (pointer: coarse) {
          .remote[data-button-size="auto"] { --key-height: 48px; --key-gap: 6px; }
        }
        .remote[data-button-size="medium"] { --key-height: 48px; --key-gap: 6px; }
        .remote[data-button-size="large"] { --key-height: 56px; --key-gap: 8px; }
        .remote-header {
          display: flex; align-items: center; justify-content: space-between;
          gap: 8px; flex-wrap: wrap; margin-bottom: 10px;
        }
         .remote-header:not(:has(> :not([hidden]))) { display: none; }
         .remote-title {
          display: flex; align-items: center; gap: 6px;
          color: var(--secondary-text-color); font-size: 13px; font-weight: 600;
        }
        .remote-title ha-icon { --mdc-icon-size: 17px; }
         .zones {
           display: inline-flex; gap: 2px; padding: 2px; border-radius: 999px;
           margin-inline-start: auto;
          background: var(--md-sys-color-surface-container-high, var(--secondary-background-color));
        }
        button {
          box-sizing: border-box; border: 0; cursor: pointer; font: inherit;
          color: var(--md-sys-color-on-surface-variant, var(--primary-text-color));
          background: var(--md-sys-color-surface-container-high, var(--secondary-background-color));
          -webkit-tap-highlight-color: transparent;
        }
        button:not(:disabled, [aria-disabled="true"]):hover { filter: brightness(1.13); }
        button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
        button[aria-disabled="true"] { opacity: .42; cursor: help; }
        .zones button { padding: 5px 10px; border-radius: 999px; font-size: 12px; background: transparent; }
        .zones button[aria-pressed="true"] {
          background: var(--md-sys-color-primary, var(--primary-color));
          color: var(--md-sys-color-on-primary, var(--text-primary-color));
        }
        .keys { display: grid; grid-template-columns: repeat(var(--columns), minmax(0, 1fr)); gap: var(--key-gap); }
        .keys button {
          display: flex; align-items: center; justify-content: center; flex-wrap: wrap;
          gap: 4px; min-height: var(--key-height); min-width: 0; padding: 5px 4px;
          border-radius: min(12px, var(--ha-card-border-radius, 10px));
          font-size: 12px; line-height: 1.2; text-align: center; overflow-wrap: anywhere;
        }
        .material-you .keys button {
          border-radius: min(16px, var(--ha-card-border-radius, 16px));
        }
        .keys .direction {
          background: var(--md-sys-color-secondary-container, var(--secondary-background-color));
          color: var(--md-sys-color-on-secondary-container, var(--primary-text-color));
        }
        .keys [data-command="ok"] {
          background: var(--md-sys-color-primary, var(--primary-color));
          color: var(--md-sys-color-on-primary, var(--text-primary-color));
        }
        .keys .repeatable {
          touch-action: manipulation;
          user-select: none;
          -webkit-touch-callout: none;
        }
        ha-icon { --mdc-icon-size: 18px; }
        .message { margin: 8px 0 0; color: var(--secondary-text-color); font-size: 12px; }
        .player > .message { margin: 0; padding: 14px; }
         .sound-modes {
          box-sizing: border-box; width: 100%; min-height: var(--key-height); margin-top: 8px; padding: 8px;
          border: 1px solid var(--divider-color); border-radius: 8px; font: inherit;
          color: var(--primary-text-color); background: var(--card-background-color);
         }
         .extra-group {
           padding: 8px 16px;
           --ha-card-background: transparent;
           --ha-card-border-width: 0px;
           --ha-card-box-shadow: none;
         }
         .extra-group h3 {
           margin: 4px 0 8px; color: var(--secondary-text-color); font-size: 13px;
         }
         .extra-group hui-entities-card { display: block; margin-inline: -16px; }
         .extra-tiles {
           display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr));
           gap: 8px;
         }
         .extra-tile { min-width: 0; }
         .extra-tile.wide { grid-column: 1 / -1; }
         .extra-stepper {
           display: grid; grid-template-columns: minmax(0, 1fr) 44px auto 44px;
           align-items: center; gap: 2px; padding-inline: 8px 2px; border-radius: 22px;
           background: var(--md-sys-color-surface-container-high, var(--secondary-background-color));
         }
         .extra-stepper button {
           padding: 0; border: 0; border-radius: 22px; background: transparent;
           color: inherit; cursor: pointer; min-width: 0; height: 44px;
         }
         .extra-stepper button:hover:not(:disabled) {
           background: var(--md-sys-color-secondary-container, var(--card-background-color));
         }
         .extra-stepper button:disabled { opacity: .38; cursor: default; }
         .extra-stepper .stepper-label {
           padding-inline: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
           text-align: start; font: inherit; font-weight: 500;
         }
         .extra-stepper output { white-space: nowrap; font-variant-numeric: tabular-nums; }
         .extra-tiles hui-tile-card {
           display: block; min-width: 0;
           --ha-card-background: var(--md-sys-color-surface-container-high,
             color-mix(in srgb, var(--primary-text-color) 7%, transparent));
           --ha-card-border-radius: 16px;
         }
         .extra-detail {
           display: block; padding: 3px 8px 0; font-size: 11px;
           color: var(--secondary-text-color); font-variant-numeric: tabular-nums;
         }
         .extra-chips { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
         .extra-chip {
           display: inline-flex; align-items: center; gap: 6px;
           min-height: 32px; border-radius: 999px; padding: 0 10px; font-size: 12px;
           font-variant-numeric: tabular-nums;
         }
         .extra-chip ha-state-icon { --mdc-icon-size: 15px; }
         .material-you .sound-modes {
           min-height: 48px; padding-inline: 14px; border: 0; border-radius: 16px;
           color: var(--md-sys-color-on-secondary-container, var(--primary-text-color));
           background: var(--md-sys-color-secondary-container, var(--secondary-background-color));
         }
      </style>
       <ha-card class="card">
         <div data-extra-position="above_player" hidden></div>
         <div class="player" hidden></div>
         <div data-extra-position="below_player" hidden></div>
         <div data-extra-position="above_remote" hidden></div>
        <section class="remote" aria-label="Onkyo-Fernbedienung" hidden>
          <header class="remote-header">
            <span class="remote-title"><ha-icon icon="mdi:remote"></ha-icon>Fernbedienung</span>
            <div class="zones" role="group" aria-label="Hörzone">
              <button type="button" data-zone="main" aria-pressed="true">Main</button>
              <button type="button" data-zone="zone2" aria-pressed="false">Zone 2</button>
            </div>
          </header>
          <div class="keys"></div>
          <select class="sound-modes" aria-label="Tonmodus wählen" hidden></select>
          <p class="message" role="status" hidden></p>
         </section>
         <div data-extra-position="below_remote" hidden></div>
      </ha-card>`;
    this._card = this.shadowRoot.querySelector(".card");
    this._player = this.shadowRoot.querySelector(".player");
    this._extraSlots = Object.fromEntries([...this.shadowRoot.querySelectorAll("[data-extra-position]")]
      .map(slot => [slot.dataset.extraPosition, slot]));
    this._extraGroups = [];
    this._remote = this.shadowRoot.querySelector(".remote");
    this._remoteTitle = this._remote.querySelector(".remote-title");
    this._remote.addEventListener("click", showPressRipple, { capture: true });
    this._zones = this.shadowRoot.querySelector(".zones");
    this._keys = this.shadowRoot.querySelector(".keys");
    this._soundModes = this.shadowRoot.querySelector(".sound-modes");
    this._soundModes.addEventListener("change", () => {
      if (this._soundModes.value) {
        this._callService("media_player", "select_sound_mode",
          { sound_mode: this._soundModes.value }, this._config.entity);
      }
    });
    this._message = this.shadowRoot.querySelector(".remote .message");
    this._zone = "main";
    for (const button of this._zones.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        this._zone = button.dataset.zone;
        this._renderKeys();
      });
    }
  }

  setConfig(config) {
    const showPlayer = showsPlayer(config);
    if (!showPlayer && !showsRemote(config)) {
      throw new Error("Wähle mindestens den Player oder die Fernbedienung.");
    }
    if ((showPlayer || config.entity) && !config.entity?.startsWith("media_player.")) {
      throw new Error("Wähle einen Media Player.");
    }
    if (showsRemote(config)) {
      this._configureRemote(config);
    }
    this._config = config;
    this._card.classList.toggle("material-you", config.player_style === "material_you");
    this._card.classList.toggle("section-dividers", config.show_section_dividers !== false);
    this._remoteTitle.hidden = config.show_remote_title === false;
    this._player.hidden = !showPlayer;
    this._loadPlayer(config);
    this._loadExtras(config.extra_groups ?? []);
    this._updateExtras();
    this._renderKeys();
  }

  _configureRemote(config) {
    if (!config.remote?.startsWith("remote.")) {
      throw new Error("Wähle eine Onkyo-Fernbedienung oder blende die Fernbedienung aus.");
    }
    const columns = config.columns ?? EDIT_DEFAULTS.columns;
    if (!Number.isInteger(columns) || columns < 2 || columns > 5) {
      throw new Error("Die Anzahl der Spalten muss zwischen 2 und 5 liegen.");
    }
    const buttonSize = config.button_size ?? EDIT_DEFAULTS.button_size;
    if (!Object.hasOwn(BUTTON_SIZES, buttonSize)) {
      throw new Error("Wähle eine gültige Tastengröße.");
    }
    for (const zone of ["main", "zone2"]) {
      const buttons = layout(config, zone);
      if (!Array.isArray(buttons) || buttons.some(key => key !== "spacer" &&
        !(zone === "main" ? Object.hasOwn(KEYS, key) : ZONE_2.includes(key)))) {
        throw new Error(`Ungültige Tasten in ${zone}.`);
      }
    }
    this._remote.dataset.buttonSize = buttonSize;
    this._keys.style.setProperty("--columns", columns);
    if (!layout(config, this._zone).some(key => key !== "spacer")) {
      this._zone = this._zone === "main" ? "zone2" : "main";
    }
  }

  getCardSize() {
    const size = this._playerCard?.getCardSize?.();
    const playerSize = showsPlayer(this._config) ? (Number.isFinite(size) ? size : 4) : 0;
    const extrasSize = this._extraGroups.reduce((total, { section }) => section.hidden ? total
      : total + Math.max(1, Math.ceil(section.getBoundingClientRect().height / 50)), 0);
    if (this._remote.hidden) return Math.max(1, playerSize + extrasSize);
    const rows = Math.ceil(this._keys.childElementCount / (this._config.columns ?? EDIT_DEFAULTS.columns));
    const styles = getComputedStyle(this._remote);
    const rowHeight = parseFloat(styles.getPropertyValue("--key-height")) +
      parseFloat(styles.getPropertyValue("--key-gap"));
    return playerSize + extrasSize + 1 + Math.ceil(rows * Math.max(50, rowHeight || 50) / 50);
  }

  set hass(hass) {
    this._hass = hass;
    if (this._playerCard) this._playerCard.hass = hass;
    this._updateExtras();
    this._updateRemote();
  }

  async _loadExtras(groups) {
    const signature = JSON.stringify(groups);
    if (signature === this._extrasSignature) return;
    this._extrasSignature = signature;
    this._extraGroups = [];
    for (const slot of Object.values(this._extraSlots)) slot.replaceChildren();
    const configured = groups.filter(group => group.entities?.length);
    if (!configured.length) return;
    try {
      const helpers = await window.loadCardHelpers();
      if (signature !== this._extrasSignature) return;
      for (const group of configured) {
        const section = document.createElement("section");
        section.className = "extra-group";
        const body = document.createElement("div");
        if (group.title) {
          const title = document.createElement("h3");
          title.textContent = group.title;
          section.append(title);
        }
        section.append(body);
        const cards = [], readouts = [];
        if (group.design === "chips") {
          body.className = "extra-chips";
          for (const entry of group.entities) {
            const entity = extraEntityId(entry);
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "extra-chip";
            const icon = document.createElement("ha-state-icon");
            const text = document.createElement("span");
            chip.append(icon, text);
            chip.addEventListener("click", () => this.dispatchEvent(new CustomEvent("hass-more-info", {
              detail: { entityId: entity }, bubbles: true, composed: true,
            })));
            body.append(chip);
            readouts.push({ entity, text, chip, icon, name: entry.name, glyph: entry.icon });
          }
        } else if (group.design === "tiles") {
          body.className = "extra-tiles";
          for (const entry of group.entities) {
            const wrapper = document.createElement("div");
            wrapper.className = "extra-tile";
            const entity = extraEntityId(entry);
            if (entry.numeric_style === "buttons" && isExtraNumber(entity)) {
              const { control, update } = this._extraStepper(entry);
              readouts.push({ entity, update });
              wrapper.classList.add("wide");
              wrapper.append(control);
            } else {
              const config = extraTile(entry);
              const tile = helpers.createCardElement(config);
              if (config.features?.length || entry.full_width === true) wrapper.classList.add("wide");
              wrapper.append(tile);
              cards.push(tile);
            }
            if (entry.detail_entity) {
              const text = document.createElement("small");
              text.className = "extra-detail";
              wrapper.append(text);
              readouts.push({ entity: entry.detail_entity, text });
            }
            body.append(wrapper);
          }
        } else {
          const list = helpers.createCardElement({
            type: "entities", entities: group.entities, state_color: true, show_header_toggle: false,
          });
          cards.push(list);
          body.append(list);
        }
        this._extraGroups.push({ section, cards, group, readouts });
        (this._extraSlots[group.position] ?? this._extraSlots.below_remote).append(section);
      }
      this._updateExtras();
    } catch (error) {
      if (signature !== this._extrasSignature) return;
      const message = document.createElement("p");
      message.className = "extra-group message";
      message.textContent = error.message || "Die zusätzlichen Entitäten konnten nicht geladen werden.";
      this._extraSlots.below_remote.append(message);
      this._updateExtras();
    }
  }

  _extraStepper(entry) {
    const { entity, name } = entry;
    const control = document.createElement("div");
    control.className = "extra-stepper";
    control.setAttribute("role", "group");
    const label = document.createElement("button");
    label.type = "button";
    label.className = "stepper-label";
    label.addEventListener("click", () => this.dispatchEvent(new CustomEvent("hass-more-info", {
      detail: { entityId: entity }, bubbles: true, composed: true,
    })));
    const value = document.createElement("output");
    const step = async direction => {
      const state = this._hass.states[entity];
      const { min, max, step: increment } = state.attributes;
      const next = Math.min(max, Math.max(min, Number((Number(state.state) + direction * increment).toPrecision(12))));
      try {
        await this._hass.callService(entity.split(".")[0], "set_value", { value: next }, { entity_id: entity });
      } catch (error) {
        this.dispatchEvent(new CustomEvent("hass-notification", {
          detail: { message: error.message }, bubbles: true, composed: true,
        }));
      }
    };
    const down = keyButton("minus", "Verringern", () => step(-1));
    const up = keyButton("plus", "Erhöhen", () => step(1));
    control.append(label, down, value, up);
    return { control, update: (state, display) => {
      const entityName = name ?? state?.attributes.friendly_name ?? entity;
      label.textContent = entityName;
      label.title = entityName;
      control.setAttribute("aria-label", entityName);
      value.textContent = display;
      const current = Number(state?.state);
      const { min, max, step: increment } = state?.attributes ?? {};
      const ready = [current, min, max, increment].every(Number.isFinite) && increment > 0;
      down.disabled = !ready || current <= min;
      up.disabled = !ready || current >= max;
    } };
  }

  _updateExtras() {
    const state = this._hass?.states[this._config?.entity]?.state;
    for (const { section, cards, group, readouts } of this._extraGroups) {
      section.hidden = !extraVisible(group, state);
      if (!this._hass) continue;
      for (const element of cards) element.hass = this._hass;
      for (const { entity, text, chip, icon, name, glyph, update } of readouts) {
        const current = this._hass.states[entity];
        const display = current ? this._hass.formatEntityState(current) : "—";
        if (update) {
          update(current, display);
          continue;
        }
        const label = name ?? current?.attributes.friendly_name ?? entity;
        text.textContent = chip && name ? `${name} · ${display}` : display;
        if (chip) chip.setAttribute("aria-label", `${label}: ${display}`);
        if (icon) {
          icon.hass = this._hass;
          icon.stateObj = current;
          icon.icon = glyph;
        }
      }
    }
    for (const slot of Object.values(this._extraSlots)) {
      slot.hidden = ![...slot.children].some(child => !child.hidden);
    }
  }

  async _loadPlayer(config) {
    this._playerCard = undefined;
    this._player.replaceChildren();
    if (!showsPlayer(config)) return;
    const { entity, player_style } = config;
    try {
      let player;
      if (player_style === "material_you") {
        player = document.createElement("onkyo-material-player");
        player.setConfig(config);
      } else {
        const helpers = await window.loadCardHelpers();
        if (config !== this._config) return;
        player = helpers.createCardElement({ type: "media-control", entity });
      }
      this._playerCard = player;
      if (this._hass) player.hass = this._hass;
      this._player.append(player);
    } catch (error) {
      if (config !== this._config) return;
      const message = document.createElement("p");
      message.className = "message";
      message.textContent = error.message;
      this._player.replaceChildren(message);
    }
  }

  _renderKeys() {
    this._stopDirectionHold();
    this._keys.replaceChildren();
    this._message.hidden = true;
    this._soundModes.hidden = true;
    if (!showsRemote(this._config)) {
      this._remote.hidden = true;
      return;
    }
    for (const button of this._zones.querySelectorAll("button")) {
      const zone = button.dataset.zone;
      button.hidden = !layout(this._config, zone).some(key => key !== "spacer");
      button.setAttribute("aria-pressed", String(zone === this._zone));
    }
    this._zones.hidden = Array.from(this._zones.children).some(button => button.hidden);
    const repeatButtons = Array.isArray(this._config.repeat_buttons)
      ? this._config.repeat_buttons : EDIT_DEFAULTS.repeat_buttons;
    for (const key of layout(this._config, this._zone)) {
      if (key === "spacer") {
        const spacer = document.createElement("div");
        spacer.setAttribute("aria-hidden", "true");
        this._keys.append(spacer);
      } else {
        const [label, icon] = KEYS[key];
        const command = this._zone === "main" ? key : `zone2:${key}`;
        const action = key === "sound_mode"
          ? () => this._toggleSoundModes()
          : () => this._callService("remote", "send_command", { command }, this._config.remote);
         const button = keyButton(icon, label, (event) => {
           if (event.detail && button.dataset.suppressClick) return;
          if (button.dataset.disabledReason) {
            this._showMessage(button.dataset.disabledReason);
            return;
          }
          this._message.hidden = true;
          action();
        }, true);
        button.dataset.command = command;
        if (key === "sound_mode") button.setAttribute("aria-expanded", "false");
         button.classList.toggle("direction", DIRECTION_KEYS.has(key));
         if (key !== "sound_mode" && repeatButtons.includes(key)) {
           button.classList.add("repeatable");
           this._enableKeyHold(button, action);
         }
        this._keys.append(button);
      }
    }
    this._updateRemote();
  }

  disconnectedCallback() {
    this._stopDirectionHold();
  }

  _stopDirectionHold() {
    const hold = this._directionHold;
    if (!hold) return;
    this._directionHold = undefined;
    clearTimeout(hold.timer);
    hold.listeners.abort();
  }

  _enableKeyHold(button, action) {
    button.addEventListener("contextmenu", event => event.preventDefault());
    button.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !event.isPrimary || this._directionHold) return;
      delete button.dataset.suppressClick;
      if (button.dataset.disabledReason || this._remote.hidden) return;

      const configured = this._config.repeat_interval;
      const seconds = Number.isFinite(configured)
        ? Math.min(REPEAT_INTERVAL.max, Math.max(REPEAT_INTERVAL.min, configured))
        : EDIT_DEFAULTS.repeat_interval;
      const interval = seconds * 1000;
      const { pointerId } = event;
      const listeners = new AbortController();
      const { signal } = listeners;
      const hold = { button, listeners };
      this._directionHold = hold;
      button.setPointerCapture(pointerId);

      const stop = event => {
        if (event.pointerId === pointerId) this._stopDirectionHold();
      };
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        button.addEventListener(type, stop, { signal });
      }
      button.addEventListener("pointermove", event => {
        if (event.pointerId !== pointerId) return;
        const { left, right, top, bottom } = button.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
          button.dataset.suppressClick = "true";
          this._stopDirectionHold();
        }
      }, { signal });
      window.addEventListener("blur", () => this._stopDirectionHold(), { signal });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) this._stopDirectionHold();
      }, { signal });

      const repeat = async () => {
        button.dataset.suppressClick = "true";
        const started = performance.now();
        const sent = await action();
        if (this._directionHold !== hold) return;
        if (sent) hold.timer = setTimeout(repeat, Math.max(0, interval - (performance.now() - started)));
        else this._stopDirectionHold();
      };
      hold.timer = setTimeout(repeat, interval);
    });
  }

  _updateRemote() {
    if (!this._config || !this._hass || !showsRemote(this._config)) return;
    const { entity, remote } = this._config;
    const remoteState = this._hass.states[remote];
    const playerState = this._hass.states[entity];
    const playerActive = isActive(playerState?.state);
    this._remote.hidden = (showsPlayer(this._config) && !playerActive) || !this._keys.querySelector("button");
    const available = remoteState && !["unknown", "unavailable"].includes(remoteState.state);
    const commands = remoteState?.attributes?.commands;
    const modes = playerActive ? (playerState.attributes?.sound_mode_list ?? []) : [];
    for (const button of this._keys.querySelectorAll("button")) {
      const { command } = button.dataset;
      const soundMode = command === "sound_mode";
      const label = KEYS[command.replace(/^zone2:/, "")][0];
      let reason = "";
      if (soundMode) {
        if (!entity) reason = "Wähle im Karteneditor einen Media Player für den Tonmodus.";
        else if (!playerActive) reason = "Tonmodus bei ausgeschaltetem oder nicht verfügbarem Player nicht wählbar.";
        else if (!modes.length) reason = "Der Media Player bietet keine wählbaren Tonmodi an.";
      } else if (!available) {
        reason = "Die Onkyo-Fernbedienung ist gerade nicht verfügbar.";
      } else if (Array.isArray(commands) && !commands.includes(command)) {
        reason = this._zone === "zone2"
          ? "Diese Taste ist in Zone 2 nicht verfügbar."
          : "Die Onkyo-Fernbedienung bietet diesen Befehl nicht an.";
      }
      const description = reason ? `${label} – ${reason}` : label;
      button.title = description;
      button.setAttribute("aria-label", description);
      button.setAttribute("aria-disabled", String(Boolean(reason)));
      button.dataset.disabledReason = reason;
    }
    if (this._remote.hidden || this._directionHold?.button.dataset.disabledReason) this._stopDirectionHold();
    if (!this._soundModes.hidden) {
      if (this._remote.hidden || !modes.length) this._toggleSoundModes();
      else this._updateSoundModes(playerState, modes);
    }
  }

  _toggleSoundModes() {
    this._soundModes.hidden = !this._soundModes.hidden;
    const button = this._keys.querySelector('[data-command="sound_mode"]');
    button?.setAttribute("aria-expanded", String(!this._soundModes.hidden));
    if (!this._soundModes.hidden) {
      const state = this._hass.states[this._config.entity];
      this._updateSoundModes(state, state.attributes.sound_mode_list);
      this._soundModes.focus();
    }
  }

  _updateSoundModes(state, modes) {
    const current = state.attributes.sound_mode;
    const signature = JSON.stringify([current, modes]);
    if (signature === this._soundModesSignature) return;
    this._soundModesSignature = signature;
    this._soundModes.replaceChildren(new Option(current ?? "Tonmodus wählen", "", true, true));
    this._soundModes.options[0].disabled = true;
    for (const mode of modes) this._soundModes.add(new Option(mode, mode));
  }

  async _callService(domain, service, data, entityId) {
    try {
      this._message.hidden = true;
      await this._hass.callService(domain, service, data, { entity_id: entityId });
      return true;
    } catch (error) {
      this._showMessage(error.message || disconnectMessage);
      return false;
    }
  }

  _showMessage(text) {
    this._message.textContent = text;
    this._message.hidden = false;
  }
}

class OnkyoReceiverCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `
      <style>
        :host { display: block; }
        [hidden] { display: none !important; }
        .options, .source-icons, .remote-layout, .extra-editor {
          margin-block: 12px; padding: 12px; border-radius: 20px;
          background: var(--md-sys-color-surface-container, var(--secondary-background-color));
        }
        .source-icons summary { cursor: pointer; padding: 8px; }
        .source-picker { margin-block: 8px; }
        .options ha-switch { display: block; width: 100%; }
        .options ha-switch::part(base) {
          box-sizing: border-box; min-height: 44px; width: 100%;
          flex-direction: row-reverse; justify-content: space-between; gap: 12px;
        }
        .options ha-switch::part(label) { margin-inline-start: 0; }
        p { color: var(--secondary-text-color); }
        .tabs { display: flex; gap: 6px; margin: 12px 0 8px; }
        .tabs button { padding: 0 14px; }
        .tabs button[aria-pressed="true"] { background: var(--primary-color); color: var(--text-primary-color); }
        .row { display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, 32px); gap: 4px; margin: 4px 0; }
        .add { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px; margin-top: 8px; }
        button {
          min-width: 0; min-height: 40px; border: 0; border-radius: 20px; font: inherit;
          color: var(--md-sys-color-on-secondary-container, var(--primary-text-color));
          background: var(--md-sys-color-secondary-container, var(--card-background-color));
        }
        .editor-picker { display: block; min-width: 0; width: 100%; }
        .editor-picker button {
          display: flex; align-items: center; gap: 8px; width: 100%;
          padding-inline: 12px; text-align: start;
        }
        .editor-picker button span {
          flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
        }
        .editor-picker button ha-icon { flex: none; }
        .editor-picker::part(menu) {
          min-width: min(230px, calc(100vw - 32px)); max-width: calc(100vw - 32px);
          border-radius: 20px; padding: 6px;
          background: var(--md-sys-color-surface-container-high, var(--card-background-color));
        }
        .editor-picker ha-dropdown-item::part(base) { border-radius: 12px; }
        .extra-editor summary { cursor: pointer; padding: 8px; }
        .extra-edit-group {
          padding: 12px; margin-block: 8px; border-radius: 16px;
          background: var(--md-sys-color-surface-container-low, var(--card-background-color));
        }
         .extra-edit-actions { display: flex; justify-content: flex-end; gap: 4px; margin-top: 8px; }
         .extra-edit-actions button { min-width: 40px; }
         .extra-aliases { margin-top: 8px; }
        button { cursor: pointer; }
        button:disabled { opacity: .4; cursor: default; }
        ha-icon { --mdc-icon-size: 18px; }
      </style>
      <ha-form class="player-options"></ha-form>
      <ha-form class="service-options"></ha-form>
      <div class="options">
        <ha-switch size="s" data-option="show_room_name" hidden>Raumname anzeigen</ha-switch>
         <ha-switch size="s" data-option="show_device_name" hidden>Gerätename anzeigen</ha-switch>
         <ha-switch size="s" data-option="show_history_button" hidden>Verlaufstaste anzeigen</ha-switch>
         <ha-switch size="s" data-option="show_settings_button" hidden>Einstellungstaste anzeigen</ha-switch>
         <ha-switch size="s" data-option="show_menu_button" hidden>Menütaste anzeigen</ha-switch>
         <ha-switch size="s" data-option="power_in_header" hidden>Ein-/Aus-Taste oben rechts (rot)</ha-switch>
         <ha-switch size="s" data-option="show_section_dividers">Trennlinien zwischen Bereichen</ha-switch>
         <ha-switch size="s" data-option="show_remote_title">Überschrift „Fernbedienung“ anzeigen</ha-switch>
      </div>
      <details class="source-icons" hidden>
        <summary>Eingangssymbole anpassen</summary>
         <div class="source-picker"></div>
        <ha-form></ha-form>
       </details>
       <details class="extra-editor">
         <summary>Zusätzliche Entitäten</summary>
         <div class="extra-edit-groups"></div>
         <div class="extra-edit-actions"></div>
       </details>
       <div class="remote-layout" hidden>
        <ha-form class="remote-options"></ha-form>
        <p>Die Tasten werden zeilenweise von links nach rechts angeordnet. Mit Platzhaltern bleiben Felder frei.</p>
        <div class="tabs" role="group" aria-label="Hörzone bearbeiten">
          <button type="button" data-zone="main">Main</button>
          <button type="button" data-zone="zone2">Zone 2</button>
        </div>
        <div class="main"></div><div class="zone2"></div>
      </div>`;
    this._remoteLayout = this.shadowRoot.querySelector(".remote-layout");
    this._extraEditor = this.shadowRoot.querySelector(".extra-edit-groups");
    const addGroup = keyButton("plus", "Bereich hinzufügen", () => {
      this._saveExtras([...(this._config.extra_groups ?? []), { position: "below_remote", entities: [] }]);
      this._extraEditor.lastElementChild?.querySelector("summary").focus();
    }, true);
    this.shadowRoot.querySelector(".extra-editor > .extra-edit-actions").append(addGroup);
    const iconPanel = this.shadowRoot.querySelector(".source-icons");
    this._sourcePicker = iconPanel.querySelector(".source-picker");
    this._iconForm = iconPanel.querySelector("ha-form");
    this._iconForm.schema = [{ name: "icon", selector: { icon: {} } }];
    this._iconForm.computeLabel = () => "Symbol (leer = automatisch)";
    this._iconForm.addEventListener("value-changed", event => {
      event.stopPropagation();
      const source = this._iconSource;
      if (!source) return;
      const icons = { ...this._config.source_icons, [source]: event.detail.value.icon };
      if (!icons[source]) delete icons[source];
      this._save({ source_icons: Object.keys(icons).length ? icons : undefined });
    });
    const tabs = this.shadowRoot.querySelectorAll(".tabs button");
    const selectZone = zone => {
      for (const tab of tabs) {
        const selected = tab.dataset.zone === zone;
        tab.setAttribute("aria-pressed", String(selected));
        this.shadowRoot.querySelector(`.${tab.dataset.zone}`).hidden = !selected;
      }
    };
    for (const tab of tabs) tab.addEventListener("click", () => selectZone(tab.dataset.zone));
    selectZone("main");
    this._forms = [
      [this.shadowRoot.querySelector(".player-options"), EDIT_FIELDS],
      [this.shadowRoot.querySelector(".service-options"), SERVICE_EDIT_FIELDS],
      [this.shadowRoot.querySelector(".remote-options"), REMOTE_EDIT_FIELDS],
    ];
    for (const [form, fields] of this._forms) {
      form.schema = fields;
      form.computeLabel = field => field.name === "entity" && !showsPlayer(this._config)
        ? "Media Player (optional, für Tonmodus)" : EDIT_LABELS[field.name];
      form.addEventListener("value-changed", event => {
        event.stopPropagation();
        const { card_mode: mode, ...values } = event.detail.value;
        if (Object.hasOwn(CARD_MODES, mode) && mode !== cardMode(this._config)) {
          const { show_player, show_remote } = CARD_MODES[mode];
          Object.assign(values, { show_player, show_remote });
        }
        this._save(values);
      });
    }
    this._switches = this.shadowRoot.querySelectorAll(".options ha-switch");
    for (const toggle of this._switches) {
      toggle.addEventListener("change", event => {
        event.stopPropagation();
        this._save({ [toggle.dataset.option]: toggle.checked });
      });
    }
  }

  set hass(hass) {
    this._hass = hass;
    this._iconForm.hass = hass;
    for (const [form] of this._forms) {
      form.hass = hass;
    }
    for (const form of this._extraEditor.querySelectorAll("ha-form")) form.hass = hass;
    this._updateSourceIcons();
  }

  _updateSourceIcons() {
    if (!this._config) return;
    const state = this._hass?.states[this._config.entity];
    const icons = this._config.source_icons ?? {};
    const sources = [...new Set([...(state?.attributes?.source_list ?? []), "TuneIn", ...Object.keys(icons)])];
    const options = sources.map(source => [source, source, icons[source] || sourceIcon(source)]);
    const signature = JSON.stringify(options);
    if (signature !== this._sourcePicker.dataset.options) {
      if (!sources.includes(this._iconSource)) this._iconSource = sources[0];
      this._sourcePicker.replaceChildren(this._picker(
        "Eingang für das Symbol wählen", options, this._iconSource, source => {
          this._iconSource = source;
          this._updateSourceIcons();
        },
      ));
      this._sourcePicker.dataset.options = signature;
    }
    const icon = Object.hasOwn(icons, this._iconSource) ? icons[this._iconSource] : "";
    if (this._iconForm.data?.icon !== icon) this._iconForm.data = { icon };
  }

  setConfig(config) {
    const previous = this._config;
    this._config = config;
    const remoteVisible = showsRemote(config);
    this.shadowRoot.querySelector(".service-options").hidden = !showsPlayer(config) || config.player_style !== "material_you";
    this.shadowRoot.querySelector(".source-icons").hidden = !showsPlayer(config) || config.player_style !== "material_you";
    this._updateSourceIcons();
    this._syncExtraEditor();
    for (const [form, fields] of this._forms) {
      form.data = Object.fromEntries(fields.map(({ name }) => [
        name, name === "card_mode" ? cardMode(config) : (config[name] ?? EDIT_DEFAULTS[name] ?? ""),
      ]));
    }
    for (const toggle of this._switches) {
      const option = toggle.dataset.option;
      toggle.checked = config[option] ?? EDIT_DEFAULTS[option];
      toggle.hidden = option === "show_remote_title" ? !remoteVisible
        : option !== "show_section_dividers" && (!showsPlayer(config) || config.player_style !== "material_you");
    }
    this._remoteLayout.hidden = !remoteVisible;
    if (!remoteVisible) return;
    for (const zone of ["main", "zone2"]) {
      if (!previous || !showsRemote(previous) || layout(previous, zone).join(",") !== layout(config, zone).join(",")) {
        this._renderLayout(zone);
      }
    }
  }

  _save(values) {
    const config = { ...this._config, ...values };
    for (const name of Object.keys(values)) {
      if (config[name] === undefined || config[name] === "") delete config[name];
    }
    this.setConfig(config);
    this.dispatchEvent(new CustomEvent("config-changed", {
      detail: { config }, bubbles: true, composed: true,
    }));
  }

  _saveExtras(groups) {
    this._save({ extra_groups: groups.length ? groups : undefined });
  }

  _syncExtraEditor() {
    const groups = this._config?.extra_groups ?? [];
    while (this._extraEditor.children.length > groups.length) this._extraEditor.lastElementChild.remove();
    groups.forEach((group, index) => {
      if (!this._extraEditor.children[index]) this._extraEditor.append(this._extraEditorGroup(index));
      const panel = this._extraEditor.children[index];
      panel.querySelector("summary").textContent = group.title || `Bereich ${index + 1}`;
      const form = panel.querySelector("ha-form");
      const aliases = panel.querySelector(".extra-aliases");
      aliases.hidden = !group.entities?.length;
      const data = {
        title: group.title ?? "", position: group.position ?? "below_remote",
        design: group.design ?? "list", visibility: group.visibility ?? "always",
        entities: (group.entities ?? []).map(extraEntityId),
      };
      if (JSON.stringify(form.data) !== JSON.stringify(data)) form.data = data;
      this._syncExtraAliases(aliases.querySelector("ha-form"), group.entities ?? [], data.design === "tiles");
      panel.querySelector(".earlier").disabled = index === 0;
      panel.querySelector(".later").disabled = index === groups.length - 1;
    });
  }

  _extraEditorGroup(index) {
    const panel = document.createElement("details");
    panel.className = "extra-edit-group";
    panel.open = true;
    const summary = document.createElement("summary");
    const form = document.createElement("ha-form");
    form.hass = this._hass;
    form.schema = EXTRA_FIELDS;
    form.computeLabel = field => EXTRA_LABELS[field.name];
    form.addEventListener("value-changed", event => {
      event.stopPropagation();
      const groups = [...this._config.extra_groups];
      const group = groups[index];
      const saved = new Map((group.entities ?? []).map(entry => [extraEntityId(entry), entry]));
      const { entities = [], ...options } = event.detail.value;
      groups[index] = { ...group, ...options, entities: entities.map(entity => saved.get(entity) ?? entity) };
      this._saveExtras(groups);
    });
    const aliases = document.createElement("details");
    aliases.className = "extra-aliases";
    const aliasSummary = document.createElement("summary");
    aliasSummary.textContent = "Anzeigenamen und Zahleneingabe anpassen";
    const aliasForm = document.createElement("ha-form");
    aliasForm.hass = this._hass;
    aliasForm.computeLabel = ({ name }) => {
      const [entity, setting] = name.split(":");
      const label = this._hass?.states[entity]?.attributes.friendly_name ?? entity;
      return setting ? `${label}: Zahleneingabe` : label;
    };
    aliasForm.addEventListener("value-changed", event => {
      event.stopPropagation();
      const groups = [...this._config.extra_groups];
      const group = groups[index];
      const changes = event.detail.value;
      const entities = group.entities.map(entry => {
        const entity = extraEntityId(entry);
        const updated = typeof entry === "string" ? { entity } : { ...entry };
        if (Object.hasOwn(changes, entity)) {
          const name = changes[entity]?.trim();
          if (name) updated.name = name;
          else delete updated.name;
        }
        const styleField = numericStyleField(entity);
        if (Object.hasOwn(changes, styleField)) {
          if (changes[styleField] === "buttons") updated.numeric_style = "buttons";
          else delete updated.numeric_style;
        }
        return Object.keys(updated).length === 1 ? entity : updated;
      });
      groups[index] = { ...group, entities };
      this._saveExtras(groups);
    });
    aliases.append(aliasSummary, aliasForm);
    const actions = document.createElement("div");
    actions.className = "extra-edit-actions";
    const move = offset => {
      const groups = [...this._config.extra_groups];
      const target = index + offset;
      [groups[index], groups[target]] = [groups[target], groups[index]];
      this._saveExtras(groups);
      this._extraEditor.children[target].querySelector("summary").focus();
    };
    const earlier = keyButton("arrow-up", "Bereich nach oben", () => move(-1));
    earlier.className = "earlier";
    const later = keyButton("arrow-down", "Bereich nach unten", () => move(1));
    later.className = "later";
    const remove = keyButton("close", "Bereich entfernen", () =>
      this._saveExtras(this._config.extra_groups.filter((_, position) => position !== index)));
    actions.append(earlier, later, remove);
    panel.append(summary, form, aliases, actions);
    return panel;
  }

  _syncExtraAliases(form, entities, showNumericStyle) {
    const schema = [];
    const data = {};
    for (const entry of entities) {
      const entity = extraEntityId(entry);
      schema.push({ name: entity, selector: { text: {} } });
      data[entity] = entry.name ?? "";
      if (showNumericStyle && isExtraNumber(entity)) {
        const name = numericStyleField(entity);
        schema.push({ name, selector: extraSelect({ slider: "Schieberegler", buttons: "Minus / Plus" }) });
        data[name] = entry.numeric_style ?? "slider";
      }
    }
    if (JSON.stringify(schema) !== JSON.stringify(form.schema)) form.schema = schema;
    if (JSON.stringify(form.data) !== JSON.stringify(data)) form.data = data;
  }

  _picker(label, options, current, onSelect) {
    const dropdown = document.createElement("ha-dropdown");
    dropdown.className = "editor-picker";
    dropdown.setAttribute("placement", "bottom-start");
    dropdown.innerHTML = `
      <button type="button" class="picker-trigger" slot="trigger">
        <span></span><ha-icon icon="mdi:chevron-down"></ha-icon>
      </button>`;
    const trigger = dropdown.firstElementChild;
    const text = trigger.querySelector("span");
    const items = options.map(([value, name, icon]) => dropdownItem(value, name, icon));
    dropdown.append(...items);

    const select = (value) => {
      const option = options.find(([key]) => key === value);
      if (!option) return;
      dropdown.dataset.value = value;
      text.textContent = option[1];
      trigger.setAttribute("aria-label", `${label}: ${option[1]}`);
      for (const item of items) item.toggleAttribute("selected", item.getAttribute("value") === value);
    };
    select(current ?? options[0]?.[0]);
    dropdown.addEventListener("wa-select", event => {
      const value = event.detail.item.value;
      select(value);
      onSelect?.(value);
    });
    return dropdown;
  }

  _renderLayout(zone) {
    const panel = this.shadowRoot.querySelector(`.${zone}`);
    const buttons = layout(this._config, zone);
    const available = zone === "main" ? [...Object.keys(KEYS), "spacer"] : [...new Set(ZONE_2)];
    const configKey = zone === "main" ? "buttons" : "zone2_buttons";
    const options = available.map(key => key === "spacer"
      ? [key, "Platzhalter", "square-outline"] : [key, ...KEYS[key]]);
    const update = (operation, focusIndex, focusAction) => {
      const next = [...buttons];
      operation(next);
      this._save({ [configKey]: next });
      panel.children[focusIndex]?.querySelector(focusAction)?.focus();
    };
    panel.replaceChildren();
    buttons.forEach((key, index) => {
      const row = document.createElement("div");
      row.className = "row";
      const select = this._picker(`Taste ${index + 1} – ${zone}`, options, key, value =>
        update(next => { next[index] = value; }, index, ".picker-trigger"));
      const move = offset => {
        const destination = index + offset;
        const canContinue = destination + offset >= 0 && destination + offset < buttons.length;
        const focus = canContinue ? (offset < 0 ? ".earlier" : ".later") : ".picker-trigger";
        update(next => {
          [next[index], next[destination]] = [next[destination], next[index]];
        }, destination, focus);
      };
      const earlier = keyButton("arrow-up", "Weiter nach vorne", () => move(-1));
      earlier.className = "earlier";
      earlier.disabled = index === 0;
      const later = keyButton("arrow-down", "Weiter nach hinten", () => move(1));
      later.className = "later";
      later.disabled = index === buttons.length - 1;
      const remove = keyButton("close", "Entfernen", () => update(next => next.splice(index, 1), index, ".picker-trigger"));
      row.append(select, earlier, later, remove);
      panel.append(row);
    });
    const addRow = document.createElement("div");
    addRow.className = "add";
    const select = this._picker(`Neue Taste – ${zone}`, options);
    const add = keyButton("plus", "Taste hinzufügen", () =>
      update(next => next.push(select.dataset.value), buttons.length + 1, ".picker-trigger"), true);
    addRow.append(select, add);
    panel.append(addRow);
  }
}

if (!customElements.get("onkyo-receiver-card")) {
  customElements.define("onkyo-material-player", OnkyoMaterialPlayer);
  customElements.define("onkyo-receiver-card-editor", OnkyoReceiverCardEditor);
  customElements.define("onkyo-receiver-card", OnkyoReceiverCard);
  window.customCards ??= [];
  window.customCards.push({
    type: "onkyo-receiver-card", name: "Onkyo Receiver Plus",
    description: "Media Player und anpassbare Onkyo-Fernbedienung in einer Karte.",
  });
}
