import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import HalloweenBat from "../halloween/HalloweenBat";
import { ArrowRight, Check, Heart, MessageCircleMore, Play, ShieldCheck, Sparkles } from "lucide-react";
import HeroScene from "./HeroScene";
import MoodSea from "./MoodSea";
import { useTheme } from "../../context/ThemeContext";
import "./HeroSection.css";

const containerVariants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.18, delayChildren: 0.1 } }
};

const itemVariants = {
  hidden: { opacity: 0, filter: "blur(8px)" },
  visible: { opacity: 1, filter: "blur(0px)", transition: { duration: 1.1, ease: "easeOut" } }
};

// A thread that starts knotted and relaxes into a calm line.
// The chosen mood sets how tight the knot is.
const knots = [58, 46, 34, 22, 12];
const threadPath = (size) =>
  Array.from({ length: 241 }, (_, i) => {
    const t = i / 240;
    const r = size * Math.max(0, 1 - t * 1.7) ** 0.7;
    const a = t * Math.PI * 30;
    const x = t * 1200 + r * 1.3 * Math.sin(a);
    const y = 70 + r * Math.cos(a) + 7 * Math.sin(t * Math.PI * 4) * t;
    return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");

function HeroSection() {
  const { isDark: dark } = useTheme();
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const shouldReduceMotion = useReducedMotion();
  const { isAuthenticated, initializing } = useAuth();
  const [activeMood, setActiveMood] = useState(3);

  const [breathing, setBreathing] = useState(false);
  const [cue, setCue] = useState("Breathe in");

  useEffect(() => {
    if (!breathing) return undefined;
    const started = Date.now();
    setCue("Breathe in");
    const timer = setInterval(() => {
      const seconds = (Date.now() - started) / 1000;
      if (seconds >= 120) setBreathing(false);
      else setCue(seconds % 10 < 4 ? "Breathe in" : "Breathe out");
    }, 200);
    return () => clearInterval(timer);
  }, [breathing]);

  const handleJourneyClick = (event) => {
    if (initializing) event.preventDefault();
  };

  return (
    <section data-mode={dark ? "dark" : "light"} id="unwind-hero" className="premium-hero">
      <div className="premium-hero__media" aria-hidden="true">
        <div className="premium-hero__overlay" />
      </div>

      <HeroScene dark={dark} mood={activeMood} breathing={breathing} />

      <div className="landing-container premium-hero__inner">
        <motion.div
          className="premium-hero__content"
          variants={containerVariants}
          initial="hidden"
          animate="visible"
        >
          <motion.div className="landing-eyebrow" variants={itemVariants}>
            <span><Sparkles size={14} /></span>
            A softer place for your mind
          </motion.div>

          <motion.h1 variants={itemVariants}>
            Come as you are.
            <span> Leave a little lighter.</span>
          </motion.h1>

          <motion.p className="premium-hero__description" variants={itemVariants}>
            UNWIND is a private mental-wellness community for the days that
            feel heavy and the ones that don’t. Talk honestly, reflect gently
            and be heard by real people.
          </motion.p>

          <motion.div className="premium-hero__actions" variants={itemVariants}>
            <motion.div whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}>
              <Link
                to={isAuthenticated ? "/dashboard" : "/register"}
                className="landing-button landing-button--light landing-button--large halloween-bat-button"
                aria-disabled={initializing}
                onClick={handleJourneyClick}
              >
                {initializing
                  ? "Settling things in..."
                  : isAuthenticated
                    ? "Return to your space"
                    : "Step inside"}
                <ArrowRight size={18} />
                <HalloweenBat />
              </Link>
            </motion.div>

            <motion.button
              type="button"
              className="landing-button landing-button--glass landing-button--large"
              onClick={() => window.location.assign("https://www.youtube.com/watch?v=vqoi-2FsYSU")}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
            >
              <span className="premium-hero__play">
                <Play size={14} fill="currentColor" />
              </span>
              Watch the story
            </motion.button>
          </motion.div>

          <motion.div className="premium-hero__assurance" variants={itemVariants}>
            <span><Check size={14} />Judgement-free</span>
            <span><Check size={14} />Privacy focused</span>
            <span><Check size={14} />Free to join</span>
          </motion.div>

          <motion.div className="breathe" variants={itemVariants}>
            <button type="button" aria-pressed={breathing} onClick={() => setBreathing((on) => !on)}>
              {breathing ? "Stop" : "Breathe with me"}
            </button>
            <p aria-live="polite">{breathing ? `${cue}…` : ""}</p>
          </motion.div>
        </motion.div>

        <div className="premium-hero__visual">
          <MoodSea dark={dark} mood={activeMood} />
          <div className="wellness-dashboard">
            <div className="wellness-dashboard__header">
              <div className="wellness-dashboard__profile">
                <span className="wellness-dashboard__avatar">P</span>
                <div>
                  <small>{greeting}</small>
                  <strong>Put the day down for a minute</strong>
                </div>
              </div>
              <button type="button" aria-label="Open wellness suggestions">
                <Sparkles size={18} />
              </button>
            </div>

            <div className="wellness-dashboard__check-in">
              <small>Daily check-in</small>
              <h2>How is your heart today?</h2>
              <div className="thread">
                <svg viewBox="0 0 1200 140" preserveAspectRatio="none" aria-hidden="true">
                  <motion.path
                    initial={{ d: threadPath(knots[3]) }}
                    animate={{ d: threadPath(knots[activeMood]) }}
                    transition={{ duration: shouldReduceMotion ? 0 : 2.2, ease: "easeInOut" }}
                  />
                </svg>
                <div className="wellness-dashboard__moods">
                  {["😔", "😐", "🙂", "😊", "✨"].map((mood, index) => (
                    <motion.button
                      type="button"
                      key={mood}
                      className={index === activeMood ? "wellness-dashboard__mood--active" : ""}
                      aria-pressed={index === activeMood}
                      onClick={() => setActiveMood(index)}
                      whileHover={{ y: -5, scale: 1.1 }}
                      whileTap={{ scale: 0.92 }}
                    >
                      {mood}
                    </motion.button>
                  ))}
                </div>
              </div>
            </div>

            <div className="wellness-dashboard__cards">
              <div className="dashboard-card">
                <span className="dashboard-card__icon"><Heart size={18} /></span>
                <small>When it’s all too loud</small>
                <strong>Breathe for 2 minutes</strong>
                <div className="dashboard-card__breathing"><span /></div>
              </div>

              <div className="dashboard-card">
                <span className="dashboard-card__icon"><MessageCircleMore size={18} /></span>
                <small>When you want company</small>
                <strong>18 new conversations</strong>
                <div className="dashboard-card__avatars">
                  <span>A</span><span>M</span><span>S</span><span>+9</span>
                </div>
              </div>

              <div className="wellness-dashboard__privacy">
                <span className="dashboard-card__icon"><ShieldCheck size={20} /></span>
                <strong>Your space stays yours</strong>
                <p>You decide what you share and who can see it.</p>
              </div>
            </div>
          </div>

          <div className="hero-floating-card hero-floating-card--active">
            <span className="hero-floating-card__status" />
            <div>
              <strong>You’re in good company</strong>
              <small>Others are finding their words too</small>
            </div>
          </div>

          <div className="hero-floating-card hero-floating-card--privacy">
            <ShieldCheck size={18} />
            <div>
              <strong>At your own pace</strong>
              <small>Share only when you’re ready</small>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default HeroSection;