import { domAnimation, LazyMotion } from "motion/react";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { Demo } from "./sections/Demo";
import { Downloads } from "./sections/Downloads";
import { FAQ } from "./sections/FAQ";
import { Features } from "./sections/Features";
import { Hero } from "./sections/Hero";
import { HowItWorks } from "./sections/HowItWorks";
import { Permissions } from "./sections/Permissions";
import { Pricing } from "./sections/Pricing";
import { Privacy } from "./sections/Privacy";

export function App() {
  return (
    <LazyMotion features={domAnimation} strict>
      <Header />
      <main id="main" tabIndex={-1} className="outline-none">
        <Hero />
        <HowItWorks />
        <Permissions />
        <Features />
        <Demo />
        <Privacy />
        <Pricing />
        <Downloads />
        <FAQ />
      </main>
      <Footer />
    </LazyMotion>
  );
}
