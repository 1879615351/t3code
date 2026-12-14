import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ProjectContentMatch,
} from "@t3tools/contracts";
import { plural, T, useGT, useMessages } from "gt-react";
import { ReplaceAllIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { HighlightedSearchLine } from "~/components/search/HighlightedSearchLine";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Toggle } from "~/components/ui/toggle";
import { useRenderedAppearance, useTheme } from "~/hooks/useTheme";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { useProjectContentSearch } from "~/state/queries";
import { useEnvironmentScope } from "~/state/session";

import { pathBaseName, pathDirectory } from "./idePaths";

function buildReplaceRegex(
  query: string,
  options: {
    readonly caseSensitive: boolean;
    readonly wholeWord: boolean;
    readonly useRegex: boolean;
  },
): RegExp | null {
  if (!query) return null;
  try {
    const escaped = options.useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const pattern = options.wholeWord ? `\\b(?:${escaped})\\b` : escaped;
    return new RegExp(pattern, options.caseSensitive ? "gu" : "giu");
  } catch {
    return null;
  }
}

/** Highlighting every row at once stalls typing; more rows mount on scroll. */
const VISIBLE_MATCH_WINDOW = 100;

function OptionToggle(props: {
  readonly active: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Toggle
          aria-label={props.label}
          pressed={props.active}
          size="segmented"
          variant="segmented"
          onMouseDown={(event) => event.preventDefault()}
          onClick={props.onClick}
        />
      }
      label={props.label}
    >
      <span className="font-mono">{props.children}</span>
    </SharedTooltipTrigger>
  );
}

