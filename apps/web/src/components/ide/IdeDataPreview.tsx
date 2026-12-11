import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { joinHostPath } from "~/components/files/filePath";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"]);
const CSV_EXTENSIONS = new Set(["csv", "tsv"]);
const LOG_EXTENSIONS = new Set(["log", "out", "err"]);
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown", "mdx", "mdown", "mkd"]);
const HTML_EXTENSIONS = new Set(["html", "htm"]);

function extOf(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot < 0 ? "" : path.slice(dot + 1).toLowerCase();
}

export function isIdeImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extOf(path));
}

export function isIdeCsvPath(path: string): boolean {
  return CSV_EXTENSIONS.has(extOf(path));
}

export function isIdeLogPath(path: string): boolean {
  return LOG_EXTENSIONS.has(extOf(path));
}

export function isIdeMarkdownPath(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extOf(path));
}

export function isIdeHtmlPath(path: string): boolean {
  return HTML_EXTENSIONS.has(extOf(path));
}

export function IdeHtmlPreview(props: { readonly title: string; readonly contents: string }) {
  return (
    <iframe
      title={props.title}
      srcDoc={props.contents}
      sandbox="allow-scripts"
      className="h-full w-full border-0 bg-background"
    />
  );
}

export function IdeImagePreview(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly workspaceRevision: string | null;
}) {
  const absolutePath = joinHostPath(props.cwd, props.relativePath);
  const resource = {
    _tag: "draft-workspace-file",
    cwd: props.cwd,
    path: absolutePath,
  } as const;
  const assetUrl = useAssetUrlState(props.environmentId, resource, props.workspaceRevision);

  if (assetUrl._tag === "Failure") {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-destructive-foreground">
        <T>Unable to load image preview.</T>
      </div>
    );
  }
  if (assetUrl._tag !== "Success") {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-4" />
      </div>
    );
  }
  const revisionSuffix =
    props.workspaceRevision === null
      ? ""
      : `${assetUrl.url.includes("?") ? "&" : "?"}workspace-revision=${encodeURIComponent(props.workspaceRevision)}`;
  const src = `${assetUrl.url}${revisionSuffix}`;

  return (
    <div className="scrollbar-gutter-both flex h-full flex-col overflow-auto bg-muted/20 p-6">
      <div className="m-auto flex flex-col items-center gap-3">
        <img
          src={src}
          alt={props.relativePath}
          className="max-h-[75vh] max-w-full rounded border border-border/60 bg-background object-contain shadow-sm"
        />
        <span className="font-mono text-3xs text-muted-foreground">{props.relativePath}</span>
      </div>
    </div>
  );
}

interface ParsedCsvColumn {
  readonly key: string;
  readonly index: number;
  readonly label: string;
}

interface ParsedCsvRow {
  readonly rowNum: number;
  readonly cells: readonly string[];
}

function parseDelimited(
  text: string,
  delimiter: "," | "\t",
  maxRows: number,
): {
  readonly headers: readonly ParsedCsvColumn[];
  readonly rows: readonly ParsedCsvRow[];
  readonly totalRows: number;
} {
  const lines = text.split(/\r?\n/u).filter((line) => line.length > 0);
  if (lines.length === 0) return { headers: [], rows: [], totalRows: 0 };

  const parseLine = (line: string): string[] => {
    if (delimiter === "\t") return line.split("\t");
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cells.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells;
  };

  const headers: ParsedCsvColumn[] = parseLine(lines[0]!).map((label, index) => ({
    key: `col-${index}-${label}`,
    index,
    label,
  }));
  const dataLines = lines.slice(1);
  const rows: ParsedCsvRow[] = dataLines.slice(0, maxRows).map((line, idx) => ({
    rowNum: idx + 1,
    cells: parseLine(line),
  }));
  return { headers, rows, totalRows: dataLines.length };
}

export function IdeCsvTableView(props: { readonly path: string; readonly contents: string }) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const delimiter: "," | "\t" = extOf(props.path) === "tsv" ? "\t" : ",";
  const parsed = parseDelimited(props.contents, delimiter, 500);
  const needle = filter.trim().toLowerCase();
  const filteredRows =
    needle.length === 0
      ? parsed.rows
      : parsed.rows.filter((row) => row.cells.some((cell) => cell.toLowerCase().includes(needle)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border/60 bg-muted/20 px-3 py-1.5 text-xs">
        <Input
          size="sm"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={gt`Filter rows…`}
          className="max-w-xs"
        />
        <span className="ml-auto font-mono text-3xs text-muted-foreground">
          <T>
            <Var>{filteredRows.length}</Var> / <Var>{parsed.totalRows}</Var> rows
          </T>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left font-mono text-3xs">
          <thead className="sticky top-0 z-10 bg-muted/90 text-foreground">
            <tr>
              <th className="border-b border-r border-border/60 px-2 py-1 text-muted-foreground">
                #
              </th>
              {parsed.headers.map((col) => (
                <th
                  key={col.key}
                  className="border-b border-r border-border/60 px-2 py-1 font-medium"
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((row) => (
              <tr key={row.rowNum} className="odd:bg-background even:bg-muted/15">
                <td className="border-b border-r border-border/40 px-2 py-1 text-muted-foreground">
                  {row.rowNum}
                </td>
                {parsed.headers.map((col) => (
                  <td
                    key={col.key}
                    className="max-w-xs truncate border-b border-r border-border/40 px-2 py-1 text-foreground"
                  >
                    {row.cells[col.index] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
