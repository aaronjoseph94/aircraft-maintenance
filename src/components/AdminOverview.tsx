/**
 * Responsibility: What needs an administrator's attention, above both
 *   Administration views: active users in no group and unused groups.
 * Layer: UI. Counts accounts and groups already in the snapshot; changes
 *   nothing.
 * Dependencies: @phosphor-icons/react, src/domain (adminOverview, model),
 *   src/styles/screens/admin.css.
 */
import { Warning } from "@phosphor-icons/react";
import { hasNoGroup, unusedGroups } from "../domain/adminOverview";
import type { Group, Member } from "../domain/model";
import "../styles/screens/admin.css";

type Item = { key: string; text: string; show?: Action };
type Action = { label: string; run: () => void };

/**
 * One line per gap an administrator should close: active users in no
 * permission group, and groups with no active member.
 *
 * @param props.members - The accounts this administrator manages.
 * @param props.groups - The permission groups listed on the screen.
 * @param props.allGroups - Every group an account could belong to, when that
 *   is more than `groups`; "no group" means none of these.
 * @param props.onShowUngrouped - Shows the users with no group; no button
 *   without it.
 * @param props.onShowGroups - Shows the permission groups; no button without
 *   it.
 * @returns The list, or nothing when no gap is open.
 */
export function AdminOverview({
  members,
  groups,
  allGroups = groups,
  onShowUngrouped,
  onShowGroups,
}: {
  members: Member[];
  groups: Group[];
  allGroups?: Group[];
  onShowUngrouped?: () => void;
  onShowGroups?: () => void;
}) {
  const ungrouped = members.filter((m) => hasNoGroup(m, allGroups)).length;
  const unused = unusedGroups(groups, members).length;
  const items = attentionItems(
    { ungrouped, unused },
    { onShowUngrouped, onShowGroups },
  );
  if (!items.length) return null;
  return (
    <section className="adm-overview" aria-label="Overview">
      <AttentionList items={items} />
    </section>
  );
}

function attentionItems(
  counts: { ungrouped: number; unused: number },
  on: { onShowUngrouped?: () => void; onShowGroups?: () => void },
): Item[] {
  const { ungrouped, unused } = counts;
  const items: Item[] = [];
  if (ungrouped)
    items.push({
      key: "ungrouped",
      text:
        (ungrouped === 1
          ? "1 active user is in no permission group."
          : `${ungrouped} active users are in no permission group.`) +
        " They see no aircraft until added to one.",
      show: on.onShowUngrouped && {
        label: "Show users with no group",
        run: on.onShowUngrouped,
      },
    });
  if (unused)
    items.push({
      key: "unused",
      text:
        unused === 1
          ? "1 permission group is unused: add people or delete it."
          : `${unused} permission groups are unused: add people or delete them.`,
      show: on.onShowGroups && {
        label: "Show groups",
        run: on.onShowGroups,
      },
    });
  return items;
}

function AttentionList({ items }: { items: Item[] }) {
  return (
    <ul className="adm-attention rise" aria-label="Needs attention">
      {items.map((item) => (
        <li key={item.key} className="adm-attention-item">
          <Warning size={20} aria-hidden="true" />
          <span>{item.text}</span>
          {item.show && (
            <button
              type="button"
              className="button small adm-button"
              onClick={item.show.run}
            >
              {item.show.label}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
