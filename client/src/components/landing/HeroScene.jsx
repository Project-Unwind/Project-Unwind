import { useEffect, useRef } from "react";
import * as THREE from "three";

// How tangled the knot is for each mood (1 = knotted, 0 = calm ring)
const tangle = [0.9, 0.7, 0.45, 0.2, 0];

function HeroScene({ dark, mood, breathing }) {
  const breathStart = useRef(null);
  const mount = useRef(null);
  const target = useRef(tangle[mood]);
  const redraw = useRef(null);

  useEffect(() => {
    target.current = tangle[mood];
    redraw.current?.();
  }, [mood]);

  useEffect(() => {
    breathStart.current = breathing ? performance.now() : null;
  }, [breathing]);

  useEffect(() => {
    const el = mount.current;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      return undefined; // no WebGL: the plain green background remains
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    el.appendChild(renderer.domElement);

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.z = 10;

    // Soft round glow instead of square dots
    const dot = document.createElement("canvas");
    dot.width = dot.height = 64;
    const ctx = dot.getContext("2d");
    const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, "rgba(255,255,255,1)");
    glow.addColorStop(0.3, "rgba(255,255,255,0.7)");
    glow.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 64, 64);
    const sprite = new THREE.CanvasTexture(dot);

    // glowing light on dark, rich ink on light
    const warm = dark ? 0xdfc38f : 0x8a6220;
    const cool = dark ? 0x68b7a4 : 0x1f6b5e;
    const blend = dark ? THREE.AdditiveBlending : THREE.NormalBlending;

    const cloud = (count, color, size, opacity) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      const material = new THREE.PointsMaterial({
        color, size, opacity, map: sprite, transparent: true, depthWrite: false, blending: blend
      });
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      scene.add(points);
      return points;
    };

    const COUNT = 3500;
    const gold = cloud(COUNT, warm, 0.085, 0.85);
    const mint = cloud(COUNT, cool, 0.085, 0.8);
    const COLS = 140;
    const ROWS = 45;
    const sea = cloud(COLS * ROWS, cool, 0.08, 0.5);
    const seeds = Array.from({ length: COUNT }, () => [Math.random() * Math.PI * 2, Math.random(), Math.random()]);

    // Silk ribbons: many fine threads that twist together in 3D
    const THREADS = 36;
    const STEPS = 180;
    const silk = [warm, cool].flatMap((color, ribbon) =>
      Array.from({ length: THREADS }, (_, j) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(STEPS * 3), 3));
        const material = new THREE.LineBasicMaterial({
          color, transparent: true, opacity: 0.24, depthWrite: false, blending: blend
        });
        const line = new THREE.Line(geometry, material);
        line.frustumCulled = false;
        scene.add(line);
        return { line, ribbon, v: j / (THREADS - 1) - 0.5 };
      })
    );

    let knot = target.current;
    let fit = 1;
    const pointer = { x: 0, y: 0 };
    const hand = { x: 99, y: 99 }; // cursor position inside the 3D scene

    const draw = (ms = 0) => {
      const t = ms / 1000;
      knot = still ? target.current : knot + (target.current - knot) * 0.025;
      let breath = 1 + Math.sin((t * Math.PI * 2) / 10) * 0.04;
      if (breathStart.current !== null) {
        // in for 4 seconds, out for 6
        const phase = (Math.max(0, ms - breathStart.current) / 1000) % 10;
        const full = phase < 4 ? phase / 4 : 1 - (phase - 4) / 6;
        breath = 0.72 + 0.4 * (0.5 - Math.cos(full * Math.PI) / 2);
      }
      // on arrival, scattered particles gather into the ring
      const loose = still ? 0 : Math.max(0, 1 - t / 3.5) ** 3;

      [gold, mint].forEach((points, strand) => {
        const p = points.geometry.attributes.position;
        seeds.forEach(([a, b, c], i) => {
          const u = a + t * 0.05 * (strand ? -1 : 1);
          const spread = 0.08 + b * b * 0.35;
          const twist = u * 7 + c * 6.28 + strand * Math.PI;
          const r = 4 + Math.cos(u * 3) * 1.6 * knot + Math.cos(twist) * spread;
          let x = Math.cos(u) * r * 1.65 * breath * fit + Math.cos(a * 9) * c * 9 * loose;
          let y = (Math.sin(u) * r * 0.9 + Math.sin(u * 5) * 1.3 * knot) * breath * fit - 0.35
            + Math.sin(a * 7) * b * 9 * loose;
          // particles part around the cursor like water
          const dx = x - hand.x;
          const dy = y - hand.y;
          const d = Math.hypot(dx, dy);
          if (d < 1.6 && d > 0.001) {
            const push = (1 - d / 1.6) ** 2 * 1.2;
            x += (dx / d) * push;
            y += (dy / d) * push;
          }
          p.setXYZ(i, x, y, Math.sin(u * 4) * 2 * knot + Math.sin(twist) * spread);
        });
        p.needsUpdate = true;
      });

      const s = sea.geometry.attributes.position;
      for (let i = 0; i < COLS * ROWS; i += 1) {
        const x = ((i % COLS) / (COLS - 1) - 0.5) * 30;
        const z = (Math.floor(i / COLS) / (ROWS - 1)) * 12 - 8;
        s.setXYZ(i, x, -4.6 + Math.sin(x * 0.55 + t * 0.7) * 0.35 + Math.cos(z * 0.9 + t * 0.5) * 0.3, z);
      }
      s.needsUpdate = true;

      // the silk swells on the in-breath and settles on the out-breath
      silk.forEach(({ line, ribbon, v }) => {
        const p = line.geometry.attributes.position;
        const way = ribbon ? -1 : 1;
        for (let i = 0; i < STEPS; i += 1) {
          const u = i / (STEPS - 1);
          const twist = u * 8 + t * 0.3 * way + ribbon * 2;
          const wide = (0.5 + Math.sin(Math.PI * u) * 3) * breath;
          p.setXYZ(
            i,
            (u - 0.5) * 36,
            (ribbon ? -2.6 : -1.4) + Math.sin(u * 6 * way + t * 0.35) * 1.3 * breath + Math.cos(twist + v) * v * wide,
            -3 + Math.sin(twist) * v * wide * 1.4
          );
        }
        p.needsUpdate = true;
      });

      camera.position.x += (pointer.x * 0.9 - camera.position.x) * 0.03;
      camera.position.y += (-pointer.y * 0.6 - camera.position.y) * 0.03;
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };

    const resize = () => {
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      fit = Math.min(1, camera.aspect / 1.9);
      if (still) draw();
    };
    const move = (e) => {
      pointer.x = e.clientX / window.innerWidth - 0.5;
      pointer.y = e.clientY / window.innerHeight - 0.5;
      const box = el.getBoundingClientRect();
      const half = camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      hand.x = (((e.clientX - box.left) / box.width) * 2 - 1) * half * camera.aspect;
      hand.y = (1 - ((e.clientY - box.top) / box.height) * 2) * half;
    };

    resize();
    window.addEventListener("resize", resize);
    if (still) redraw.current = () => draw();
    else {
      window.addEventListener("pointermove", move);
      renderer.setAnimationLoop(draw);
    }

    return () => {
      redraw.current = null;
      renderer.setAnimationLoop(null);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", move);
      [gold, mint, sea].forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
      });
      silk.forEach(({ line }) => {
        line.geometry.dispose();
        line.material.dispose();
      });
      sprite.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [dark]);

  return <div ref={mount} className="unwind-scene" aria-hidden="true" />;
}

export default HeroScene;