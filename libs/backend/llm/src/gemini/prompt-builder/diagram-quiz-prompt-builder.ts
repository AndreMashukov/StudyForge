import { selectDiagramQuizSourcePassages } from '../../llm/diagram-quiz-source-passages';
import { ScrapedContent } from '@shared-types';
import { MAX_VISIBLE_LABEL_CHARS } from '@shared-types/mermaid-label-tooltips';
import {
  buildQuizHintFieldInstruction,
  buildQuizHintJsonRule,
  buildQuizHintExampleLine,
} from './quiz-hint-prompt-builder';
import { buildQuizMathInstruction } from './quiz-math-prompt-builder';

/**
 * Prompt builder for diagram quizzes: each answer option is a Mermaid diagram.
 */
export class DiagramQuizPromptBuilder {
  static buildDiagramQuizPrompt(
    content: ScrapedContent,
    additionalPrompt?: string
  ): string {
    if (additionalPrompt?.trim()) {
      return this.buildFromCustomRules(content, additionalPrompt);
    }
    return this.buildDefaultPrompt(content);
  }

  private static buildFromCustomRules(
    content: ScrapedContent,
    customRules: string
  ): string {
    const contentSection = this.formatContentSection(content);
    const distribution = this.getCorrectAnswerPlacementRules();
    const syntaxRules = this.getDiagramSyntaxRules();
    const jsonRules = this.getJsonFormatRules();
    const example = this.getExampleStructure();
    // Always include the mandatory syntax rules even when custom rules replace the base instructions,
    // so diagram syntax constraints are never silently dropped.
    return `${customRules}

${syntaxRules}

${this.getHintRulesExcerpt()}

${contentSection}

${distribution}

${jsonRules}

${example}

${this.getFinalInstructions()}`;
  }

  private static buildDefaultPrompt(content: ScrapedContent): string {
    const base = this.getBaseInstructions();
    const contentSection = this.formatContentSection(content);
    const distribution = this.getCorrectAnswerPlacementRules();
    const jsonRules = this.getJsonFormatRules();
    const example = this.getExampleStructure();
    return `${base}

${contentSection}

${distribution}

${jsonRules}

${example}

${this.getFinalInstructions()}`;
  }

  private static getBaseInstructions(): string {
    return `You are an expert educator. Generate a **diagram quiz**: each multiple-choice question has **exactly four answer options**, and **each option is a Mermaid diagram** (not plain text).

The learner must identify which diagram correctly represents a concept from the source material. Three diagrams should be **plausible but wrong** (wrong structure, wrong flow, or wrong labels). One diagram must be **correct**.

${this.getDiagramSyntaxRules()}

${this.getHintRulesExcerpt()}`;
  }

  /**
   * Public excerpt used by the planning, one-shot and refine prompts. Without
   * it, most hints gave the answer away.
   */
  static getHintRulesExcerpt(): string {
    return `**HINTS (apply on top of any domain rule):**
- The hint says what to think about, not what is true. It never states or rephrases what the correct diagram shows, lists steps or their order, or names what separates the correct option from a wrong one.
- A reader who has not studied the material must not be able to rule out any option from the stem and the hint. The hint must be true and must not lead towards a wrong option.`;
  }

  private static getDiagramSyntaxRules(): string {
    return DiagramQuizPromptBuilder.getDiagramSyntaxRulesExcerpt();
  }

