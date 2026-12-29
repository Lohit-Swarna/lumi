import { Bento } from "../home/Bento";
import { Commands } from "../home/Commands";
import { HomeHero } from "../home/HomeHero";
import { Closing, GetTeaser, PrivacyTeaser } from "../home/Rest";
import { FAQ } from "../sections/FAQ";

export function HomePage() {
  return (
    <>
      <HomeHero />
      <Commands />
      <Bento />
      <PrivacyTeaser />
      <GetTeaser />
      <FAQ />
      <Closing />
    </>
  );
}
