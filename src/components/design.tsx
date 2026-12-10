/**
 * Responsibility: The design system's shared building blocks: layout, status
 *   and data display, loading placeholders, controls, dialogs, the wordmark,
 *   breakpoint and theme.
 * Layer: UI. Presentational React components and hooks; no workspace data
 *   beyond the install's aircraft photo address.
 * Dependencies: react, @phosphor-icons/react, src/domain/aircraftArt.ts,
 *   src/styles/design.css, ./brandingImages, ./browserBar, ./presence.
 *
 * Screens build from these and from the global primitives in src/styles.css
 * (.button, .panel, .field, tables), styled by the tokens in
 * src/styles/tokens.css; restyling either per screen breaks the shared look.
 * Charts live in ./charts.tsx.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
  type UIEvent,
} from "react";
import {
  CheckCircle,
  Circle,
  Info,
  MagnifyingGlass,
  WarningCircle,
  WarningOctagon,
  X,
  type IconWeight,
} from "@phosphor-icons/react";
import {
  AIRCRAFT_PICTURE_BOX,
  builtInArtFor,
  type AircraftArtType,
} from "../domain/aircraftArt";
import { useBrandingImageSrc } from "./brandingImages";
import { paintBrowserBar } from "./browserBar";
import { usePresence, type Presence } from "./presence";
import "../styles/design.css";

const DESKTOP_QUERY = "(min-width: 1100px)";
const PHONE_QUERY = "(max-width: 759px)";
const THEME_KEY = "mr-theme";
const SYSTEM_DARK_QUERY = "(prefers-color-scheme: dark)";
// The second press of a double-click or double-tap that closed a dialog.
const REPEAT_PRESS_EVENTS = [
  "pointerdown",
  "mousedown",
  "pointerup",
  "mouseup",
  "click",
  "dblclick",
] as const;
// About a fingertip: how far a repeat press lands from a press on no control.
const REPEAT_PRESS_SLOP_PX = 24;
// tokens.css turns every transition off under this class on <html>.
const THEME_SWITCHING_CLASS = "theme-switching";
const INLINE_ICON_SIZE = 18;
const TILE_ICON_SIZES = { lg: 22, md: 20, sm: 18 } as const;
const AIRCRAFT_WIDTH = 128;
const PILL_ICON_SIZE = 14;
// A status needs a word and an icon, never colour alone; each tone has one.
const TONE_ICON: Record<Tone, IconType> = {
  good: CheckCircle,
  warn: WarningCircle,
  danger: WarningOctagon,
  blue: Info,
  neutral: Circle,
};
// Enough cards to fill a desktop row and hint at more below.
const SKELETON_PAGE_CARDS = 4;

/**
 * A Phosphor icon component, passed as `Airplane`, not `<Airplane />`.
 * Weight: regular everywhere, buttons included, as in the menu bar.
 */
export type IconType = ComponentType<{
  size?: number | string;
  weight?: IconWeight;
  "aria-hidden"?: boolean | "true" | "false";
}>;
/**
 * A colour role. Aircraft status maps airworthy to good, due soon to warn,
 * grounded to danger and scheduled to neutral.
 */
export type Tone = "good" | "warn" | "danger" | "neutral" | "blue";
// Older screens name the warn tone "warning"; both are accepted.
type ToneInput = Tone | "warning";
/**
 * A status pill's tone: a {@link Tone}, or "review" for a record that waits
 * for a sign-off or an approval.
 */
export type PillTone = Tone | "review";
type PageHeadingProps = {
  eyebrow?: string;
  title: string;
  accent?: string;
  description?: ReactNode;
};
type DialogProps = {
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  size?: "default" | "narrow" | "wide" | "full";
  dismissOnScrim?: boolean;
  /** False when the dialog asks before discarding by itself. */
  confirmDiscard?: boolean;
  closeLabel?: string;
  className?: string;
  children?: ReactNode;
};
const tone = (t: ToneInput | undefined, fallback: Tone = "neutral"): Tone =>
  t === "warning" ? "warn" : (t ?? fallback);
const cx = (...c: (string | false | null | undefined)[]) =>
  c.filter(Boolean).join(" ");

/* ───────────────────────────── Hooks ───────────────────────────── */

/** A layout size: desktop from 1100px wide, phone below 760px. */
export type Breakpoint = "desktop" | "tablet" | "phone";

/**
 * The current layout size, updated as the window crosses a breakpoint.
 *
 * @returns "desktop" without a window or matchMedia (server rendering).
 */
export function useBreakpoint(): Breakpoint {
  return useSyncExternalStore(
    subscribeBreakpoint,
    readBreakpoint,
    () => "desktop",
  );
}

// Overlays keep one import for their hooks; the timing lives in ./presence.
export { usePresence, type Presence } from "./presence";

/** The colour theme; dark puts `.dark` on <html>. */
export type Theme = "light" | "dark";
/**
 * The theme a person chose on this device: light, dark, or "system", which
 * follows the device's light or dark setting as it changes.
 */
export type ThemeChoice = Theme | "system";
const themeListeners = new Set<() => void>();
let currentChoice: ThemeChoice =
  typeof window === "undefined" ? "system" : storedChoice();
