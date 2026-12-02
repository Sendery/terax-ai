import type { RemoteKey } from "@/modules/remote/lib/protocol";
import { MAIN_KEYS, MORE_KEYS } from "@/modules/remote/web/lib/keys";
import { useState } from "react";

type Props = {
  disabled: boolean;
  ctrl: boolean;
  onCtrl: (armed: boolean) => void;
  onKey: (key: RemoteKey) => void;
};

/**
 * The big keys a phone keyboard lacks. Ctrl is sticky: it arms, and the next
 * letter typed in the field goes as Ctrl plus that letter. "⋯" folds out the
 * rest.
 */
export function KeyBar({ disabled, ctrl, onCtrl, onKey }: Props) {
  const [more, setMore] = useState(false);
  const press = (key: RemoteKey) => {
    onKey(key);
    setMore(false);
  };
  return (
    <div className="r-keys-wrap" data-noswipe>
      {more ? (
        <div className="r-keys-more" role="toolbar" aria-label="More keys">
          {MORE_KEYS.map(({ key, label, name }) => (
            <button
              key={key}
              type="button"
              aria-label={name}
              disabled={disabled}
              onClick={() => press(key)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="r-keys" role="toolbar" aria-label="Terminal keys">
        {MAIN_KEYS.slice(0, 2).map(({ key, label, name }) => (
          <button
            key={key}
            type="button"
            aria-label={name}
            disabled={disabled}
            onClick={() => press(key)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          aria-label="Control: the next letter you type is sent with Control"
          aria-pressed={ctrl}
          disabled={disabled}
          onClick={() => onCtrl(!ctrl)}
        >
          ctrl
        </button>
        {MAIN_KEYS.slice(2).map(({ key, label, name }) => (
          <button
            key={key}
            type="button"
            aria-label={name}
            disabled={disabled}
            onClick={() => press(key)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          aria-label="More keys"
          aria-expanded={more}
          onClick={() => setMore((open) => !open)}
        >
          ⋯
        </button>
      </div>
    </div>
  );
}
