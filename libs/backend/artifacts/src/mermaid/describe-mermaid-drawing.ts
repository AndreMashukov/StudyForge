import type mermaid from 'mermaid';

type MermaidDb = Awaited<
  ReturnType<typeof mermaid.mermaidAPI.getDiagramFromText>
>['db'];

/** Flowcharts, class, state and ER diagrams. */
interface IGraphDb {
  getData(): { nodes: { id: string; alias?: string }[]; edges: object[] };
}

interface ISequenceDb {
  getActors(): Map<string, object>;
  getCreatedActors(): Map<string, number>;
  getDestroyedActors(): Map<string, number>;
  getMessages(): object[];
}

/** Properties that readers do not see, or that only set colors and fonts. */
const HIDDEN = new Set([
  'id',
  'domId',
  'isUserDefinedId',
  'labelType',
  'link',
  'linkTarget',
  'haveCallback',
  'tooltip',
  'style',
  'styles',
  'classes',
  'labelStyle',
  'cssClasses',
  'cssStyles',
  'cssCompiledStyles',
]);

/** Properties that point to nodes or participants by ID. */
const REFERENCES = new Set([
  'parentId',
  'start',
  'end',
  'from',
  'to',
  'prevActor',
  'nextActor',
  'actorKeys',
]);

function isGraphDb(db: object): db is IGraphDb {
  return 'getData' in db;
}

function isSequenceDb(db: object): db is ISequenceDb {
  return 'getActors' in db;
}

function drawnParts(db: object): ReturnType<IGraphDb['getData']> | undefined {
  if (isGraphDb(db)) {
    const { nodes, edges } = db.getData();
    return {
      // An ER alias is drawn in place of the entity name.
      nodes: nodes.map((node) =>
        node.alias ? { ...node, label: node.alias } : node,
      ),
      edges,
    };
  }
  if (isSequenceDb(db)) {
    return {
      nodes: [...db.getActors()].map(([id, actor]) => ({
        ...actor,
        id,
        name: undefined, // The ID again. The description is drawn.
        created: db.getCreatedActors().get(id),
        destroyed: db.getDestroyedActors().get(id),
      })),
      edges: db.getMessages(),
    };
  }
  return undefined;
}

/**
 * Describe what a reader sees in a parsed diagram. Diagrams that look the same get the same
 * description, whatever their node IDs, tooltips and colors. An ID that is shown as the label
 * still counts.
 */
export function describeMermaidDrawing(db: MermaidDb): string | undefined {
  const parts = drawnParts(db);
  if (!parts) return undefined;
  const positions = new Map(parts.nodes.map(({ id }, index) => [id, index]));
  return JSON.stringify(
    [db.getDiagramTitle?.(), db.getDirection?.(), parts.nodes, parts.edges],
    (key, value) => {
      if (HIDDEN.has(key)) return undefined;
      if (!REFERENCES.has(key)) return value;
      return [value].flat().map((id) => positions.get(id) ?? id);
    },
  );
}
