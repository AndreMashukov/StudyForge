import { describe, expect, it } from 'vitest';
import { agentReferencedItemTypeSchema } from '@shared-types';
import {
  buildLibraryChangePlan,
  libraryChangeRequestSchema,
  matchesReviewedSteps,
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

describe('moving documents with artifacts', () => {
  it('includes secondary-source artifacts once and preserves all source IDs', () => {
    const shared: LibraryItem = {
      id: 'shared',
      itemType: 'flashcard',
      title: 'Shared',
      parentId: 'old',
      version: '1',
      primaryDocumentId: 'other',
      documentIds: ['other', 'math'],
    };
    const plan = buildLibraryChangePlan(
      libraryChangeRequestSchema.parse({
        folders: [{ key: 'math', name: 'Math Foundations', parentId: 'llms' }],
        moves: [{ itemType: 'document', id: 'math', newFolderKey: 'math' }],
        includeLinkedArtifacts: true,
      }),
      [
        folder('old', '/Old'),
        folder('llms', '/LLMs'),
        document('math', 'old'),
        document('other', 'old'),
        shared,
      ],
      () => 'math-folder',
    );
    expect(plan.steps.map(({ entry }) => [entry.operation, entry.id])).toEqual([
      ['create', 'math-folder'],
      ['move', 'math'],
      ['move', 'shared'],
    ]);
    expect(plan.steps.at(-1)?.item?.documentIds).toEqual(['other', 'math']);
    expect(shared.parentId).toBe('old');
  });
  it('requires a separate decision when shared artifacts have conflicting destinations', () => {
    const request = libraryChangeRequestSchema.parse({
      moves: [
        { itemType: 'document', id: 'a', destinationId: 'left' },
        { itemType: 'document', id: 'b', destinationId: 'right' },
      ],
      includeLinkedArtifacts: true,
    });
    expect(() =>
      buildLibraryChangePlan(
        request,
        [
          folder('old', '/Old'),
          folder('left', '/Left'),
          folder('right', '/Right'),
          document('a', 'old'),
          document('b', 'old'),
          {
            id: 'shared',
            title: 'Shared',
            itemType: 'quiz',
            parentId: 'old',
            version: '1',
            documentIds: ['a', 'b'],
          },
        ],
        () => '',
      ),
    ).toThrow('two destinations');
  });
});

describe('previews stored before documentIds was recorded', () => {
  const library = [folder('a', '/A'), folder('b', '/B')];
  const quiz: LibraryItem = {
    id: 'q1',
    itemType: 'quiz',
    title: 'Quiz',
    parentId: 'a',
    version: '1',
  };
  const request = libraryChangeRequestSchema.parse({
    moves: [{ itemType: 'quiz', id: 'q1', destinationId: 'b' }],
  });
  const stepsFor = (item: LibraryItem) =>
    buildLibraryChangePlan(request, [...library, item], () => '').steps;

  it('still matches when the item now reports its source documents', () => {
    const current = stepsFor({ ...quiz, documentIds: ['d1'] });
    expect(matchesReviewedSteps(stepsFor(quiz), current)).toBe(true);
  });

  it('rejects an edited item and changed source documents', () => {
    const edited = stepsFor({ ...quiz, version: '2', documentIds: ['d1'] });
    expect(matchesReviewedSteps(stepsFor(quiz), edited)).toBe(false);
    const reviewed = stepsFor({ ...quiz, documentIds: ['d1'] });
    const changed = stepsFor({ ...quiz, documentIds: ['d2'] });
    expect(matchesReviewedSteps(reviewed, changed)).toBe(false);
  });
});