  /** Public excerpt used by diagram quiz agent repair prompts. */
  static getDiagramSyntaxRulesExcerpt(): string {
    return `**SEALED DIAGRAM SYNTAX RULES (override any domain rule above):**
- Use only: \`flowchart\` / \`graph\`, \`sequenceDiagram\`, \`classDiagram\`, or \`erDiagram\`.
- **BANNED diagram types** (will fail to render): \`mindmap\`, \`timeline\`, \`gantt\`, \`pie\`, \`gitGraph\`, \`journey\`, \`sankey\`, \`xychart\`, \`block\`, \`packet\`, \`kanban\`, \`architecture\`. Do NOT use any of these.
- Keep each diagram **compact**: at most ~12 nodes or participants per diagram so it renders reliably.
- **No markdown code fences** inside JSON string values — put raw Mermaid source with newline characters escaped as needed.
- Prefer plain bracket labels without quotes: \`User[User Request]\`, \`Agent[LlmAgent]\`.
- **NEVER** wrap Mermaid node labels in single quotes (\`Node['Label']\`, \`Node[''Label'']\`). Mermaid does not treat \`'\` as a string delimiter — single quotes render literally and break escaping.
- For **erDiagram** relationship labels (text after \`:\`), use bare identifiers only — **never** quote column or field names. Example: \`users ||--o{ documents : parent_id\`, not \`users ||--o{ documents : 'parent_id'\`.
- **NEVER** use forward slashes (\`/\`) inside square-bracket node labels. \`[/text]\` triggers Mermaid trapezoid syntax and causes a lexical error. Write \`[text]\` or use parentheses \`(text)\` instead.
- **NEVER** use backslashes (\`\\\\\`) inside square-bracket node labels for the same reason.
- **NEVER** use \`@\` inside square-bracket node labels — it is a reserved Mermaid token and causes a parse error. Write the word out instead.
- If a label must contain a special character (\`/\`, \`\\\\\`, \`@\`, \`#\`, \`&\`, \`=\`), quote it with **double quotes** inside the brackets: e.g. \`A["@mention"]\`, \`B["/path"]\`, \`cfg["include_contents=none"]\`. Do not nest quotes inside the label — rephrase instead.
- **NEVER** use spaces in \`subgraph\` IDs. Always use camelCase/snake_case for the ID and put the display label in **square brackets**: \`subgraph topFrame["Top Frame"]\`. Do NOT use parentheses for subgraph labels — \`subgraph Init ('1D DP Array')\` is INVALID syntax; use \`subgraph initArray["1D DP Array"]\` instead.
- **NEVER** use a colon (\`:\`) inside a parenthesis-style node label \`(text)\` — colons inside \`()\` confuse the Mermaid lexer. Use a dash or spell it out: \`(Size - Capacity plus 1)\` instead of \`(Size: Capacity + 1)\`.
- **NEVER** put a bare negative number directly inside a circle node \`((text))\`. \`A((-1))\` causes a parse error because Mermaid tokenizes \`(-\` as an operator. **Always quote it**: \`A(("-1"))\`.
- **Visual styling is encouraged**: use \`style\` / \`classDef\` with a shared neutral palette (e.g. \`fill:#2b6cb0,color:#fff\`) and use neutral icons only when their placement and meaning are consistent across all options. Omit them when parity is difficult.
- Apply the **same color palette** across all four diagrams in each question. Never use semantic green, red, or blue to mark correct vs incorrect options.
- When setting \`fill:\`, always set \`color:\` explicitly for readable contrast.
- Each of the four diagrams for a question should be **visually comparable** (same diagram type when possible) so the question tests understanding, not diagram style.
- Do not make the correct answer the only diagram with more nodes, subgraphs, labels, or arrows. All four options should use the same scaffold and be within about 1-2 structural lines of each other.
- For \`sequenceDiagram\`, do **not** emit \`style\` / \`classDef\` / \`class\` lines — Mermaid rejects them there. Keep sequence options balanced with participants and messages only.
- For \`classDiagram\`, assign named styles using \`cssClass "Reader,Writer" neutral\` after a \`classDef neutral fill:#2b6cb0,color:#fff\` definition. Never use the flowchart assignment \`class Reader,Writer neutral\` in a class diagram. Keep ordinary declarations such as \`class Reader\` and relationships intact.
- Keep every node label within 2 to 4 words and ${MAX_VISIBLE_LABEL_CHARS} characters, including spaces and emojis. Longer labels are cut on screen. Drop filler words, or move detail to another node or an arrow label in all four options.
- Learners see one option at a time, so options that are almost the same look like duplicates. Any two of the four options must differ in at least two visible labels, or in which nodes their arrows connect. One changed word is not enough. Node IDs, node order, shapes, colors, line thickness and layout direction do not count as differences.
- Keep labels neutral, without success or failure symbols. Do not emit \`click\` directives, links, answer labels, or comments that identify distractors.`;
  }

