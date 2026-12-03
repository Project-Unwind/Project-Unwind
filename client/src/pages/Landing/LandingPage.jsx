import Navbar from "../../components/landing/Navbar";
import HeroSection from "../../components/landing/HeroSection";
import StatsSection from "../../components/landing/StatsSection";
import FeaturesSection from "../../components/landing/FeaturesSection";
import ExperienceSection from "../../components/landing/ExperienceSection";
import HowItWorksSection from "../../components/landing/HowItWorksSection";
import TestimonialsSection from "../../components/landing/TestimonialsSection";
import CtaSection from "../../components/landing/CtaSection";
import Footer from "../../components/landing/Footer";
import { useEffect } from "react";
import { useTheme } from "../../context/ThemeContext";
import PullCord from "../../components/landing/PullCord";
import LanternOverlay from "../../components/landing/LanternOverlay";
import HalloweenAnnouncement from "../../components/halloween/HalloweenAnnouncement";

import "./LandingPage.css";
import "./Halloween/HalloweenTheme.css";

function LandingPage() {
 const {
  halloweenMode,
  diwaliMode,
  deactivateLanternMode
} = useTheme();

useEffect(() => {
  return () => {
    deactivateLanternMode();
  };
}, [deactivateLanternMode]);

  return (
   <div
  className={[
    "landing-page",
    halloweenMode ? "landing-halloween" : "",
    diwaliMode ? "landing-diwali" : ""
  ].filter(Boolean).join(" ")}
>
     <Navbar />

<PullCord />
<LanternOverlay />

<HalloweenAnnouncement
  onTryNow={() => {
    window.dispatchEvent(
      new Event("unwind:open-appearance")
    );
  }}
/>

<main>
        <HeroSection />
        <StatsSection />
        <FeaturesSection />
        <ExperienceSection />
        <HowItWorksSection />
        <TestimonialsSection />
        <CtaSection />
      </main>

      <Footer />
    </div>
  );
}

export default LandingPage;