let currentTheme: Theme =
  typeof window === "undefined" ? "light" : resolveTheme(currentChoice);
let systemQuery: MediaQueryList | undefined;

/**
 * Applies the saved theme choice to <html> (nothing saved follows the
 * device) and keeps following the device's setting while the choice is
 * "system". Call it before the first render so the page does not flash the
 * wrong theme.
 */
export function initTheme() {
  currentChoice = storedChoice();
  showTheme();
  followSystemTheme();
}

/**
 * Switches the theme for every useTheme caller and saves the choice on the
 * device (localStorage "mr-theme": "light", "dark" or "system").
 *
 * @param choice - Applied at once, every colour in the same frame; when
 *   storage is blocked it lasts this visit.
 */
export function setTheme(choice: ThemeChoice) {
  currentChoice = choice;
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Not persisted when storage is unavailable; the choice lasts this visit.
  }
  showTheme();
}

/**
 * The current theme and ways to change it.
 *
 * @returns `theme`, the one shown ("light" when server rendered); `choice`,
 *   the one chosen ("system" when server rendered); `toggle` between light
 *   and dark, which chooses the opposite of the theme shown; and `setTheme`.
 */
export function useTheme() {
  const subscribe = useCallback((l: () => void) => {
    themeListeners.add(l);
    return () => themeListeners.delete(l);
  }, []);
  const theme = useSyncExternalStore(
    subscribe,
    () => currentTheme,
    () => "light" as Theme,
  );
  const choice = useSyncExternalStore(
    subscribe,
    () => currentChoice,
    () => "system" as ThemeChoice,
  );
  const toggle = useCallback(
    () => setTheme(currentTheme === "dark" ? "light" : "dark"),
    [],
  );
  return { theme, choice, toggle, setTheme };
}

/* ───────────────────────────── Layout ──────────────────────────── */

/**
 * A page's heading block, drawn on the sky band the content sheet overlaps:
 * small uppercase eyebrow (the screen's group), large light h1, a one-line
 * description, and actions on the right that wrap under the text on phones.
 * Inside a dialog it is a plain heading with no band.
 *
 * @param props.accent - A second clause in blue inside the same h1: "Fleet"
 *   and "overview" read "Fleet overview".
 * @param props.hero - Kept for older callers; every page heading is now the
 *   same size.
 * @param props.art - A picture for the band's right, such as
 *   `<AircraftPicture>`, drawn in a fixed 64:25 box beside the text from
 *   760 px and smaller under it below. Hidden from assistive technology, so
 *   pass art only where the page already says what it shows.
 */
export function PageHeader({
  actions,
  art,
  hero = false,
  className,
  ...heading
}: PageHeadingProps & {
  actions?: ReactNode;
  art?: ReactNode;
  hero?: boolean;
  className?: string;
}) {
  const hasArt = Boolean(art);
  return (
    <header
      className={cx(
        "ds-page-header",
        hero && "hero",
        hasArt && "has-art",
        className,
      )}
    >
      <PageHeading {...heading} />
      {actions && <div className="ds-page-actions">{actions}</div>}
      {hasArt && (
        <div className="ds-page-art" aria-hidden="true">
          {art}
        </div>
      )}
    </header>
  );
}

/**
 * A section's heading row: an h2, a muted note beside it, and links or
 * buttons at the right.
 *
 * @param props.note - Such as "3 of 4 OK to fly".
 */
export function SectionHeading({
  title,
  note,
  end,
  className,
}: {
  title: ReactNode;
  note?: ReactNode;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("ds-section-head", className)}>
      <h2>{title}</h2>
      {note && <span className="ds-section-note">{note}</span>}
      {end && <div className="ds-section-end">{end}</div>}
    </div>
  );
}

/** A filter row: children on the left, `end` on the right; both wrap. */
export function Toolbar({
  children,
  end,
  className,
}: {
  children?: ReactNode;
  end?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("ds-toolbar", className)}>
      {children}
      {end && <div className="ds-toolbar-end">{end}</div>}
    </div>
  );
}

/**
 * A search input with a magnifier icon.
 *
 * @param props.label - Its accessible name, and the placeholder unless one is
 *   given.
 * @param props.onChange - Receives the typed text.
 */
export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <label className={cx("ds-search", className)}>
      <MagnifyingGlass size={INLINE_ICON_SIZE} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/* ───────────────────────── Status / data ───────────────────────── */

/**
 * A status pill: a word in ink on a tinted chip, with an icon or a coloured
 * dot, so status never rests on colour alone.
 *
 * @param props.tone - Defaults to neutral; "blue" is work under way.
 * @param props.icon - Shown in place of the dot.
 * @param props.toneIcon - Without `icon`, shows the tone's own icon (check,
 *   caution, stop, info or ring); a "review" pill keeps its dot.
 * @param props.dot - False leaves the dot out.
 */
