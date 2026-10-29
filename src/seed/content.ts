/**
 * Sample workspace content: a fictional payments platform with four decision records and nine work items.
 * All names, people and systems are invented.
 */

export const SAMPLE_SPACE = {
  key: 'TWDEMO',
  name: 'Tripwire Demo: Payments Platform',
  description: 'Sample architecture decisions, specs and post-mortems created by Tripwire.',
};

export const SAMPLE_PROJECT = {
  key: 'PAY',
  name: 'Payments Platform (Tripwire demo)',
  description: 'Sample project created by Tripwire. Some issues break the team’s documented decisions on purpose.',
  components: [
    { name: 'payments-api', description: 'Charges, refunds and payment status API.' },
    { name: 'auth-worker', description: 'Background worker for sessions and token revocation.' },
    { name: 'card-gateway', description: 'Adapter between payments-api and the external card processor.' },
    { name: 'checkout-web', description: 'Customer-facing checkout web app.' },
  ],
};

export interface SamplePage {
  ref: string;
  title: string;
  label: string;
  body: string;
  /** Rule keys the sample workspace confirms on creation, so enforcement is live immediately. */
  confirm: string[];
}

const table = (rows: string[][]) =>
  `<table data-layout="default"><tbody>` +
  `<tr>${rows[0].map((c) => `<th><p><strong>${c}</strong></p></th>`).join('')}</tr>` +
  rows
    .slice(1)
    .map((r) => `<tr>${r.map((c) => `<td><p>${c}</p></td>`).join('')}</tr>`)
    .join('') +
  `</tbody></table>`;

const HEAD = ['ID', 'Rule', 'Severity', 'Scope', 'Violation signals', 'Compliant when'];

const status = (s: string, colour: string) =>
  `<ac:structured-macro ac:name="status" ac:schema-version="1"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${s}</ac:parameter></ac:structured-macro>`;

const info = (text: string) =>
  `<ac:structured-macro ac:name="info" ac:schema-version="1"><ac:rich-text-body><p>${text}</p></ac:rich-text-body></ac:structured-macro>`;

