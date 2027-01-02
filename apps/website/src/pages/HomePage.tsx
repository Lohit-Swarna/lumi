import { Asks } from "../home/Asks";
import { Closing } from "../home/Closing";
import { Hero } from "../home/Hero";
import { PrivacyLedger } from "../home/Privacy";
import { Story } from "../home/Story";
import { FAQ } from "../sections/FAQ";

export function HomePage() {
  return (
    <>
      <Hero />
      <Story />
      <Asks />
      <PrivacyLedger />
      <FAQ />
      <Closing />
    </>
  );
}
