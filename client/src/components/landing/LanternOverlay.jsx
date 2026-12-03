import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  AnimatePresence,
  motion,
  useReducedMotion
} from "framer-motion";

import { useTheme } from "../../context/ThemeContext";

import "./LanternOverlay.css";

function LanternOverlay() {
  const {
    lanternMode,
    deactivateLanternMode
  } = useTheme();
  const overlayRef = useRef(null);
const animationFrame = useRef(null);
const prefersReducedMotion = useReducedMotion();

const pointerPosition = useRef({
  x: window.innerWidth / 2,
  y: window.innerHeight / 2
});

  useEffect(() => {
    if (!lanternMode) return;

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        deactivateLanternMode();
      }
    };

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener(
        "keydown",
        handleEscape
      );
    };
  }, [lanternMode, deactivateLanternMode]);
useEffect(() => {
  if (!lanternMode) return;

  const updateLantern = () => {
    const overlay = overlayRef.current;

    if (overlay) {
      overlay.style.setProperty(
        "--lantern-x",
        `${pointerPosition.current.x}px`
      );

      overlay.style.setProperty(
        "--lantern-y",
        `${pointerPosition.current.y}px`
      );
    }

    animationFrame.current = null;
  };

  const handlePointerMove = (event) => {
    pointerPosition.current = {
      x: event.clientX,
      y: event.clientY
    };

    if (animationFrame.current === null) {
      animationFrame.current =
        requestAnimationFrame(updateLantern);
    }
  };
const handleFocus = (event) => {
  if (!(event.target instanceof HTMLElement)) {
    return;
  }

  const rect = event.target.getBoundingClientRect();

  pointerPosition.current = {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2
  };

  if (animationFrame.current === null) {
    animationFrame.current =
      requestAnimationFrame(updateLantern);
  }
};
  updateLantern();

  window.addEventListener(
    "pointermove",
    handlePointerMove,
    { passive: true }
  );

  window.addEventListener(
    "pointerdown",
    handlePointerMove,
    { passive: true }
  );

  return () => {
    window.removeEventListener(
      "pointermove",
      handlePointerMove
    );

   window.removeEventListener(
  "pointerdown",
  handlePointerMove
);

window.removeEventListener("focusin", handleFocus);

if (animationFrame.current !== null) {
      cancelAnimationFrame(animationFrame.current);
      animationFrame.current = null;
    }
  };
}, [lanternMode]);
  return createPortal(
    <AnimatePresence>
      {lanternMode && (
        <motion.div
  ref={overlayRef}
  key="lantern-overlay"
  className="lantern-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{
  duration: prefersReducedMotion ? 0 : 0.45,
  ease: "easeInOut"
}}
          aria-hidden="true"
        />
      )}
    </AnimatePresence>,
    document.body
  );
}

export default LanternOverlay;