  private static formatContentSection(content: ScrapedContent): string {
    return `**SOURCE TITLE:** ${content.title}
${content.author ? `**AUTHOR:** ${content.author}` : ''}

**SOURCE CONTENT:**
${content.content}

**TASK:**
Create **5 to 8** questions. For each question, output **exactly 4** Mermaid diagrams in array \`diagrams\` (indices 0–3 = A–D), **correctAnswer** (always 0, see below), and:
${buildQuizHintFieldInstruction('Ask what each part needs before it can act.')}`;
  }

  /**
   * The model always puts the correct diagram first. The server shuffles option
   * order after generation (see answer-option-shuffle.ts), so the answer key
   * cannot drift away from the diagram it names.
   */
  private static getCorrectAnswerPlacementRules(): string {
    return `**CORRECT ANSWER PLACEMENT (MANDATORY):**
- For EVERY question, the FIRST option (index 0) MUST be the factually correct one, and \`correctAnswer\` MUST be 0.
- Options at index 1, 2 and 3 are the plausible but wrong distractors.
- Do NOT vary the position of the correct option. The application shuffles option order after generation.`;
  }

  private static getJsonFormatRules(): string {
    return `**JSON RULES:**
- Return **only** valid JSON. No markdown outside the JSON.
- **No backticks** in any string value.
- **No unescaped double quotes** inside string values.
- \`diagrams\` must be a string array of length **4** for every question — each string is full Mermaid source.
- \`correctAnswer\` is always 0 (\`diagrams[0]\` is the correct diagram).
- \`knowledge\` is required with \`subjectName\`, \`knowledgeDomainName\`, and \`topicTags\` (1-5 short strings).
${buildQuizHintJsonRule()}
${buildQuizMathInstruction({ scope: 'question-and-hint' })}`;
  }

  private static getExampleStructure(): string {
    return `**REQUIRED SHAPE:**
{
  "title": "Short title for the diagram quiz",
  "questions": [
    {
      "question": "Which diagram best shows X?",
      "diagrams": [
        "flowchart TD\\n  A-->B\\n  B-->C",
        "flowchart TD\\n  A-->C\\n  C-->B",
        "flowchart TD\\n  B-->A\\n  A-->C",
        "flowchart TD\\n  A-->D\\n  D-->E"
      ],
      "correctAnswer": 0,
      "knowledge": {
        "subjectName": "Concise subject tested by this question",
        "knowledgeDomainName": "Broader knowledge domain",
        "topicTags": ["specific-topic", "diagram-reasoning"]
      },
      ${buildQuizHintExampleLine('Think about what must already exist before the last step.')}
    },
    {
      "question": "Which diagram shows the correct stack state?",
      "diagrams": [
        "flowchart BT\\n  subgraph topFrame[\\"Top Frame\\"]\\n    A(op: -)\\n  end\\n  subgraph bottomFrame[\\"Bottom Frame\\"]\\n    B(op: +)\\n  end\\n  bottomFrame --> topFrame",
        "flowchart BT\\n  subgraph topFrame[\\"Top Frame\\"]\\n    A(op: +)\\n  end\\n  subgraph bottomFrame[\\"Bottom Frame\\"]\\n    B(op: -)\\n  end\\n  bottomFrame --> topFrame",
        "flowchart BT\\n  subgraph topFrame[\\"Top Frame\\"]\\n    A(op: +)\\n  end\\n  subgraph bottomFrame[\\"Bottom Frame\\"]\\n    B(op: -)\\n  end\\n  topFrame --> bottomFrame",
        "flowchart BT\\n  subgraph topFrame[\\"Top Frame\\"]\\n    A(op: -)\\n  end\\n  subgraph bottomFrame[\\"Bottom Frame\\"]\\n    B(op: +)\\n  end\\n  topFrame --> bottomFrame"
      ],
      "correctAnswer": 0,
      "knowledge": {
        "subjectName": "Stack state diagrams",
        "knowledgeDomainName": "Programming concepts",
        "topicTags": ["stack-frames", "mermaid-diagrams"]
      },
      ${buildQuizHintExampleLine('Think about which call has to return first.')}
    }
  ]
}`;
  }

  private static getFinalInstructions(): string {
    return `**FINAL CHECK:** Every question has exactly 4 diagrams, valid Mermaid, and a non-empty hint. Generate the JSON now:`;
  }

