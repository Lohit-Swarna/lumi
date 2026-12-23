import { AlertTriangle, RotateCw } from "lucide-react";
import { errorMessage } from "../lib/api";
import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";

export function ErrorState({ error, onRetry, title = "Couldn't load this" }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <EmptyState icon={<AlertTriangle />} title={title} action={onRetry && <Button size="sm" variant="outline" icon={<RotateCw />} onClick={onRetry}>Try again</Button>}>
      {errorMessage(error)}
    </EmptyState>
  );
}
