import { Closing } from "../home/Closing";
import { Hero } from "../home/Hero";
import { Integrations } from "../home/Integrations";
import { PrivacyCompare } from "../home/Privacy";
import { Product } from "../home/Product";
import { Talk } from "../home/Talk";
import { UseCases } from "../home/UseCases";
import { FAQ } from "../sections/FAQ";

export function HomePage() {
  return (
    <>
      <Hero />
      <Product />
      <Talk />
      <UseCases />
      <Integrations />
      <PrivacyCompare />
      <FAQ />
      <Closing />
    </>
  );
}
