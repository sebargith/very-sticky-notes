/** El foco conservado por un campo no cuenta como escritura indefinidamente. */
export const INPUT_GRACE_MS = 2500;
export const LEAVE_GRACE_MS = 400;

interface Activity {
  now: number;
  lastNearAt: number;
  lastInputAt: number;
  pointerNear: boolean;
  windowFocused: boolean;
  editableFocused: boolean;
  outsideClick: boolean;
  pinned: boolean;
}

export function shouldCollapse(activity: Activity): boolean {
  if (activity.pinned) return false;
  if (activity.outsideClick) return true;
  if (activity.pointerNear) return false;
  const writing = activity.windowFocused && activity.editableFocused &&
    activity.now - activity.lastInputAt < INPUT_GRACE_MS;
  return !writing && activity.now - activity.lastNearAt >= LEAVE_GRACE_MS;
}
