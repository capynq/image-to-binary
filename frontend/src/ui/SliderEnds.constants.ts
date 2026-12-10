/**
 * Where a zone caption starts to crowd the end captions, as places along the thumb's travel from
 * 0 to 1. A zone that starts before `ZONE_CROWDS_START_BELOW` hides the start caption; one that
 * starts after `ZONE_FLUSH_END_ABOVE` sets its caption flush with the track's end in place of the
 * end caption, which it would otherwise overlap.
 */
export const ZONE_CROWDS_START_BELOW = 0.18
export const ZONE_FLUSH_END_ABOVE = 0.7
