# wasm-artcraft: ORISO add-on for Word, Excel and PDF files beside the chat

An [ORISO](https://github.com/OpenResilienceInitiative) add-on (contract `oriso-addon/v1`,
ADR-034) that puts the ArtCraft Crafting Apps
[WordCraft](https://github.com/storytold/wordcraft), [GridCraft](https://github.com/storytold/gridcraft)
and [PdfCraft](https://github.com/storytold/pdfcraft) into a side panel next to the chat. They
run as WebAssembly in the browser.

**Prototype.** The editors are alpha software; keep a copy of what matters.

## Why

When a client sends a form as `.docx` or `.pdf`, a counsellor today downloads it, edits it in
desktop Word or Acrobat and uploads it again. That leaves a plaintext copy of sensitive
counselling data in a Downloads folder or a sync client, and two people cannot work on it
together. With this add-on every chat has one encrypted file store, and everyone in the chat can
open the same document at the same time.

## How it works

| | |
|---|---|
| Find it | A **Dokumente** button in the case header (`consultant.session`), in a counsellor group chat (`consultant.chat`) and in the chat menus (`consultant.session-menu`, `consultant.chat-menu`, `asker.session-menu`). It opens a side panel. |
| Files | One list for the whole conversation, whatever the type: new text, spreadsheet or PDF, upload or drop, open, rename, download, put into the chat, versions, delete. Everyone in the chat sees the same list at once. On phones, iPads and devices with little memory the list works, the editors do not start. |
| Work together | WordCraft: body text merges letter by letter. Formatting, tables, headers and undo arrive as a copy of the document about a second later. GridCraft: cells and cell formats live, the last entry per cell wins; rows, charts and undo as a copy. PDF: one person writes, the others watch and can take over. |
| Save | **Version speichern** (or Ctrl/⌘+S) adds a version for everyone. Unsaved work is not lost: it stays in the open document, and the last person to leave saves a version automatically. |
| Views | *compact* (document only) in the side panel, *classic* (all menus, file list on the left) in the larger sizes. A Träger or agency sets the defaults (below); a person can switch for themselves. |
| Sizes | Side panel, beside the chat, full screen; Esc steps back. Or a tab of its own. |
| Light and dark | Follows ORISO's setting, also in an open document. |

### Limits

- Two people formatting, or changing tables, within the same second: the later copy wins. The
  text itself is merged.
- Undo takes back the last step in the document, which can be a colleague's after a copy arrived.
- 10 MB per file, 500 MB and 300 files per conversation, 50 versions per file.

## Encryption

Files, names, edits and presence are encrypted in the browser (AES-256-GCM). Every conversation
has a random key of its own. It travels in one end-to-end encrypted event in the chat's Matrix
room (`props.room`, see the host contract), so whoever can read the chat can read the files. The
add-on's server stores ciphertext and the ids of those events, never the key. It does see who is
in a conversation, when, and how large files are. Someone who joins later, or a new device, gets
the key as soon as another member has the chat open.

Which conversation a request belongs to comes only from the token the AddonService signs.

A deleted case takes its files along (`session.deleted`). There is no such event for group chats
yet, so their files stay until someone deletes them.

## Settings

Per Träger and agency, through the AddonService (`GET|PUT /addons/admin/addons/wasm-artcraft/settings`):

| Setting | Default | |
|---|---|---|
| `panelView` | `compact` | view in the side panel: `compact` or `classic` |
| `largeView` | `classic` | view beside the chat and in full screen |
| `largeFiles` | `true` | show the file list in the larger sizes |
| `clientAccess` | `true` | clients see and edit the files of their chats |

## Layout

| Path | |
|---|---|
| `src/manifest.mjs` | Manifest: one app `office` in the slots `consultant.session`, `consultant.session-menu`, `consultant.chat`, `consultant.chat-menu`, `asker.session-menu` |
| `src/api.mjs`, `src/store.mjs`, `src/auth.mjs` | The encrypted file store: HTTP API, SQLite (`DATA_FILE`), token check |
| `src/settings.mjs` | Settings of a Träger and their JSON Schema |
| `src/server.mjs` | Node server: API, manifest, `/health`, `/ui/**` (`.wasm` as `application/wasm`, hashed files cached forever, the image's precompressed `.br`/`.gz` copies of wasm and js when the request accepts them) |
| `ui/entry.js` | The panel: plain DOM, no build step, no React |
| `ui/store.js`, `ui/crypto.js` | The file store in the browser, encryption |
| `ui/live.js` | Working together in one document |
| `ui/craft.js` | One running editor: its message bridge and control API |
| `ui/vendor/yjs.js` | [Yjs](https://github.com/yjs/yjs) 13.6.33, bundled (MIT) |
| `scripts/fetch-craft.sh` | Image build: downloads the editors' `*-web-*.zip` releases and checks them against the release's `SHA256SUMS.txt` |
| `chart/` | Helm chart for the add-on namespace (Service labelled `oriso.io/addon`, NetworkPolicy: traffic only from and to the AddonService; volume for the file store, one replica) |

## Install

1. ORISO-Helm: `addonService.enabled: true` (see its README, section "Add-ons").
2. `helm upgrade --install wasm-artcraft ./chart -n addons` (`image.tag: wasm-artcraft-v1`; set
   `orisoNamespace` if ORISO does not run in `caritas`).
3. ORISO-Admin: switch the add-on on for a test Träger only.

The slots `consultant.chat` and `consultant.chat-menu` need an AddonService that knows them: an
older one rejects the whole manifest ("unknown slot"). The precompressed copies only reach the
browser once the AddonService forwards `Accept-Encoding` to the add-on and passes
`Content-Encoding` and `Vary` back; until then it receives the plain files.

The panel needs a web app that passes `headerElement`, `scheme` and `room`. Without `room` files
stay in the browser window, and the panel says so.

The AddonService has to allow its add-on pages in a frame on the same origin
(`X-Frame-Options: SAMEORIGIN` for `/addons/*/ui/**`).

## Development

```sh
npm test               # server: API, token check, limits, manifest, files (Node 24)
node test/browser.mjs  # the panel in Chromium with stand-in editors
sh scripts/fetch-craft.sh /tmp/craft wordcraft=latest gridcraft=latest pdfcraft=latest
CRAFT_DIR=/tmp/craft node test/live.mjs     # two people in one document, real editors
CRAFT_DIR=/tmp/craft node test/browser.mjs  # the panel with the real editors
```

`test/fixtures/people.html` stands in for the web app, one page per person.

## Versions

Branch lines are named `wasm-artcraft/v1`, `wasm-artcraft/v2`, … in every repository taking
part, and publish the image `ghcr.io/storypapst/oriso-wasm-artcraft:wasm-artcraft-v<N>`.
Pin the editor releases for reproducible images with the workflow inputs (`wordcraft_tag`, …).

## License

MIT (see `LICENSE`). WordCraft, GridCraft and PdfCraft are by the ArtCraft team under MIT OR
Apache-2.0; the image includes their release files unchanged.
