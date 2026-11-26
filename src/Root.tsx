import React from 'react';
import { Composition, registerRoot } from 'remotion';
import { Canvas } from '@react-three/fiber';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

// 2D Component Example
export const Scene2D: React.FC<{ title: string; subtitle: string }> = ({
  title = '2D Motion Graphics',
  subtitle = 'Dibuat dengan Remotion + Claude/DeepSeek',
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const scale = spring({
    frame,
    fps,
    config: { damping: 12, mass: 0.5 },
  });

  const opacity = interpolate(frame, [0, 20], [0, 1], {
    extrapolateRight: 'clamp',
  });

  return (
    <div
      style={{
        flex: 1,
        backgroundColor: '#0a0a0f',
        color: '#ffffff',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      <div
        style={{
          transform: `scale(${scale})`,
          opacity,
          textAlign: 'center',
        }}
      >
        <div
          style={{
            fontSize: 24,
            fontWeight: 700,
            color: '#a855f7',
            letterSpacing: '0.2em',
            textTransform: 'uppercase',
            marginBottom: 16,
          }}
        >
          Motion Studio
        </div>
        <h1
          style={{
            fontSize: 64,
            fontWeight: 900,
            margin: 0,
            background: 'linear-gradient(135deg, #ffffff 0%, #a1a1aa 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
          }}
        >
          {title}
        </h1>
        <p
          style={{
            fontSize: 28,
            color: '#94a3b8',
            marginTop: 20,
          }}
        >
          {subtitle}
        </p>
      </div>
    </div>
  );
};

// 3D Component Example (Three.js / React Three Fiber)
function RotatingCube() {
  const frame = useCurrentFrame();
  const rot = (frame / 30) * Math.PI;

  return (
    <mesh rotation={[rot * 0.5, rot, 0]}>
      <boxGeometry args={[2.5, 2.5, 2.5]} />
      <meshStandardMaterial
        color="#a855f7"
        roughness={0.2}
        metalness={0.8}
        wireframe={false}
      />
    </mesh>
  );
}

export const Scene3D: React.FC = () => {
  const frame = useCurrentFrame();

  return (
    <div style={{ flex: 1, backgroundColor: '#030712' }}>
      <Canvas
        camera={{ position: [0, 0, 6], fov: 50 }}
        style={{ width: '100%', height: '100%' }}
      >
        <ambientLight intensity={0.7} />
        <directionalLight position={[10, 10, 5]} intensity={1.5} />
        <pointLight position={[-10, -10, -5]} color="#38bdf8" intensity={1} />
        <RotatingCube />
      </Canvas>
      <div
        style={{
          position: 'absolute',
          bottom: 60,
          width: '100%',
          textAlign: 'center',
          fontFamily: 'system-ui, sans-serif',
          color: '#e2e8f0',
        }}
      >
        <h2 style={{ fontSize: 36, margin: 0, color: '#38bdf8' }}>
          3D WebGL / Three.js
        </h2>
        <p style={{ fontSize: 20, color: '#94a3b8', margin: '8px 0 0' }}>
          Frame-accurate rendering via Remotion
        </p>
      </div>
    </div>
  );
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="Sample2D"
        component={Scene2D}
        durationInFrames={120}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{
          title: 'High Efficiency Motion',
          subtitle: 'Zero LLM render limits · 100% lokal',
        }}
      />
      <Composition
        id="Sample3D"
        component={Scene3D}
        durationInFrames={150}
        fps={30}
        width={1920}
        height={1080}
      />
    </>
  );
};

registerRoot(RemotionRoot);
