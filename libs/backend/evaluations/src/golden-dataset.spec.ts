import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARTIFACT_GOLDEN_DATASET,
  type IArtifactGoldenCase,
} from '@shared-types/artifact-golden-cases';

const fixture = vi.hoisted(() => {
  interface IExample {
    id: string;
    inputs?: object;
    outputs?: object;
    metadata?: object;
    split?: string;
  }
  interface IRecord {
    /** Unset once the example is taken out of the dataset. */
    current?: IExample;
    /** What earlier versions of the dataset still hold. */
    history: IExample[];
  }
  const failure = (status: number) =>
    Object.assign(new Error(`status ${status}`), { status });

  const datasets = new Map<string, { id: string }>();
  const records = new Map<string, IRecord>();
  const calls: string[] = [];
  const options: { fetchOptions?: { signal?: AbortSignal } }[] = [];
  const state: { isDown: boolean; beforeCall?: (name: string) => void } = {
    isDown: false,
  };
  /** Answers like the real service did when it was asked about removed and unknown examples. */
  class Client {
    constructor(config: { fetchOptions?: { signal?: AbortSignal } }) {
      options.push(config);
    }
    private record(name: string) {
      state.beforeCall?.(name);
      calls.push(name);
      if (state.isDown) throw failure(503);
    }
    async hasDataset({ datasetName }: { datasetName: string }) {
      this.record('hasDataset');
      return datasets.has(datasetName);
    }
    async readDataset({ datasetName }: { datasetName: string }) {
      this.record('readDataset');
      return datasets.get(datasetName);
    }
    async createDataset(name: string) {
      this.record('createDataset');
      if (datasets.has(name)) throw failure(409);
      datasets.set(name, { id: `id of ${name}` });
      return datasets.get(name);
    }
    async createExample(example: IExample) {
      this.record('createExample');
      if (records.has(example.id)) throw failure(409);
      records.set(example.id, { current: example, history: [example] });
    }
    async updateExample(example: IExample) {
      this.record('updateExample');
      const record = records.get(example.id);
      if (!record) throw failure(404);
      record.current = example;
      record.history.push(example);
    }
    async deleteExample(id: string) {
      this.record('deleteExample');
      const record = records.get(id);
      if (!record?.current) throw failure(404);
      record.current = undefined;
    }
    async deleteExamples(ids: string[], { hardDelete = false } = {}) {
      this.record(hardDelete ? 'eraseExamples' : 'deleteExamples');
      for (const id of ids) {
        const record = records.get(id);
        if (record && hardDelete) record.history = [];
      }
    }
  }

  /** One document, whose every change is an event that has yet to be delivered. */
  let data: object | undefined;
  let events = 0;
  const write = (next: object | undefined) => {
    data = next;
    events++;
  };
  const ref = {
    get: async () => {
      const seen = data;
      return {
        exists: seen !== undefined,
        data: () => seen,
        get: (field: string) => seen && Reflect.get(seen, field),
      };
    },
    update: async (changes: object) => {
      if (!data) throw failure(5);
      write({ ...data, ...changes });
    },
  };
  const db = {
    collection: () => ({ doc: () => ref }),
    runTransaction: async (handler: (transaction: object) => unknown) =>
      handler({ get: () => ref.get(), delete: () => write(undefined) }),
  };
  return {
    datasets,
    records,
    calls,
    options,
    state,
    Client,
    db,
    write,
    read: () => data,
    takeEvent: () => events > 0 && events-- > 0,
    logged: vi.fn(),
    reset: () => {
      datasets.clear();
      records.clear();
      calls.length = 0;
      options.length = 0;
      state.isDown = false;
      state.beforeCall = undefined;
      data = undefined;
      events = 0;
    },
  };
});
vi.mock('langsmith', () => ({ Client: fixture.Client }));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => fixture.db,
}));
vi.mock('firebase-functions/v2', () => ({
  logger: { error: fixture.logged },
}));

import { GOLDEN_SYNC_TIMEOUT_SECONDS, syncGoldenCase } from './golden-dataset';

