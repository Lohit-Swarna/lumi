import { Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { Page } from "../components/PageHeader";
import { buttonVariants } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";

export default function NotFoundPage() {
  return (
    <Page>
      <EmptyState icon={<Compass />} title="Nothing here" action={<Link to="/" className={buttonVariants({ variant: "outline" })}>Back to overview</Link>}>
        This page does not exist. Press Ctrl+K to jump somewhere else.
      </EmptyState>
    </Page>
  );
}
