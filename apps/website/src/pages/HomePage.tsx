import { Closing } from "../home/Closing";
import { Commands } from "../home/Commands";
import { Features } from "../home/Features";
import { Hero } from "../home/Hero";
import { Integrations } from "../home/Integrations";
import { PrivacyCompare } from "../home/Privacy";
import { UseCases } from "../home/UseCases";
import { WatchCall } from "../home/WatchCall";
import { FAQ } from "../sections/FAQ";

export function HomePage() {
  return (
    <>
      <Hero />
      <WatchCall />
      <Features />
      <Commands />
      <UseCases />
      <Integrations />
      <PrivacyCompare />
      <FAQ />
      <Closing />
    </>
  );
}
