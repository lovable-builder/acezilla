import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

export interface StepProps { label: string; /** One line shown under the section title. */ hint?: string; /** A short note next to the title, such as "2 to fix". */ badge?: string; children: ReactNode }

/** One section of a StepFlow. */
export function Step({ children }: StepProps) { return <>{children}</>; }

/** A page in sections, one under the other. No pills, no Next/Back and no toggle: everything is on the page at once. */
export function StepFlow({ children }: { id: string; children: ReactNode; value?: number; onChange?: (n: number) => void }) {
  const steps = Children.toArray(children).filter((c): c is ReactElement<StepProps> => isValidElement(c) && typeof (c.props as StepProps).label === "string");
  return (
    <div className="az-sections">
      {steps.map((s, i) => (
        <section key={i} className="az-section">
          <header className="az-section-head">
            <h2>{s.props.label}{s.props.badge ? <span className="az-badge-warn">{s.props.badge}</span> : null}</h2>
            {s.props.hint ? <p>{s.props.hint}</p> : null}
          </header>
          {s.props.children}
        </section>
      ))}
    </div>
  );
}
