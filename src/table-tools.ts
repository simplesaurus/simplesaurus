// Easier table editing, closer to Google Docs and spreadsheets:
//
//  - Enter moves to the cell below (adding a row at the bottom) instead of
//    leaving the table; Ctrl+Enter still leaves it.
//  - Tab in the last cell adds a row.
//  - Right-click a cell for: insert row above/below, column left/right,
//    delete row/column/table, align column.

import { $prose } from "@milkdown/kit/utils";
import { commandsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { deleteColumn, deleteRow, deleteTable, isInTable, selectedRect } from "@milkdown/kit/prose/tables";
import { addColAfterCommand, addColBeforeCommand, addRowAfterCommand, addRowBeforeCommand } from "@milkdown/kit/preset/gfm";
import { reviewItems } from "./context-menu";
import { showMenu } from "./ui";

type Align = "left" | "center" | "right";

/** Where the cursor is in its table: row, column and the table's shape. */
export function cellInfo(state: EditorState) {
  if (!isInTable(state)) return null;
  const rect = selectedRect(state);
  return { row: rect.top, col: rect.left, rows: rect.map.height, cols: rect.map.width, rect };
}

/** Put the cursor at the end of the text in cell (row, col). */
function focusCell(view: EditorView, row: number, col: number) {
  const info = cellInfo(view.state);
  if (!info) return;
  const { map, tableStart, table } = info.rect;
  const cellPos = tableStart + map.positionAt(row, col, table);
  const cell = view.state.doc.nodeAt(cellPos);
  if (!cell) return;
  const end = cellPos + cell.nodeSize - 1;
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(end), -1)).scrollIntoView());
}

export function setColumnAlign(view: EditorView, align: Align) {
  const info = cellInfo(view.state);
  if (!info) return;
  const { map, tableStart, table } = info.rect;
  const tr = view.state.tr;
  for (let r = 0; r < map.height; r++) {
    const pos = tableStart + map.positionAt(r, info.col, table);
    const cell = tr.doc.nodeAt(pos);
    if (cell) tr.setNodeMarkup(pos, null, { ...cell.attrs, alignment: align });
  }
  view.dispatch(tr);
}

/** Enter: the cell below, adding a row at the bottom. */
export function enterInTable(ctx: Ctx, view: EditorView): boolean {
  const info = cellInfo(view.state);
  if (!info) return false;
  if (info.row === info.rows - 1) ctx.get(commandsCtx).call(addRowAfterCommand.key);
  focusCell(view, info.row + 1, info.col);
  return true;
}

/** Tab in the very last cell: add a row and go to its first cell. */
export function tabInTable(ctx: Ctx, view: EditorView): boolean {
  const info = cellInfo(view.state);
  if (!info || info.row !== info.rows - 1 || info.col !== info.cols - 1) return false;
  ctx.get(commandsCtx).call(addRowAfterCommand.key);
  focusCell(view, info.row + 1, 0);
  return true;
}

export const tableTools = $prose(
  (ctx) =>
    new Plugin({
      key: new PluginKey("table-tools"),
      view(view) {
        const call = (key: typeof addRowAfterCommand.key) => ctx.get(commandsCtx).call(key);

        // Capture phase on the parent, so this runs before Milkdown's own
        // table keymap (which would leave the table on Enter).
        const onKey = (e: KeyboardEvent) => {
          if (e.defaultPrevented || e.altKey || e.shiftKey || !isInTable(view.state)) return;
          const handled =
            e.key === "Enter" && !e.ctrlKey && !e.metaKey ? enterInTable(ctx, view)
            : e.key === "Tab" && !e.ctrlKey && !e.metaKey ? tabInTable(ctx, view)
            : false;
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
        };

        const onContext = (e: MouseEvent) => {
          const cellEl = (e.target as HTMLElement).closest("td, th");
          if (!cellEl || !view.dom.contains(cellEl)) return;
          const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
          if (!at) return;
          e.preventDefault();
          const { from, to } = view.state.selection;
          if (at.pos < from || at.pos > to) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
          const info = cellInfo(view.state);
          if (!info) return;
          const header = info.row === 0;
          const run = (f: () => void) => () => {
            f();
            view.focus();
          };
          showMenu({ kind: "context" }, { x: e.clientX, y: e.clientY }, [
            ...reviewItems(view),
            "sep",
            { label: "Insert row above", run: run(() => call(addRowBeforeCommand.key)), disabled: header ? "The header row stays at the top" : undefined },
            { label: "Insert row below", run: run(() => call(addRowAfterCommand.key)) },
            { label: "Insert column left", run: run(() => call(addColBeforeCommand.key)) },
            { label: "Insert column right", run: run(() => call(addColAfterCommand.key)) },
            "sep",
            { label: "Align column left", run: run(() => setColumnAlign(view, "left")) },
            { label: "Align column centre", run: run(() => setColumnAlign(view, "center")) },
            { label: "Align column right", run: run(() => setColumnAlign(view, "right")) },
            "sep",
            {
              label: "Delete row",
              danger: true,
              run: run(() => deleteRow(view.state, view.dispatch)),
              disabled: header ? "Markdown tables need a header row: delete the table instead" : info.rows <= 2 ? "A table needs at least one row besides the header" : undefined,
            },
            {
              label: "Delete column",
              danger: true,
              run: run(() => (info.cols <= 1 ? deleteTable(view.state, view.dispatch) : deleteColumn(view.state, view.dispatch))),
            },
            { label: "Delete table", danger: true, run: run(() => deleteTable(view.state, view.dispatch)) },
          ]);
        };

        const host = view.dom.parentElement ?? view.dom;
        host.addEventListener("keydown", onKey, true);
        view.dom.addEventListener("contextmenu", onContext);
        return {
          destroy() {
            host.removeEventListener("keydown", onKey, true);
            view.dom.removeEventListener("contextmenu", onContext);
            document.querySelector(".table-menu")?.remove();
          },
        };
      },
    }),
);
