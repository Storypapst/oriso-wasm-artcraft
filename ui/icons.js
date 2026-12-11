/** Icons of the panel (24 px grid, `currentColor`). */
export const ICONS = {
	wordcraft:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 12h6M10 15.5h6M10 19h4"/></svg>',
	gridcraft:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.5h16M4 15h16M10 4v16"/></svg>',
	pdfcraft:
		'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M9.5 17.5c2-4.5 3-7 3-8.5 0-1-1-1-1 0 0 2.5 3.5 6 6 6.5"/></svg>',
	back: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11.4 12 16 7.4 14.6 6l-6 6 6 6 1.4-1.4Z"/></svg>',
	chevron: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12.6 12 8 7.4 9.4 6l6 6-6 6L8 16.6Z"/></svg>',
	panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14 5v14"/><path d="M14 5h5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5z" fill="currentColor" stroke="none" opacity=".45"/></svg>',
	wide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v14"/><path d="M8 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8z" fill="currentColor" stroke="none" opacity=".45"/></svg>',
	full: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 19v-5h2v3h3v2Zm0-9V5h5v2H7v3Zm9 9v-2h3v-3h2v5Zm3-9V7h-3V5h5v5Z"/></svg>',
	zoomOut: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 13v-2h14v2Z"/></svg>',
	zoomIn: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 19v-6H5v-2h6V5h2v6h6v2h-6v6Z"/></svg>',
	tab: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 21q-.825 0-1.412-.587Q3 19.825 3 19V5q0-.825.588-1.413Q4.175 3 5 3h7v2H5v14h14v-7h2v7q0 .825-.587 1.413Q19.825 21 19 21Zm4.7-5.3-1.4-1.4L17.6 5H14V3h7v7h-2V6.4Z"/></svg>',
	save: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 7v12q0 .825-.587 1.413Q19.825 21 19 21H5q-.825 0-1.412-.587Q3 19.825 3 19V5q0-.825.588-1.413Q4.175 3 5 3h12Zm-2 .85L16.15 5H5v14h14ZM12 18q1.25 0 2.125-.875T15 15q0-1.25-.875-2.125T12 12q-1.25 0-2.125.875T9 15q0 1.25.875 2.125T12 18Zm-6-8h9V6H6Z"/></svg>',
	attach: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18 15.75q0 2.6-1.825 4.425Q14.35 22 11.75 22q-2.6 0-4.425-1.825Q5.5 18.35 5.5 15.75V6.5q0-1.875 1.313-3.188Q8.125 2 10 2q1.875 0 3.188 1.312Q14.5 4.625 14.5 6.5v8.75q0 1.15-.8 1.95t-1.95.8q-1.15 0-1.95-.8t-.8-1.95V6h2v9.25q0 .325.213.537.212.213.537.213.325 0 .538-.213.212-.212.212-.537V6.5q-.025-1.05-.737-1.775Q11.05 4 10 4q-1.05 0-1.775.725Q7.5 5.45 7.5 6.5v9.25q-.025 1.775 1.225 3.012Q9.975 20 11.75 20q1.75 0 2.975-1.238Q15.95 17.525 16 15.75V6h2Z"/></svg>',
	tray: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 21q-.825 0-1.412-.587Q2 19.825 2 19V8.725q-.45-.275-.725-.712Q1 7.575 1 7V4q0-.825.588-1.413Q2.175 2 3 2h18q.825 0 1.413.587Q23 3.175 23 4v3q0 .575-.275 1.013-.275.437-.725.712V19q0 .825-.587 1.413Q20.825 21 20 21Zm0-12v10h16V9ZM3 7h18V4H3Zm6 7h6v-2H9Z"/></svg>',
	edit: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 19h1.425L16.2 9.225 14.775 7.8 5 17.575Zm-2 2v-4.25L16.2 3.575q.3-.275.663-.425.362-.15.762-.15t.775.15q.375.15.65.45L20.425 5q.3.275.437.65T21 6.4q0 .4-.138.763-.137.362-.437.662L7.25 21Z"/></svg>',
	tune: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 21v-6h2v2h8v2h-8v2Zm-8-2v-2h6v2Zm4-4v-2H3v-2h4V9h2v6Zm4-2v-2h10v2Zm4-4V3h2v2h4v2h-4v2ZM3 7V5h10v2Z"/></svg>',
	menus: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18v-2h18v2Zm0-5v-2h18v2Zm0-5V6h18v2Z"/></svg>',
	focus: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 21v-5h2v3h3v2Zm13 0v-2h3v-3h2v5ZM3 8V3h5v2H5v3Zm16 0V5h-3V3h5v5Z"/></svg>',
	info: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 17h2v-6h-2Zm1-8q.425 0 .713-.288Q13 8.425 13 8t-.287-.713Q12.425 7 12 7t-.712.287Q11 7.575 11 8t.288.712Q11.575 9 12 9Zm0 13q-2.075 0-3.9-.788-1.825-.787-3.175-2.137-1.35-1.35-2.137-3.175Q2 14.075 2 12t.788-3.9q.787-1.825 2.137-3.175 1.35-1.35 3.175-2.138Q9.925 2 12 2t3.9.787q1.825.788 3.175 2.138 1.35 1.35 2.137 3.175Q22 9.925 22 12t-.788 3.9q-.787 1.825-2.137 3.175-1.35 1.35-3.175 2.137Q14.075 22 12 22Zm0-2q3.35 0 5.675-2.325Q20 15.35 20 12q0-3.35-2.325-5.675Q15.35 4 12 4 8.65 4 6.325 6.325 4 8.65 4 12q0 3.35 2.325 5.675Q8.65 20 12 20Z"/></svg>',
	more: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z"/></svg>',
	download: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M11 4v9.2L7.4 9.6 6 11l6 6 6-6-1.4-1.4-3.6 3.6V4ZM5 18v2h14v-2Z"/></svg>',
	upload: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m12 4-6 6 1.4 1.4L11 7.8V17h2V7.8l3.6 3.6L18 10ZM5 18v2h14v-2Z"/></svg>',
	rename: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 20v-4.2L15.2 4.6l4.2 4.2L8.2 20H4Zm2-2h1.4l8.9-8.9-1.4-1.4L6 16.6Z"/></svg>',
	remove: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 21a2 2 0 0 1-2-2V7H4V5h5V4h6v1h5v2h-1v12a2 2 0 0 1-2 2ZM7 7v12h10V7Zm2 2h2v8H9Zm4 0h2v8h-2Z"/></svg>',
	history: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 4a8 8 0 1 1-7.900 9h2a6 6 0 1 0 1.700-5.200L10 10H4V4l2.300 2.300A8 8 0 0 1 12 4Zm-1 4h2v4.200l3 1.800-1 1.700-4-2.400Z"/></svg>',
	lock: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm2 0h6V8a3 3 0 0 0-6 0Z"/></svg>',
};
