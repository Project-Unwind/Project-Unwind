import { useEffect, useRef } from "react";
import { motion, useMotionValue, animate } from "framer-motion";
import { useTheme } from "../../context/ThemeContext";
import { createPortal } from "react-dom";

import "./PullCord.css";

const PULL_THRESHOLD = 45;
const MAX_PULL = 110;
const DOUBLE_PULL_WINDOW = 3000;

function PullCord() {
  const {
  toggleTheme,
  setSeason,
  lanternMode,
  activateLanternMode,
  deactivateLanternMode
} = useTheme();

  const pullDistance = useMotionValue(0);

  const activePointer = useRef(null);
  const startY = useRef(0);
  const recoilAnimation = useRef(null);
  const lastPullTime = useRef(null);

useEffect(() => {
  if (!lanternMode) {
    lastPullTime.current = null;
  }
}, [lanternMode]);
  useEffect(() => {
  return () => {
    recoilAnimation.current?.stop();
  };
}, []);
useEffect(() => {
  const resetPullSequence = () => {
    lastPullTime.current = null;
  };

  window.addEventListener(
    "unwind:reset-pull-sequence",
    resetPullSequence
  );

  return () => {
    window.removeEventListener(
      "unwind:reset-pull-sequence",
      resetPullSequence
    );
  };
}, []);
const handleValidPull = () => {
  const now = performance.now();

  // Exit lantern mode on the next pull.
  if (lanternMode) {
    deactivateLanternMode();
    lastPullTime.current = null;
    return;
  }

  const previousPull = lastPullTime.current;

  const isDoublePull =
    previousPull !== null &&
    now - previousPull <= DOUBLE_PULL_WINDOW;

  // Second pull within three seconds.
  if (isDoublePull) {
    lastPullTime.current = null;
    activateLanternMode();
    return;
  }

  // First pull or expired detection window.
  lastPullTime.current = now;

  setSeason(null);
  toggleTheme();
};
  const handlePointerDown = (event) => {
    if (activePointer.current !== null) return;
    if (event.button !== 0) return;

    recoilAnimation.current?.stop();

    activePointer.current = event.pointerId;
    startY.current = event.clientY;

    pullDistance.set(0);

    event.currentTarget.setPointerCapture(
      event.pointerId
    );
  };

  const handlePointerMove = (event) => {
    if (activePointer.current !== event.pointerId) {
      return;
    }

    const distance = Math.max(
      0,
      Math.min(
        event.clientY - startY.current,
        MAX_PULL
      )
    );

    pullDistance.set(distance);
  };

  const resetCord = () => {
    activePointer.current = null;

    recoilAnimation.current?.stop();

    recoilAnimation.current = animate(
      pullDistance,
      0,
      {
        type: "spring",
        stiffness: 420,
        damping: 18,
        mass: 0.6
      }
    );
  };

  const handlePointerUp = (event) => {
    if (activePointer.current !== event.pointerId) {
      return;
    }

    const validPull =
      pullDistance.get() >= PULL_THRESHOLD;

    resetCord();

 if (validPull) {
  handleValidPull();
}
  };

  const handlePointerCancel = (event) => {
    if (activePointer.current !== event.pointerId) {
      return;
    }

    resetCord();
  };

 const handleAccessibleClick = (event) => {
  if (event.detail !== 0) return;
  if (activePointer.current !== null) return;

  recoilAnimation.current?.stop();

  pullDistance.set(PULL_THRESHOLD);
  resetCord();

  handleValidPull();
};

  return createPortal(
  <div className="pull-cord">
      <div className="pull-cord-mount" />

      <motion.div
        className="pull-cord-assembly"
        style={{ y: pullDistance }}
      >
        <div className="pull-cord-rope" />

        <button
          type="button"
          className="pull-cord-handle"
         aria-label={
  lanternMode
    ? "Pull cord to exit lantern mode"
    : "Pull once to switch theme or twice to activate lantern mode"
}
title={
  lanternMode
    ? "Pull to exit lantern mode"
    : "Pull twice within 3 seconds for lantern mode"
}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          onClick={handleAccessibleClick}
        >
          <span className="pull-cord-handle-cap" />
          <span className="pull-cord-handle-body" />
          <span className="pull-cord-handle-base" />
        </button>
      </motion.div>
       </div>,
    document.body
  );
}

export default PullCord;