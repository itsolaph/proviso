/**
 * The ship gate: a Jira expression evaluated by the `jira:workflowValidator` module.
 * It only reads the `tripwire` issue entity property, so it is fast, deterministic and never calls an LLM.
 *
 * Returns `true` (pass) or a string (fail; Jira shows the string as the error message).
 * Everything is null-safe because an evaluation error fails the transition closed.
 * An issue that has never been checked passes (checks are asynchronous; see README "Known gaps").
 *
 * The manifest must contain exactly this expression; test/validator.test.ts enforces that.
 */
export const VALIDATOR_EXPRESSION =
  "(issue.properties['tripwire']?.open ?? 0) == 0" +
  " ? true" +
  " : 'Tripwire: ' + issue.properties['tripwire'].open + ' open blocking violation'" +
  " + (issue.properties['tripwire'].open == 1 ? '' : 's')" +
  " + ((issue.properties['tripwire'].top ?? '') == '' ? '' : ' (' + issue.properties['tripwire'].top + ')')" +
  " + '. See the Tripwire panel.'";

export const VALIDATOR_FALLBACK_MESSAGE =
  'Tripwire: this work item has open blocking violations. See the Tripwire panel.';

export const VALIDATOR_MODULE_KEY = 'tripwire-ship-gate';
