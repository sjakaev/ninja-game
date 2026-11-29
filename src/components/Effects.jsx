import AnimatedChaser from './AnimatedChaser';
import { CHASER_SIZE } from '../game/config';

// One-shot effects spawned by abilities. Each element plays a CSS animation once (see index.css);
// keys stay stable across frames, so the animation is not restarted by re-renders.
export const FxLayer = ({ fx }) =>
  fx.map((f) => {
    const style = { '--fx-color': f.color, '--fx-duration': `${f.duration}ms` };
    if (f.type === 'flash') {
      return <div key={f.id} className="fx-flash absolute inset-0 pointer-events-none z-30" style={{ ...style, background: f.color }} />;
    }
    const box = { ...style, left: f.x - f.size / 2, top: f.y - f.size / 2, width: f.size, height: f.size };
    switch (f.type) {
      case 'ring':
        return <div key={f.id} className={`fx-ring absolute rounded-full pointer-events-none ${f.flat ? 'fx-flat' : ''}`} style={box} />;
      case 'implode':
        return <div key={f.id} className="fx-implode absolute rounded-full pointer-events-none" style={box} />;
      case 'smoke':
        return <div key={f.id} className="fx-smoke absolute rounded-full pointer-events-none z-30" style={box} />;
      case 'burst':
        return (
          <div key={f.id} className="fx-burst absolute pointer-events-none" style={box}>
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} style={{ transform: `rotate(${i * 30}deg)` }} />
            ))}
          </div>
        );
      case 'portal':
        return <div key={f.id} className="fx-portal absolute rounded-full pointer-events-none" style={box} />;
      case 'clock':
        return (
          <div key={f.id} className="fx-clock absolute rounded-full pointer-events-none" style={box} />
        );
      default:
        return null;
    }
  });

// Tapered motion trail behind each running body: wide and bright near the body, thin and faint at the tail
export const MotionTrails = ({ bodies }) => (
  <svg className="absolute inset-0 w-full h-full pointer-events-none">
    {bodies.map(({ key, trail, alpha, size, color }) => {
      if (!trail || trail.length < 2 || alpha < 0.02) return null;
      const last = trail.length - 1;
      return (
        <g key={key} style={{ filter: `drop-shadow(0 0 6px ${color})` }}>
          {trail.slice(1).map((p, i) => {
            const k = (i + 1) / last; // 0 at the tail, 1 at the body
            return (
              <line
                key={i}
                x1={trail[i].x}
                y1={trail[i].y}
                x2={p.x}
                y2={p.y}
                stroke={color}
                strokeOpacity={alpha * k * 0.55}
                strokeWidth={size * 0.5 * k}
                strokeLinecap="round"
              />
            );
          })}
        </g>
      );
    })}
  </svg>
);

// Fading copies of the ninja left behind during Dash / Super jump
export const Afterimages = ({ items, now, animTime }) =>
  items.map((a) => {
    const life = 1 - (now - a.createdAt) / 260;
    return (
      <div key={a.id} className="absolute inset-0 pointer-events-none" style={{ filter: `drop-shadow(0 0 6px ${a.color})` }}>
        <AnimatedChaser
          x={a.x}
          y={a.y}
          size={CHASER_SIZE * (a.scale || 1)}
          opacity={Math.max(0, life) * 0.45}
          ability={null}
          isClone={false}
          vx={a.vx}
          vy={a.vy}
          onSurface={a.onSurface}
          animTime={animTime}
        />
      </div>
    );
  });

// Animated field lines pulling the cursor towards the ninja
export const MagnetBeam = ({ from, to }) => {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const nx = -(to.y - from.y) * 0.25;
  const ny = (to.x - from.x) * 0.25;
  const arcs = [
    `M ${from.x} ${from.y} Q ${mx + nx} ${my + ny} ${to.x} ${to.y}`,
    `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
    `M ${from.x} ${from.y} Q ${mx - nx} ${my - ny} ${to.x} ${to.y}`,
  ];
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none z-20">
      {arcs.map((d, i) => (
        <path key={i} d={d} className="fx-magnet-line" style={{ animationDelay: `${i * -0.15}s` }} />
      ))}
      <circle cx={to.x} cy={to.y} r="22" className="fx-magnet-target" />
    </svg>
  );
};

// Golden aura behind a giant ninja
export const GrowAura = ({ x, y, size }) => (
  <div
    className="fx-aura absolute rounded-full pointer-events-none"
    style={{ left: x - size, top: y - size, width: size * 2, height: size * 2 }}
  />
);

// Full-screen tint and rotating dial while time is slowed
export const TimeSlowOverlay = () => (
  <div className="absolute inset-0 pointer-events-none z-30 fx-timeslow">
    <div className="fx-timeslow-dial" />
  </div>
);
