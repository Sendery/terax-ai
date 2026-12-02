import { useBack } from "@/modules/remote/web/lib/hooks";
import { type ReactNode, useEffect, useRef } from "react";

type Props = {
  label: string;
  onClose: () => void;
  children: ReactNode;
  /** Centred card, or a sheet from the bottom of the screen. */
  placement?: "center" | "bottom";
  className?: string;
};

/**
 * A modal over the current view. Tapping outside or the phone's back button
 * closes it; focus moves into it so a screen reader lands on its content.
 */
export function Overlay({
  label,
  onClose,
  children,
  placement = "center",
  className,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  useBack(() => {
    onClose();
    return true;
  });
  useEffect(() => {
    panel.current?.focus();
  }, []);
  return (
    <div className={`r-overlay r-overlay-${placement}`}>
      <button
        type="button"
        className="r-scrim"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
      />
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`r-modal ${className ?? ""}`}
      >
        {children}
      </section>
    </div>
  );
}
