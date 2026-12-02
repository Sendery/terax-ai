/**
 * Reads the numbered picker an agent CLI draws when it asks something
 * (Claude Code's permission and AskUserQuestion prompts, Codex approvals):
 *
 *   ╭──────────────────────────────╮
 *   │ Do you want to make this edit? │
 *   │ ❯ 1. Yes                       │
 *   │   2. Yes, and don't ask again  │
 *   │   3. No, and tell Claude what… │
 *   ╰──────────────────────────────╯
 *
 * Both CLIs take the option's digit as a single key, so the phone answers by
 * typing it.
 */

export type AskOption = { number: number; label: string; selected: boolean };
export type AskPicker = { question: string | null; options: AskOption[] };

/** Box-drawing borders and the ASCII stand-ins some terminals draw. */
const BORDER = /^[\s│┃|║╭╮╰╯┌┐└┘╔╗╚╝─━═+\-~]*$/;
const SIDE = /^[│┃|║]\s?|\s?[│┃|║]$/g;
const OPTION = /^([❯›>▶→➜*●]\s*)?(\d{1,2})[.)]\s+(.+?)$/;
/** How far up from the bottom the picker may end, in non-empty lines. */
const NEAR_BOTTOM = 14;
/** Description lines a CLI may draw under an option. */
const MAX_GAP = 3;

function clean(line: string): string {
  let text = line.replace(/\s+$/, "");
  // Strip one box side on each end, repeatedly for nested boxes.
  for (let i = 0; i < 3; i++) {
    const next = text.trim().replace(SIDE, "").trim();
    if (next === text) break;
    text = next;
  }
  return text.trim();
}

type Line = { text: string; option: AskOption | null };

function parseLine(raw: string): Line {
  const text = clean(raw);
  const match = OPTION.exec(text);
  if (!match) return { text, option: null };
  const label = match[3].replace(/\s{2,}.*$/, "").trim();
  return {
    text,
    option: { number: Number(match[2]), label, selected: Boolean(match[1]) },
  };
}

/**
 * The picker at the bottom of a screen, or null when the screen does not end
 * in one. Options must count 1, 2, 3… without holes; at least two are needed.
 */
export function parsePicker(screen: string): AskPicker | null {
  const lines = screen
    .split("\n")
    .map(parseLine)
    .filter((line) => line.text !== "");
  let last = -1;
  for (
    let i = lines.length - 1;
    i >= Math.max(0, lines.length - NEAR_BOTTOM);
    i--
  )
    if (lines[i].option) {
      last = i;
      break;
    }
  if (last < 0) return null;

  const found: AskOption[] = [];
  let expected = lines[last].option?.number ?? 0;
  let gap = 0;
  let first = last;
  for (let i = last; i >= 0 && expected >= 1; i--) {
    const option = lines[i].option;
    if (option && option.number === expected) {
      found.unshift(option);
      expected -= 1;
      gap = 0;
      first = i;
      continue;
    }
    if (option || ++gap > MAX_GAP) break;
  }
  if (expected !== 0 || found.length < 2) return null;

  let question: string | null = null;
  for (let i = first - 1; i >= 0 && i >= first - 4; i--) {
    const text = lines[i].text;
    if (BORDER.test(text)) continue;
    question = text;
    break;
  }
  return { question, options: found };
}