export function StatusPill({
  tone: t,
  icon,
  toneIcon = false,
  dot = true,
  children,
  className,
}: {
  tone?: ToneInput | "review";
  icon?: IconType;
  toneIcon?: boolean;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const resolved = t === "review" ? t : tone(t);
  const Icon =
    icon ?? (toneIcon && resolved !== "review" ? TONE_ICON[resolved] : null);
  const toneClass = "ds-tone-" + resolved;
  return (
    <span className={cx("ds-pill", toneClass, className)}>
      {Icon && <Icon size={PILL_ICON_SIZE} aria-hidden="true" />}
      {!Icon && dot && <span className="ds-pill-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

/** One label and value in a {@link Facts} list. */
export type Fact = { label: string; value: ReactNode };

/**
 * Label-over-value figures in equal columns, such as Hobbs, Landings and
 * This week on an aircraft card.
 *
 * @param props.columns - Defaults to one column per fact.
 * @param props.bare - Leaves out the rules above and below.
 * @returns A description list, in the order given.
 */
export function Facts({
  facts,
  columns = facts.length,
  bare = false,
  className,
}: {
  facts: Fact[];
  columns?: number;
  bare?: boolean;
  className?: string;
}) {
  return (
    <dl
      className={cx("ds-facts", bare && "bare", className)}
      style={{ "--facts": columns } as CSSProperties}
    >
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A Phosphor icon, in the regular weight, in a tone's colour; decorative, so
 * hidden from screen readers.
 *
 * @param props.tone - Defaults to blue; "review" for a record that waits for
 *   a sign-off.
 * @param props.size - lg (the default), md or sm.
 */
export function IconTile({
  icon: Icon,
  tone: t,
  size = "lg",
  className,
}: {
  icon: IconType;
  tone?: ToneInput | "review";
  size?: "lg" | "md" | "sm";
  className?: string;
}) {
  const resolved = t === "review" ? t : tone(t, "blue");
  return (
    <span
      className={cx(
        "ds-icon-tile",
        size !== "lg" && size,
        "ds-tone-" + resolved,
        className,
      )}
      aria-hidden="true"
    >
      <Icon size={TILE_ICON_SIZES[size]} weight="regular" aria-hidden="true" />
    </span>
  );
}

/**
 * A row of KpiTile cards: two by two, or `columns` across (default 4) from
 * 1100px wide, fewer where a tile would be narrower than 128px.
 */
export function KpiStrip({
  columns = 4,
  children,
  className,
}: {
  columns?: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx("ds-kpi-strip", className)}
      style={{ "--kpi-cols": columns } as CSSProperties}
    >
      {children}
    </div>
  );
}

/**
 * A key figure on its own card: label, large tabular value, and an optional
 * icon and footnote.
 *
 * @param props.tone - The icon's tone; defaults to blue.
 * @param props.valueTone - Colours the value, such as warn for inspections
 *   coming due or danger for overdue ones.
 */
export function KpiTile({
  label,
  value,
  icon,
  tone: t,
  valueTone,
  footnote,
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: IconType;
  tone?: ToneInput | "review";
  valueTone?: ToneInput;
  footnote?: ReactNode;
}) {
  return (
    <div className="ds-kpi-tile">
      <div className="ds-kpi-label">
        <span>{label}</span>
        {icon && <IconTile icon={icon} tone={t ?? "blue"} size="sm" />}
      </div>
      <strong
        className={cx(
          "ds-kpi-value",
          valueTone && "ds-tone-" + tone(valueTone),
        )}
      >
        {value}
      </strong>
      {footnote && <span className="ds-kpi-foot">{footnote}</span>}
    </div>
  );
}

/** A row of StatTile cards that fits as many across as there is room for. */
export function StatsStrip({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cx("ds-stats-strip", className)}>{children}</div>;
}

/** A label over a value, inside a StatsStrip. */
export function StatTile({
  label,
  value,
}: {
  label: ReactNode;
  value: ReactNode;
}) {
  return (
    <div className="ds-stat-tile">
      <span className="ds-stat-label">{label}</span>
      <strong className="ds-stat-value">{value}</strong>
    </div>
  );
}

/**
 * A progress bar: a rounded fill on a rounded track.
 *
 * @param props.value - From 0 to 1; clamped, and shown to a tenth of a
 *   percent.
 * @param props.marker - Draws a ring at the progress point.
 * @param props.label - Makes it a named progressbar from 0 to 100; without
 *   one it is decorative and hidden from screen readers.
 */
export function ProgressTrack({
  value,
  tone: t,
  marker = false,
  thin = false,
  label,
  className,
}: {
  value: number;
  tone?: ToneInput;
  marker?: boolean;
  thin?: boolean;
  label?: string;
  className?: string;
}) {
  const pct = progressPercent(value);
  return (
    <div
      className={cx(
        "ds-progress",
        thin && "thin",
        "ds-tone-" + tone(t, "blue"),
        className,
      )}
      {...progressRole(label, pct)}
    >
      <div className="ds-progress-fill" style={{ width: pct + "%" }} />
      {marker && (
        <span className="ds-progress-marker" style={{ left: pct + "%" }} />
      )}
    </div>
  );
}

/**
 * A loading placeholder shaped like what is coming, so content does not pop
 * in: a page heading on the sky band over a grid of cards, or one section
 * card. The shapes pulse unless the user prefers reduced motion, and screen
 * readers hear one polite "Loading" instead of them.
 *
 * @param props.shape - "page" (the default) or "section".
 */
export function Skeleton({ shape = "page" }: { shape?: "page" | "section" }) {
  const cards = shape === "page" ? SKELETON_PAGE_CARDS : 1;
  return (
    <div className={cx("ds-skeleton", shape)} role="status">
      <span className="sr-only">Loading</span>
      <div
        className={cx("ds-skeleton-head", shape === "page" && "ds-page-header")}
        aria-hidden="true"
      >
        <span className="ds-skeleton-line title" />
        <span className="ds-skeleton-line" />
      </div>
      <div className="ds-skeleton-cards" aria-hidden="true">
        {Array.from({ length: cards }, (_, i) => (
          <span key={i} className="ds-skeleton-card" />
        ))}
      </div>
    </div>
  );
}

/** A card of ListRows, with an optional h2 title. */
export function ListCard({
  title,
  children,
  className,
}: {
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("ds-list-card", className)}>
      {title && <h2>{title}</h2>}
      {children}
    </section>
  );
}

/**
 * A list row: icon, title over a muted sub-line, then meta, badge and
 * action columns that stack on narrower screens.
 *
 * @param props.meta - Left out when undefined, null or "" (0 still shows).
 * @param props.onClick - Makes the whole row one button; pass no interactive
 *   `action` with it, since controls cannot nest.
 */
export function ListRow({
  onClick,
  className,
  ...content
}: RowContent & {
  onClick?: () => void;
  className?: string;
}) {
  return onClick ? (
    <button
      type="button"
      className={cx("ds-list-row", className)}
      onClick={onClick}
    >
      <ListRowContent {...content} />
    </button>
  ) : (
    <div className={cx("ds-list-row", className)}>
      <ListRowContent {...content} />
    </div>
  );
}

/**
 * A dashed empty-state box: title, explanation and an optional action.
 *
 * @param props.heading - The title's heading element; "h3" by default, "h1"
 *   when the box is a whole page (the not-found screen).
 */
export function EmptyState({
  title,
  children,
  action,
  className,
  heading: Heading = "h3",
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  heading?: "h1" | "h3";
}) {
  return (
    <div className={cx("ds-empty", className)}>
      <Heading>{title}</Heading>
      {children && <p>{children}</p>}
      {action && <div className="ds-empty-action">{action}</div>}
    </div>
  );
}

/**
 * An inline notice, such as the "Local demo." caution bar: grey with a gold
 * edge.
 *
 * @param props.tone - Defaults to blue.
 * @param props.role - "status" or "alert" when it should be announced.
 */
export function NoticeBar({
  tone: t,
  icon: Icon,
  role,
  children,
  className,
}: {
  tone?: ToneInput;
  icon?: IconType;
  role?: "status" | "alert";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx("ds-notice", "ds-tone-" + tone(t, "blue"), className)}
      role={role}
    >
      {Icon && (
        <span className="ds-notice-icon">
          <Icon size={INLINE_ICON_SIZE} weight="regular" aria-hidden="true" />
        </span>
      )}
      <div className="ds-notice-body">{children}</div>
    </div>
  );
}

/* ─────────────────────────── Controls ──────────────────────────── */

/**
 * An on/off switch: a native checkbox with role="switch", found by its label
 * or as a switch.
 *
 * @param props.onChange - Receives the new checked state.
 */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  name,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  name?: string;
  className?: string;
}) {
  return (
    <label className={cx("ds-switch", className)}>
      <input
        type="checkbox"
        role="switch"
        name={name}
        checked={checked}
        aria-checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="ds-switch-track" aria-hidden="true" />
      <span>{label}</span>
    </label>
  );
}

/** One choice in a Segmented control; a count shows after its label. */
export type SegmentedOption = {
  value: string;
  label: string;
  count?: number | string;
  icon?: IconType;
  disabled?: boolean;
};

/**
 * A row of chip buttons that picks one value; the chosen chip is filled.
 *
 * @param props.label - The group's accessible name.
 * @param props.mode - Marks the chosen button aria-pressed ("pressed", the
 *   default) or aria-current="page" ("current").
 * @returns The group. Each button is named by its label alone: counts are
 *   hidden from screen readers, and an empty count is left out.
 */
export function Segmented({
  label,
  options,
  value,
  onChange,
  mode = "pressed",
  className,
}: {
  label: string;
  options: SegmentedOption[];
  value: string;
  onChange: (value: string) => void;
  mode?: "pressed" | "current";
  className?: string;
}) {
  return (
    <div
      className={cx("ds-segmented", className)}
      role="group"
      aria-label={label}
    >
      {options.map((o) => (
        <SegmentButton
          key={o.value}
          option={o}
          selected={o.value === value}
          mode={mode}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

/**
 * A round icon button, such as a dialog's close button.
 *
 * @param props.label - Its accessible name.
 * @param props.icon - Defaults to X.
 * @param props.onNavy - Legacy: colours it for a dark panel.
 */
export function RoundButton({
  label,
  onClick,
  icon: Icon = X,
  onNavy = false,
  className,
}: {
  label: string;
  onClick: () => void;
  icon?: IconType;
  onNavy?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cx("ds-round-button", onNavy && "on-navy", className)}
      aria-label={label}
      onClick={onClick}
    >
      <Icon size={INLINE_ICON_SIZE} aria-hidden="true" />
    </button>
  );
}

/* ─────────────────────────── Overlays ──────────────────────────── */

/**
 * A modal dialog on the native <dialog>, named by its title: focus stays
 * inside while it is open and returns to the opener when it closes. It is a
 * centred panel from 760px wide and a bottom sheet below.
 *
 * @param props.open - False renders nothing once the closing animation has
 *   played; defaults to true. A dialog unmounted by its caller instead
 *   closes without one. While it closes the dialog is inert, hidden from
 *   assistive technology and no longer modal, and Escape, Back and the
 *   scrim do nothing.
 * @param props.onClose - Called by Escape (the top-most dialog only), the
 *   close button and, unless `dismissOnScrim` is false, a click on the scrim.
 *   Once the user has typed or chosen anything in a form inside the dialog,
 *   Escape, the scrim and the browser's Back or Forward first ask
 *   "Discard what you have entered in this form?", and do nothing if the
 *   answer is no.
 * @param props.confirmDiscard - False for a dialog that asks by itself.
 * @param props.size - default (720px), narrow (560), wide (1100) or full
 *   (1480).
 * @param props.header - Replaces the title and close button; the title then
 *   names the dialog through aria-label.
 * @param props.footer - A sticky action row, such as Cancel and Save.
 */
export function Dialog({
  open = true,
  ...props
}: DialogProps & { open?: boolean }) {
  const presence = usePresence(open);
  if (!presence.mounted) return null;
  return (
    <DialogInner key={presence.generation} {...props} presence={presence} />
  );
}

/** The Dialog frame without `open`: mount it only while it is shown. */
export const DialogFrame = DialogInner;
function DialogInner({
  size = "default",
  dismissOnScrim = true,
  confirmDiscard = true,
  closeLabel = "Close dialog",
  presence,
  ...props
}: DialogProps & { presence?: Presence }) {
  const { ref, dismiss } = useDialogBehaviour(
    props.onClose,
    { dismissOnScrim, confirmDiscard },
    presence?.closing ?? false,
  );
  const titleId = useId();
  const subtitleId = useId();
  // The scrim click is a pointer convenience; Escape (onCancel) and the
  // close button are the keyboard paths.
  return (
    <dialog
      ref={ref}
      className={dialogClass(size, presence?.closing, props.className)}
      aria-modal="true"
      {...dialogNames(props, titleId, subtitleId)}
      onCancel={dismiss.onCancel}
      onPointerDown={dismiss.onPointerDown}
      onClick={dismiss.onClick}
      onScroll={keepUnscrolled}
      {...presence?.exitProps}
    >
      <DialogPanel
        {...props}
        ids={[titleId, subtitleId]}
        closeLabel={closeLabel}
        onClose={dismiss.close}
      />
    </dialog>
  );
}

function dialogClass(
  size: NonNullable<DialogProps["size"]>,
  closing: boolean | undefined,
  className: string | undefined,
) {
  return cx(
    "ds-dialog",
    size !== "default" && size,
    closing && "closing",
    className,
  );
}

function DialogPanel({
  ids,
  closeLabel,
  onClose,
  ...props
}: DialogProps & { ids: [string, string]; closeLabel: string }) {
  return (
    <div className="ds-dialog-panel">
      {props.header ?? (
        <DialogHeader
          title={props.title}
          subtitle={props.subtitle}
          ids={ids}
          closeLabel={closeLabel}
          onClose={onClose}
        />
      )}
      <div className="ds-dialog-body">{props.children}</div>
      {props.footer && <div className="ds-dialog-footer">{props.footer}</div>}
    </div>
  );
}

/* ───────────────────────────── Brand ───────────────────────────── */

/**
 * The brand mark: the install's logo when one is set, otherwise its name
 * set in the app font. A logo that fails to load (offline at a version the
 * device lacks, or removed) shows the name instead, never a broken image.
 *
 * @param props.size - Phone top bar (sm), tablet and desktop top bar (md,
 *   the default) or the signed-out card (lg).
 * @param props.name - The install's name, as shown; the logo's accessible
 *   name too.
 * @param props.logo - The logo's address, if the install has one.
 */
export function Wordmark({
  size = "md",
  className,
  name,
  logo,
}: WordmarkProps) {
  // Keyed by address, so a new version is tried again after a failure.
  const [failed, setFailed] = useState<string>();
  const shown = logo !== undefined && logo !== failed;
  return (
    <span
      className={cx(
        "ds-wordmark",
        "ds-wordmark-" + size,
        shown && "ds-wordmark-logo",
        className,
      )}
    >
      {shown ? (
        <img src={logo} alt={name} onError={() => setFailed(logo)} />
      ) : (
        name
      )}
    </span>
  );
}

/**
 * The aircraft picture for an aircraft without its own photo, shown small on
 * a white card with a fine drop shadow. It is the install's default aircraft
 * photo when one is set, else the built-in picture of the aircraft's type,
 * which also shows when the install's fails to load (offline at a version
 * the device lacks, or removed). Loaded only when it nears the screen.
 *
 * @param props.aircraft - The aircraft whose type picks the built-in
 *   picture; without one, the stock picture.
 * @param props.width - In CSS pixels; defaults to 128. The height follows
 *   the picture's proportions, and the picture never outgrows its container.
 * @param props.alt - Its name, where the picture is the content (a preview
 *   of the setting); without one it is decorative and hidden from screen
 *   readers.
 */
export function AircraftArt({
  aircraft,
  width = AIRCRAFT_WIDTH,
  className,
  alt,
}: {
  aircraft?: AircraftArtType;
  width?: number;
  className?: string;
  alt?: string;
}) {
  const photo = useBrandingImageSrc("aircraftPhoto");
  // Keyed by address, so a new version is tried again after a failure.
  const [failed, setFailed] = useState<string>();
  const src =
    photo !== undefined && photo !== failed
      ? photo
      : builtInArtFor(aircraft).src;
  // The img reserves the picture's box before it loads.
  const height = Math.round(
    (width * AIRCRAFT_PICTURE_BOX.height) / AIRCRAFT_PICTURE_BOX.width,
  );
  return (
    <img
      src={src}
      onError={() => setFailed(photo)}
      alt={alt ?? ""}
      aria-hidden={alt === undefined ? "true" : undefined}
      loading="lazy"
      decoding="async"
      width={width}
      height={height}
      className={cx("ds-aircraft-art", className)}
    />
  );
}

type WordmarkProps = {
  size?: "sm" | "md" | "lg";
  className?: string;
  name: string;
  logo?: string;
};
type RowContent = {
  icon?: IconType;
  tone?: ToneInput;
  title: ReactNode;
  sub?: ReactNode;
  meta?: ReactNode;
  badge?: ReactNode;
  action?: ReactNode;
};

function readBreakpoint(): Breakpoint {
  if (typeof window === "undefined" || !window.matchMedia) return "desktop";
  if (window.matchMedia(DESKTOP_QUERY).matches) return "desktop";
  return window.matchMedia(PHONE_QUERY).matches ? "phone" : "tablet";
}

function subscribeBreakpoint(notify: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const queries = [DESKTOP_QUERY, PHONE_QUERY].map((q) => window.matchMedia(q));
  queries.forEach((q) => q.addEventListener("change", notify));
  return () => queries.forEach((q) => q.removeEventListener("change", notify));
}

// "system", nothing saved and blocked storage all follow the device, as in
// public/theme-init.js, which applies the choice before the app loads.
function storedChoice(): ThemeChoice {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Storage blocked: follow the device.
  }
  return "system";
}

function resolveTheme(choice: ThemeChoice): Theme {
  if (choice !== "system") return choice;
  return matchSystemDark()?.matches ? "dark" : "light";
}

function matchSystemDark(): MediaQueryList | undefined {
  try {
    return window.matchMedia(SYSTEM_DARK_QUERY);
  } catch {
    // No matchMedia to ask: the light theme.
    return undefined;
  }
}

function showTheme() {
  currentTheme = resolveTheme(currentChoice);
  applyThemeAtOnce(currentTheme);
  themeListeners.forEach((l) => l());
}

// A light or dark choice resolves to itself, so only "system" changes on
// the event. One listener at a time: a second initTheme moves it.
function followSystemTheme() {
  systemQuery?.removeEventListener("change", showTheme);
  systemQuery = matchSystemDark();
  systemQuery?.addEventListener("change", showTheme);
}

function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
  paintBrowserBar(document);
}

// Surfaces with a colour transition (cards, the page, controls) would fade
// while the shell switches at once, mixing light and dark for a moment.
// Reading a computed style makes the browser apply the new colours while
// transitions are off, so removing the class afterwards starts none.
function applyThemeAtOnce(theme: Theme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.add(THEME_SWITCHING_CLASS);
  applyTheme(theme);
  getComputedStyle(root).getPropertyValue("color");
  root.classList.remove(THEME_SWITCHING_CLASS);
}

// The fill's width in percent: clamped to 0–100 (NaN reads as 0) and rounded
// to one decimal place.
function progressPercent(value: number) {
  return Math.round(Math.min(1, Math.max(0, value || 0)) * 1000) / 10;
}

function progressRole(label: string | undefined, pct: number) {
  if (!label) return { "aria-hidden": true } as const;
  return {
    role: "progressbar",
    "aria-label": label,
    "aria-valuemin": 0,
    "aria-valuemax": 100,
    "aria-valuenow": pct,
  } as const;
}

function PageHeading({
  eyebrow,
  title,
  accent,
  description,
}: PageHeadingProps) {
  return (
    <div className="ds-page-heading">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1>
        {title}
        {accent && (
          <>
            {" "}
            <span className="ds-accent">{accent}</span>
          </>
        )}
      </h1>
      {description && <p className="ds-page-description">{description}</p>}
    </div>
  );
}

function ListRowContent({
  icon,
  tone: t,
  title,
  sub,
  meta,
  badge,
  action,
}: RowContent) {
  return (
    <>
      <span className="ds-list-lead">
        {icon && <IconTile icon={icon} tone={t ?? "blue"} />}
        <span className="ds-list-text">
          <strong className="ds-list-title">{title}</strong>
          {sub && <span className="ds-list-sub">{sub}</span>}
        </span>
      </span>
      {meta !== undefined && meta !== null && meta !== "" && (
        <span className="ds-list-meta">{meta}</span>
      )}
      {badge && <span className="ds-list-badge">{badge}</span>}
      {action && <span className="ds-list-action">{action}</span>}
    </>
  );
}

function SegmentButton({
  option: o,
  selected,
  mode,
  onChange,
}: {
  option: SegmentedOption;
  selected: boolean;
  mode: "pressed" | "current";
  onChange: (value: string) => void;
}) {
  const Icon = o.icon;
  return (
    <button
      type="button"
      disabled={o.disabled}
      aria-pressed={mode === "pressed" ? selected : undefined}
      aria-current={mode === "current" && selected ? "page" : undefined}
      onClick={() => onChange(o.value)}
    >
      {Icon && <Icon size={17} weight="regular" aria-hidden="true" />}
      {o.label}
      {o.count !== undefined && o.count !== "" && (
        <span className="ds-seg-count" aria-hidden="true">
          {o.count}
        </span>
      )}
    </button>
  );
}

// The dialog fills the window and only its panel scrolls, but focusing the
// first field on open scrolled the dialog to the panel while the panel was
// still sliding in from off-screen: the sheet leapt up, then snapped back.
// Scroll events fire before the frame paints, so the jump is never drawn.
function keepUnscrolled(e: UIEvent<HTMLDialogElement>) {
  if (e.target === e.currentTarget) e.currentTarget.scrollTop = 0;
}

// Everything a dialog does besides drawing itself. Once its exit has begun
// (`closing`) it has been closed: nothing may ask "Discard?" again, and
// Escape, Back and the scrim do nothing.
function useDialogBehaviour(
  onClose: () => void,
  options: { dismissOnScrim: boolean; confirmDiscard: boolean },
  closing: boolean,
) {
  const ref = useRef<HTMLDialogElement>(null);
  const mayDiscard = useDiscardGuard(ref, options.confirmDiscard && !closing);
  const dismiss = useDismiss(
    onClose,
    options.dismissOnScrim,
    mayDiscard,
    closing,
  );
  useModal(ref, closing);
  useSwallowRepeatPress(ref, closing);
  return { ref, dismiss };
}

// Opens the dialog modally on mount. When its exit starts (or on unmount, if
// it had none) closes it and returns focus to the element that opened it,
// once: a closed dialog leaves the top layer, so the page takes input at
// once while the exit still paints (`.closing` in design.css).
function useModal(ref: RefObject<HTMLDialogElement | null>, closing: boolean) {
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement ? active : null;
    if (!dialog.open) dialog.showModal();
    return () => releaseModal(dialog, opener);
  }, [ref]);
  useEffect(() => {
    if (closing && ref.current) releaseModal(ref.current, opener);
  }, [ref, closing]);
}

function releaseModal(
  dialog: HTMLDialogElement,
  opener: RefObject<HTMLElement | null>,
) {
  if (dialog.open) dialog.close();
  if (opener.current?.isConnected)
    opener.current.focus({ preventScroll: true });
  opener.current = null;
}

// close() takes the exiting dialog out of the top layer, so the second press
// of a double-click on its close button (or any control that closed it)
// would land on the page beneath. Until the exit ends, presses over the box
// of the last control pressed do nothing; the rest of the page takes input.
function useSwallowRepeatPress(
  ref: RefObject<HTMLDialogElement | null>,
  closing: boolean,
) {
  const lastPress = useRef<DOMRect | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const note = (e: globalThis.PointerEvent) => {
      lastPress.current = pressedBox(e);
    };
    dialog.addEventListener("pointerdown", note, true);
    return () => dialog.removeEventListener("pointerdown", note, true);
  }, [ref]);
  useEffect(() => {
    const box = lastPress.current;
    if (!closing || !box) return;
    return swallowPressesOver(box);
  }, [closing]);
}

