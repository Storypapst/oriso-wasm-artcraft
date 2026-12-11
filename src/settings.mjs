/**
 * Settings of this add-on, per Träger and agency (AddonService: admin add-on settings). Served as
 * JSON Schema under /settings-schema.json; the effective values come from GET /host/settings.
 */
export const SETTINGS_SCHEMA = {
	type: 'object',
	properties: {
		panelView: {
			type: 'string',
			enum: ['compact', 'classic'],
			default: 'compact',
			title: 'Ansicht im Seitenpanel',
			description: 'compact: nur das Dokument, Menüs und Seitenleisten eingeklappt. classic: alle Menüs des Programms.'
		},
		largeView: {
			type: 'string',
			enum: ['compact', 'classic'],
			default: 'classic',
			title: 'Ansicht neben dem Chat und im Vollbild',
			description: 'compact: nur das Dokument. classic: alle Menüs des Programms.'
		},
		largeFiles: {
			type: 'boolean',
			default: true,
			title: 'Dateiliste in der großen Ansicht zeigen',
			description: 'Im Seitenpanel ist die Dateiliste immer eingeklappt.'
		},
		clientAccess: {
			type: 'boolean',
			default: true,
			title: 'Ratsuchende sehen und bearbeiten die Dateien ihres Falls',
			description: 'Aus: Der Dateispeicher eines Falls ist nur für Beratende. Unabhängig vom Schalter für Anhänge im Chat.'
		}
	}
};

export const DEFAULT_SETTINGS = Object.fromEntries(
	Object.entries(SETTINGS_SCHEMA.properties).map(([name, property]) => [name, property.default])
);

/** Only known settings with a valid value; everything else falls back to the default. */
export function cleanSettings(values) {
	const result = { ...DEFAULT_SETTINGS };
	for (const [name, property] of Object.entries(SETTINGS_SCHEMA.properties)) {
		const value = values?.[name];
		if (property.type === 'boolean' ? typeof value === 'boolean' : property.enum.includes(value)) result[name] = value;
	}
	return result;
}
