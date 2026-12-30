export const IconShineDefs = () => (
  <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
    <defs>
      <linearGradient id="shineGreen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#9bf0b4" />
        <stop offset="0.5" stopColor="#4caf6d" />
        <stop offset="1" stopColor="#22643b" />
      </linearGradient>
    </defs>
  </svg>
);

export const PlayIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 5l11 7-11 7V5z" />
  </svg>
);

export const PauseIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M9 5v14M15 5v14" />
  </svg>
);

export const ListIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 6h11M9 12h11M9 18h11" />
    <path d="M4 6h.01M4 12h.01M4 18h.01" />
  </svg>
);

export const NextIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 5l10 7-10 7V5z" />
    <path d="M19 5v14" />
  </svg>
);

export const PlusIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const CloseIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const StarIcon = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3.2l2.7 5.6 6.1.86-4.45 4.28 1.08 6.06L12 17.1l-5.43 2.9 1.08-6.06L3.2 9.66l6.1-.86z" />
  </svg>
);

export const SearchIcon = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4.5 4.5" />
  </svg>
);

export const SettingsIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
    <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.5.5 0 0 0-.59-.22l-2.39.96a7.6 7.6 0 0 0-1.62-.94L14.4 2.81a.5.5 0 0 0-.48-.41h-3.84a.5.5 0 0 0-.47.41L9.25 5.35c-.59.24-1.13.56-1.62.94L5.24 5.33a.5.5 0 0 0-.59.22L2.73 8.87a.5.5 0 0 0 .12.61l2.03 1.58c-.04.3-.06.62-.06.94s.02.64.06.94l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .43-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61l-2.03-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z" />
  </svg>
);

export const NoteIcon = () => (
  <svg className="note-icon" viewBox="0 0 24 24" aria-hidden="true">
    <rect className="eq-bar" x="2.5" y="6" width="5" height="14" rx="1.6" />
    <rect className="eq-bar" x="9.5" y="3" width="5" height="17" rx="1.6" />
    <rect className="eq-bar" x="16.5" y="8" width="5" height="12" rx="1.6" />
  </svg>
);

export const MusicAppIcon = () => (
  <svg className="music-app-icon" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="musicAppBg" x1="0" y1="0" x2="0.35" y2="1">
        <stop offset="0" stopColor="#5bb8ff" />
        <stop offset="1" stopColor="#1f83ea" />
      </linearGradient>
    </defs>
    <rect width="48" height="48" rx="11" fill="url(#musicAppBg)" />
    <g fill="#ffffff">
      <circle cx="17.5" cy="31.3" r="6.4" />
      <rect x="21.6" y="10.4" width="4.9" height="21.4" rx="2.45" />
    </g>
    <path d="M24 12.4l8.4 2.7" stroke="#ffffff" strokeWidth="5.4" strokeLinecap="round" fill="none" />
  </svg>
);

export const PlaylistIcon = () => (
  <svg className="note-icon" viewBox="0 0 24 24" aria-hidden="true">
    <g fill="url(#shineGreen)">
      <rect x="2.5" y="5.5" width="10.5" height="2.1" rx="1.05" />
      <rect x="2.5" y="10.2" width="8" height="2.1" rx="1.05" />
      <rect x="2.5" y="14.9" width="6" height="2.1" rx="1.05" />
      <path d="M18.2 4.2a1 1 0 0 0-.53.08l-4 1.55a1 1 0 0 0-.65.93v7.9a2.4 2.4 0 1 0 1.35 2.17V8.6l2.65-1.03v4.53a2.4 2.4 0 1 0 1.35 2.17V5.1a1 1 0 0 0-1.17-.9z" />
    </g>
  </svg>
);

export const FavoritesIcon = () => (
  <svg className="favorites-icon" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="favRing" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#f0455a" />
        <stop offset="0.5" stopColor="#b23bd6" />
        <stop offset="1" stopColor="#3fb6f0" />
      </linearGradient>
      <linearGradient id="favNote" x1="0" y1="0" x2="0.6" y2="1">
        <stop offset="0" stopColor="#f0455a" />
        <stop offset="0.5" stopColor="#b23bd6" />
        <stop offset="1" stopColor="#3fb6f0" />
      </linearGradient>
      <clipPath id="favClip">
        <circle cx="24" cy="24" r="23" />
      </clipPath>
    </defs>
    <g clipPath="url(#favClip)">
      <circle cx="24" cy="24" r="23" fill="url(#favRing)" />
      <circle cx="24" cy="24" r="19.5" fill="#eef1f8" />
      <g fill="url(#favNote)">
        <ellipse cx="17.5" cy="31" rx="4.6" ry="3.7" />
        <ellipse cx="28.5" cy="29" rx="4.6" ry="3.7" />
        <rect x="20.6" y="13" width="3" height="18" />
        <rect x="31.6" y="11" width="3" height="18" />
        <path d="M20.6 13 L34.6 11 L34.6 15.5 L20.6 17.5 Z" />
      </g>
    </g>
  </svg>
);

export const MusicListIcon = () => (
  <svg className="music-list-icon" viewBox="0 0 48 48" aria-hidden="true">
    <defs>
      <linearGradient id="musicListBg" x1="0" y1="0" x2="0.4" y2="1">
        <stop offset="0" stopColor="#8a5cf0" />
        <stop offset="1" stopColor="#5b3fd6" />
      </linearGradient>
    </defs>
    <rect width="48" height="48" rx="12" fill="url(#musicListBg)" />
    <g fill="#ffffff">
      <rect x="8" y="12" width="24" height="4.4" rx="2.2" />
      <rect x="8" y="21" width="18" height="4.4" rx="2.2" />
      <rect x="8" y="30" width="12" height="4.4" rx="2.2" />
      <ellipse cx="30" cy="33" rx="4.8" ry="4.2" />
      <rect x="33" y="15" width="3.4" height="18" />
      <path d="M33 15 q7 1.6 7 8 q-1.8 -4.4 -7 -5.2 z" />
    </g>
  </svg>
);

export const PlayCircleIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="10" />
    <polygon points="10 8 16 12 10 16 10 8" />
  </svg>
);

export const FolderOutlineIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  </svg>
);

export const FilmIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect width="18" height="18" x="3" y="3" rx="2" />
    <path d="M7 3v18" />
    <path d="M3 7.5h4" />
    <path d="M3 12h18" />
    <path d="M3 16.5h4" />
    <path d="M17 3v18" />
    <path d="M17 7.5h4" />
    <path d="M17 16.5h4" />
  </svg>
);

export const ShuffleIcon = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
    <path d="M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z" />
  </svg>
);