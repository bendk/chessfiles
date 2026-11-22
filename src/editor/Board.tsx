import {
  chessgroundDests,
  makeFen,
  makeSquare,
  normalizeMove,
  parseSquare,
  squareFile,
  squareRank,
} from "~/lib/chess";
import type { Chess, Color, Move, Role, Shape, ShapeColor } from "~/lib/chess";
import type { DrawShape } from "chessground/draw";
import type { Api as ChessgroundApi } from "chessground/api";
import type { Key } from "chessground/types";
import { Chessground } from "chessground";
import ArrowBigLeft from "lucide-solid/icons/arrow-left";
import ArrowBigRight from "lucide-solid/icons/arrow-right";
import Delete from "lucide-solid/icons/delete";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import {
  createMemo,
  createSignal,
  createEffect,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import { Button } from "~/components";

import "./chessground.base.css";
import "./chessground.brown.css";
import "./chessground.cburnett.css";

interface PromotionSelectorProps {
  color: Color;
  orientation: Color;
  squareSize: number;
  from: number;
  to: number;
  onSelect: (role: Role) => void;
}

function PromotionSelector(props: PromotionSelectorProps) {
  // The promotion square is at the top of the board if the promoting color matches the orientation
  const atTop = () => props.color == props.orientation;
  const column = () =>
    props.orientation == "white"
      ? squareFile(props.to)
      : 7 - squareFile(props.to);
  return (
    <div
      class="absolute bg-bg-3 shadow flex"
      classList={{
        "flex-col": atTop(),
        "flex-col-reverse": !atTop(),
      }}
      style={{
        width: `${props.squareSize}px`,
        height: `${props.squareSize * 4}px`,
        left: `${props.squareSize * column()}px`,
        top: atTop() ? 0 : `${props.squareSize * 4}px`,
        "z-index": 100,
      }}
    >
      <button
        class={`piece-queen-${props.color} cursor-pointer h-[25%] bg-cover hover-bg`}
        onClick={() => props.onSelect("queen")}
      />
      <button
        class={`piece-rook-${props.color} cursor-pointer h-[25%] bg-cover hover-bg`}
        onClick={() => props.onSelect("rook")}
      />
      <button
        class={`piece-bishop-${props.color} cursor-pointer h-[25%] bg-cover hover-bg`}
        onClick={() => props.onSelect("bishop")}
      />
      <button
        class={`piece-knight-${props.color} cursor-pointer h-[25%] bg-cover hover-bg`}
        onClick={() => props.onSelect("knight")}
      />
    </div>
  );
}

interface BoardProps {
  chess: Chess;
  lastMove?: Move;
  onMove?: (move: Move) => void;
  shapes?: readonly Shape[];
  enableShapes?: boolean;
  withArrows?: boolean;
  withDeleteNode?: boolean;
  toggleShape?: (shape: Shape) => void;
  onMoveBackwards?: () => void;
  onMoveForwards?: () => void;
  onDeleteNode?: () => void;
  defaultOrientation?: Color;
  viewOnly?: boolean;
}

interface PendingPromotionState {
  color: Color;
  from: number;
  to: number;
}

export function Board(props: BoardProps) {
  let outerDiv!: HTMLDivElement;
  let innerDiv!: HTMLDivElement;
  let arrowDiv: HTMLDivElement | undefined;
  let board: ChessgroundApi | undefined;
  const [squareSize, setSquareSize] = createSignal(50);
  const [shapeFromSquare, setShapeFromSquare] = createSignal<Key | undefined>(
    undefined,
    {
      equals: (left, right) => left == right,
    },
  );
  const [pendingShape, setPendingShape] = createSignal<DrawShape | undefined>(
    undefined,
    {
      equals: (left, right) =>
        left?.orig == right?.orig &&
        left?.dest == right?.dest &&
        left?.brush == right?.brush,
    },
  );
  const [pendingPromotionState, setPendingPromotionState] =
    createSignal<PendingPromotionState>();
  const [orientation, setOrientation] = createSignal<Color>("white");

  const shapes = createMemo(() => {
    if (props.shapes === undefined) {
      return [];
    }
    const shapes: DrawShape[] = props.shapes.map((shape) => {
      if (shape.from == shape.to) {
        return {
          orig: makeSquare(shape.from),
          brush: shape.color,
        };
      } else {
        return {
          orig: makeSquare(shape.from),
          dest: makeSquare(shape.to),
          brush: shape.color,
        };
      }
    });
    const pending = pendingShape();
    if (pending) {
      shapes.push(pending);
    }
    return shapes;
  });

  // Make the board match the current `props.chess` value.  This is how we initialize the board and
  // react to changes to `props.chess`.
  function syncPosition() {
    if (!board) {
      board = Chessground(innerDiv, {
        viewOnly: props.viewOnly === true,
        coordinates: false,
        movable: {
          free: false,
        },
        events: {
          move: onMove,
          select: () => {
            if (pendingPromotionState()) {
              onPromotionSelect(null);
            }
          },
        },
        drawable: {
          eraseOnClick: false,
          enabled: false,
          visible: true,
        },
      });
    }
    board.set({
      fen: makeFen(props.chess.toSetup()),
      lastMove: props.lastMove
        ? [makeSquare(props.lastMove.from), makeSquare(props.lastMove.to)]
        : undefined,
      movable: {
        dests: chessgroundDests(props.chess),
      },
      drawable: {
        shapes: shapes(),
      },
      orientation: orientation(),
    });
    board.setShapes(shapes());
  }

  function playMove(move: Move) {
    move = normalizeMove(props.chess, move);
    if (props.onMove) {
      props.onMove(move);
    }
  }

  function flipBoard() {
    setOrientation((value) => (value == "white" ? "black" : "white"));
  }

  createEffect(syncPosition);
  createEffect(() => {
    if (props.defaultOrientation) {
      setOrientation(props.defaultOrientation);
    }
  });

  function addPendingShape() {
    const shape = pendingShape();
    if (!shape || !props.toggleShape) {
      return;
    }
    if (shape.dest) {
      props.toggleShape({
        from: parseSquare(shape.orig),
        to: parseSquare(shape.dest),
        color: (shape.brush ?? "green") as ShapeColor,
      });
    } else {
      const square = parseSquare(shape.orig);
      props.toggleShape({
        from: square,
        to: square,
        color: (shape.brush ?? "green") as ShapeColor,
      });
    }
    setPendingShape(undefined);
  }

  // React to a move being played on the board
  function onMove(fromStr: string, toStr: string) {
    const from = parseSquare(fromStr);
    const to = parseSquare(toStr);
    if (
      props.chess.board.get(from)?.role == "pawn" &&
      (squareRank(to) == 7 || squareRank(to) == 0)
    ) {
      // Pawn moved to the promotion square, set the pending promotion state so the user can pick
      // the piece
      setPendingPromotionState({ from, to, color: props.chess.turn });
    } else {
      playMove({ from, to });
    }
  }

  // Handle the user picking a promotion piece
  function onPromotionSelect(role: Role | null) {
    const pendingPromotion = pendingPromotionState();
    if (!pendingPromotion) {
      return;
    }
    if (role) {
      playMove({
        from: pendingPromotion.from,
        to: pendingPromotion.to,
        promotion: role,
      });
    } else {
      // Reset board state to before the move,
      syncPosition();
    }
    setPendingPromotionState(undefined);
  }

  function resizeInnerDiv() {
    const width = outerDiv.clientWidth;
    let height = outerDiv.clientHeight;
    if (arrowDiv) {
      height -= arrowDiv.clientHeight;
    }
    const boardSize = Math.min(width, height);

    innerDiv.style.width = `${boardSize}px`;
    innerDiv.style.height = `${boardSize}px`;
    if (arrowDiv) {
      arrowDiv.style.width = `${boardSize}px`;
    }
    setSquareSize(Math.floor(boardSize / 8));
  }
  createEffect(resizeInnerDiv);
  function onKeyUp(evt: KeyboardEvent) {
    if (evt.key == "Escape") {
      if (pendingPromotionState()) {
        onPromotionSelect(null);
      }
    }
  }

  onMount(() => {
    window.addEventListener("resize", resizeInnerDiv);
    window.addEventListener("keyup", onKeyUp);
  });

  onCleanup(() => {
    window.removeEventListener("resize", resizeInnerDiv);
    window.removeEventListener("keyup", onKeyUp);
  });

  return (
    <div
      ref={outerDiv}
      class="flex flex-col w-full h-full justify-start items-center relative"
    >
      <div
        ref={innerDiv}
        classList={{
          "opacity-50": pendingPromotionState() !== undefined,
        }}
        on:contextmenu={(evt) => {
          evt.preventDefault();
          evt.stopPropagation();
        }}
        onMouseDown={(evt) => {
          if (board && evt.button == 2) {
            if (pendingPromotionState() != undefined) {
              onPromotionSelect(null);
              return false;
            }
            if (!props.enableShapes) {
              return;
            }
            const from = board.getKeyAtDomPos([evt.clientX, evt.clientY]);
            if (from) {
              setShapeFromSquare(from);
              setPendingShape({
                orig: from,
                dest: from,
                brush: "green",
              });
              return false;
            }
          }
        }}
        onMouseMove={(evt) => {
          const from = shapeFromSquare();
          if (board && from) {
            const to = board.getKeyAtDomPos([evt.clientX, evt.clientY]);
            if (to) {
              setPendingShape({
                orig: from,
                dest: to,
                brush: "green",
              });
            }
          }
        }}
        onMouseUp={(evt) => {
          setShapeFromSquare(undefined);
          if (evt.button == 2) {
            addPendingShape();
          } else {
            syncPosition();
          }
        }}
        onWheel={(evt) => {
          if (evt.deltaY > 0 && props.onMoveForwards) {
            props.onMoveForwards();
          } else if (evt.deltaY < 0 && props.onMoveBackwards) {
            props.onMoveBackwards();
          }
        }}
      />
      <Show when={pendingPromotionState()}>
        {(state) => (
          <PromotionSelector
            onSelect={onPromotionSelect}
            squareSize={squareSize()}
            orientation={orientation()}
            {...state()}
          />
        )}
      </Show>
      <div class="w-full h-[52px] flex justify-between" ref={arrowDiv}>
        <div class="flex grow basis-1">
          <Show when={props.withArrows}>
            <Button
              style="flat"
              icon={<ArrowBigLeft size={40} strokeWidth={1.5} />}
              onClick={props.onMoveBackwards}
            />
            <Button
              style="flat"
              icon={<ArrowBigRight size={40} strokeWidth={1.5} />}
              onClick={props.onMoveForwards}
            />
          </Show>
        </div>
        <div class="basis-1 grow flex justify-center">
          <Show when={props.withDeleteNode}>
            <Button
              style="flat"
              title="Delete move"
              icon={<Delete size={40} strokeWidth={1.5} />}
              onClick={props.onDeleteNode}
            />
          </Show>
        </div>
        <div class="basis-1 grow flex justify-end">
          <Button
            style="flat"
            title="Flip board"
            icon={<RefreshCw size={40} strokeWidth={1.5} />}
            onClick={flipBoard}
          />
        </div>
      </div>
    </div>
  );
}
