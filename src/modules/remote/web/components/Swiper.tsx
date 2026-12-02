import {
  swipeAxis,
  swipeMayStart,
  swipeOffset,
  swipeResult,
} from "@/modules/remote/web/lib/swipe";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

const FADE_MS = 300;

type Props = {
  children: ReactNode;
  /** Position of the active view and how many there are, for the dots. */
  index: number;
  count: number;
  previousColor: string | null;
  nextColor: string | null;
  /** On Flow the canvas pans with one finger: only edge swipes switch. */
  edgesOnly: boolean;
  disabled: boolean;
  onStep: (delta: -1 | 1) => void;
};

type Drag = {
  id: number;
  x: number;
  y: number;
  at: number;
  axis: "pending" | "x" | "y";
};

function blocked(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "input, textarea, select, [contenteditable], [data-noswipe], [role=dialog]",
    ) !== null
  );
}

/**
 * Swiping left or right anywhere on the content moves along the dock. While
 * the finger is down the neighbours peek in at the edges with their colour
 * and the position dots show at the bottom; both fade once it lifts.
 */
export function Swiper(props: Props) {
  const { index, count, previousColor, nextColor, edgesOnly, disabled } = props;
  const drag = useRef<Drag | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [dx, setDx] = useState(0);
  const [visible, setVisible] = useState(false);
  const fade = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (fade.current) clearTimeout(fade.current);
    },
    [],
  );

  const release = () => {
    drag.current = null;
    setDx(0);
    if (fade.current) clearTimeout(fade.current);
    fade.current = setTimeout(() => setVisible(false), FADE_MS);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || !event.isPrimary || event.pointerType === "mouse") return;
    if (blocked(event.target)) return;
    const rect = host.current?.getBoundingClientRect();
    const width = rect?.width ?? window.innerWidth;
    if (!swipeMayStart(event.clientX - (rect?.left ?? 0), width, edgesOnly))
      return;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      at: performance.now(),
      axis: "pending",
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const moveX = event.clientX - d.x;
    const moveY = event.clientY - d.y;
    if (d.axis === "pending") {
      d.axis = swipeAxis(moveX, moveY);
      if (d.axis === "y") {
        drag.current = null;
        return;
      }
      if (d.axis === "x") {
        if (fade.current) clearTimeout(fade.current);
        setVisible(true);
        try {
          host.current?.setPointerCapture(event.pointerId);
        } catch {
          // Capture is a nicety; the gesture works without it.
        }
      }
    }
    if (d.axis === "x") setDx(moveX);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    if (d.axis === "x") {
      const width = host.current?.clientWidth ?? window.innerWidth;
      const step = swipeResult(
        event.clientX - d.x,
        performance.now() - d.at,
        width,
      );
      const target = index + step;
      if (step !== 0 && target >= 0 && target < count) props.onStep(step);
      release();
      return;
    }
    drag.current = null;
  };

  const offset = swipeOffset(dx, previousColor !== null, nextColor !== null);
  const pull = Math.min(1, Math.abs(dx) / 120);
  return (
    <div
      ref={host}
      className="r-swiper"
      data-swiping={visible ? "true" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={release}
      style={{ "--r-swipe-x": `${offset}px` } as CSSProperties}
    >
      <div className="r-swiper-content">{props.children}</div>
      {visible ? (
        <>
          {previousColor ? (
            <span
              className="r-peek r-peek-left"
              aria-hidden="true"
              style={
                {
                  background: previousColor,
                  "--r-peek": `${6 + (dx > 0 ? pull * 18 : 0)}px`,
                } as CSSProperties
              }
            />
          ) : null}
          {nextColor ? (
            <span
              className="r-peek r-peek-right"
              aria-hidden="true"
              style={
                {
                  background: nextColor,
                  "--r-peek": `${6 + (dx < 0 ? pull * 18 : 0)}px`,
                } as CSSProperties
              }
            />
          ) : null}
        </>
      ) : null}
      <div
        className="r-dots"
        data-visible={visible ? "true" : undefined}
        aria-hidden="true"
      >
        {Array.from({ length: count }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positions are the identity here.
          <span key={i} data-current={i === index ? "true" : undefined} />
        ))}
      </div>
    </div>
  );
}
