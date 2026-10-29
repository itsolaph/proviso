/**
 * The ship gate: a Jira expression evaluated by the `jira:workflowValidator` module.
 * It only reads the `proviso` issue entity property, so it is fast, deterministic and never calls an LLM.
 *
 * Returns `true` (pass) or a string (fail; Jira shows the string as the error message).
 * Everything is null-safe because an evaluation error fails the transition closed.
 * An issue that has never been checked passes (checks are asynchronous; see README "Known gaps").
 *
 * The manifest must contain exactly this expression; test/validator.test.ts enforces that.
 */
export const VALIDATOR_EXPRESSION =
  "(issue.properties['proviso']?.open ?? 0) == 0" +
  " ? true" +
  " : 'Proviso: ' + issue.properties['proviso'].open + ' open blocking violation'" +
  " + (issue.properties['proviso'].open == 1 ? '' : 's')" +
  " + ((issue.properties['proviso'].top ?? '') == '' ? '' : ' (' + issue.properties['proviso'].top + ')')" +
  " + '. See the Proviso panel.'";

export const VALIDATOR_FALLBACK_MESSAGE =
  'Proviso: this work item has open blocking violations. See the Proviso panel.';

export const VALIDATOR_MODULE_KEY = 'proviso-ship-gate';