  /**
   * Phase 1: compact question plans without Mermaid diagram source.
   */
  static buildDiagramQuizQuestionPlanPrompt(
    content: ScrapedContent,
    additionalPrompt: string | undefined,
    questionCount: number,
    strict = false
  ): string {
    const distribution = this.getCorrectAnswerPlacementRules();
    const contentSection = this.formatContentSectionForPlans(content, questionCount);
    const customSection = additionalPrompt?.trim() ? `${additionalPrompt.trim()}\n\n` : '';
    const strictSection = strict
      ? `\n\n**STRICT MODE:** Your previous answer did not match the required shape. Return ONLY valid JSON, with no markdown fences. Each \`optionPlans\` array must hold exactly 4 different strings: the correct option, then 3 wrong options. Stop after the fourth. Never repeat an option.`
      : '';

    return `${customSection}${this.getBaseInstructionsForPlans()}

${contentSection}

${distribution}

${this.getQuestionPlanJsonRules()}

${this.getQuestionPlanExample(questionCount)}${strictSection}

Generate the JSON now:`;
  }

  /**
   * Phase 2: Mermaid diagrams for a batch of already-planned questions.
   */
  static buildDiagramQuizDiagramBatchPrompt(params: {
    content: ScrapedContent;
    title: string;
    questions: Array<{
      index: number;
      question: string;
      correctAnswer: number;
      optionPlans: [string, string, string, string];
    }>;
    strict?: boolean;
  }): string {
    const strictSection = params.strict
      ? `\n**STRICT MODE:** Return ONLY valid JSON. Keep each diagram compact (~8 nodes max). No markdown fences.\n`
      : '';
    const questionBlocks = params.questions
      .map((item) => {
        const labels = ['A', 'B', 'C', 'D'];
        const optionLines = item.optionPlans
          .map((plan, optionIndex) => `    - Option ${labels[optionIndex]} (index ${optionIndex}): ${plan}`)
          .join('\n');
        const sourcePassages = selectDiagramQuizSourcePassages(params.content.content, [item.question, ...item.optionPlans].join(' '));
        return `Question index ${item.index}:
  Prompt: ${item.question}
  Correct answer index: ${item.correctAnswer}
  Option plans:
${optionLines}
  Relevant source passages (evidence only): ${JSON.stringify(sourcePassages)}`;
      })
      .join('\n\n');

    return `${this.getDiagramSyntaxRules()}${strictSection}

**SOURCE TITLE:** ${params.content.title}

**QUIZ TITLE:** ${params.title}

**TASK:** For each question below, output exactly 4 Mermaid diagram strings in array \`diagrams\` (indices 0–3).
The diagram at \`correctAnswer\` must be factually correct per the source; the other three must be plausible but wrong.
Ground each correct relationship, direction, and label in the source passages for that question. Follow the option plans and draw every change they name. Do NOT repeat the question text inside the diagram unless needed as a short label.
All four diagrams for a question must be balanced: same diagram type, same visual scaffold, similar node/edge count, and similar label density. Do not make the correct answer longer or more detailed than the distractors; wrong options should be created by changing at least two labels, or the direction or targets of arrows, inside the same-sized scaffold. Keep every option within about 1-2 structural lines of the others. Keep decorative icons and emphasis consistent across options, or omit them. Make every distractor a believable mistake about the same scenario and concept. Reversing arrows is a factual difference only where the question or source establishes their direction.

${questionBlocks}

${this.getDiagramBatchJsonRules()}

${this.getDiagramBatchExample()}

Generate the JSON now:`;
  }

