/** Styles of the panel; colours come from the host's `--m3-*` tokens, so they follow its scheme. */
export const STYLE = `
.wac, .wac-head { font: inherit; color: var(--m3-on-surface, #1a1c1e); }
.wac { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; position: relative; background: var(--m3-surface, #fcf9f9); }
.wac button, .wac-head button { font: inherit; color: inherit; cursor: pointer; }
.wac :focus-visible, .wac-head :focus-visible { outline: 3px solid var(--m3-primary, #a5000a); outline-offset: 1px; }
.wac [hidden], .wac-head [hidden] { display: none !important; }
.wac-icon { width: 32px; height: 32px; border-radius: 8px; border: 0; padding: 0; background: transparent; display: grid; place-items: center; flex: none; position: relative; }
.wac-icon:hover { background: var(--m3-surface-container-high, #eae7e8); }
/* ORISO's base style fills every svg, also outlined ones. */
[class^='wac'] svg[fill='none'] { fill: none; }
.wac-icon svg { width: 20px; height: 20px; }
.wac-icon[aria-pressed="true"] { background: var(--m3-secondary-container, #dde1ff); color: var(--m3-on-secondary-container, #1b1b1c); }
.wac-icon[disabled] { opacity: .4; cursor: default; }

.wac-head { display: flex; align-items: center; gap: 4px; min-width: 0; width: 100%; min-height: 32px; position: relative; }
.wac-name { flex: 1 1 auto; min-width: 40px; display: flex; align-items: center; gap: 6px; overflow: hidden; }
.wac-name > button { border: 0; background: transparent; padding: 4px 6px; border-radius: 6px; font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wac-name > button:hover { background: var(--m3-surface-container-high, #eae7e8); }
.wac-dot { width: 8px; height: 8px; border-radius: 50%; background: #e8a33d; flex: none; }
.wac-saved { font-size: 11px; color: var(--m3-on-surface-variant, #444748); white-space: nowrap; }
.wac-people { display: flex; flex: none; padding-left: 6px; }
.wac-person { width: 26px; height: 26px; margin-left: -6px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; font-weight: 600; color: #fff; border: 2px solid var(--m3-surface, #fcf9f9); box-sizing: border-box; }
.wac-field { font: inherit; font-weight: 600; min-width: 0; width: 100%; box-sizing: border-box; padding: 3px 6px; border-radius: 6px; border: 1px solid var(--m3-primary, #a5000a); background: var(--m3-surface, #fff); color: inherit; }
.wac-badge { position: absolute; top: -2px; right: -3px; min-width: 15px; height: 15px; padding: 0 3px; box-sizing: border-box; border-radius: 8px; font-size: 10px; line-height: 15px; font-weight: 600; background: var(--m3-primary, #a5000a); color: var(--m3-on-primary, #fff); }

.wac-menu { position: fixed; z-index: 1100; display: grid; gap: 1px; padding: 6px; min-width: 210px; max-width: 300px; border-radius: 12px; font-size: 14px;
  background: var(--m3-surface-container-high, #eae7e8); color: var(--m3-on-surface, #1a1c1e); box-shadow: 0 8px 24px rgba(0,0,0,.28); }
.wac-menu button { font: inherit; color: inherit; cursor: pointer; display: flex; align-items: center; gap: 10px; padding: 7px 10px; border: 0; border-radius: 8px; background: transparent; text-align: left; }
.wac-menu button:hover, .wac-menu button:focus-visible { background: var(--m3-surface-container, #f0edee); outline: none; box-shadow: inset 0 0 0 2px var(--m3-primary, #a5000a); }
.wac-menu button[aria-disabled="true"] { opacity: .5; cursor: default; }
.wac-menu button.danger { color: var(--m3-error, #ba1a1a); }
.wac-menu svg { width: 18px; height: 18px; flex: none; }
.wac-menu hr { width: 100%; border: 0; border-top: 1px solid var(--m3-outline-variant, #c4c7c8); margin: 4px 0; }
.wac-menu .wac-zoom { display: flex; align-items: center; gap: 2px; padding: 0 10px; }
.wac-menu .wac-zoom span { flex: 1; }
.wac-menu .wac-zoom button { padding: 6px; min-width: 32px; justify-content: center; font-variant-numeric: tabular-nums; }

.wac-quick { display: flex; align-items: center; gap: 4px; padding: 0 8px; overflow: hidden; flex: none; }
.wac-qa { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 9px; border-radius: 8px; border: 0; white-space: nowrap; background: var(--m3-surface-container, #f0edee); font-size: 12.5px; }
.wac-qa:hover { background: var(--m3-surface-container-high, #eae7e8); }
.wac-qa svg { width: 17px; height: 17px; }
.wac-qa kbd { font: 500 10.5px ui-monospace, monospace; color: var(--m3-on-surface-variant, #444748); }

.wac-note { display: flex; gap: 8px; align-items: center; padding: 8px 10px; margin: 0 8px; border-radius: 10px; font-size: 12.5px; flex: none;
  background: var(--m3-secondary-container, #e3e2e6); color: var(--m3-on-secondary-container, #1b1b1c); }
.wac-note svg { width: 16px; height: 16px; flex: none; }
.wac-note span { flex: 1; }
.wac-note button { border: 1px solid currentColor; background: transparent; border-radius: 99px; padding: 3px 10px; white-space: nowrap; }

.wac-main { flex: 1; min-height: 0; display: flex; position: relative; }
.wac-stage { flex: 1; min-width: 0; position: relative; overflow: hidden; background: var(--m3-surface-container, #f0edee); }
.wac-stage iframe { position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0; transform-origin: 0 0; }
.wac-wait { position: absolute; inset: 0; display: grid; place-content: center; background: var(--m3-surface-container, #f0edee); color: var(--m3-on-surface-variant, #444748); z-index: 1; }
.wac-shield { position: absolute; inset: 0; z-index: 1; cursor: default; }
.wac-pen { position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 2; margin: 0; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
.wac-away { position: absolute; inset: 0; display: grid; place-content: center; gap: 12px; padding: 24px; text-align: center; }
.wac-away button { justify-self: center; border: 0; border-radius: 99px; padding: 8px 18px; background: var(--m3-primary, #a5000a); color: var(--m3-on-primary, #fff); }
.wac-drop { position: absolute; inset: 8px; display: grid; place-items: center; text-align: center; padding: 16px; border: 3px dashed var(--m3-primary, #a5000a); border-radius: 16px; font-weight: 600;
  color: var(--m3-primary, #a5000a); background: color-mix(in srgb, var(--m3-surface, #fcf9f9) 88%, transparent); z-index: 20; pointer-events: none; opacity: 0; }
.wac.dragging .wac-drop { opacity: 1; }
.wac.dragging iframe { pointer-events: none; }

.wac-files { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px; padding: 12px; overflow: auto; box-sizing: border-box; background: var(--m3-surface, #fcf9f9); }
.wac.editing .wac-files { position: absolute; inset: 0; z-index: 4; }
.wac.editing.wide .wac-files, .wac.editing.full .wac-files { position: static; flex: 0 0 280px; border-right: 1px solid var(--m3-outline-variant, #c4c7c8); }
.wac-new { display: grid; grid-template-columns: repeat(auto-fit, minmax(88px, 1fr)); gap: 8px; }
.wac-tile { min-width: 0; display: grid; justify-items: center; gap: 4px; padding: 10px 6px; border-radius: 12px; border: 1px solid var(--m3-outline-variant, #c4c7c8); background: transparent; font-size: 12.5px; }
.wac-tile:hover { border-color: var(--m3-primary, #a5000a); background: var(--m3-surface-container, #f0edee); }
.wac-tile svg { width: 24px; height: 24px; color: var(--m3-primary, #a5000a); }
.wac-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.wac-file { border-radius: 10px; }
.wac-file.current { background: var(--m3-surface-container, #f0edee); }
.wac-row { display: flex; align-items: center; }
.wac-file-open { flex: 1; min-width: 0; display: grid; grid-template-columns: 34px 1fr; gap: 10px; align-items: center; padding: 7px 8px; border: 0; border-radius: 10px; background: transparent; text-align: left; }
.wac-row:hover { background: var(--m3-surface-container-high, #eae7e8); border-radius: 10px; }
.wac-file-text { min-width: 0; display: grid; }
.wac-file-text b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wac-file-text small, .wac-foot { font-size: 12px; color: var(--m3-on-surface-variant, #444748); }
.wac-file-text small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wac-ext { width: 34px; height: 34px; border-radius: 8px; display: grid; place-items: center; font-size: 10px; font-weight: 700; color: #fff; background: #2b5797; }
.wac-ext.gridcraft { background: #217346; }
.wac-ext.pdfcraft { background: #a4262c; }
.wac-versions { list-style: none; margin: 0; padding: 0 8px 8px 52px; display: grid; gap: 4px; font-size: 12px; }
.wac-versions li { display: flex; align-items: center; gap: 6px; }
.wac-versions span { flex: 1; min-width: 0; }
.wac-versions button { border: 1px solid var(--m3-outline, #747878); background: transparent; border-radius: 99px; padding: 2px 9px; }
.wac-empty { margin: 8px 4px; font-size: 13px; color: var(--m3-on-surface-variant, #444748); }
.wac-foot { margin: auto 0 0; padding-top: 8px; display: flex; gap: 6px; align-items: center; }
.wac-foot svg { width: 14px; height: 14px; flex: none; }
.wac-device { display: grid; gap: 4px; padding: 12px; border-radius: 12px; background: var(--m3-surface-container, #f0edee); font-size: 13px; }
.wac-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

.wac.wide, .wac.full { position: fixed; z-index: 1000; height: auto; border-radius: 20px; overflow: hidden; gap: 0;
  box-shadow: 0 12px 32px rgba(0,0,0,.3); border: 1px solid var(--m3-outline-variant, #c4c7c8); }
.wac > .wac-head { box-sizing: border-box; padding: 8px 12px; border-bottom: 1px solid var(--m3-outline-variant, #c4c7c8); }
.wac > .wac-quick { padding: 6px 12px; }
@media (max-width: 760px) { .wac.wide, .wac.full { inset: 0 !important; border-radius: 0; } }
@media (prefers-reduced-motion: reduce) { .wac * { transition: none !important; } }
`;
