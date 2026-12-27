// A side panel (tablet, laptop, any landscape) or bottom sheet (phone portrait): a labelled,
// non-modal dialog with a close button; Escape closes it; focus moves into it when it opens.
import { useEffect, useId, useRef, type ReactNode } from 'react';

export function Sheet({ testid, title, onClose, children, actions, wide }: {
  testid: string;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, []);
  const w = wide ? 'md:w-[min(560px,48vw)] landscape:w-[min(560px,48vw)]' : 'md:w-[min(440px,46vw)] landscape:w-[min(440px,46vw)]';
  return (
    <section
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-labelledby={id}
      tabIndex={-1}
      data-testid={testid}
      className={`sheet panel fixed z-30 flex flex-col outline-none
        left-2 right-2 bottom-2 max-h-[min(78dvh,calc(100dvh-7.5rem))]
        md:left-auto md:right-3 md:bottom-3 md:top-[6.75rem] md:max-h-none
        landscape:left-auto landscape:right-3 landscape:bottom-2 landscape:top-[6.25rem] landscape:max-h-none ${w}`}
    >
      <header className="flex items-center gap-2 px-4 pt-3 pb-2 border-b border-line/70">
        <h2 id={id} className="font-semibold text-base tracking-tight truncate">{title}</h2>
        <div className="flex-1" />
        {actions}
        <button className="btn btn-icon" aria-label="Close" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 py-3">{children}</div>
    </section>
  );
}