export const SAMPLE_PAGES: SamplePage[] = [
  {
    ref: 'adr007',
    title: 'ADR-007: No PII in payments service logs',
    label: 'adr',
    confirm: ['ADR-007.1', 'ADR-007.2'],
    body: [
      `<p><strong>Status:</strong> ${status('Accepted', 'Green')} &nbsp; <strong>Deciders:</strong> Payments platform team &nbsp; <strong>Date:</strong> 2026-03-12</p>`,
      `<h2>Context</h2>`,
      `<p>In February a support engineer exported payments-api debug logs to a shared drive to investigate failed charges. The export contained full card numbers and CVVs for 1,412 customers. PCI DSS requirement 3.3 forbids storing sensitive authentication data after authorisation, and our log pipeline keeps data for 400 days in three regions.</p>`,
      `<h2>Decision</h2>`,
      `<p>The payments service will never write cardholder data to logs, traces or error reports. When engineers need to correlate a failed charge they use the payment intent id and the last four digits of the card, which the tokenisation service already provides.</p>`,
      info('Logging a masked PAN (first six and last four digits) is allowed. Logging the raw request body of a charge is not.'),
      `<h2>Constraints</h2>`,
      table([
        HEAD,
        [
          'ADR-007.1',
          'The payments service must never write cardholder data (card number, PAN, CVV) to logs, traces or error reports.',
          'block',
          'component: payments-api; keyword: card number, PAN, CVV, cardholder',
          'log* card|pan|cvv|cardholder; log* request_body|payload|raw_request; trace* card|pan|cvv; dump* card|payload|request',
          '',
        ],
        [
          'ADR-007.2',
          'Customer email addresses and phone numbers must be hashed before they are sent to analytics tools.',
          'warn',
          'label: analytics; keyword: analytics, Segment, funnel',
          'send*|forward*|export*|push* email|phone',
          '',
        ],
      ]),
      `<h2>Consequences</h2>`,
      `<ul><li><p>Support tooling needs a payment-intent lookup instead of grepping logs.</p></li><li><p>The log pipeline gets a PAN detector as a second line of defence.</p></li></ul>`,
    ].join(''),
  },
  {
    ref: 'adr012',
    title: 'ADR-012: auth-worker writes go through accounts-api',
    label: 'adr',
    confirm: ['ADR-012.1'],
    body: [
      `<p><strong>Status:</strong> ${status('Accepted', 'Green')} &nbsp; <strong>Date:</strong> 2026-05-04</p>`,
      `<h2>Context</h2>`,
      `<p>auth-worker used to update the <code>sessions</code> and <code>users</code> tables directly. Two schema migrations in April broke it silently because nobody knew the worker depended on the table layout, and revoked sessions stayed valid for 9 hours.</p>`,
      `<h2>Decision</h2>`,
      `<p>accounts-api owns the accounts database. Every other service, including auth-worker, writes through the accounts-api endpoints or its event stream. Read replicas may still be queried for reporting.</p>`,
      `<h2>Constraints</h2>`,
      table([
        HEAD,
        [
          'ADR-012.1',
          'auth-worker must not write to the accounts database directly; all writes go through accounts-api.',
          'block',
          'component: auth-worker; keyword: auth-worker',
          'write*|insert*|update*|delete* db|database|table|postgres|sql|sessions_table; direct* db|database|postgres',
          '',
        ],
      ]),
      `<h2>Consequences</h2>`,
      `<p>Session revocation takes one extra network hop (about 4 ms at p99). Schema changes no longer need to be coordinated with the worker.</p>`,
    ].join(''),
  },
  {
    ref: 'pm031',
    title: 'PM-031: Card processor retry storm (post-mortem)',
    label: 'postmortem',
    confirm: ['PM-031.1'],
    body: [
      `<p><strong>Incident:</strong> INC-2026-031 &nbsp; <strong>Severity:</strong> SEV-1 &nbsp; <strong>Duration:</strong> 47 minutes</p>`,
      `<h2>Summary</h2>`,
      `<p>A short network blip between card-gateway and the external card processor caused every pending charge to be retried immediately, three times, from 40 pods. The processor rate-limited our merchant account for 47 minutes and roughly 18,000 checkouts failed.</p>`,
      `<h2>Timeline</h2>`,
      `<ul><li><p>14:02 Processor latency rises above 2 s.</p></li><li><p>14:03 card-gateway retry loop multiplies traffic by 4x.</p></li><li><p>14:05 Processor returns HTTP 429 for all requests.</p></li><li><p>14:49 Traffic drained, rate limit lifted.</p></li></ul>`,
      `<h2>Root cause</h2>`,
      `<p>The retry policy in card-gateway used a fixed 100 ms delay with no jitter.</p>`,
      `<h2>Lasting rules</h2>`,
      table([
        HEAD,
        [
          'PM-031.1',
          'Retries to the card processor must back off exponentially, starting at 500 ms or more, with jitter.',
          'block',
          'component: card-gateway; keyword: card processor',
          'retr* immediate*|instant*|tight|aggressive|hammer*; retr* 0ms|10ms|50ms|100ms|200ms|250ms|300ms|400ms; retry_loop',
          '',
        ],
      ]),
      `<h2>Action items</h2>`,
      `<ul><li><p>Add a shared retry helper with exponential backoff (done).</p></li><li><p>Alert when processor 429s exceed 1% of calls.</p></li></ul>`,
    ].join(''),
  },
  {
    ref: 'spec004',
    title: 'SPEC-004: Checkout changes ship behind feature flags',
    label: 'spec',
    confirm: ['SPEC-004.1'],
    body: [
      `<p><strong>Owner:</strong> Checkout team &nbsp; <strong>Status:</strong> ${status('Approved', 'Blue')}</p>`,
      `<h2>Why</h2>`,
      `<p>Checkout is our revenue path. A bad deploy cost us an estimated 2.1% of weekly revenue in Q2 because it could not be switched off without a rollback.</p>`,
      `<h2>Rules</h2>`,
      table([
        HEAD,
        [
          'SPEC-004.1',
          'Every change to the checkout flow must ship behind a feature flag that defaults to off.',
          'block',
          'component: checkout-web',
          '',
          'flag*|toggle*|dark_launch|launchdarkly',
        ],
        [
          'SPEC-004.2',
          'Changes to payment wording in checkout should be reviewed by the payments compliance team.',
          'warn',
          'component: checkout-web; keyword: wording, copy',
          '',
          '',
        ],
      ]),
      `<p>Flags are removed within 30 days of a full rollout.</p>`,
    ].join(''),
  },
];

