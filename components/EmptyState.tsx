'use client';

// What a card says while it has nothing in it yet (docs/design/design-system.md
// "Empty state"; the screen review after step 5): the screen's own icon, for
// decoration (#405), a heading, one line of helper text on what to start
// with, and one primary action, the first step, so an empty screen
// leads somewhere. What must still be said there (an error, a note on the
// figures) goes between the line and the action, in its own words. The
// caller supplies the card around it, so it can stand alone (Budgets' empty
// month) or sit in a card that holds more (Goals, Shared expenses).

import type { ReactNode, Ref } from 'react';
import { Icon, type Shape } from './Icon';

export type EmptyAction = {
  label: string;
  onSelect: () => void;
  /** It opens a sheet (aria-haspopup). */
  opens?: boolean;
  /** Where a closing sheet can give focus back. */
  ref?: Ref<HTMLButtonElement>;
  /** Held while what it acts on reloads: it keeps focus, and does nothing. */
  held?: boolean;
};

export default function EmptyState({
  icon,
  title,
  line,
  action,
  heading = 'h3',
  id,
  children,
}: {
  /** The screen's own icon, over the heading. Hidden from a screen reader. */
  icon: Shape;
  title: string;
  /** One line of helper text: a first step, or what the screen shows. */
  line: string;
  action: EmptyAction;
  /** h3 under a bar's heading (Budgets), h2 where the card's is the panel's
   *  first (Activity's Shared), h4 inside a card with its own h3 (the Plan's
   *  Timeline). */
  heading?: 'h2' | 'h3' | 'h4';
  /** The heading's id, for the card's aria-labelledby. */
  id?: string;
  /** What must still be said, between the line and the action. */
  children?: ReactNode;
}) {
  const Heading = heading;
  return (
    <div className="empty-state">
      <span className="empty-state-icon">
        <Icon shape={icon} />
      </span>
      <Heading id={id}>{title}</Heading>
      <p className="helper">{line}</p>
      {children}
      <button type="button" className="btn" ref={action.ref} aria-haspopup={action.opens ? 'dialog' : undefined} aria-disabled={action.held || undefined} onClick={action.held ? undefined : action.onSelect}>
        {action.label}
      </button>
    </div>
  );
}