export function IdeSearchPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly onOpenMatch: (path: string, line: number, preview: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { resolvedTheme } = useTheme();
  const appearance = useRenderedAppearance();
  const [query, setQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [isReplacing, setIsReplacing] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const canWriteFiles = useEnvironmentScope(props.environmentId, AuthFilesystemWriteScope);
  const [visibleCount, setVisibleCount] = useState(VISIBLE_MATCH_WINDOW);
  const search = useProjectContentSearch(
    {
      environmentId: props.environmentId,
      cwd: props.cwd,
      query,
      caseSensitive,
      wholeWord,
      useRegex,
    },
    messages,
  );
  const matches = search.matches;
  const [resultsFor, setResultsFor] = useState(matches);
  if (resultsFor !== matches) {
    setResultsFor(matches);
    setVisibleCount(VISIBLE_MATCH_WINDOW);
  }
  const groups = new Map<string, ProjectContentMatch[]>();
  for (const match of matches.slice(0, visibleCount)) {
    const group = groups.get(match.path);
    if (group) group.push(match);
    else groups.set(match.path, [match]);
  }
  const uniquePaths = Array.from(new Set(matches.map((match) => match.path)));
  const fileCount = uniquePaths.length;
  const handleReplaceAll = async () => {
    if (!canWriteFiles || isReplacing || uniquePaths.length === 0) return;
    const regex = buildReplaceRegex(query, { caseSensitive, wholeWord, useRegex });
    if (!regex) return;
    setIsReplacing(true);
    let updatedFiles = 0;
    const perform = async () => {
      for (const relativePath of uniquePaths) {
        const readAtom = projectEnvironment.readFile({
          environmentId: props.environmentId,
          input: { cwd: props.cwd, relativePath, allowMissing: true },
        });
        const current = await appAtomRegistry.get(readAtom);
        if (current._tag !== "Success" || !current.value.exists) continue;
        const nextContents = current.value.contents.replace(regex, replaceText);
        if (nextContents === current.value.contents) continue;
        const wrote = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
          environmentId: props.environmentId,
          input: { cwd: props.cwd, relativePath, contents: nextContents },
        });
        if (wrote._tag === "Success") updatedFiles += 1;
      }
      toastManager.add({
        type: "success",
        title: gt`Replaced in ${{ count: updatedFiles }} ${plural({ count: updatedFiles }, { one: "file", other: "files" })}`,
      });
    };
    await perform().finally(() => setIsReplacing(false));
  };
  const observeSentinel = (sentinel: HTMLElement | null) => {
    if (!sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleCount((current) => current + VISIBLE_MATCH_WINDOW);
      }
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-border/60 p-2">
        <Input
          size="sm"
          type="search"
          autoFocus
          value={query}
          disabled={!search.canReadFiles}
          placeholder={gt`Search file contents`}
          aria-label={gt`Search file contents`}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            const first = matches[0];
            if (event.key === "Enter" && first && !event.nativeEvent.isComposing) {
              props.onOpenMatch(first.path, first.lineNumber, true);
            }
          }}
        />
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg border bg-muted/30 p-0.5">
            <OptionToggle
              active={caseSensitive}
              label={gt`Match case`}
              onClick={() => setCaseSensitive((current) => !current)}
            >
              {/* oxlint-disable-next-line t3code/no-untranslated-copy -- match-case glyph; the label carries the meaning */}
              {"Aa"}
            </OptionToggle>
            <OptionToggle
              active={wholeWord}
              label={gt`Match whole word`}
              onClick={() => setWholeWord((current) => !current)}
            >
              <span className="underline decoration-2 underline-offset-2">ab</span>
            </OptionToggle>
            <OptionToggle
              active={useRegex}
              label={gt`Use regular expression`}
              onClick={() => setUseRegex((current) => !current)}
            >
              .*
            </OptionToggle>
          </div>
          {canWriteFiles ? (
            <Button
              size="micro"
              variant={showReplace ? "secondary" : "ghost"}
              onClick={() => setShowReplace((current) => !current)}
            >
              <ReplaceAllIcon className="size-3" />
              <T>Replace</T>
            </Button>
          ) : null}
        </div>
        {showReplace && canWriteFiles ? (
          <div className="flex items-center gap-1.5">
            <Input
              size="sm"
              value={replaceText}
              disabled={isReplacing}
              placeholder={gt`Replace with…`}
              aria-label={gt`Replace with`}
              onChange={(event) => setReplaceText(event.currentTarget.value)}
            />
            <Button
              size="micro"
              variant="outline"
              disabled={isReplacing || uniquePaths.length === 0 || !query}
              onClick={() => void handleReplaceAll()}
            >
              {isReplacing ? <Spinner size="sm" /> : <T>All</T>}
            </Button>
          </div>
        ) : null}
      </div>
      {search.hasQuery ? (
        <div className="flex h-7 shrink-0 items-center px-3 text-3xs text-muted-foreground">
          {search.isPending ? (
            <span className="flex items-center gap-2">
              <Spinner size="sm" /> <T>Searching…</T>
            </span>
          ) : search.error ? (
            <span className="text-destructive-foreground">{search.error}</span>
          ) : search.invalidRegex ? (
            <span className="text-destructive-foreground">
              <T>Invalid regular expression</T>
            </span>
          ) : search.truncated ? (
            gt`${{ results: matches.length.toLocaleString() }}+ results in ${{ files: fileCount.toLocaleString() }} ${plural({ fileCount }, { one: "file", other: "files" })}`
          ) : (
            gt`${{ results: matches.length.toLocaleString() }} ${plural({ resultCount: matches.length }, { one: "result", other: "results" })} in ${{ files: fileCount.toLocaleString() }} ${plural({ fileCount }, { one: "file", other: "files" })}`
          )}
        </div>
      ) : null}
      <ScrollArea className="min-h-0 flex-1" scrollFade>
        <div className="pb-2">
          {[...groups].map(([path, group]) => (
            <section key={path} className="pb-1">
              <SharedTooltipTrigger
                render={<div className="flex h-6 items-center gap-1.5 px-2 text-xs" />}
                label={path}
              >
                <PierreEntryIcon
                  pathValue={path}
                  kind="file"
                  theme={resolvedTheme}
                  className="size-3.5 shrink-0"
                />
                <span className="shrink-0 font-medium">{pathBaseName(path)}</span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {pathDirectory(path)}
                </span>
              </SharedTooltipTrigger>
              {group.map((match) => (
                <button
                  type="button"
                  key={`${match.lineNumber}:${match.matchRanges[0]?.start ?? 0}:${match.matchRanges[0]?.end ?? 0}`}
                  className="flex h-6 w-full min-w-0 cursor-pointer items-center gap-2 ps-6 pe-2 text-left font-mono text-3xs hover:bg-accent/60"
                  onClick={(event) =>
                    props.onOpenMatch(match.path, match.lineNumber, event.detail < 2)
                  }
                >
                  <span className="w-8 shrink-0 text-right tabular-nums text-muted-foreground/70">
                    {match.lineNumber}
                  </span>
                  <span className="min-w-0 flex-1 truncate whitespace-pre">
                    <HighlightedSearchLine match={match} path={path} theme={appearance} />
                  </span>
                </button>
              ))}
            </section>
          ))}
          {matches.length > visibleCount ? (
            <div ref={observeSentinel} className="h-6" aria-hidden="true" />
          ) : null}
          {search.hasQuery && !search.isPending && !search.error && matches.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">
              <T>No results found.</T>
            </p>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
}
