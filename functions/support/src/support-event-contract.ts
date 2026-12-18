import Ajv2020, { type ErrorObject, type ValidateFunction } from 'ajv/dist/2020';
import contract from '../contracts/support-events.schema.json';

// The schema is vendored from sf-workspace/contracts/support-events by sync.py.
// Edit the canonical copy there, never this one.

type SchemaNode = Record<string, unknown>;

function isSchemaNode(value: unknown): value is SchemaNode {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The contract with every event and nested object closed to fields it does not
 * list. Tests use it so a producer cannot add or rename a field without
 * changing the contract. At runtime extra fields are tolerated, so either
 * side can deploy first when a field is added.
 */
function closeObjects(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(closeObjects);
  if (!isSchemaNode(node)) return node;
  const closed: SchemaNode = {};
  for (const [key, value] of Object.entries(node)) {
    closed[key] = closeObjects(value);
  }
  if (isSchemaNode(node.properties) && !('additionalProperties' in node)) {
    closed.additionalProperties = false;
  }
  return closed;
}

function strictContract(): SchemaNode {
  // The root only lists v and event_type; each event's own fields are
  // checked by its definition, so the root stays open.
  return { ...contract, $defs: closeObjects(contract.$defs) };
}

function compile(schema: SchemaNode): ValidateFunction {
  // strictTypes is off because the contract uses nullable unions such as
  // ["string", "null"], which are standard JSON Schema.
  return new Ajv2020({ allErrors: true, strictTypes: false }).compile(schema);
}

interface IContractValidators {
  open?: ValidateFunction;
  strict?: ValidateFunction;
}

const validators: IContractValidators = {};

function validator(strict: boolean): ValidateFunction {
  if (strict) {
    validators.strict ??= compile(strictContract());
    return validators.strict;
  }
  validators.open ??= compile(contract);
  return validators.open;
}

function formatError(error: ErrorObject): string {
  const extra =
    error.keyword === 'additionalProperties'
      ? ` (${String(error.params.additionalProperty)})`
      : '';
  return `${error.instancePath || '/'} ${error.message ?? error.keyword}${extra}`;
}

/** Contract violations for one support bus event; empty when it conforms. */
export function supportEventContractErrors(
  event: unknown,
  options: { strict?: boolean } = {},
): string[] {
  const validate = validator(options.strict === true);
  if (validate(event)) return [];
  return (validate.errors ?? [])
    .filter((error) => error.keyword !== 'if')
    .map(formatError);
}
