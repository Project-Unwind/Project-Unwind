import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { useTheme } from "../../context/ThemeContext";
import HalloweenCrawlingSpider from "../halloween/HalloweenCrawlingSpider";
import { useInView } from "react-intersection-observer";
import "./StatsSection.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

function AnimatedNumber({ value, suffix = "", active, decimal = false }) {
  const [displayValue, setDisplayValue] = useState(0);

  useEffect(() => {
    if (!active) return undefined;
    const duration = 1300;
    const startTime = performance.now();
    let animationFrame;

    const animate = currentTime => {
      const progress = Math.min((currentTime - startTime) / duration, 1);
      const currentValue = value * (1 - Math.pow(1 - progress, 3));
      setDisplayValue(
        decimal ? currentValue.toFixed(1) : Math.floor(currentValue).toLocaleString()
      );
      if (progress < 1) animationFrame = requestAnimationFrame(animate);
    };

    animationFrame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationFrame);
  }, [active, decimal, value]);

  return (
    <strong>
      {displayValue}
      {suffix && <em>{suffix}</em>}
    </strong>
  );
}

function StatsSection() {
  const { halloweenMode, isDark: dark } = useTheme();
  const [stats, setStats] = useState({
    totalMembers: 0,
    communityConversations: 0,
    sharedExperiences: 0,
    communityRating: 0
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const { ref, inView } = useInView({ triggerOnce: true, threshold: 0.3 });

  useEffect(() => {
    let active = true;

    const loadStats = async () => {
      try {
        setLoading(true);
        setError(false);
        const response = await fetch(`${API_URL}/public/stats`);
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.message || "Failed to load statistics");
        }
        if (!active) return;
        setStats({
          totalMembers: Number(result.data?.totalMembers) || 0,
          communityConversations: Number(result.data?.communityConversations) || 0,
          sharedExperiences: Number(result.data?.sharedExperiences) || 0,
          communityRating: Number(result.data?.communityRating) || 0
        });
      } catch (err) {
        console.error("Landing statistics error:", err);
        if (active) setError(true);
      } finally {
        if (active) setLoading(false);
      }
    };

    loadStats();
    return () => {
      active = false;
    };
  }, []);

  const statistics = useMemo(
    () => [
      { value: stats.totalMembers, suffix: "", label: "Supportive members" },
      { value: stats.communityConversations, suffix: "", label: "Community conversations" },
      { value: stats.sharedExperiences, suffix: "", label: "Shared experiences" },
      { value: stats.communityRating, suffix: "/5", label: "Community rating", decimal: true }
    ],
    [stats]
  );

  return (
    <section data-mode={dark ? "dark" : "light"} id="unwind-stats" className="stats-section" ref={ref}>
      {halloweenMode && (
        <HalloweenCrawlingSpider
          className="stats-halloween-spider"
          size={55}
          direction="left"
        />
      )}

      <h2 className="stats-section__title">You’re not the only one.</h2>

      <div className="stats-section__stage">
        <svg className="stats-section__thread" viewBox="0 0 1200 200" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 100 C75 20 225 20 300 100 S525 180 600 100 S825 20 900 100 S1125 180 1200 100" />
        </svg>

        <div className="landing-container stats-section__grid">
          {statistics.map((statistic, index) => (
            <motion.article
              className="stat-card"
              key={statistic.label}
              initial={{ opacity: 0, scale: 0.85 }}
              animate={inView ? { opacity: 1, scale: 1 } : {}}
              transition={{ duration: 0.9, delay: index * 0.15, ease: "easeOut" }}
            >
              <div className="stat-card__orb">
                <svg viewBox="0 0 200 200" aria-hidden="true">
                  <circle cx="100" cy="100" r="96" />
                  <circle cx="100" cy="100" r="86" />
                </svg>
                {loading || error ? (
                  <strong>—</strong>
                ) : statistic.decimal && !statistic.value ? (
                  <strong>New</strong>
                ) : (
                  <AnimatedNumber
                    value={statistic.value}
                    suffix={statistic.suffix}
                    active={inView}
                    decimal={statistic.decimal}
                  />
                )}
              </div>
              <span>{statistic.label}</span>
            </motion.article>
          ))}
        </div>
      </div>

      {error && (
        <p role="status">We couldn’t load our community numbers just now.</p>
      )}
    </section>
  );
}

export default StatsSection;