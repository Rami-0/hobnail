// A shell command to copy: the text in monospace (selectable, so it can be
// copied by hand when the browser refuses) and a Copy button. Confirmed with
// a toast; no hover motion. Hobnail never runs it.
import { CopyIcon } from "lucide-react";

import { Button } from "./Button.tsx";
import { copyAndTell } from "./clipboard.ts";

export interface CopyCommandProps {
  /** The shell text. */
  command: string;
  /** What the Copy button names for a screen reader ("Copy: Restart"); the command by default. */
  label?: string;
  testId?: string;
}

export function CopyCommand({ command, label, testId }: CopyCommandProps) {
  return (
    <div className="copy-cmd" data-testid={testId}>
      <code className="copy-cmd-text">{command}</code>
      <Button size="sm" variant="ghost" icon={<CopyIcon aria-hidden="true" />} aria-label={`Copy: ${label ?? command}`}
        onClick={() => void copyAndTell(command)}>
        Copy
      </Button>
    </div>
  );
}
