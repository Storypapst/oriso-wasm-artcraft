export const NAME = 'wasm-artcraft';

/**
 * Editors shipped under /ui/craft/<id>/ (static web builds of the ArtCraft Crafting Apps).
 * `extensions` decides which editor opens a file; `types` gives a saved file its MIME type,
 * so the chat accepts it (ORISO allows PDF, DOCX and XLSX attachments).
 */
export const EDITORS = [
	{
		id: 'wordcraft',
		label: { de: 'Text', en: 'Text' },
		extensions: ['.docx', '.doc', '.odt', '.rtf', '.txt', '.md', '.html'],
		newFile: 'Dokument.docx'
	},
	{
		id: 'gridcraft',
		label: { de: 'Tabelle', en: 'Spreadsheet' },
		extensions: ['.xlsx', '.xls', '.ods', '.csv'],
		newFile: 'Tabelle.xlsx'
	},
	{
		id: 'pdfcraft',
		label: { de: 'PDF', en: 'PDF' },
		extensions: ['.pdf'],
		newFile: null
	}
];

export const manifest = {
	name: NAME,
	version: '0.2.0',
	contract: 'oriso-addon/v1',
	ui: '/ui/entry.js',
	apps: [
		{
			id: 'office',
			title: { de: 'Dokumente', en: 'Documents' },
			description: {
				de: 'Word-, Excel- und PDF-Dateien neben dem Chat gemeinsam bearbeiten. Ein verschlüsselter Dateispeicher je Chat.',
				en: 'Edit Word, Excel and PDF files together beside the chat. One encrypted file store per conversation.'
			},
			icon: '/ui/icons/office.svg',
			// consultant.chat and consultant.chat-menu are the group-chat counterparts of the case
			// header and the case's chat menu; the panel then gets `chatId` instead of `sessionId`.
			slots: ['consultant.session', 'consultant.session-menu', 'consultant.chat', 'consultant.chat-menu', 'asker.session-menu'],
			visibility: 'static'
		}
	],
	settings: '/settings-schema.json',
	events: ['session.deleted'],
	health: '/health'
};
