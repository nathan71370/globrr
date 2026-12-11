/** A die showing five: the draw. */
export const DieIcon = ({ size = 18 }: { size?: number }) => (
  <svg className="die-icon" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
    <rect x="2.75" y="2.75" width="14.5" height="14.5" rx="3.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="6.9" cy="6.9" r="1.25" fill="currentColor" /><circle cx="13.1" cy="6.9" r="1.25" fill="currentColor" />
    <circle cx="10" cy="10" r="1.25" fill="currentColor" />
    <circle cx="6.9" cy="13.1" r="1.25" fill="currentColor" /><circle cx="13.1" cy="13.1" r="1.25" fill="currentColor" />
  </svg>
);
