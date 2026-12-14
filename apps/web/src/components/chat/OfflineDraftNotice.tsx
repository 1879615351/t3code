import * as Schema from "effect/Schema";
import { T } from "gt-react";
import { useEffect } from "react";

import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { Button } from "~/components/ui/button";

// The composer already persists the draft and its attachments. Store only a reminder here.
// A reconnect must never dispatch a message or answer a newly arrived approval.
export function OfflineDraftNotice(props: {
  readonly targetKey: string;
  readonly offline: boolean;
  readonly hasContent: boolean;
  readonly blocked: boolean;
  readonly onConfirm: () => void;
}) {
  const key = `t3code:offline-draft:${props.targetKey}`;
  const [saved, setSaved] = useLocalStorage(key, false, Schema.Boolean);
  const { offline, hasContent } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist a per-composer reminder across reloads; synchronize it with the draft's lifecycle
  useEffect(() => {
    if ((offline && hasContent && !saved) || (!hasContent && saved))
      writeLocalStorageValue(key, hasContent, false, Schema.Boolean);
  }, [offline, hasContent, key, saved]);
  if (!hasContent || (!offline && !saved)) return null;
  return (
    <div
      data-offline-draft
      className="flex flex-wrap items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground"
    >
      <span className="min-w-0 flex-1">
        {offline ? (
          <T>Offline. Your draft stays here until you send it.</T>
        ) : (
          <T>Back online. Review your draft before sending.</T>
        )}
      </span>
      {!offline ? (
        <div className="flex gap-1">
          <Button type="button" size="xs" variant="ghost" onClick={() => setSaved(false)}>
            <T>Keep editing</T>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={props.blocked}
            onClick={props.onConfirm}
          >
            <T>Send saved draft</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
