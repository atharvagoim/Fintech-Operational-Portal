// Small line icons, drawn on a 24x24 grid and coloured by the surrounding text.
const PATHS = {
  chart: <path d="M4 4v16h16M8 15l3-4 3 2 5-6" />,
  bolt: <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z" fill="currentColor" />,
  home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8.5ZM9 16h6" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.6 2.7-6 6-6s6 2.4 6 6M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.9 3 5.5" /></>,
  trades: <path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" />,
  briefcase: <><rect x="3" y="7" width="18" height="13" rx="3" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12h18" /></>,
  link: <path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.6-5.7L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.6 5.7L12 17" />,
  gift: <><rect x="4" y="10" width="16" height="10" rx="2" /><path d="M3 7h18v3H3zM12 7v13M12 7C10 3 6 4 7.5 7M12 7c2-4 6-3 4.500 0" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.500 2" /></>,
  pulse: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 20c0-4.400 3.600-7 8-7s8 2.600 8 7" /></>,
  logout: <path d="M14 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3M10 12h10m-3-3 3 3-3 3" />,
  search: <><circle cx="11" cy="11" r="6.500" /><path d="m16 16 4 4" /></>,
  rupee: <path d="M7 5h10M7 9h10M7 13h3a4 4 0 0 0 0-8M8 13l7 7" />,
  eye: <><path d="M2 12s3.600-6 10-6 10 6 10 6-3.600 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.500" /></>,
  eyeOff: <path d="M2 12s3.600-6 10-6 10 6 10 6-3.600 6-10 6-10-6-10-6ZM4 4l16 16" />,
};

export default function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
