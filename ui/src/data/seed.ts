import type {
  Api, AuditEvent, Binding, Dependency, FindingRef, GlobalEnv, Operation, Outcome, PolicyState, Status, Team, VarRow,
} from '../domain/types'

type VersionRow = [string, Status, string, FindingRef[]?]

function mk(
  slug: string, name: string, desc: string, owner: string, tags: string[], status: Status,
  versions: VersionRow[], ops: string[], auth: string[], fin: FindingRef[],
): Api {
  return {
    slug, name, desc, owner, tags, status, auth, repoUrl: '',
    versions: versions.map(([v, st, age, f]) => ({ v, status: st, age, fin: f ?? fin })),
    ops: ops.map((s): Operation => {
      const [mp, summary = '', flag = ''] = s.split('|')
      const [method, path] = mp.split(' ')
      return { method: method as Operation['method'], path, summary, stream: flag === 'stream' }
    }),
  }
}

export const DEPT: Record<string, string> = {
  'team-payments': 'Payments', 'team-orders': 'Orders', 'team-crm': 'Customer Platform', 'team-billing': 'Billing',
  'team-logistics': 'Logistics', 'team-risk': 'Risk', 'team-treasury': 'Treasury',
}
export const PEOPLE: Record<string, string[]> = {
  payments: ['Lena Fischer', 'Omar Malik'], 'payment-refunds': ['Omar Malik'], 'payment-reconciliation': ['Elena Petrova'],
  'payment-methods': ['Lena Fischer'], 'payment-disputes': ['Marc Dubois'], orders: ['Ana Ruiz', 'Noah Brandt'],
  customers: ['Sofia Marin', 'Daniel Roy'], invoices: ['Julia Sousa'], shipping: ['Tom Keller', 'Ines Costa'],
  stock: ['Tom Keller'], 'legacy-payment-gateway': ['Lena Fischer'], 'old-checkout': ['Ana Ruiz'],
}

export interface SeedState {
  apis: Api[]
  envs: GlobalEnv[]
  bindings: Record<string, Binding[]>
  vars: Record<string, VarRow[]>
  teams: Team[]
  deps: Dependency[]
  audit: AuditEvent[]
  policies: Record<string, PolicyState>
}

const ago = (m: number) => new Date(Date.now() - m * 60000).toTimeString().slice(0, 8)