const goldenCase: IArtifactGoldenCase = {
  artifactKind: 'diagramQuiz',
  userId: 'learner',
  recordId: 'record-1',
  lessonKeys: ['document-1'],
  evaluationId: 'evaluation',
  quizTitle: 'Caching',
  questionIndex: 2,
  generationModel: 'generator',
  content: {
    question: {
      question: 'Which path does the request take?',
      diagrams: ['a', 'b', 'c', 'd'],
      correctAnswer: 1,
    },
    lessons: [
      {
        title: 'Caches',
        content: '<h1>Caches</h1><p>A cache keeps <b>copies</b>.</p>',
        contentFormat: 'html',
      },
      { title: 'Queues', content: '# Queues', contentFormat: 'markdown' },
    ],
    instructions: 'Use short labels.',
  },
  split: 'dev',
  label: {
    rightOptions: ['C'],
    tooEasyOptions: ['D'],
    giveawayOptions: [],
    badHint: false,
    breaksInstructions: false,
    unclearQuestion: false,
    note: 'The key is wrong.',
  },
  checks: { source_grounding: 'fail', distractor_quality: 'fail' },
  labeledBy: 'admin',
  labeledAt: '2026-12-28T10:00:00.000Z',
  version: 'version 0',
};

/** What the admin app does. */
function save(note: string, minute: number, changes = {}) {
  fixture.write({
    ...goldenCase,
    label: { ...goldenCase.label, note, ...changes },
    labeledAt: `2026-12-28T10:${minute}:00.000Z`,
    version: `version ${minute}`,
  });
}
/** Another label can put this question in another split. */
const move = (split: IArtifactGoldenCase['split']) =>
  fixture.write({ ...fixture.read(), split, version: `moved to ${split}` });
const remove = () =>
  fixture.write({ ...fixture.read(), removedAt: '2026-12-28T12:00:00.000Z' });

/** What the trigger does. */
const deliver = () => syncGoldenCase('case', 'key');
/** Delivers all events, and those of the changes that this causes. Fails if they never end. */
async function settle() {
  for (let i = 0; fixture.takeEvent(); i++) {
    if (i > 10) throw new Error('The events never end');
    await deliver();
  }
}

const dataset = () =>
  [...fixture.records.values()].flatMap(({ current }) => current ?? []);
const notes = () => dataset().map(({ outputs }) => outputs);
/** Everything that any version of the dataset holds. */
const everStored = () =>
  JSON.stringify([...fixture.records.values()].map(({ history }) => history));

beforeEach(() => {
  fixture.reset();
  fixture.logged.mockClear();
});

describe('syncGoldenCase', () => {
  it('copies a new label with the lesson text that the graders get', async () => {
    save('New.', 10);
    await settle();
    expect(fixture.datasets.has(ARTIFACT_GOLDEN_DATASET)).toBe(true);
    expect(dataset()).toEqual([
      {
        id: expect.stringMatching(
          /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
        ),
        dataset_id: `id of ${ARTIFACT_GOLDEN_DATASET}`,
        inputs: {
          question: goldenCase.content.question,
          lesson: {
            title: 'Caches + Queues',
            content: '# Caches A cache keeps copies .\n\n---\n\n# Queues',
          },
          instructions: 'Use short labels.',
        },
        outputs: {
          ...goldenCase.label,
          note: 'New.',
          checks: goldenCase.checks,
        },
        metadata: {
          caseId: 'case',
          quizTitle: 'Caching',
          questionIndex: 2,
          generationModel: 'generator',
          labeledAt: '2026-12-28T10:10:00.000Z',
        },
        split: 'dev',
      },
    ]);
    expect(fixture.read()).toMatchObject({
      syncedVersion: 'version 10',
    });
  });

  it('keeps everything that leads to an account out of LangSmith', async () => {
    save('New.', 10);
    await settle();
    for (const id of [
      'learner',
      'record-1',
      'document-1',
      'admin',
      'evaluation',
    ])
      expect(everStored()).not.toContain(id);
  });

  it('does nothing when an event is delivered twice', async () => {
    save('New.', 10);
    await settle();
    fixture.calls.length = 0;
    await deliver();
    expect(fixture.calls).toEqual([]);
  });

  it('updates the same example when the label changes', async () => {
    save('Before.', 10);
    await settle();
    save('After.', 20);
    await settle();
    expect(notes()).toMatchObject([{ note: 'After.' }]);
    expect(fixture.read()).toMatchObject({
      syncedVersion: 'version 20',
    });
  });

  it('moves an example whose split changes', async () => {
    save('New.', 10);
    move('test');
    await settle();
    move('dev');
    await settle();
    expect(dataset()).toMatchObject([{ split: 'dev' }]);
    expect(fixture.read()).toMatchObject({ syncedVersion: 'moved to dev' });
  });

  it('leaves a question out, and erases its copy, while the labeler cannot tell', async () => {
    save('Sure.', 10);
    await settle();
    save('Unsure.', 20, { rightOptions: null });
    await settle();
    expect(dataset()).toEqual([]);
    expect(everStored()).toBe('[[]]');
    expect(fixture.read()).toMatchObject({
      syncedVersion: 'version 20',
    });
    save('Sure again.', 30);
    await settle();
    expect(notes()).toMatchObject([{ note: 'Sure again.' }]);
  });

  it('erases a removed question before it forgets the case', async () => {
    save('New.', 10);
    await settle();
    remove();
    await settle();
    expect(dataset()).toEqual([]);
    expect(everStored()).toBe('[[]]');
    expect(fixture.read()).toBeUndefined();
  });

  it('copies a question that is labeled again after its removal', async () => {
    save('First.', 10);
    await settle();
    remove();
    await settle();
    save('Second.', 20);
    await settle();
    expect(notes()).toMatchObject([{ note: 'Second.' }]);
    expect(everStored()).not.toContain('First.');
  });

  it('brings back an example that someone deleted in LangSmith', async () => {
    save('Before.', 10);
    await settle();
    const [record] = fixture.records.values();
    record.current = undefined;
    save('After.', 20);
    await settle();
    expect(notes()).toMatchObject([{ note: 'After.' }]);
  });
});

