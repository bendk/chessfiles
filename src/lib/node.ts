import type { Color, Move, Nag, PgnChildNode, PgnGame, Shape } from "./chess";
import { v4 as uuidv4 } from "uuid";
import {
  Chess,
  INITIAL_FEN,
  makeSanAndPlay,
  moveEquals,
  newPgnChildNode,
  newPgnGame,
  parseFen,
  parsePgn,
  parseSan,
  pgnParseComment,
  pgnStartingPosition,
  pgnToString,
} from "./chess";
import type {
  CurrentLineEntry,
  TrainingMeta,
  TrainingSettings,
} from "./training";
import { newTrainingMeta, fixupLoadedTrainingMeta, Training } from "./training";

/**
 * Move priority values
 */
export enum Priority {
  Default = 0,
  TrainFirst = 1,
  TrainLast = -1,
}

export enum RootNodeType {
  // Note: these values are stored in the PGN header.  Changing values might break loading
  // existing games.
  Normal = "Normal",
  Training = "Training",
  TrainingSessionCurrentNode = "TrainingSessionCurrentNode",
}

export enum TrainingType {
  Opening = 0,
  Middlegame = 1,
  Endgame = 2,
}

export class Book {
  // TrainingMeta for books with training files
  public trainingMeta: TrainingMeta | undefined;

  // Current training session
  public trainingSessionResumeData: TrainingSessionResumeData | undefined;

  constructor(public rootNodes: RootNode[]) {}

  static import(pgn: string): Book {
    const games = parsePgn(pgn);
    const book = new Book(games.map(RootNode.import));
    book.fixupDuplicateIds();
    book.parsePgnComments(pgn);
    return book;
  }

  // Ensure each game has a unique id
  private fixupDuplicateIds() {
    const seen = new Set<string>();
    for (const node of this.rootNodes) {
      // The training session current node is a clone and is expected to have a duplicate id.
      if (node.isTrainingSessionCurrentNode()) {
        continue;
      }
      if (seen.has(node.id)) {
        node.id = uuidv4();
      }
      seen.add(node.id);
    }
  }

  export(): string {
    const games = this.rootNodes.map((node) => node.export());
    const gameData = games.map(pgnToString).join("\n\n");
    const comments = this.exportPgnComments();

    return `${comments}\n${gameData}`;
  }

  hasTraining(): boolean {
    return this.rootNodes.some((n) => n.isTraining());
  }

  hasTrainingSession(): boolean {
    return this.rootNodes.some((n) => n.isTrainingSessionCurrentNode());
  }

  trainingSessionRootNode(): RootNode | undefined {
    return this.rootNodes.find((n) => n.isTrainingSessionCurrentNode());
  }

  // Generate PGN comments to store non-game data, like the TrainingMeta
  private exportPgnComments(): string {
    const lines: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function handleField(data: any, commentName: string) {
      if (data !== undefined) {
        const json = JSON.stringify(data);
        lines.push(`%${commentName} ${json}`);
      }
    }
    handleField(this.trainingMeta, "chessfiles-training-meta");
    handleField(this.trainingSessionResumeData, "chessfiles-training-session");
    return lines.join("\n");
  }

