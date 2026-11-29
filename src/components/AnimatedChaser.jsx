// Ninja character drawn as SVG; pose depends on velocity, surface and animation time
const AnimatedChaser = ({ x, y, size, opacity, ability, isClone, vx, vy, onSurface, animTime, isCrouching, cursorX, cursorY, selectedHat }) => {
  // Use animTime for smooth animation (passed from game loop)
  const speed = Math.sqrt((vx || 0) ** 2 + (vy || 0) ** 2);
  const isMoving = speed > 0.5;
  const isInAir = !onSurface;

  // Animation cycles based on smooth time
  const t = animTime * 0.01;
  const runPhase = Math.sin(t * 8) * (isMoving ? 1 : 0);

  const bodyColor = isClone ? '#ec4899' : '#dc2626';
  const headColor = '#fbbf24';

  // Calculate facing direction from velocity
  const facingRight = (vx || 0) >= 0;

  // Calculate eye direction to cursor
  const eyeOffsetX = cursorX !== undefined ? Math.max(-2, Math.min(2, (cursorX - x) / 50)) : 0;
  const eyeOffsetY = cursorY !== undefined ? Math.max(-1.5, Math.min(1.5, (cursorY - y) / 50)) : 0;

  // Crouching animation - squished body, wide eyes
  if (isCrouching && onSurface) {
    return (
      <div
        className="absolute pointer-events-none"
        style={{
          left: x,
          top: y,
          transform: `translate(-50%, -50%)`,
          opacity,
          width: size * 2,
          height: size * 2,
        }}
      >
        <svg viewBox="0 0 100 100" width={size * 2} height={size * 2}>
          {/* Shadow - wider when crouching */}
          <ellipse cx="50" cy="88" rx="22" ry="5" fill="rgba(0,0,0,0.4)" />

          {/* Squished legs - spread out */}
          <ellipse cx="35" cy="82" rx="10" ry="6" fill={bodyColor} />
          <ellipse cx="65" cy="82" rx="10" ry="6" fill={bodyColor} />
          <ellipse cx="35" cy="85" rx="7" ry="4" fill="#1f2937" />
          <ellipse cx="65" cy="85" rx="7" ry="4" fill="#1f2937" />

          {/* Squished body - very wide and short */}
          <ellipse cx="50" cy="72" rx="22" ry="12" fill={bodyColor} />
          <rect x="30" y="72" width="40" height="4" rx="2" fill="#1f2937" />

          {/* Arms sticking out to sides */}
          <ellipse cx="22" cy="70" rx="8" ry="6" fill={bodyColor} />
          <circle cx="16" cy="72" r="5" fill={headColor} />
          <ellipse cx="78" cy="70" rx="8" ry="6" fill={bodyColor} />
          <circle cx="84" cy="72" r="5" fill={headColor} />

          {/* Big squished head */}
          <ellipse cx="50" cy="52" rx="20" ry="14" fill={headColor} stroke="#92400e" strokeWidth="2" />

          {/* Headband - same as standing */}
          <rect x="30" y="48" width="40" height="6" fill={bodyColor} />
          <rect x="70" y="47" width="10" height="4" rx="2" fill={bodyColor} />

          {/* Big worried eyes that follow cursor */}
          <ellipse cx="42" cy="48" rx="6" ry="7" fill="white" />
          <ellipse cx="58" cy="48" rx="6" ry="7" fill="white" />
          {/* Pupils following cursor */}
          <circle cx={42 + eyeOffsetX * 1.5} cy={49 + eyeOffsetY} r="3" fill="black" />
          <circle cx={58 + eyeOffsetX * 1.5} cy={49 + eyeOffsetY} r="3" fill="black" />
          {/* Eye shine */}
          <circle cx={40 + eyeOffsetX} cy={46 + eyeOffsetY * 0.5} r="1.5" fill="white" />
          <circle cx={56 + eyeOffsetX} cy={46 + eyeOffsetY * 0.5} r="1.5" fill="white" />

          {/* Mouth */}
          <path d="M 45 61 Q 50 59 55 61" stroke="black" strokeWidth="2" fill="none" />

          {/* Hat */}
          {selectedHat === 'tophat' && (
            <text
              x="50"
              y="44"
              fontSize="18"
              textAnchor="middle"
              style={{ userSelect: 'none' }}
            >
              🎩
            </text>
          )}
        </svg>
      </div>
    );
  }

  // Wall slide animation
  const isOnWall = onSurface === 'left_wall' || onSurface === 'right_wall';
  const wallSide = onSurface === 'left_wall' ? 1 : -1; // 1 = facing right (on left wall), -1 = facing left

  if (isOnWall) {
    return (
      <div
        className="absolute pointer-events-none"
        style={{
          left: x,
          top: y,
          transform: `translate(-50%, -50%) scaleX(${wallSide})`,
          opacity,
          width: size * 2,
          height: size * 2,
        }}
      >
        <svg viewBox="0 0 100 100" width={size * 2} height={size * 2}>
          {/* Body pressed against wall */}
          <rect x="38" y="35" width="24" height="30" rx="6" fill={bodyColor} />
          <rect x="38" y="50" width="24" height="4" fill="#1f2937" />

          {/* Legs bent - ready to push off */}
          <rect x="40" y="62" width="8" height="18" rx="4" fill={bodyColor} transform="rotate(-20, 44, 62)" />
          <rect x="52" y="62" width="8" height="18" rx="4" fill={bodyColor} transform="rotate(10, 56, 62)" />
          <ellipse cx="38" cy="78" rx="6" ry="4" fill="#1f2937" />
          <ellipse cx="58" cy="80" rx="6" ry="4" fill="#1f2937" />

          {/* Arms grabbing wall */}
          <rect x="28" y="38" width="8" height="14" rx="4" fill={bodyColor} transform="rotate(-30, 32, 38)" />
          <circle cx="26" cy="36" r="5" fill={headColor} />
          <rect x="28" y="52" width="8" height="14" rx="4" fill={bodyColor} transform="rotate(-20, 32, 52)" />
          <circle cx="26" cy="64" r="5" fill={headColor} />

          {/* Head looking outward */}
          <circle cx="50" cy="24" r="14" fill={headColor} stroke="#92400e" strokeWidth="2" />

          {/* Headband */}
          <rect x="36" y="20" width="28" height="6" fill={bodyColor} />
          <rect x="64" y="19" width="12" height="4" rx="2" fill={bodyColor} transform="rotate(15, 64, 21)" />

          {/* Eyes looking out */}
          <circle cx="52" cy="22" r="4" fill="white" />
          <circle cx="62" cy="22" r="4" fill="white" />
          <circle cx="54" cy="23" r="2" fill="black" />
          <circle cx="64" cy="23" r="2" fill="black" />

          {/* Mouth */}
          <path d="M 52 30 Q 57 28 62 30" stroke="black" strokeWidth="2" fill="none" />

          {/* Hat */}
          {selectedHat === 'tophat' && (
            <text
              x="50"
              y="14"
              fontSize="16"
              textAnchor="middle"
              style={{ userSelect: 'none' }}
            >
              🎩
            </text>
          )}
        </svg>
      </div>
    );
  }

  // Leg animation
  const leftLegAngle = isInAir ? -20 : runPhase * 35;
  const rightLegAngle = isInAir ? 20 : -runPhase * 35;

  // Arm animation
  const leftArmAngle = isInAir ? -45 : -runPhase * 25;
  const rightArmAngle = isInAir ? 45 : runPhase * 25;

  // Body bob when running
  const bodyBob = isMoving && !isInAir ? Math.abs(Math.sin(t * 16)) * 2 : 0;

  return (
    <div
      className="absolute pointer-events-none"
      style={{
        left: x,
        top: y,
        transform: `translate(-50%, -50%) scaleX(${facingRight ? 1 : -1})`,
        opacity,
        width: size * 2,
        height: size * 2,
      }}
    >
      <svg viewBox="0 0 100 100" width={size * 2} height={size * 2}>
        {/* Shadow */}
        <ellipse cx="50" cy="92" rx={isInAir ? 8 : 15} ry="4" fill="rgba(0,0,0,0.3)" />

        {/* Left Leg */}
        <g transform={`rotate(${leftLegAngle}, 42, 60)`}>
          <rect x="38" y="60" width="8" height="22" rx="4" fill={bodyColor} />
          <ellipse cx="42" cy="84" rx="6" ry="4" fill="#1f2937" />
        </g>

        {/* Right Leg */}
        <g transform={`rotate(${rightLegAngle}, 58, 60)`}>
          <rect x="54" y="60" width="8" height="22" rx="4" fill={bodyColor} />
          <ellipse cx="58" cy="84" rx="6" ry="4" fill="#1f2937" />
        </g>

        {/* Body */}
        <rect x="35" y={38 - bodyBob} width="30" height="28" rx="6" fill={bodyColor} />
        <rect x="35" y={52 - bodyBob} width="30" height="4" fill="#1f2937" />

        {/* Left Arm */}
        <g transform={`rotate(${leftArmAngle}, 35, 42)`}>
          <rect x="25" y={40 - bodyBob} width="8" height="18" rx="4" fill={bodyColor} />
          <circle cx="29" cy={60 - bodyBob} r="5" fill={headColor} />
        </g>

        {/* Right Arm */}
        <g transform={`rotate(${rightArmAngle}, 65, 42)`}>
          <rect x="67" y={40 - bodyBob} width="8" height="18" rx="4" fill={bodyColor} />
          <circle cx="71" cy={60 - bodyBob} r="5" fill={headColor} />
        </g>

        {/* Head */}
        <circle cx="50" cy={28 - bodyBob} r="16" fill={headColor} stroke="#92400e" strokeWidth="2" />

        {/* Headband */}
        <rect x="34" y={24 - bodyBob} width="32" height="6" fill={bodyColor} />
        <rect x="66" y={23 - bodyBob} width="10" height="4" rx="2" fill={bodyColor}
          transform={`rotate(${isMoving ? Math.sin(t * 6) * 20 : 0}, 66, ${25 - bodyBob})`} />

        {/* Eyes */}
        <circle cx="44" cy={26 - bodyBob} r="4" fill="white" />
        <circle cx="56" cy={26 - bodyBob} r="4" fill="white" />
        <circle cx={45 + (isMoving ? 1 : 0)} cy={27 - bodyBob} r="2" fill="black" />
        <circle cx={57 + (isMoving ? 1 : 0)} cy={27 - bodyBob} r="2" fill="black" />

        {/* Mouth */}
        <path d={`M 45 ${34 - bodyBob} Q 50 ${ability ? 38 : 32 - bodyBob} 55 ${34 - bodyBob}`}
          stroke="black" strokeWidth="2" fill="none" />

        {/* Hat */}
        {selectedHat === 'tophat' && (
          <text
            x="50"
            y={18 - bodyBob}
            fontSize="20"
            textAnchor="middle"
            style={{ userSelect: 'none' }}
          >
            🎩
          </text>
        )}

        {/* Ability glow */}
        {ability && (
          <circle cx="50" cy="50" r="45" fill="none" stroke={bodyColor} strokeWidth="3" opacity="0.5">
            <animate attributeName="r" values="40;50;40" dur="0.5s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.5;0.2;0.5" dur="0.5s" repeatCount="indefinite" />
          </circle>
        )}
      </svg>
    </div>
  );
};

export default AnimatedChaser;