export function createSeed(): SeedState {
  const apis: Api[] = [
    mk('payments', 'Payments', 'Card and wallet payments for checkout. Create, capture and cancel payments, and read their status.', 'team-payments', ['finance', 'core', 'checkout'], 'published',
      [['2.5.0', 'draft', 'now', [['request-example', 4], ['pagination', 0]]], ['2.4.0', 'published', '3 weeks ago'], ['2.3.2', 'deprecated', '3 months ago'], ['2.3.0', 'retired', '6 months ago']],
      ['GET /payments|List payments', 'POST /payments|Create a payment', 'GET /payments/{id}|Get a payment', 'PATCH /payments/{id}|Update a payment', 'POST /payments/{id}/capture|Capture an authorised payment', 'POST /payments/{id}/cancel|Cancel a payment', 'GET /payments/events|Stream payment events|stream', 'POST /payments/{id}/refunds|Create a refund', 'GET /payments/{id}/refunds|List refunds of a payment', 'DELETE /payments/{id}|'],
      ['bearer'], [['request-example', 4], ['pagination', 0], ['operation-summary', 9]]),
    mk('payment-refunds', 'Payment refunds', 'Full and partial refunds, with status and reason.', 'team-payments', ['finance'], 'published',
      [['1.3.0', 'published', '2 days ago'], ['1.2.0', 'deprecated', '2 months ago']],
      ['GET /refunds|Search refunds by status and date', 'POST /refunds|Create a standalone refund', 'GET /refunds/{refundId}|Get one refund', 'PUT /refunds/{refundId}/reason|Change the reason of a refund'],
      ['bearer'], [['pagination', 0], ['request-example', 1]]),
    mk('payment-reconciliation', 'Payment reconciliation', 'Daily settlement files and matching against payments.', 'team-treasury', ['finance', 'batch'], 'published',
      [['3.0.1', 'published', '5 days ago']],
      ['GET /settlements|List settlement files', 'GET /settlements/{id}|Get a settlement', 'POST /settlements/{id}/match|Match a settlement|', 'GET /mismatches|List mismatches'],
      ['bearer'], [['pagination', 0], ['operation-summary', 2], ['error-responses', 3]]),
    mk('payment-methods', 'Payment methods', 'Stored cards and bank accounts of a customer.', 'team-payments', ['finance', 'core'], 'published',
      [['1.9.0', 'published', '1 week ago']],
      ['GET /methods|List payment methods', 'POST /methods|Store a payment method', 'DELETE /methods/{id}|Remove a payment method'], ['bearer'], []),
    mk('payment-disputes', 'Payment disputes', 'Chargebacks and evidence uploads for card disputes.', 'team-risk', ['finance', 'risk'], 'draft',
      [['0.2.0', 'draft', '1 week ago']],
      ['GET /disputes|List disputes', 'GET /disputes/{id}|Get a dispute', 'POST /disputes/{id}/evidence|Upload evidence', 'POST /disputes/{id}/accept|Accept a dispute'],
      ['bearer'], [['pagination', 0], ['request-example', 2], ['error-responses', 1], ['security', 3], ['operation-summary', 3], ['operation-id', 0]]),
    mk('orders', 'Orders', 'Create, track and cancel customer orders.', 'team-orders', ['retail', 'core'], 'published',
      [['2.1.0', 'published', '1 week ago'], ['2.0.0', 'deprecated', '4 months ago']],
      ['GET /orders|List orders', 'POST /orders|Create an order', 'GET /orders/{id}|Get an order', 'POST /orders/{id}/cancel|Cancel an order', 'GET /orders/{id}/events|List events of an order'],
      ['bearer', 'apiKey'], []),
    mk('customers', 'Customers', 'Profiles, consents and contact preferences.', 'team-crm', ['core'], 'published',
      [['1.9.0', 'published', '1 week ago']],
      ['GET /customers|Search customers', 'GET /customers/{id}|Get a customer', 'PUT /customers/{id}/consents|Replace consents', 'DELETE /customers/{id}|Erase a customer'],
      ['bearer'], [['pagination', 0]]),
    mk('invoices', 'Invoices', 'Issue, send and reconcile customer invoices.', 'team-billing', ['billing'], 'draft',
      [['3.0.0', 'draft', '1 month ago']],
      ['GET /invoices|List invoices', 'POST /invoices|Issue an invoice', 'GET /invoices/{id}|Get an invoice', 'POST /invoices/{id}/send|Send an invoice'],
      ['bearer'], [['pagination', 0], ['request-example', 1], ['request-example', 3], ['security', 2], ['operation-summary', 2], ['error-responses', 3]]),
    mk('shipping', 'Shipping', 'Labels, carriers and tracking for outbound parcels.', 'team-logistics', ['logistics', 'retail'], 'published',
      [['1.2.0', 'published', '2 weeks ago']],
      ['GET /shipments|List shipments', 'POST /shipments|Create a shipment', 'GET /shipments/{id}/label|Get the label', 'GET /shipments/{id}/tracking|Track a shipment'],
      ['apiKey'], [['pagination', 0], ['error-responses', 1], ['security', 2], ['operation-summary', 3]]),
    mk('stock', 'Stock', 'Availability and reservations by warehouse.', 'team-logistics', ['logistics'], 'published',
      [['4.0.0', 'published', '3 days ago']],
      ['GET /stock/{sku}|Get availability', 'POST /reservations|Reserve stock', 'DELETE /reservations/{id}|Release a reservation'],
      ['bearer'], [['request-example', 1], ['error-responses', 2], ['operation-id', 0]]),
    mk('legacy-payment-gateway', 'Legacy payment gateway', 'Replaced by Payments 2.x. Move your integration to it.', 'team-payments', ['finance'], 'deprecated',
      [['0.9.4', 'deprecated', '3 months ago']],
      ['POST /charge|Charge a card', 'POST /refund|Refund a charge', 'GET /status/{id}|Check a charge'],
      ['apiKey'], [['security', 0], ['security', 1], ['operation-id', 0], ['operation-id', 1], ['error-responses', 0], ['error-responses', 1], ['pagination', 2], ['operation-summary', 2]]),
    mk('old-checkout', 'Old checkout', 'Retired. Kept for reference only.', 'team-orders', ['retail'], 'retired',
      [['1.2.0', 'retired', '2 months ago']],
      ['POST /cart|Create a cart', 'POST /cart/{id}/pay|Pay a cart'],
      ['apiKey'], [['security', 0], ['security', 1], ['operation-id', 0], ['operation-id', 1], ['error-responses', 0]]),
  ]
  const audit: AuditEvent[] = (
    [
      [ago(3), 'ok', 'payments', '2.4.0', 'dev', 'GET', '/payments/{id}', 200, 96],
      [ago(5), 'rejected', 'payments', '2.4.0', 'prod', 'POST', '/payments/{id}/capture', 409, 3],
      [ago(8), 'aborted', 'payments', '2.4.0', 'dev', 'GET', '/payments/events', 200, 4100],
      [ago(12), 'rate_limited', 'orders', '2.1.0', 'dev', 'GET', '/orders', 429, 1],
      [ago(16), 'blocked', 'stock', '4.0.0', 'dev', 'GET', '/stock/{sku}', 403, 2],
      [ago(19), 'upstream_error', 'payment-refunds', '1.3.0', 'dev', 'PUT', '/refunds/{refundId}/reason', null, 10000],
      [ago(24), 'ok', 'orders', '2.1.0', 'dev', 'POST', '/orders', 201, 142],
    ] as [string, Outcome, string, string, string, AuditEvent['method'], string, number | null, number][]
  ).map(([t, outcome, slug, v, env, method, path, status, ms]) => ({ t, outcome, slug, v, env, method, path, status, ms, who: '10.2.4.18' }))

  return {
    apis,
    envs: [
      { name: 'dev', desc: 'Development. Safe to experiment.', policy: 'open' },
      { name: 'staging', desc: 'Pre-production, same shape as production.', policy: 'open' },
      { name: 'prod', desc: 'Production. Real customers and real data.', policy: 'confirm' },
    ],
    bindings: {
      payments: [
        { name: 'dev', url: 'https://{{HOST}}/payments/v2', creds: { bearer: 'env://MASON_SECRET_PAYMENTS_DEV_TOKEN' } },
        { name: 'staging', url: 'https://{{HOST}}/payments/v2', creds: { bearer: 'env://MASON_SECRET_PAYMENTS_STG_TOKEN' } },
        { name: 'prod', url: 'https://{{HOST}}/payments/v2', creds: {} },
      ],
      orders: [{ name: 'dev', url: 'https://api.dev.internal/orders/v2', creds: { bearer: 'env://MASON_SECRET_ORDERS_DEV_TOKEN', apiKey: 'env://MASON_SECRET_ORDERS_DEV_KEY' } }],
      'payment-refunds': [{ name: 'dev', url: 'https://api.dev.internal/refunds/v1', creds: { bearer: 'env://MASON_SECRET_REFUNDS_DEV_TOKEN' } }],
    },
    vars: {
      '*': [
        { key: 'TENANT_ID', secret: false, vals: { dev: 'acme-dev', staging: 'acme-stg', prod: 'acme' } },
        { key: 'REGION', secret: false, vals: { dev: 'eu-west-1', staging: 'eu-west-1', prod: 'eu-central-1' } },
      ],
      payments: [
        { key: 'HOST', secret: false, vals: { dev: 'api.dev.internal', staging: 'api.stg.internal', prod: 'api.internal' } },
        { key: 'WEBHOOK_SIGNING_KEY', secret: true, vals: { dev: 'env://MASON_SECRET_PAYMENTS_DEV_WEBHOOK', staging: '', prod: '' } },
      ],
    },
    teams: [
      { slug: 'team-payments', name: 'Payments', members: [{ name: 'Lena Fischer', role: 'owner' }, { name: 'Omar Malik', role: 'member' }] },
      { slug: 'team-orders', name: 'Orders', members: [{ name: 'Ana Ruiz', role: 'owner' }, { name: 'Noah Brandt', role: 'member' }] },
      { slug: 'team-crm', name: 'Customer Platform', members: [{ name: 'Sofia Marin', role: 'owner' }, { name: 'Daniel Roy', role: 'member' }] },
      { slug: 'team-billing', name: 'Billing', members: [{ name: 'Julia Sousa', role: 'owner' }] },
      { slug: 'team-logistics', name: 'Logistics', members: [{ name: 'Tom Keller', role: 'owner' }, { name: 'Ines Costa', role: 'member' }] },
      { slug: 'team-risk', name: 'Risk', members: [{ name: 'Marc Dubois', role: 'owner' }] },
      { slug: 'team-treasury', name: 'Treasury', members: [{ name: 'Elena Petrova', role: 'owner' }] },
    ],
    deps: [
      { api: 'payment-refunds', target: 'legacy-payment-gateway', note: 'Uses the legacy charge lookup during refund reconciliation.' },
      { api: 'old-checkout', target: 'legacy-payment-gateway', note: 'Routes card payments through the legacy gateway.' },
      { api: 'orders', target: 'stock', note: 'Checks stock before confirming an order.' },
      { api: 'shipping', target: 'orders', note: 'Reads order details to create a shipment.' },
    ],
    audit,
    policies: {
      default: { threshold: '', rules: {} },
      'team-payments': { threshold: '80', rules: { 'operation-id': { enabled: true, severity: 'error' }, 'request-example': { enabled: false, severity: 'warning' } } },
      'team-orders': { threshold: '75', rules: { pagination: { enabled: true, severity: 'error' } } },
    },
  }
}
