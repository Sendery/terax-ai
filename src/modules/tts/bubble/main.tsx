import "@/modules/tts/bubble/speechBubble.css";

import { openSettingsWindow } from "@/modules/settings/openSettingsWindow";
import { loadPreferences } from "@/modules/settings/store";
import {
  BUBBLE_ACTION,
  BUBBLE_PLAYBACK,
  type BubbleAction,
  type BubblePlayback,
} from "@/modules/tts/bubble/protocol";
import { voiceOptions } from "@/modules/tts/lib/catalog";
import { DEFAULT_MAX_TOTAL } from "@/modules/tts/lib/chunk";
import {
  isTtsLanguage,
  LANGUAGE_LABELS,
  TTS_LANGUAGES,
  type TtsLanguage,
} from "@/modules/tts/lib/engines";
import { ttsNative } from "@/modules/tts/lib/native";
import { hydrateVoicesState } from "@/modules/tts/lib/store";
import {
  AudioWave01Icon,
  Cancel01Icon,
  PauseIcon,
  PlayIcon,
  StopIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { emitTo } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LazyStore } from "@tauri-apps/plugin-store";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

const bubble = getCurrentWindow();
const defaults = new LazyStore("terax-speech-bubble.json", { defaults: {}, autoSave: false });
const loadCatalog = async () => {
  const [voices, status] = await Promise.all([
    hydrateVoicesState({ readOnly: true }),
    ttsNative.status(),
  ]);
  return { ...voices, status };
};

type Catalog = Awaited<ReturnType<typeof loadCatalog>>;
const voiceKey = (language: TtsLanguage) => `voice:${language}`;
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function SpeechBubble() {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [language, setLanguage] = useState<TtsLanguage | null>(null);
  const [selected, setSelected] = useState<Record<string, unknown>>({});
  const [playback, setPlayback] = useState<BubblePlayback>({ phase: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let current = true;
    const listen = bubble.listen<BubblePlayback>(BUBBLE_PLAYBACK, ({ payload }) => {
      if (current) setPlayback(payload);
    });
    let refreshId = 0;
    async function refresh() {
      const id = ++refreshId;
      try {
        const next = await loadCatalog();
        if (current && id === refreshId) setCatalog(next);
      } catch (error) {
        if (current && id === refreshId) setError(message(error));
      }
    }

    void listen.then(() => {
      if (current) setConnected(true);
    }).catch((error: unknown) => setError(message(error)));

    void Promise.all([loadPreferences(), defaults.entries()])
      .then(([prefs, entries]) => {
        if (!current) return;
        const saved = Object.fromEntries(entries);
        setLanguage(isTtsLanguage(saved.language) ? saved.language : prefs.ttsDefaultLanguage);
        setSelected(saved);
      })
      .catch((error: unknown) => {
        if (!current) return;
        setLanguage("es-ES");
        setError(message(error));
      });

    void bubble.show()
      .then(() => bubble.setFocus())
      .then(() => editor.current?.focus())
      .catch((error: unknown) => setError(message(error)));
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      current = false;
      window.removeEventListener("focus", refresh);
      void listen.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  const options = useMemo(
    () => catalog && language
      ? voiceOptions(catalog.profiles, catalog.defaults, catalog.status, { language })
      : [],
    [catalog, language],
  );
  const voice =
    (language && options.find((option) => option.id === selected[voiceKey(language)])) ||
    options.find((option) => option.ready && option.isDefault) ||
    options.find((option) => option.ready) ||
    options[0];
  const phase = playback.phase;
  const active = phase !== "idle";
  const canPlay = Boolean(connected && text.trim() && voice?.ready);

  function save(key: string, value: string) {
    setError(null);
    setSelected((previous) => ({ ...previous, [key]: value }));
    void defaults.set(key, value)
      .then(() => defaults.save())
      .catch((error: unknown) => setError(message(error)));
  }

  function send(action: BubbleAction) {
    setError(null);
    void emitTo("main", BUBBLE_ACTION, action).catch((error: unknown) => {
      setPlayback({ phase: "idle" });
      setError(message(error));
    });
  }

  function play() {
    if (active || !canPlay || !language || !voice) return;
    setPlayback({ phase: "loading" });
    send({ type: "play", text, language, voiceId: voice.id });
  }

  function close() {
    void bubble.close().catch((error: unknown) => setError(message(error)));
  }

  const problem = error ?? playback.error;
  const notice = problem ?? (catalog ? voice?.missing : undefined);
  const transportLabel = phase === "playing" ? "Pause" : phase === "paused" ? "Resume" : "Play";

  return (
    <form
      className="bubble"
      onSubmit={(event) => {
        event.preventDefault();
        play();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.target === editor.current && !event.nativeEvent.isComposing) {
          close();
        }
      }}
    >
      <header className="bubble-title" data-tauri-drag-region>
        <HugeiconsIcon icon={AudioWave01Icon} size={17} aria-hidden="true" />
        <h1>Speech Bubble</h1>
        <button className="icon close" type="button" aria-label="Close Speech Bubble" title="Close" onClick={close}>
          <HugeiconsIcon icon={Cancel01Icon} size={16} aria-hidden="true" />
        </button>
      </header>

      <textarea
        ref={editor}
        lang={language ?? undefined}
        value={text}
        aria-label="Text to read aloud"
        placeholder="Write or paste text to read aloud…"
        maxLength={DEFAULT_MAX_TOTAL}
        onChange={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            play();
          }
        }}
      />

      <footer className="bubble-controls">
        <select
          aria-label="Default language"
          value={language ?? ""}
          disabled={!language}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (!isTtsLanguage(value)) return;
            setLanguage(value);
            save("language", value);
          }}
        >
          {!language && <option value="">Language</option>}
          {TTS_LANGUAGES.map((id) => <option key={id} value={id}>{LANGUAGE_LABELS[id]}</option>)}
        </select>
        <select
          aria-label="Default voice"
          value={voice?.id ?? ""}
          disabled={!language || options.length === 0}
          onChange={(event) => {
            if (language) save(voiceKey(language), event.currentTarget.value);
          }}
        >
          {!voice && <option value="">Voice</option>}
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name} · {option.provider}{option.ready ? "" : " (setup required)"}
            </option>
          ))}
        </select>
        {active && (
          <button className="icon" type="button" title="Stop" aria-label="Stop" onClick={() => send({ type: "stop" })}>
            <HugeiconsIcon icon={StopIcon} size={17} aria-hidden="true" />
          </button>
        )}
        <button
          className="icon primary"
          type="submit"
          disabled={phase === "loading" || (!active && !canPlay)}
          aria-label={transportLabel}
          title={transportLabel}
          onClick={(event) => {
            if (!active) return;
            event.preventDefault();
            send({ type: "toggle" });
          }}
        >
          <HugeiconsIcon icon={phase === "playing" ? PauseIcon : PlayIcon} size={17} aria-hidden="true" />
        </button>
      </footer>

      <div className="bubble-status" role="status">
        {notice ?? (phase === "loading" ? "Preparing speech…" : "")}
        {voice?.missing && (
          <button
            className="settings"
            type="button"
            onClick={() => void openSettingsWindow("voice").catch((error: unknown) => setError(message(error)))}
          >
            Voice settings
          </button>
        )}
      </div>
    </form>
  );
}

createRoot(document.getElementById("speech-bubble-root") as HTMLElement).render(<SpeechBubble />);
