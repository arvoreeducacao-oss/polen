export function heldCondition(alias: "i" | "d" | "r"): string {
  return `EXISTS (SELECT 1 FROM holds h WHERE h.released_at IS NULL AND (
    (h.target_kind = 'person' AND h.target_id = ${alias}.owner_id)
    OR (h.target_kind = 'folder' AND h.target_id IN (SELECT ha.ancestor_id FROM item_ancestors ha WHERE ha.item_id = ${alias}.id))))`;
}
