/**
 * Responsibility: The building blocks the Settings sections share: the card
 *   a section groups its rows in, a titled row of controls, the full-width
 *   panel a row can hold, the row each outside-service panel opens with, and
 *   the date-and-time format its facts use.
 * Layer: UI. React components and a formatter; no data access.
 * Dependencies: react, src/domain/settingsAnchors.ts (type), ./design.tsx.
 */
import type { ReactNode } from "react";
import type { SettingsAnchor } from "../domain/settingsAnchors";
import { StatusPill, type Tone } from "./design";

/** What an integration's status pill says; the words carry the meaning. */
export type IntegrationStatus = { tone: Tone; label: string };

/**
 * A card of related rows; a Settings section holds one or more. A card whose
 * rows all render nothing (a viewer without the permission) is hidden by
 * settings.css rather than left as an empty frame.
 *
 * @param props.children - The card's {@link Block} and {@link Embed} rows.
 */
export function Group({ children }: { children: ReactNode }) {
  return <div className="set-card">{children}</div>;
}

/**
 * A panel moved in from another screen, as a full-width row of a card. The
 * panel keeps its own markup; settings.css drops its card chrome, and hides
 * the row when the panel renders nothing.
 *
 * @param props.id - The row's anchor, for a link to /settings#<id>.
 * @param props.children - The panel.
 */
export function Embed({
  id,
  children,
}: {
  id?: SettingsAnchor;
  children: ReactNode;
}) {
  return (
    <div id={id} className="set-block set-embed">
      {children}
    </div>
  );
}

/**
 * A titled row of controls inside a {@link Group}.
 *
 * @param props.title - The block's h3; none when absent.
 * @param props.description - Light help text under the title.
 * @param props.side - The block's one control (a switch, chips or a ghost
 *   button), at the right of the title on wide screens and under it on a
 *   phone.
 * @param props.id - The block's anchor, for a link to /settings#<id>.
 */
export function Block({
  id,
  title,
  description,
  side,
  children,
  className,
}: {
  id?: SettingsAnchor;
  title?: string;
  description?: ReactNode;
  side?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div id={id} className={"set-block" + (className ? " " + className : "")}>
      {(title || description) && (
        <div className="set-block-text">
          {title && <h3>{title}</h3>}
          {description && <p className="set-hint">{description}</p>}
        </div>
      )}
      {side && <div className="set-block-side">{side}</div>}
      {children}
    </div>
  );
}

/**
 * The opening row of an outside-service panel (FAA, Geoapify, Aircraft
 * Spruce, flight tracking): its name with a status pill beside it, one short
 * line, and its Update… button, with the panel's notes and dialogs below.
 * The panel is a region named `name`.
 *
 * @param props.heading - h3 by default; h2 where the panel stands alone.
 * @param props.action - Usually an {@link UpdateButton}; none for readers
 *   who cannot change the integration.
 * @returns The panel's section.
 */
export function IntegrationRow({
  name,
  heading: Heading = "h3",
  status,
  summary,
  action,
  children,
}: {
  name: string;
  heading?: "h2" | "h3";
  status: IntegrationStatus;
  summary: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="panel set-integration" aria-label={name}>
      <div className="set-integration-row">
        <div className="set-integration-text">
          <div className="set-integration-title">
            <Heading>{name}</Heading>
            <StatusPill tone={status.tone}>{status.label}</StatusPill>
          </div>
          <p className="set-integration-summary">{summary}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * The Update… button of an {@link IntegrationRow}.
 *
 * @param props.label - The accessible name, starting "Update", such as
 *   "Update Geoapify API key"; the button shows "Update…".
 */
export function UpdateButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="button small"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      Update…
    </button>
  );
}

/**
 * A moment as Settings shows it, in the device's locale and a 24-hour clock.
 *
 * @param at - Epoch milliseconds.
 * @returns For example "4 Nov 2026 · 12:00".
 */
export function settingsDateTime(at: number) {
  const day = new Date(at).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const time = new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${day} · ${time}`;
}