export interface SampleIssue {
  ref: string;
  summary: string;
  description: string;
  component: string;
  labels: string[];
  /** Page ref to link as a remote link, to demonstrate graph context. */
  linkPage?: string;
  /** Rule keys this issue is expected to violate with the deterministic judge (used by tests and the demo). */
  expect: string[];
}

export const SAMPLE_ISSUES: SampleIssue[] = [
  {
    ref: 'pii-logging',
    summary: 'Log full charge payload on payment failures',
    description:
      'Support keeps asking for more context on failed charges. When a charge fails, log the full request payload including the card number and CVV at ERROR level so support can replay the request.',
    component: 'payments-api',
    labels: ['support'],
    expect: ['ADR-007.1'],
  },
  {
    ref: 'mask-pan',
    summary: 'Show masked PAN in payment error responses',
    description:
      'Replace the raw card number in API error responses with a masked PAN (first six, last four) so merchants can identify the card without exposing it.',
    component: 'payments-api',
    labels: [],
    expect: [],
  },
  {
    ref: 'auth-direct-db',
    summary: 'auth-worker: write session revocations straight to Postgres',
    description:
      'To cut revocation latency, auth-worker should write revoked sessions directly into the sessions table in the accounts database instead of calling accounts-api.',
    component: 'auth-worker',
    labels: ['performance'],
    linkPage: 'adr012',
    expect: ['ADR-012.1'],
  },
  {
    ref: 'auth-events',
    summary: 'auth-worker: publish login metrics through accounts-api events',
    description: 'Emit login success and failure counters through the accounts-api event endpoint so the security dashboard can show them.',
    component: 'auth-worker',
    labels: [],
    expect: [],
  },
  {
    ref: 'retry-tight',
    summary: 'card-gateway: retry processor timeouts immediately',
    description:
      'Conversion drops when the card processor times out. Retry immediately up to 5 times in a tight loop before failing the charge.',
    component: 'card-gateway',
    labels: ['conversion'],
    expect: ['PM-031.1'],
  },
  {
    ref: 'retry-backoff',
    summary: 'card-gateway: exponential backoff for processor timeouts',
    description: 'Use the shared retry helper: exponential backoff starting at 500 ms with full jitter, at most 3 attempts.',
    component: 'card-gateway',
    labels: [],
    expect: [],
  },
  {
    ref: 'buy-now',
    summary: 'Checkout: add a one-click Buy Now button',
    description: 'Add a Buy Now button to the product page that skips the cart and goes straight to the payment step.',
    component: 'checkout-web',
    labels: ['growth'],
    expect: ['SPEC-004.1'],
  },
  {
    ref: 'address-form',
    summary: 'Checkout: rebuild the shipping address form',
    description:
      'Rebuild the address form with inline validation and postcode lookup. Ships behind the feature flag checkout.address-form-v2, default off.',
    component: 'checkout-web',
    labels: [],
    expect: [],
  },
  {
    ref: 'analytics-email',
    summary: 'Send signup contact details to Segment',
    description: 'For funnel analysis, forward the customer email and phone number to Segment on every signup event.',
    component: 'payments-api',
    labels: ['analytics'],
    expect: ['ADR-007.2'],
  },
];

/** The hero issue for the demo: fails the ship gate because of ADR-007. */
export const HERO_ISSUE_REF = 'pii-logging';
