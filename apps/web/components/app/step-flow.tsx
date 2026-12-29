import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

export interface StepProps { label: string; /** One line shown under the section title. */ hint?: string; /** A short note next to the title, such as "2 to fix". */ badge?: string; children: ReactNode }

/** One section of a StepFlow. */
export function Step({ children }: StepProps) { return <>{children}</>; }

/** A page in sections, one under the other. No pills, no Next/Back and no toggle: everything is on the page at once. */
export function StepFlow({ children }: { id: string; children: ReactNode; value?: number; onChange?: (n: number) => void }) {
  const steps = Children.toArray(children).filter((c): c is ReactElement<StepProps> => isValidElement(c) && typeof (c.props as StepProps).label === "string");
  return (
    <div className="az-sections">
      {steps.map((s, i) => {
        // "1 · Their listing" → a numbered badge and the title.
        const m = /^(\d+)\s*·\s*(.+)$/.exec(s.props.label);
        return (
        <section key={i} className="az-section">
          <header className="az-section-head">
            {m && <span className="az-step-num tabnum" aria-hidden="true">{m[1]}</span>}
            <div>
            <h2>{m ? <><span className="sr-only">Step {m[1]}: </span>{m[2]}</> : s.props.label}{s.props.badge ? <span className="az-badge-warn">{s.props.badge}</span> : null}</h2>
            {s.props.hint ? <p>{s.props.hint}</p> : null}
            </div>
          </header>
          <div className="az-section-body">{s.props.children}</div>
        </section>
        );
      })}
    </div>
  );
}
