import { describe, expect, it } from 'vitest';
import { agentReferencedItemTypeSchema } from '@shared-types';
import {
  buildLibraryChangePlan,
  libraryChangeRequestSchema,
  type LibraryItem,
} from './library-change-plan';

const folder = (
  id: string,
  path: string,
  parentId: string | null = null,
): LibraryItem => ({
  id,
  itemType: 'directory',
  title: path.split('/').at(-1) ?? path,
  path,
  parentId,
  version: '',
});
const document = (id: string, parentId: string): LibraryItem => ({
  id,
  itemType: 'document',
  title: id,
  parentId,
  version: '1',
});

describe('library change preview', () => {
  const react = document('React basics', 'inbox');
  const folders = [folder('inbox', '/Inbox'), folder('web', '/Web')];
  const artifactTypes = agentReferencedItemTypeSchema.options.filter(
    (type) => type !== 'document' && type !== 'directory',
  );

  it('creates a destination in the plan and moves the matching document and six artifact types by ID', () => {
    const artifacts = artifactTypes.map(
      (itemType): LibraryItem => ({
        id: 'artifact',
        itemType,
        title: itemType,
        parentId: 'inbox',
        primaryDocumentId: react.id,
        version: '1',
      }),
    );
    const library = [...folders, react, ...artifacts];
    const request = libraryChangeRequestSchema.parse({
      folders: [{ key: 'react', name: 'React', parentId: 'web' }],
      moves: [react, ...artifacts, react].map(({ itemType, id }) => ({
        itemType,
        id,
        newFolderKey: 'react',
      })),
    });

    const plan = buildLibraryChangePlan(request, library, () => 'react-folder');

    expect(plan.steps[0]?.entry).toMatchObject({
      operation: 'create',
      to: '/Web/React',
    });
    expect(plan.steps.slice(1).map(({ entry }) => entry.itemType)).toEqual([
      'document',
      ...artifactTypes,
    ]);
    expect(
      plan.steps
        .slice(1)
        .every(
          ({ entry }) => entry.from === '/Inbox' && entry.to === '/Web/React',
        ),
    ).toBe(true);
    expect(
      artifacts.every(
        ({ parentId, primaryDocumentId }) =>
          parentId === 'inbox' && primaryDocumentId === react.id,
      ),
    ).toBe(true);
  });

  it('moves selected items out before deleting a tree and previews every primary-source cascade once', () => {
    const keep = document('Keep', 'child');
    const remove = document('Remove', 'child');
    const linked: LibraryItem = {
      id: 'artifact',
      itemType: 'matchQuiz',
      title: 'Cross-folder quiz',
      parentId: 'web',
      primaryDocumentId: remove.id,
      version: '1',
    };
    const library = [
      ...folders,
      folder('child', '/Inbox/Child', 'inbox'),
      keep,
      remove,
      linked,
    ];
    const request = libraryChangeRequestSchema.parse({
      moves: [{ itemType: 'document', id: keep.id, destinationId: 'web' }],
      deletes: [{ itemType: 'directory', id: 'inbox' }, linked],
    });

    expect(
      buildLibraryChangePlan(request, library, () => '').steps.map(
        ({ entry }) => [entry.operation, entry.id],
      ),
    ).toEqual([
      ['move', keep.id],
      ['delete', linked.id],
      ['delete', remove.id],
      ['delete', 'child'],
      ['delete', 'inbox'],
    ]);
  });

  it('rejects cycles and conflicting move and delete requests', () => {
    const library = [
      ...folders,
      react,
      folder('child', '/Inbox/Child', 'inbox'),
    ];
    const cycle = libraryChangeRequestSchema.parse({
      moves: [{ itemType: 'directory', id: 'inbox', destinationId: 'child' }],
    });
    const conflict = libraryChangeRequestSchema.parse({
      moves: [{ itemType: 'document', id: react.id, destinationId: 'web' }],
      deletes: [{ itemType: 'directory', id: 'web' }],
    });

    expect(() => buildLibraryChangePlan(cycle, library, () => '')).toThrow(
      'descendant',
    );
    expect(() => buildLibraryChangePlan(conflict, library, () => '')).toThrow(
      'also be deleted',
    );
  });
});
