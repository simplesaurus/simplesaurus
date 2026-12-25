// The app's icons (inline SVG, drawn with currentColor).

const svg = (d: string, size = 20) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

// Every part sets fill="none": the formatting bar fills its icons.
/** A picture: an image from this computer. */
export const IMAGE_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3.5" y="4.5" width="17" height="15" rx="2" fill="none"/><circle cx="9" cy="9.5" r="1.6" fill="none"/><path d="M5 17.5l4.5-4.5 3 3 2.5-2.5 4 4" fill="none"/></svg>`;
export const FIGURE_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3.5" width="16" height="12" rx="1.5" fill="none"/><path d="M6.5 13l3.5-4 2.5 3 2-2 3 3" fill="none"/><path d="M6 19h12M8 21.5h8" fill="none"/></svg>`;

/** A maths block (Crepe's own maths icon, a sigma). */
export const MATHS_ICON = `<svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M7 19v-.808L13.096 12L7 5.808V5h10v1.25H9.102L14.727 12l-5.625 5.77H17V19z"/></svg>`;

export const ICON = {
  citations: svg('<path d="M8 6h12M8 12h12M8 18h12"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" stroke-width="2.6" stroke-linecap="round"/>'),
  attach: svg('<path d="M20.5 11.5l-8.2 8.2a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>'),
  // The plesiosaur from the website (its plesio-primary-no-bubbles.svg). index.html's launch frame has a copy.
  logo: `<svg viewBox="0 0 161.95 169.06" width="27" height="28"><path d="M161.95 1.33C157.23 9.5 148.4 14.2 141.81 18.84C133.92 25.3 129.78 38.82 125.76 56.82C122.56 72.11 118.9 86.51 110.65 96.56C110.46 96.8 110.27 97.03 110.08 97.26C107 113.32 100.27 133.18 86.93 149.94C87.86 136.73 90.12 123.93 92.2 113.12C82.55 119.63 71.4 124.86 60.44 128.24C58.01 141.37 51.23 156.17 38.2 169.06C40.24 153.7 43.79 141.21 45.6 131.66C43.38 131.99 41.2 132.22 39.07 132.35C25.77 137.16 12.47 141.97 0 144.07C9.66 136.67 18.37 127.5 25.21 114.81C33.71 96.7 52.02 77.9 80.86 68.23C97.28 62.9 106.11 58.2 112.95 45.51C120.61 30.1 124.75 16.58 131.7 8.35C136.89 1.07 151.13 -1.98 161.95 1.33ZM144.11 7.42C144.79 8.68 146.36 9.16 147.63 8.49C148.9 7.82 149.38 6.24 148.71 4.97C148.03 3.71 146.46 3.23 145.19 3.9C143.92 4.57 143.44 6.15 144.11 7.42Z" fill="var(--logo)"/><path d="M86.57 64.06L73.72 70.89C72.55 71.37 71.4 71.87 70.27 72.39C62.09 69.83 47.88 63.99 34.46 55.52C53.17 52.37 71.17 56.39 86.57 64.06ZM39.82 93.74C37.83 95.82 36 97.95 34.31 100.11L30.29 103.05C22.17 100.57 11.35 97.26 0.42 89.48C13.96 86.59 27.6 87.74 39.82 93.74Z" fill="var(--lagoon)"/></svg>`,
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  export: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7.5 8.5 12 4l4.5 4.5" fill="none"/><path d="M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14" fill="none"/></svg>`,
  more: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="12" cy="5.5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="18.5" r="1.6"/></svg>`,
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  // The files tree (file-tree.ts): its corner button, a folder, a shared
  // folder, and the arrow that opens a folder in it.
  files: svg('<path d="M3.5 6.5a1 1 0 0 1 1-1h4.2l1.8 2h9a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M7 11.5h6M7 15h9"/>'),
  desk: svg('<path d="M4 11l8-6.5 8 6.5"/><path d="M6 9.5V19.5h12V9.5"/>', 18),
  folder: svg('<path d="M3.5 6.5a1 1 0 0 1 1-1h4.2l1.8 2h9a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/>', 16),
  linkedFolder: svg('<path d="M3.5 6.5a1 1 0 0 1 1-1h4.2l1.8 2h9a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M9.5 15.5l5-5M11 10.5h3.5V14"/>', 16),
  sharedFolder: svg('<path d="M3.5 6.5a1 1 0 0 1 1-1h4.2l1.8 2h9a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><circle cx="10" cy="12.5" r="1.6"/><circle cx="14.5" cy="12.5" r="1.6"/><path d="M7.5 17c.4-1.3 1.3-2 2.5-2s2.1.7 2.5 2M12.3 15.3c.6-.2 1.3-.3 2.2-.3 1.2 0 2.1.7 2.5 2"/>', 16),
  /** Minimise a column, to the left or the right (home-desk.ts). */
  foldLeft: svg('<path d="M18 7l-5 5 5 5M11 7l-5 5 5 5"/>', 16),
  foldRight: svg('<path d="M6 7l5 5-5 5M13 7l5 5-5 5"/>', 16),
  chevron: svg('<path d="M9.5 6.5l5.5 5.5-5.5 5.5"/>', 14),
  newFolder: svg('<path d="M3.5 6.5a1 1 0 0 1 1-1h4.2l1.8 2h9a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M12 10.5v6M9 13.5h6"/>', 18),
  newDoc: svg('<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5z"/><path d="M12 10.5v6M9 13.5h6"/>', 18),
  collapse: svg('<path d="M7 9l5-5 5 5M7 15l5 5 5-5"/>', 18),
  doc: svg('<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5z"/><path d="M13.5 3.5V8h4.5"/>', 16),
  // The agent button (ai-actions.ts): a spark, so the button still shows
  // something where a narrow window hides the tools' words.
  agent: svg('<path d="M12 4l1.9 5.1L19 11l-5.1 1.9L12 18l-1.9-5.1L5 11l5.1-1.9z"/><path d="M18.5 4v3M17 5.5h3"/>'),
  cite: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  tools: svg('<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M14.5 4v16"/><path d="M16.8 8h1.4M16.8 11h1.4M16.8 14h1.4"/>'),
  diagram: svg('<rect x="3" y="3" width="8" height="5" rx="1"/><rect x="13" y="16" width="8" height="5" rx="1"/><path d="M7 8v5h10v3"/>'),
  draw: svg('<path d="M4 17c3-9 6-11 7-9s-3 8-1 9 4-6 6-6 0 5 4 4"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  layout: svg('<rect x="3.5" y="4" width="7.5" height="16" rx="1"/><rect x="13" y="4" width="7.5" height="16" rx="1"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>'),
  grid: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/>', 28),
  comment: svg('<path d="M4.5 5h15v10.5H10l-4.5 4v-4h-1z"/><path d="M12 8v5M9.5 10.5h5"/>'),
  share: svg('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8"/><path d="M17.5 8.5v6M14.5 11.5h6"/>'),
  pencil: svg('<path d="M4 20l1-4L16 5l3 3L8 19z"/>', 18),
  suggest: svg('<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 20h6"/>', 18),
  plus: `<svg viewBox="0 0 48 48" width="56" height="56"><path d="M24 10v28M10 24h28" stroke="var(--accent)" stroke-width="3.5" stroke-linecap="round"/></svg>`,
};
