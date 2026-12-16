/**
 * Safely narrows a DOM EventTarget to an HTMLElement without type casts.
 */
export function asHtmlElement(target: EventTarget | null): HTMLElement | null {
  return target instanceof HTMLElement ? target : null;
}

/**
 * Returns true when the event target is an editable form control or contentEditable element
 * where global canvas/document shortcuts should not hijack typing.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}
