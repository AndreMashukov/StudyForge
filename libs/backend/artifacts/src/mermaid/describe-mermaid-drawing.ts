import type mermaid from 'mermaid';

type MermaidDb = Awaited<
  ReturnType<typeof mermaid.mermaidAPI.getDiagramFromText>
>['db'];

/** What a reader can read in a diagram. Node IDs, tooltips, shapes, colors and line thickness are left out. */
export interface IMermaidDrawing {
  /** Boxes, groups and participants. `group` is the index of the box around this one. */
  boxes: { text: string; details: string[]; group?: number }[];
  /** Arrows, relationships and messages. `from` and `to` are box indexes. */
  links: { text: string; style: string; from?: number; to?: number }[];
  /** Whether the links are drawn in the listed order, as in a sequence diagram. */
  ordered: boolean;
}

/** Flowcharts, class, state and ER diagrams. */
interface IGraphDb {
  getData(): {
    nodes: {
      id: string;
      label?: string;
      /** ER diagrams draw the alias in place of the entity name. */
      alias?: string;
      parentId?: string;
      annotations?: string[];
      members?: object[];
      methods?: object[];
      attributes?: object[];
    }[];
    edges: {
      start?: string;
      end?: string;
      label?: string;
      arrowTypeStart?: string;
      arrowTypeEnd?: string;
      /** Flowcharts also put the thickness of a line here. */
      pattern?: string;
      startLabelRight?: string;
      endLabelLeft?: string;
    }[];
  };
}

interface ISequenceDb {
  getActors(): Map<string, { description: string }>;
  getMessages(): {
    from?: string;
    to?: string;
    message?: string | object;
    type?: number;
    placement?: number;
  }[];
}

function isGraphDb(db: object): db is IGraphDb {
  return 'getData' in db;
}

function isSequenceDb(db: object): db is ISequenceDb {
  return 'getActors' in db;
}

/** Read the visible content of a parsed diagram. */
export function describeMermaidDrawing(
  db: MermaidDb,
): IMermaidDrawing | undefined {
  if (isGraphDb(db)) {
    const { nodes, edges } = db.getData();
    const visibleEdges = edges.filter(({ pattern }) => pattern !== 'invisible');
    const positions = new Map(nodes.map(({ id }, index) => [id, index]));
    return {
      boxes: nodes.map((node) => ({
        text: node.alias || node.label || '',
        details: [
          node.annotations,
          node.members,
          node.methods,
          node.attributes,
        ].flatMap((list) => (list ?? []).map((item) => JSON.stringify(item))),
        group: positions.get(node.parentId ?? ''),
      })),
      links: visibleEdges.map((edge) => ({
        text: edge.label ?? '',
        style: JSON.stringify([
          edge.arrowTypeStart,
          edge.arrowTypeEnd,
          edge.pattern === 'thick' ? 'normal' : edge.pattern,
          edge.startLabelRight,
          edge.endLabelLeft,
        ]),
        from: positions.get(edge.start ?? ''),
        to: positions.get(edge.end ?? ''),
      })),
      ordered: false,
    };
  }
  if (isSequenceDb(db)) {
    const actors = [...db.getActors()];
    const positions = new Map(actors.map(([id], index) => [id, index]));
    return {
      boxes: actors.map(([, { description }]) => ({
        text: description,
        details: [],
      })),
      links: db.getMessages().map(({ from, to, message, type, placement }) => ({
        text: typeof message === 'string' ? message : '',
        style: JSON.stringify([type, placement]),
        from: positions.get(from ?? ''),
        to: positions.get(to ?? ''),
      })),
      ordered: true,
    };
  }
  return undefined;
}
