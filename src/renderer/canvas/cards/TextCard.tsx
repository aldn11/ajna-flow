import {
  type FocusEvent as ReactFocusEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
} from "react";
import {
  Bold,
  Check,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Underline,
} from "lucide-react";
import { type TextCard, type TextFontSizePreset, sanitizeCardHtml } from "../../../domain";
import { asHtmlElement } from "../../dom/isEditableTarget";
import { CardFrame, type CommonCardActionProps } from "./CardFrame";

export interface TextCardViewProps extends CommonCardActionProps {
  card: TextCard;
  editing: boolean;
  onStartEdit: (cardId: string) => void;
  onEndEdit: (cardId: string, nextHtml: string) => void;
  onChangeFontSize: (cardId: string, fontSize: TextFontSizePreset) => void;
}

const FONT_SIZES: readonly { preset: TextFontSizePreset; label: string }[] = [
  { preset: "sm", label: "S" },
  { preset: "md", label: "M" },
  { preset: "lg", label: "L" },
];

export function TextCardView({
  card,
  selected,
  editing,
  interactive,
  anchoredStrokeCount = 0,
  onSelect,
  onStartEdit,
  onEndEdit,
  onChangeFontSize,
  onDragStart,
  onResizeStart,
  onPortDragStart,
  onStartConnect,
  onDetachStrokes,
  onContextMenu,
  onDelete,
}: TextCardViewProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const draftHtmlRef = useRef<string>(card.html);
  const wasEditingRef = useRef<boolean>(false);
  const committedThisSessionRef = useRef<boolean>(false);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (!editing && el.innerHTML !== card.html) {
      el.innerHTML = card.html;
    }
  }, [card.html, editing]);

  const commitEdits = useCallback(
    (overrideHtml?: string) => {
      if (committedThisSessionRef.current) return;
      committedThisSessionRef.current = true;
      const rawHtml = overrideHtml ?? editorRef.current?.innerHTML ?? draftHtmlRef.current;
      const cleaned = sanitizeCardHtml(rawHtml);
      draftHtmlRef.current = cleaned;
      onEndEdit(card.id, cleaned);
    },
    [card.id, onEndEdit],
  );

  useEffect(() => {
    if (editing && !wasEditingRef.current) {
      committedThisSessionRef.current = false;
      draftHtmlRef.current = card.html;
      const el = editorRef.current;
      if (el) {
        el.innerHTML = card.html;
        el.focus();
      }
    } else if (!editing && wasEditingRef.current && !committedThisSessionRef.current) {
      // Safeguard: React has already re-rendered with editing=false (resetting innerHTML),
      // so commit from draftHtmlRef which holds the latest user input.
      commitEdits(draftHtmlRef.current);
    }
    wasEditingRef.current = editing;
  }, [editing, card.html, commitEdits]);

  const execFormat = useCallback((command: string, value?: string) => {
    try {
      document.execCommand(command, false, value);
    } catch {
      // Some commands may not be supported in headless test environments.
    }
    if (editorRef.current) {
      draftHtmlRef.current = editorRef.current.innerHTML;
    }
    editorRef.current?.focus();
  }, []);

  const handleInsertLink = useCallback(() => {
    const url = window.prompt("Enter link URL (https://...)");
    if (!url) return;
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    execFormat("createLink", trimmed);
  }, [execFormat]);

  const handleCardPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || (event.button ?? 0) !== 0) return;
    const target = asHtmlElement(event.target);
    if (target?.closest("a") && !editing) {
      event.stopPropagation();
      onSelect(card.id);
      return;
    }
    if (editing) {
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    onSelect(card.id);
    onDragStart(card.id, event);
  };

  const handleCardDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!interactive) return;
    event.stopPropagation();
    if (!editing) {
      onStartEdit(card.id);
    }
  };

  const handleBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    if (!editing) return;
    const nextFocus = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (nextFocus && cardRef.current?.contains(nextFocus)) {
      return;
    }
    commitEdits();
  };

  const preventFocusLoss = (event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
  };

  return (
    <CardFrame
      card={card}
      frameRef={cardRef}
      className={`canvas-card canvas-card-text${selected ? " selected" : ""}${editing ? " editing" : ""}`}
      dataFontSize={card.fontSize}
      selected={selected}
      interactive={interactive}
      anchoredStrokeCount={anchoredStrokeCount}
      showFloatingActions={selected && !editing && interactive}
      showPorts={interactive && !editing && Boolean(onPortDragStart)}
      allowContextMenu={!editing}
      onSelect={onSelect}
      onDragStart={onDragStart}
      onResizeStart={onResizeStart}
      onPortDragStart={onPortDragStart}
      onStartConnect={onStartConnect}
      onDetachStrokes={onDetachStrokes}
      onContextMenu={onContextMenu}
      onDelete={onDelete}
      onPointerDown={handleCardPointerDown}
      onDoubleClick={handleCardDoubleClick}
      onBlur={handleBlur}
    >
      {editing && (
        <div
          className="text-card-format-bar"
          role="toolbar"
          aria-label="Text formatting"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="text-card-format-btn"
            title="Heading 1"
            aria-label="Heading 1"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("formatBlock", "H1")}
          >
            <Heading1 size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="text-card-format-btn"
            title="Heading 2"
            aria-label="Heading 2"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("formatBlock", "H2")}
          >
            <Heading2 size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="text-card-format-btn"
            title="Heading 3"
            aria-label="Heading 3"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("formatBlock", "H3")}
          >
            <Heading3 size={13} aria-hidden="true" />
          </button>
          <span className="text-card-format-sep" aria-hidden="true" />
          <button
            type="button"
            className="text-card-format-btn"
            title="Bold"
            aria-label="Bold"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("bold")}
          >
            <Bold size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="text-card-format-btn"
            title="Italic"
            aria-label="Italic"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("italic")}
          >
            <Italic size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="text-card-format-btn"
            title="Underline"
            aria-label="Underline"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("underline")}
          >
            <Underline size={13} aria-hidden="true" />
          </button>
          <span className="text-card-format-sep" aria-hidden="true" />
          <button
            type="button"
            className="text-card-format-btn"
            title="Bullet list"
            aria-label="Bullet list"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("insertUnorderedList")}
          >
            <List size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="text-card-format-btn"
            title="Numbered list"
            aria-label="Numbered list"
            onMouseDown={preventFocusLoss}
            onClick={() => execFormat("insertOrderedList")}
          >
            <ListOrdered size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="text-card-format-btn"
            title="Insert link"
            aria-label="Insert link"
            onMouseDown={preventFocusLoss}
            onClick={handleInsertLink}
          >
            <Link2 size={13} aria-hidden="true" />
          </button>
          <span className="text-card-format-sep" aria-hidden="true" />
          {FONT_SIZES.map(({ preset, label }) => (
            <button
              key={preset}
              type="button"
              className={`text-card-format-btn${card.fontSize === preset ? " active" : ""}`}
              title={`Font size ${label}`}
              aria-label={`Font size ${label}`}
              onMouseDown={preventFocusLoss}
              onClick={() => onChangeFontSize(card.id, preset)}
            >
              {label}
            </button>
          ))}
          <span className="text-card-format-sep" aria-hidden="true" />
          <button
            type="button"
            className="text-card-format-btn"
            title="Save & finish editing (Ctrl+Enter)"
            aria-label="Done editing"
            onMouseDown={preventFocusLoss}
            onClick={() => commitEdits()}
          >
            <Check size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      <div
        ref={editorRef}
        className={`text-card-content text-card-size-${card.fontSize}`}
        contentEditable={editing}
        suppressContentEditableWarning
        role={editing ? "textbox" : undefined}
        aria-multiline={editing ? true : undefined}
        aria-label="Text Card Content"
        onInput={() => {
          if (editorRef.current) {
            draftHtmlRef.current = editorRef.current.innerHTML;
          }
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" ||
            (event.key === "Enter" && (event.ctrlKey || event.metaKey))
          ) {
            event.preventDefault();
            event.stopPropagation();
            commitEdits();
          }
        }}
        dangerouslySetInnerHTML={editing ? undefined : { __html: sanitizeCardHtml(card.html) }}
      />
    </CardFrame>
  );
}
