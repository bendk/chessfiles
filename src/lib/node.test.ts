import { describe, test, expect } from "vitest";
import { type Move, parseSan, Nag } from "./chess";
import { Book, RootNode, RootNodeType } from "./node";
import { buildNode } from "./testutils";
import { defaultTrainingSettings } from "./training";

export function moveList(root: RootNode, moves: string[]): Move[] {
  const position = root.initialPosition.clone();
  return moves.map((san) => {
    const move = parseSan(position, san);
    if (!(move && "from" in move)) {
      throw Error(`Invalid move: ${san}`);
    }
    position.play(move);
    return move;
  });
}

describe("Node", function () {
  test("getDescendant", () => {
    const node = buildNode(RootNodeType.Normal, {
      e4: {
        e5: {
          Nf3: {
            Nc6: {
              Bc4: {},
            },
            Nf6: {},
          },
        },
        e6: {},
      },
    });
    expect(node.getDescendant([])).toEqual(undefined);
    expect(node.getDescendant(moveList(node, ["e4"]))).toEqual(
      node.children[0],
    );
    expect(node.getDescendant(moveList(node, ["e4", "e6"]))).toEqual(
      node.children[0].children[1],
    );
  });

  test("line counts", () => {
    const node = buildNode(RootNodeType.Normal, {
      e4: {
        e5: {
          Nf3: {
            Nc6: {
              Bc4: {},
            },
            Nf6: {},
          },
        },
        e6: {},
      },
    });
    expect(node.lineCount()).toEqual(3);
    expect(node.getDescendant(moveList(node, ["e4"]))!.lineCount()).toEqual(3);
    expect(
      node.getDescendant(moveList(node, ["e4", "e5", "Nf3"]))!.lineCount(),
    ).toEqual(2);
    expect(
      node
        .getDescendant(moveList(node, ["e4", "e5", "Nf3", "Nc6"]))!
        .lineCount(),
    ).toEqual(1);
    expect(
      node.getDescendant(moveList(node, ["e4", "e6"]))!.lineCount(),
    ).toEqual(1);
  });
});

describe("Node import/export", function () {
  test("import/export", () => {
    const node = buildNode(RootNodeType.Normal, {
      e4: {
        e5: {
          comment: "Comment",
          Nf3: {
            nags: [Nag.GoodMove, Nag.EqualPosition],
            Nc6: {
              shapes: [
                {
                  from: 0,
                  to: 0,
                  color: "blue",
                },
                {
                  from: 8,
                  to: 16,
                  color: "red",
                },
              ],
            },
            Nf6: {},
          },
          Nc3: {},
        },
      },
    });
    node.headers.set("White", "Chess Files");
    node.headers.set(
      "FEN",
      "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    );
    const importedNode = RootNode.import(node.export());
    expect(importedNode).toEqual(node);
  });

  test("import/export types", () => {
    for (const type of [
      RootNodeType.Normal,
      RootNodeType.Training,
      RootNodeType.TrainingSessionCurrentNode,
    ]) {
      const node = buildNode(type, { e4: { e5: {} } });
      expect(RootNode.import(node.export())).toEqual(node);
    }
  });

  test("changing type replaces the ChessfilesType header", () => {
    const training = buildNode(RootNodeType.Training, { e4: { e5: {} } });
    const session = RootNode.import(training.export());
    session.type = RootNodeType.TrainingSessionCurrentNode;
    expect(RootNode.import(session.export()).type).toEqual(
      RootNodeType.TrainingSessionCurrentNode,
    );
  });
});

describe("Book import/export", function () {
  function trainingGame(): RootNode {
    const node = buildNode(RootNodeType.Training, {
      e4: { e5: { Nf3: {} } },
      d4: { d5: { c4: {} } },
    });
    node.setColor("white");
    return node;
  }

  test("ids are preserved", () => {
    const book = new Book([
      buildNode(RootNodeType.Normal, { e4: {} }),
      trainingGame(),
    ]);
    const imported = Book.import(book.export());
    expect(imported.rootNodes.map((n) => n.id)).toEqual(
      book.rootNodes.map((n) => n.id),
    );
  });

  test("duplicate ids are replaced", () => {
    const node = buildNode(RootNodeType.Normal, { e4: {} });
    const book = new Book([node, node.clone()]);
    const imported = Book.import(book.export());
    expect(imported.rootNodes[0].id).toEqual(node.id);
    expect(imported.rootNodes[1].id).not.toEqual(node.id);
  });

  test("training session survives a reload", () => {
    const settings = { ...defaultTrainingSettings(), shuffle: false };
    const book = new Book([trainingGame(), trainingGame()]);
    const training = book.getOrCreateTraining(settings, "MyBook.pgn");
    const startedId = training.currentRootNode!.id;
    book.setTraining(training);

    const imported = Book.import(book.export());
    expect(imported.hasTrainingSession()).toBe(true);
    // The two training games plus the session copy of the started one
    expect(imported.rootNodes.map((n) => n.type)).toEqual([
      RootNodeType.Training,
      RootNodeType.Training,
      RootNodeType.TrainingSessionCurrentNode,
    ]);
    expect(imported.trainingLineCount()).toEqual(book.trainingLineCount());
    expect(imported.trainingSessionResumeData?.rootNodesStarted).toEqual([
      startedId,
    ]);

    // Resuming should continue with the started game, then only the other game
    const resumed = imported.getOrCreateTraining(settings, "MyBook.pgn");
    expect(resumed.currentRootNode!.id).toEqual(startedId);
    expect(resumed.rootNodesToGo.map((n) => n.id)).toEqual(
      book.rootNodes.filter((n) => n.id != startedId).map((n) => n.id),
    );
  });
});