  private parsePgnComments(pgnData: string) {
    const re = /^%([\w-]+)\s+([^\n]+)$/;
    const parsedComments: Record<string, string> = {};
    for (const line of pgnData.split("\n")) {
      const m = line.match(re);
      if (m !== null) {
        parsedComments[m[1]] = m[2];
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function handleField(commentName: string): any | undefined {
      return (
        (parsedComments[commentName] &&
          JSON.parse(parsedComments[commentName])) ||
        undefined
      );
    }

    this.trainingMeta = fixupLoadedTrainingMeta(
      handleField("chessfiles-training-meta"),
    );
    this.trainingSessionResumeData = fixupTrainingSessionResumeData(
      handleField("chessfiles-training-session"),
    );
  }

  getOrCreateTraining(
    settings: TrainingSettings,
    bookFilename: string,
  ): Training {
    const trainingName = bookFilename.split(".")[0];
    if (this.trainingMeta === undefined) {
      this.trainingMeta = newTrainingMeta(trainingName, this);
    } else {
      // Make sure the meta has the correct name.  We can't do this in `fixupLoadedTrainingMeta`
      // since we don't know the book path at that point.
      this.trainingMeta.name = trainingName;
    }
    const currentRootNode = this.trainingSessionRootNode();
    const rootNodesStarted = new Set(
      this.trainingSessionResumeData?.rootNodesStarted ?? [],
    );
    const rootNodesToGo = this.rootNodes
      .filter((n) => n.isTraining() && !rootNodesStarted.has(n.id))
      .map((n) => n.clone());

    const training = new Training(
      settings,
      this.trainingMeta,
      currentRootNode,
      rootNodesToGo,
    );
    if (this.trainingSessionResumeData !== undefined) {
      try {
        training.resume(this.trainingSessionResumeData.currentLine);
      } catch (e) {
        console.warn("Error resuming training session, skipping this", e);
      }
    }
    this.trainingMeta.active = true;
    return training;
  }

  setTraining(training: Training) {
    this.rootNodes = this.rootNodes.filter(
      (n) => !n.isTrainingSessionCurrentNode(),
    );
    const rootNodesToGo = new Set(training.rootNodesToGo.map((n) => n.id));
    const rootNodesStarted = this.rootNodes
      .map((n) => n.id)
      .filter((nid) => !rootNodesToGo.has(nid));
    this.trainingMeta = training.meta;
    this.trainingSessionResumeData = {
      currentLine: training.currentLine,
      rootNodesStarted,
    };
    if (training.currentRootNode) {
      const currentRootNode = training.currentRootNode.clone();
      currentRootNode.type = RootNodeType.TrainingSessionCurrentNode;
      this.rootNodes.push(currentRootNode);
    }
  }

  deleteTraining() {
    this.rootNodes = this.rootNodes.filter(
      (n) => !n.isTrainingSessionCurrentNode(),
    );
    this.trainingSessionResumeData = undefined;
    if (this.trainingMeta) {
      this.trainingMeta.active = false;
    }
  }

  updateTrainingMetaOnSave() {
    if (this.trainingMeta) {
      this.trainingMeta.totalLines = this.trainingLineCount();
    }
  }

  trainingLineCount(): number {
    return this.rootNodes
      .filter((n) => n.isTraining())
      .reduce((count, node) => count + node.lineCount(), 0);
  }
}

/**
 * Data for the in-progress training sessions
 */
export interface TrainingSessionResumeData {
  currentLine: CurrentLineEntry[];
  // Root node IDs for nodes that have been started and potentially completed.
  // These will be skipped when generating the `rootNodesToGo` field.
  rootNodesStarted: string[];
}

/**
 * Single position in a move tree
 *
 * The root node contains children and nothing else, while `ChildNode` also contain things
 * like comments and the last move played.
 *
 * Node fields are immutable.  If one changes then a new object will be created.  However, the node
 * itself won't be recreated and neither will any ancestors.
 */
export class Node {
  children: ChildNode[];
  comment?: string;

  constructor(children: ChildNode[] = []) {
    this.children = children;
  }

  firstChild(): ChildNode | undefined {
    return this.children[0];
  }

  getChild(move: Move): ChildNode | undefined {
    return this.children.find((child) => moveEquals(child.move, move));
  }

  getChildIndex(move: Move): number {
    return this.children.findIndex((child) => moveEquals(child.move, move));
  }

  hasChild(move: Move): boolean {
    return this.children.some((child) => moveEquals(child.move, move));
  }

  removeChild(move: Move): ChildNode {
    let removed: ChildNode | undefined;
    this.children = this.children.filter((child) => {
      if (moveEquals(child.move, move)) {
        removed = child;
        return false;
      } else {
        return true;
      }
    });
    if (!removed) {
      throw Error("removeChild: child not present");
    }
    return removed;
  }

  addChild(move: Move): ChildNode {
    const child = new ChildNode(move);
    this.addChildNode(child);
    return child;
  }

  addChildNode(child: ChildNode) {
    if (this.getChild(child.move) !== undefined) {
      throw Error("AddChildNode: child already present");
    }
    this.children = [...this.children, child];
  }

  reorderChildren(order: readonly Move[]) {
    if (order.length != this.children.length) {
      throw Error("reorderChildren: order.length != children.length");
    }
    const children = order.map((move) => {
      const child = this.getChild(move);
      if (child === undefined) {
        throw Error(`reorderChildren: no child with move: ${move}`);
      }
      return child;
    });
    this.children = children;
  }

  childrenHaveOrder(order: readonly Move[]): boolean {
    if (order.length != this.children.length) {
      return false;
    }
    return this.children.every((node, i) => moveEquals(node.move, order[i]));
  }

  getDescendant(moves: readonly Move[]): ChildNode | undefined {
    const [firstMove, ...rest] = moves;
    if (firstMove === undefined) {
      return undefined;
    }
    let node = this.getChild(firstMove);
    for (const move of rest) {
      if (node === undefined) {
        return undefined;
      }
      node = node.getChild(move);
    }
    return node;
  }

  /**
   * If there is exactly 1 child node, return it
   */
  getSingleChild(): Node | undefined {
    if (this.children.length === 1) {
      return this.children[0];
    } else {
      return undefined;
    }
  }

  isEmpty(): boolean {
    return this.children.length == 0;
  }

  lineCount(): number {
    if (this.isEmpty()) {
      return 1;
    }

    let count = 0;
    for (const child of this.children) {
      count += child.lineCount();
    }
    return count;
  }

  lineCountByPriority(): Record<Priority, number> {
    return {
      [Priority.TrainFirst]: 0,
      [Priority.Default]: this.lineCount(),
      [Priority.TrainLast]: 0,
    };
  }
}

export class RootNode extends Node {
  initialPosition: Chess;
  initialMoves: readonly Move[];
  shapes?: readonly Shape[];
  headers: Map<string, string>;
  // Unique id used to locate the node in the book's rootNodes list.
  // This is generated on construction, stays when cloned, and is stored in the
  // `ChessfilesId` PGN header so that it's stable across saves.
  id: string;

  constructor(
    public type: RootNodeType,
    initialPosition: Chess,
    children: ChildNode[] = [],
    headers?: Map<string, string>,
    comment?: string,
  ) {
    super(children);
    this.initialPosition = initialPosition;
    this.headers = headers ?? new Map();
    this.comment = comment;
    this.initialMoves = [];
    this.id = uuidv4();
  }

  static fromInitialPosition(type: RootNodeType): RootNode {
    return new RootNode(
      type,
      Chess.fromSetup(parseFen(INITIAL_FEN).unwrap()).unwrap(),
    );
  }

  toPgnString(): string {
    return pgnToString(this.export());
  }

  displayName(): string {
    const white = this.headers.get("White") ?? "?";
    const black = this.headers.get("Black") ?? "?";
    if (white == "?" && black == "?") {
      if (this.comment) {
        if (this.comment.length > 40) {
          return `${this.comment.slice(0, 40)}\u2026`;
        } else {
          return this.comment;
        }
      } else {
        switch (this.trainingType()) {
          case TrainingType.Opening:
            return "Opening Training";
          case TrainingType.Middlegame:
            return "Middlegame Training";
          case TrainingType.Endgame:
            return "Endgame Training";
          default:
            return "Unknown Game";
        }
      }
    }
    const extra = [];
    const event = this.headers.get("Event") ?? "?";
    const date = this.headers.get("Date") ?? "????.??.??";
    if (event && event != "?") {
      extra.push(event);
    }
    if (date && date != "????.??.??") {
      extra.push(date.split(".")[0]);
    }
    const name = `${white} vs ${black}`;
    if (extra.length == 0) {
      return name;
    } else {
      return `${name} - ${extra.join(" ")}`;
    }
  }

  color(): Color | undefined {
    const value = this.headers.get("ChessfilesColor");
    if (value != "white" && value != "black") {
      return undefined;
    }
    return value;
  }

  setColor(color: Color | undefined) {
    if (color === undefined) {
      this.headers.delete("ChessfilesColor");
      return;
    }
    this.headers.set("ChessfilesColor", color);
  }

  setInitialPosition(fen: string, children: ChildNode[]) {
    this.initialPosition = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
    this.children = children;
    if (fen != INITIAL_FEN) {
      this.headers.set("FEN", fen);
    } else {
      this.headers.delete("FEN");
    }
  }

  isNormal(): boolean {
    return this.type == RootNodeType.Normal;
  }

  isTraining(): boolean {
    return this.type == RootNodeType.Training;
  }

  trainingType(): TrainingType | undefined {
    if (!this.isTraining()) {
      return undefined;
    }
    const pieceCount = this.initialPosition.board.occupied.size();
    // Very basic method to identify different training types
    // Maybe we should allow users to classify the training type themselves.
    if (pieceCount > 28) {
      return TrainingType.Opening;
    } else if (pieceCount > 12) {
      return TrainingType.Middlegame;
    } else {
      return TrainingType.Endgame;
    }
  }

  isTrainingSessionCurrentNode(): boolean {
    return this.type == RootNodeType.TrainingSessionCurrentNode;
  }

  static import(game: PgnGame): RootNode {
    // `ChessfilesType` and `ChessfilesId` are stored in the `type` and `id` fields rather than
    // `headers`.  They get added back in `export()`.
    const headers = new Map([...game.headers]);
    const chessfilesType = headers.get("ChessfilesType");
    const id = headers.get("ChessfilesId");
    headers.delete("ChessfilesType");
    headers.delete("ChessfilesId");

    let type;
    switch (chessfilesType) {
      case RootNodeType.Normal:
      case undefined:
        type = RootNodeType.Normal;
        break;

      case RootNodeType.Training:
        type = RootNodeType.Training;
        break;

      case RootNodeType.TrainingSessionCurrentNode:
        type = RootNodeType.TrainingSessionCurrentNode;
        break;

      default:
        console.warn(
          `RootNode.import: invalid chessfilesType: ${chessfilesType}`,
        );
        type = RootNodeType.Normal;
    }
    const position = pgnStartingPosition(game);
    const node = new RootNode(
      type,
      position,
      game.moves.children.map((childNode) =>
        ChildNode.import(position.clone(), childNode),
      ),
      headers,
      game.comments ? game.comments[0] : undefined,
    );
    if (id) {
      node.id = id;
    }
    return node;
  }

  export(): PgnGame {
    const children = this.children.map((child) =>
      child.export(this.initialPosition.clone()),
    );
    const headers = new Map([...this.headers]);
    if (this.type != RootNodeType.Normal) {
      headers.set("ChessfilesType", this.type);
    }
    headers.set("ChessfilesId", this.id);
    return newPgnGame(headers, children, this.comment);
  }

  clone(): RootNode {
    const clone = new RootNode(
      this.type,
      this.initialPosition.clone(),
      this.children.map((c) => c.clone()),
      new Map(this.headers),
      this.comment,
    );
    clone.id = this.id;
    clone.initialMoves = this.initialMoves;
    return clone;
  }
}

export class ChildNode extends Node {
  readonly move: Move;
  nags?: readonly Nag[];
  shapes?: readonly Shape[];
  priority = Priority.Default;

  constructor(move: Move, children: ChildNode[] = []) {
    super(children);
    this.move = move;
  }

  static fromMoves(moves: Move[]): ChildNode {
    const [first, ...rest] = moves;
    if (first === undefined) {
      throw Error("ChildNode.fromMoves: No moves passed");
    }
    if (rest.length === 0) {
      return new ChildNode(first);
    } else {
      return new ChildNode(first, [ChildNode.fromMoves(rest)]);
    }
  }

  export(position: Chess): PgnChildNode {
    const san = makeSanAndPlay(position, this.move);
    const children = this.children.map((node) => node.export(position.clone()));
    const pgnNode = newPgnChildNode(san, children, {
      comment: this.comment,
      shapes: this.shapes,
      nags: this.nags,
    });
    return pgnNode;
  }

  static import(position: Chess, child: PgnChildNode): ChildNode {
    const move = parseSan(position, child.data.san);
    if (!(move && "from" in move)) {
      throw Error(`Invalid move: ${child.data.san}`);
    }
    position.play(move);
    const node = new ChildNode(move, []);
    if (child.data.comments && child.data.comments.length > 0) {
      const textParts = [];
      const shapes = [];
      for (const commentText of child.data.comments) {
        const comment = pgnParseComment(commentText);
        if (comment.text) {
          textParts.push(comment.text);
        }
        if (comment.shapes.length > 0) {
          shapes.push(...comment.shapes);
        }
      }
      if (textParts.length > 0) {
        node.comment = textParts.join("\n\n");
      }
      if (shapes.length > 0) {
        node.shapes = shapes;
      }
    }
    if (child.data.nags && child.data.nags.length > 0) {
      node.nags = child.data.nags;
    }
    node.children = child.children.map((pgnNode) =>
      ChildNode.import(position.clone(), pgnNode),
    );
    return node;
  }

  clone(): ChildNode {
    const clone = new ChildNode(
      this.move,
      this.children.map((c) => c.clone()),
    );
    clone.comment = this.comment;
    clone.nags = this.nags;
    clone.priority = this.priority;
    clone.shapes = this.shapes;
    return clone;
  }
}

// Fixup a TrainingSessionResumeData just loaded from disk
export function fixupTrainingSessionResumeData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
): TrainingSessionResumeData {
  return {
    // Default values for metas that are missing them
    rootNodesStarted: [],
    currentLine: [],
    ...data,
  };
}
