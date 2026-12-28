import { domAnimation, LazyMotion } from "motion/react";
import { AccountDialogs } from "./components/AccountUI";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { AccountProvider } from "./lib/account/AccountProvider";
import { Demo } from "./sections/Demo";
import { Downloads } from "./sections/Downloads";
import { FAQ } from "./sections/FAQ";
import { Features } from "./sections/Features";
import { FinalCTA } from "./sections/FinalCTA";
import { Hero } from "./sections/Hero";
import { HowItWorks } from "./sections/HowItWorks";
import { Permissions } from "./sections/Permissions";
import { Privacy } from "./sections/Privacy";

export function App() {
  return (
    <AccountProvider>
      <LazyMotion features={domAnimation} strict>
        <Header />
        <main id="main" tabIndex={-1} className="outline-none">
          <Hero />
          <HowItWorks />
          <Features />
          <Permissions />
          <Demo />
          <Privacy />
          <Downloads />
          <FAQ />
          <FinalCTA />
        </main>
        <Footer />
        <AccountDialogs />
      </LazyMotion>
    </AccountProvider>
  );
}