describe('syncGoldenCase when something goes wrong', () => {
  it('fails while LangSmith is down, so that the event is retried', async () => {
    save('New.', 10);
    fixture.state.isDown = true;
    await expect(settle()).rejects.toThrow('503');
    expect(fixture.read()).not.toHaveProperty('syncedVersion');
    fixture.state.isDown = false;
    await deliver();
    expect(notes()).toMatchObject([{ note: 'New.' }]);
  });

  it('remembers a removal that never got through, so that it can be repeated', async () => {
    save('New.', 10);
    await settle();
    remove();
    fixture.state.isDown = true;
    await expect(settle()).rejects.toThrow('503');
    expect(fixture.read()).toMatchObject({ removedAt: expect.any(String) });
    // The event is given up after a day.
    fixture.state.isDown = false;
    remove();
    await settle();
    expect(everStored()).toBe('[[]]');
    expect(fixture.read()).toBeUndefined();
  });

  it('keeps a label that is saved while the previous one is being removed', async () => {
    save('First.', 10);
    await settle();
    remove();
    fixture.state.beforeCall = (name) => {
      if (name !== 'eraseExamples') return;
      fixture.state.beforeCall = undefined;
      save('Second.', 20);
    };
    await settle();
    expect(notes()).toMatchObject([{ note: 'Second.' }]);
    expect(fixture.read()).toMatchObject({
      syncedVersion: 'version 20',
    });
  });

  it('finishes a removal that is asked for again while it is running', async () => {
    save('New.', 10);
    await settle();
    remove();
    fixture.state.beforeCall = (name) => {
      if (name !== 'eraseExamples') return;
      fixture.state.beforeCall = undefined;
      remove();
    };
    await deliver();
    expect(fixture.read()).toBeUndefined();
  });

  it('copies the newest label when it changes during a run', async () => {
    save('Old.', 10);
    fixture.state.beforeCall = (name) => {
      if (name !== 'createExample') return;
      fixture.state.beforeCall = undefined;
      save('New.', 20);
    };
    await settle();
    expect(notes()).toMatchObject([{ note: 'New.' }]);
  });

  it('notices a split that changes during a run', async () => {
    save('New.', 10);
    move('test');
    fixture.state.beforeCall = (name) => {
      if (name !== 'createExample') return;
      fixture.state.beforeCall = undefined;
      move('dev');
    };
    await settle();
    expect(dataset()).toMatchObject([{ split: 'dev' }]);
  });

  it('removes a copy that arrived late, when the failed event is retried', async () => {
    save('New.', 10);
    await settle();
    const late = new Map(fixture.records);
    fixture.records.clear();
    remove();
    await settle();
    for (const [id, record] of late) fixture.records.set(id, record);
    await deliver();
    expect(dataset()).toEqual([]);
  });

  it('gives up on LangSmith before its own time limit', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    save('New.', 10);
    await settle();
    // The client can wait up to 16 seconds before it notices the deadline.
    expect(timeout.mock.calls[0][0]).toBeLessThan(
      (GOLDEN_SYNC_TIMEOUT_SECONDS - 20) * 1000,
    );
    expect(fixture.options[0].fetchOptions?.signal).toBe(
      timeout.mock.results[0].value,
    );
    timeout.mockRestore();
  });

  it('reports a malformed case without retrying it, and can still remove it', async () => {
    fixture.write({ ...goldenCase, split: 'neither' });
    await settle();
    expect(fixture.logged).toHaveBeenCalledOnce();
    expect(fixture.calls).toEqual([]);
    remove();
    await settle();
    expect(fixture.read()).toBeUndefined();
  });
});
