import { Download, FileCode2, FileJson, FileText, Subtitles } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "../lib/api";
import type { ExportFormat } from "../lib/types";
import { downloadBlob } from "../lib/utils";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, MenuHint } from "./ui/dropdown-menu";
import { toast } from "./ui/toast";

export const EXPORTS: { format: ExportFormat; label: string; ext: string; icon: ReactNode }[] = [
  { format: "md", label: "Markdown minutes", ext: ".md", icon: <FileText /> },
  { format: "txt", label: "Plain text", ext: ".txt", icon: <FileCode2 /> },
  { format: "srt", label: "Subtitles", ext: ".srt", icon: <Subtitles /> },
  { format: "json", label: "JSON", ext: ".json", icon: <FileJson /> },
];

export async function downloadExport(id: string, format: ExportFormat, name = "meeting") {
  try {
    const blob = await api.exportFile(id, format);
    const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "meeting";
    downloadBlob(blob, `${safe}.${format}`);
  } catch (e) {
    toast.error("Export failed", e);
  }
}

export function ExportMenu({ id, name, trigger }: { id: string; name?: string; trigger?: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger ?? <Button variant="outline" icon={<Download />}>Export</Button>}</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>Download as</DropdownMenuLabel>
        {EXPORTS.map((x) => (
          <DropdownMenuItem key={x.format} onSelect={() => void downloadExport(id, x.format, name)}>
            {x.icon}{x.label}<MenuHint>{x.ext}</MenuHint>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
