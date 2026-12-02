import { useCallback, useEffect, useRef, useState } from "react";

export type AudioState = {
  /** What is loaded: a message id, a Reader segment... */
  key: string | null;
  loading: boolean;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  error: string | null;
};

const IDLE: AudioState = {
  key: null,
  loading: false,
  playing: false,
  positionMs: 0,
  durationMs: 0,
  error: null,
};

/**
 * One audio element for the page. The desktop's media routes need the device
 * token, which an `<audio src>` cannot send, so each clip is fetched as a
 * blob first and played from an object URL.
 */
export function useAudio(rate = 1) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);
  const onEnded = useRef<(() => void) | null>(null);
  const [state, setState] = useState<AudioState>(IDLE);
  const rateRef = useRef(rate);

  const element = useCallback(() => {
    if (audio.current) return audio.current;
    const el = new Audio();
    el.preload = "auto";
    const sync = () =>
      setState((s) => ({
        ...s,
        playing: !el.paused && !el.ended,
        positionMs: el.currentTime * 1000,
        durationMs: Number.isFinite(el.duration)
          ? el.duration * 1000
          : s.durationMs,
      }));
    el.addEventListener("timeupdate", sync);
    el.addEventListener("play", sync);
    el.addEventListener("pause", sync);
    el.addEventListener("loadedmetadata", sync);
    el.addEventListener("ended", () => {
      sync();
      onEnded.current?.();
    });
    audio.current = el;
    return el;
  }, []);

  const release = useCallback(() => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  }, []);

  const stop = useCallback(() => {
    const el = audio.current;
    if (el) {
      el.pause();
      el.removeAttribute("src");
      el.load();
    }
    onEnded.current = null;
    release();
    setState(IDLE);
  }, [release]);

  /** Loads a clip and plays it; `ended` runs when it finishes on its own. */
  const play = useCallback(
    async (key: string, load: () => Promise<Blob>, ended?: () => void) => {
      const el = element();
      el.pause();
      onEnded.current = null;
      setState({ ...IDLE, key, loading: true });
      try {
        const blob = await load();
        release();
        url.current = URL.createObjectURL(blob);
        el.src = url.current;
        el.playbackRate = rateRef.current;
        onEnded.current = ended ?? null;
        setState((s) => (s.key === key ? { ...s, loading: false } : s));
        await el.play();
      } catch (error) {
        setState({
          ...IDLE,
          key,
          error:
            error instanceof Error && error.message
              ? error.message
              : "The audio could not be played",
        });
      }
    },
    [element, release],
  );

  const toggle = useCallback(() => {
    const el = audio.current;
    if (!el?.src) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  }, []);

  useEffect(() => {
    rateRef.current = rate;
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate]);

  useEffect(
    () => () => {
      audio.current?.pause();
      release();
    },
    [release],
  );

  return { state, play, stop, toggle };
}

export function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
