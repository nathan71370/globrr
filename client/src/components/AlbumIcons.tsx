// Small glyphs of the photo screens, drawn with the text colour.
const S = { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

/** Leaves Globrr: the album opens on its own site. */
export const OpenIcon = () => <svg {...S}><path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" /></svg>;
/** Photos shown inside Globrr. */
export const GridIcon = () => <svg {...S}><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></svg>;
/** A link field. */
export const LinkIcon = () => <svg {...S}><path d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.6.6M9.2 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.6-.6" /></svg>;
/** A picture (the tile of an image that could not be read). */
export const PictureIcon = () => <svg {...S}><rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.8" cy="6.6" r="1.2" /><path d="m2.5 12 3.8-3.6 2.6 2.4 2-1.8 2.6 2.6" /></svg>;
/** A video: opens the album. */
export const Play = () => <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3.5 2.2v7.6L10 6Z" fill="currentColor" /></svg>;
export const Chevron = ({ dir }: { dir: 'left' | 'right' }) => <svg {...S} width={20} height={20} strokeWidth={1.8}><path d={dir === 'left' ? 'M10 3 5 8l5 5' : 'm6 3 5 5-5 5'} /></svg>;
export const Close = () => <svg {...S} width={18} height={18} strokeWidth={1.8}><path d="m3.5 3.5 9 9M12.5 3.5l-9 9" /></svg>;