function swallowPressesOver(box: DOMRect): () => void {
  const swallow = (e: globalThis.MouseEvent) => {
    if (!isInside(box, e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const type of REPEAT_PRESS_EVENTS)
    window.addEventListener(type, swallow, true);
  return () => {
    for (const type of REPEAT_PRESS_EVENTS)
      window.removeEventListener(type, swallow, true);
  };
}

// The control under a press, or a fingertip around it on the scrim or text.
function pressedBox(e: globalThis.PointerEvent) {
  const target = e.target instanceof Element ? e.target : null;
  const control = target?.closest("button, a, label, input, select, summary");
  if (control) return control.getBoundingClientRect();
  const r = REPEAT_PRESS_SLOP_PX;
  return new DOMRect(e.clientX - r, e.clientY - r, 2 * r, 2 * r);
}

function isInside(box: DOMRect, e: globalThis.MouseEvent) {
  return (
    e.clientX >= box.left &&
    e.clientX <= box.right &&
    e.clientY >= box.top &&
    e.clientY <= box.bottom
  );
}

// The handlers read the latest onClose through a ref, so a new onClose never
// re-runs the effect that opened the dialog. A closing dialog ignores them.
function useDismiss(
  onClose: () => void,
  dismissOnScrim: boolean,
  mayDiscard: () => boolean,
  closing: boolean,
) {
  const onCloseRef = useRef(onClose);
  const pressStartedOnScrim = useRef(false);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  return {
    close: () => onCloseRef.current(),
    onCancel: (e: SyntheticEvent<HTMLDialogElement>) => {
      // React passes a nested dialog's cancel (Escape) up the component
      // tree, through portals, to every dialog that renders it. Only the
      // dialog the browser cancelled closes; its parents keep their forms.
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      if (!closing && mayDiscard()) onCloseRef.current();
    },
    onPointerDown: (e: PointerEvent<HTMLDialogElement>) => {
      pressStartedOnScrim.current = e.target === e.currentTarget;
    },
    // Only a press that began on the scrim closes, so a drag that starts in
    // the panel and ends outside it leaves the dialog open.
    onClick: (e: MouseEvent<HTMLDialogElement>) => {
      const own = pressStartedOnScrim.current && e.target === e.currentTarget;
      if (dismissOnScrim && own && !closing && mayDiscard())
        onCloseRef.current();
      pressStartedOnScrim.current = false;
    },
  };
}

const DISCARD_QUESTION = "Discard what you have entered in this form?";
const FORM_FILLED_EVENT = "mr:form-filled";

/**
 * Tells the enclosing dialog that the user filled its form in one action
 * (such as "Same as last flight"), so closing it asks first, as typing does.
 *
 * @param field - Any element inside the dialog's form.
 */
export function markFormFilled(field: Element) {
  field.dispatchEvent(new Event(FORM_FILLED_EVENT, { bubbles: true }));
}
const HISTORY_MOVES: readonly string[] = ["BACK", "FORWARD", "GO"];

/** The part of the router's history a dialog uses to hold up Back. */
export interface DialogHistory {
  block(blocker: {
    blockerFn: (move: { action: string }) => boolean;
    enableBeforeUnload: boolean;
  }): () => void;
}

let dialogHistory: DialogHistory | undefined;

/**
 * Gives dialogs the app's browser history, so a dialog holding unsaved input
 * can ask before Back or Forward discards it. The app calls it once, when it
 * creates its router; without it, dialogs guard Escape and the scrim only.
 *
 * @param history - The router's history.
 */
export function setDialogHistory(history: DialogHistory) {
  dialogHistory = history;
}

// Whether the dialog may close without losing the user's input: true until
// they type or choose something in one of its forms, then only once they
// confirm. A real input event is the test, because forms also set values
// themselves after opening; a fill the user asked for counts through
// markFormFilled. The history asks it before Back or Forward, the
// phone's usual way to close a sheet; the app's own navigation after a save
// is never held up.
function useDiscardGuard(
  ref: RefObject<HTMLDialogElement | null>,
  enabled: boolean,
) {
  const touched = useRef(false);
  const mayDiscard = useCallback(
    () => !enabled || !touched.current || window.confirm(DISCARD_QUESTION),
    [enabled],
  );
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !enabled) return;
    const mark = (e: Event) => {
      if (e.isTrusted && isEntryField(e.target)) touched.current = true;
    };
    const markFilled = () => (touched.current = true);
    dialog.addEventListener("input", mark);
    dialog.addEventListener(FORM_FILLED_EVENT, markFilled);
    return () => {
      dialog.removeEventListener("input", mark);
      dialog.removeEventListener(FORM_FILLED_EVENT, markFilled);
    };
  }, [ref, enabled]);
  useEffect(() => {
    if (!dialogHistory || !enabled) return;
    return dialogHistory.block({
      enableBeforeUnload: false,
      blockerFn: ({ action }) =>
        HISTORY_MOVES.includes(action) && !mayDiscard(),
    });
  }, [enabled, mayDiscard]);
  return mayDiscard;
}

// A field of a form, where entries live; a search box only filters.
function isEntryField(target: EventTarget | null) {
  if (target instanceof HTMLInputElement)
    return !!target.form && target.type !== "search";
  return (
    (target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement) &&
    !!target.form
  );
}

// A custom header has no h2 to point at, so the title names the dialog.
function dialogNames(
  { header, title, subtitle }: DialogProps,
  titleId: string,
  subtitleId: string,
) {
  return {
    "aria-labelledby": header ? undefined : titleId,
    "aria-label": header ? title : undefined,
    "aria-describedby": !header && subtitle ? subtitleId : undefined,
  };
}

function DialogHeader(props: {
  title: string;
  subtitle?: ReactNode;
  ids: [title: string, subtitle: string];
  closeLabel: string;
  onClose: () => void;
}) {
  return (
    <div className="ds-dialog-header">
      <div>
        <h2 id={props.ids[0]}>{props.title}</h2>
        {props.subtitle && <p id={props.ids[1]}>{props.subtitle}</p>}
      </div>
      <RoundButton label={props.closeLabel} onClick={props.onClose} />
    </div>
  );
}
