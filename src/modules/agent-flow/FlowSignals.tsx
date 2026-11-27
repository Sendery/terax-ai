import type { TraceEvent } from "@/modules/agent-flow/model";
import { eventLabel, signalTone } from "@/modules/agent-flow/scene";

export function SignalStrip({ events, onSelect }: { events: readonly TraceEvent[]; onSelect?: (event: TraceEvent) => void }) {
  return (
    <span className="flow-signal-strip">
      {events.map((event) => onSelect
        ? <button type="button" key={event.id} data-signal={signalTone(event.kind)}
          title={eventLabel(event)} aria-label={eventLabel(event)} onClick={() => onSelect(event)} />
        : <span key={event.id} data-signal={signalTone(event.kind)} aria-hidden="true" />)}
    </span>
  );
}