  private static getBaseInstructionsForPlans(): string {
    return `You are an expert educator planning a **diagram quiz**.
Each future question will have four Mermaid diagram answer options. In this step, plan the questions only — **do not** output Mermaid source code.

For each question provide:
- \`question\`: the stem shown to the learner
- \`correctAnswer\`: always 0 (\`optionPlans[0]\` is the correct option)
- \`optionPlans\`: array of exactly 4 short strings describing what each diagram option should depict
- \`hint\`: short non-spoiler clue
- \`knowledge\`: subjectName, knowledgeDomainName, topicTags (1–5 strings)

**OPTION PLAN BALANCE (MANDATORY):**
- All four \`optionPlans\` must describe the **same scaffold size** (same nodes/participants/subgraphs).
- Wrong options must differ by label, arrow direction, routing target, or relationship — not by omitting major branches or adding unique extra detail.
- Start each wrong option plan with its kind of mistake, and name every change as [wrong label] for [right label]:
  - "Two wrong labels: ..." replaces at least two labels.
  - "Wrong arrows: ..." keeps the labels, but reverses, reorders or reconnects arrows or messages.
  - "Wrong label and arrows: ..." does both.
- Never plan a wrong option with only one changed label. Learners see one option at a time and would take it for a duplicate. If the tested fact is a single value, also change what follows from it, such as the next state or the result.
- Use different mistakes in the three wrong options, so that they also differ from each other in two labels or in the arrows.
- Labels have 2 to 4 words and at most ${MAX_VISIBLE_LABEL_CHARS} characters. Longer labels are cut on screen.
- Ground the keyed option in source facts. If an answer would need outside knowledge, ask about a relationship the source establishes.
- Use plausible near-misses within the tested concept. State how to read arrows if direction determines the answer. For association questions, change a factual pairing instead of reversing arrows.
- Never plan a distractor as "missing node/branch" or "extra branch" unless every option keeps the same node count and only the connection/label is wrong.

${this.getHintRulesExcerpt()}`;
  }

  private static formatContentSectionForPlans(
    content: ScrapedContent,
    questionCount: number
  ): string {
    return `**SOURCE TITLE:** ${content.title}
${content.author ? `**AUTHOR:** ${content.author}` : ''}

**SOURCE CONTENT:**
${content.content}

**TASK:** Create exactly **${questionCount}** questions. Do NOT include a \`diagrams\` field in this response.`;
  }

  private static getQuestionPlanJsonRules(): string {
    return `**JSON RULES:**
- Return **only** valid JSON. No markdown outside the JSON.
- **No backticks** in any string value.
- **No unescaped double quotes** inside string values.
- \`optionPlans\` must be a string array of length **4**.
- \`correctAnswer\` is always 0 (\`optionPlans[0]\` describes the correct diagram).
- \`hint\` is a required non-empty string.
- \`knowledge\` is required with \`subjectName\`, \`knowledgeDomainName\`, and \`topicTags\`.
${buildQuizHintJsonRule()}
${buildQuizMathInstruction({ scope: 'question-and-hint' })}`;
  }

  private static getQuestionPlanExample(questionCount: number): string {
    return `**REQUIRED SHAPE:**
{
  "title": "Short title for the diagram quiz",
  "questions": [
    {
      "question": "Which diagram best shows X?",
      "correctAnswer": 0,
      "optionPlans": [
        "Correct: [Start] to [First Result] to [Final State]",
        "Two wrong labels: [Other Result] for [First Result], [Other State] for [Final State]",
        "Wrong arrows: [Start] to [Final State] to [First Result]",
        "Wrong label and arrows: [Late Result] for [First Result], placed before [Start]"
      ],
      "knowledge": {
        "subjectName": "Concise subject tested by this question",
        "knowledgeDomainName": "Broader knowledge domain",
        "topicTags": ["specific-topic", "diagram-reasoning"]
      },
      ${buildQuizHintExampleLine('Ask what each step needs before it can start.')}
    }
  ]
}

Return exactly ${questionCount} items in \`questions\`.`;
  }

  private static getDiagramBatchJsonRules(): string {
    return `**JSON RULES:**
- Return **only** valid JSON. No markdown outside the JSON.
- Top-level object with \`questions\` array only.
- Each item must include \`index\` (the question index from the prompt) and \`diagrams\` (string array length 4).
- Each diagram string is raw Mermaid source with newlines escaped as needed.
- **No backticks** inside JSON string values.`;
  }

  private static getDiagramBatchExample(): string {
    return `**REQUIRED SHAPE:**
{
  "questions": [
    {
      "index": 0,
      "diagrams": [
        "flowchart TD\\n  A[Start] --> B[First Result]\\n  B --> C[Final State]",
        "flowchart TD\\n  A[Start] --> B[Other Result]\\n  B --> C[Other State]",
        "flowchart TD\\n  A[Start] --> C[Final State]\\n  C --> B[First Result]",
        "flowchart TD\\n  B[Late Result] --> A[Start]\\n  A --> C[Final State]"
      ]
    }
  ]
}`;
  }
}
