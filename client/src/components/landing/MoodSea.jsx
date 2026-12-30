import { useEffect, useRef } from "react";

// Wave height for each mood: rough on heavy days, calm on light ones
const rough = [1, 0.75, 0.55, 0.35, 0.18];

function MoodSea({ mood, dark }) {
  const canvas = useRef(null);
  const target = useRef(rough[mood]);
  const redraw = useRef(null);

  useEffect(() => {
    target.current = rough[mood];
    redraw.current?.();
  }, [mood]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el.getContext("2d");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let height = 0;
    let frame = 0;
    let level = target.current;
    let time = 0;
    let last = 0;

    const draw = (now = 0) => {
      time += Math.min(0.05, (now - last) / 1000) * (0.5 + level);
      last = now;
      level = still ? target.current : level + (target.current - level) * 0.02;
      ctx.clearRect(0, 0, width, height);

      const ROWS = 34;
      const COLS = 120;
      for (let r = 0; r < ROWS; r += 1) {
        const depth = r / (ROWS - 1); // 0 = horizon, 1 = near
        const spread = width * (1 + depth * 0.8);
        const base = height * (0.3 + 0.68 * depth ** 1.6);
        ctx.fillStyle = r % 3 === 0 ? (dark ? "#dfc38f" : "#8a6220") : dark ? "#68b7a4" : "#1f6b5e";
        ctx.globalAlpha = 0.12 + depth * 0.5;
        const size = 1 + depth * 2.2;
        for (let c = 0; c < COLS; c += 1) {
          const u = c / (COLS - 1) - 0.5;
          const wave =
            Math.sin(u * 14 + time * 1.3 + r * 0.25) +
            Math.sin(u * 29 - time * 1.7 + r * 0.6) * 0.5 * level;
          const x = width / 2 + u * spread;
          const y = base + wave * (8 + 46 * level) * (0.25 + depth);
          ctx.fillRect(x, y, size, size);
        }
      }
      if (!still) frame = requestAnimationFrame(draw);
    };

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio, 2);
      width = el.clientWidth;
      height = el.clientHeight;
      el.width = width * ratio;
      el.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (still) draw();
    };

    const sizer = new ResizeObserver(resize);
    sizer.observe(el);
    // only animate while the sea is on screen
    const viewer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting && !still) frame = requestAnimationFrame(draw);
    });
    viewer.observe(el);
    if (still) redraw.current = () => draw();

    return () => {
      redraw.current = null;
      cancelAnimationFrame(frame);
      sizer.disconnect();
      viewer.disconnect();
    };
  }, [dark]);

  return <canvas ref={canvas} className="mood-sea" aria-hidden="true" />;
}

export default MoodSea;