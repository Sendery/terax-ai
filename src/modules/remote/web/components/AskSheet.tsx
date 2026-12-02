import { Icon } from "@/modules/remote/web/components/Icon";
import type { AskOption } from "@/modules/remote/web/lib/askOptions";
import { type FormEvent, useState } from "react";

type Props = {
  who: string;
  question: string;
  options: AskOption[];
  disabled: boolean;
  onPick: (option: AskOption) => void;
  onOther: (text: string) => void;
  onHide: () => void;
};

/**
 * An agent waiting on a choice, as one sheet in place of the key bar: who
 * asks, the question, its options as big buttons and a free answer.
 */
export function AskSheet(props: Props) {
  const { who, question, options, disabled } = props;
  const [other, setOther] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = (other ?? "").trim();
    if (!text) return;
    props.onOther(text);
    setOther(null);
  };

  return (
    <section
      className="r-ask"
      role="dialog"
      aria-label={`${who} asks`}
      data-noswipe
    >
      <div className="r-ask-head">
        <span className="r-dot r-warn" aria-hidden="true" />
        <span className="r-ellipsis">{who} asks</span>
        <span className="r-grow" />
        <button type="button" className="r-link" onClick={props.onHide}>
          Show the terminal
        </button>
      </div>
      <div className="r-ask-question">{question}</div>
      {options.map((option) => (
        <button
          key={option.number}
          type="button"
          className="r-ask-option"
          data-selected={option.selected ? "true" : undefined}
          disabled={disabled}
          onClick={() => props.onPick(option)}
        >
          <span className="r-ask-num">{option.number}</span>
          <span>{option.label}</span>
        </button>
      ))}
      {other === null ? (
        <button
          type="button"
          className="r-ask-other"
          disabled={disabled}
          onClick={() => setOther("")}
        >
          <Icon name="pencil" size={15} />
          Another answer…
        </button>
      ) : (
        <form className="r-ask-form" onSubmit={submit}>
          <input
            // biome-ignore lint/a11y/noAutofocus: the user just asked to type.
            autoFocus
            type="text"
            value={other}
            onChange={(event) => setOther(event.target.value)}
            placeholder="Type your answer"
            aria-label="Your answer"
            enterKeyHint="send"
          />
          <button type="submit" className="r-send" aria-label="Send the answer">
            <Icon name="send" size={19} stroke={2.4} />
          </button>
        </form>
      )}
    </section>
  );
}
