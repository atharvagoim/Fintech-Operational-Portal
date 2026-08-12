// Purely decorative background for the login screen's brand panel - a dark
// city silhouette with a few lit windows and thin rising "signal" beams.
// Dependency-free inline SVG, matching the rest of the app's approach to
// visuals (see charts/Charts.jsx) rather than pulling in an illustration
// library for one screen.
const BUILDINGS = [
  { x: 0, w: 34, h: 120 }, { x: 36, w: 22, h: 80 }, { x: 60, w: 30, h: 160 },
  { x: 92, w: 18, h: 70 }, { x: 112, w: 40, h: 200 }, { x: 154, w: 24, h: 110 },
  { x: 180, w: 16, h: 60 }, { x: 198, w: 34, h: 175 }, { x: 234, w: 26, h: 95 },
  { x: 262, w: 20, h: 140 }, { x: 284, w: 32, h: 230 }, { x: 318, w: 22, h: 100 },
  { x: 342, w: 28, h: 150 }, { x: 372, w: 18, h: 75 }, { x: 392, w: 36, h: 190 },
  { x: 430, w: 24, h: 115 }, { x: 456, w: 20, h: 65 }, { x: 478, w: 30, h: 170 },
  { x: 510, w: 26, h: 100 }, { x: 538, w: 34, h: 145 }, { x: 574, w: 26, h: 90 },
];

const BEAMS = [
  { x: 40, h: 230, delay: 0 }, { x: 108, h: 300, delay: 1 }, { x: 176, h: 180, delay: 2 },
  { x: 260, h: 340, delay: 0.5 }, { x: 330, h: 250, delay: 1.5 }, { x: 410, h: 310, delay: 2.5 },
  { x: 470, h: 200, delay: 1 }, { x: 545, h: 280, delay: 0.3 },
];

function mulberry32(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(42);

export default function LoginSkyline() {
  return (
    <svg className="login-skyline" viewBox="0 0 600 340" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="beamFade" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#8b7cf6" stopOpacity="0" />
          <stop offset="100%" stopColor="#8b7cf6" stopOpacity="0.55" />
        </linearGradient>
        <radialGradient id="skylineFog" cx="50%" cy="100%" r="75%">
          <stop offset="0%" stopColor="#4c3fb8" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#4c3fb8" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect x="0" y="0" width="600" height="340" fill="url(#skylineFog)" />

      {/* thin rising beams with a bright pinpoint at the tip */}
      {BEAMS.map((b, i) => (
        <g key={i}>
          <line x1={b.x} y1="340" x2={b.x} y2={340 - b.h} stroke="url(#beamFade)" strokeWidth="1" />
          <circle cx={b.x} cy={340 - b.h} r="2.4" fill="#c4b8ff">
            <animate attributeName="opacity" values="0.25;1;0.25" dur="3.2s" begin={`${b.delay}s`} repeatCount="indefinite" />
          </circle>
        </g>
      ))}

      {/* building silhouettes */}
      {BUILDINGS.map((b, i) => {
        const seed = i * 7;
        const windowRows = Math.max(2, Math.floor(b.h / 22));
        const windowCols = Math.max(1, Math.floor(b.w / 10));
        return (
          <g key={i}>
            <rect x={b.x} y={340 - b.h} width={b.w} height={b.h} fill="#100e1c" stroke="#1c1930" strokeWidth="1" />
            {Array.from({ length: windowRows }).map((_, r) =>
              Array.from({ length: windowCols }).map((__, c) => {
                const lit = rand() > 0.62;
                if (!lit) return null;
                return (
                  <rect
                    key={`${r}-${c}`}
                    x={b.x + 4 + c * 9}
                    y={340 - b.h + 10 + r * 20}
                    width="3.5" height="5"
                    fill={rand() > 0.5 ? '#7c6df0' : '#e8c97a'}
                    opacity={0.55 + rand() * 0.4}
                  />
                );
              })
            )}
          </g>
        );
      })}
    </svg>
  );
}
