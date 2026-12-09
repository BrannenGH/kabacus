// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
//
// SPDX-License-Identifier: GPL-3.0-or-later

// k6 load test for kabacus-server: an open-model read mix plus a stream of
// writes that take the head from /version into If-Match.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:18080';
const RATE = Number(__ENV.RATE || 100);
const DURATION = __ENV.DURATION || '30s';
const conflicts = new Counter('write_conflicts');

const READS = [
  ['version', '/version'],
  ['transactions_all', '/transactions'],
  ['transactions_page', '/transactions?limit=50'],
  ['transaction_one', '/transactions/42'],
  ['accounts', '/accounts'],
  ['cash_on_hand', '/cash-on-hand'],
  ['register_page', '/register/assets:bank:checking?limit=50'],
  ['register_all', '/register/expenses:groceries'],
  ['income_statement', '/reports/income-statement?from=2024-01-01&to=2025-12-31'],
  ['balance_sheet', '/reports/balance-sheet'],
  ['categories', '/reports/categories?from=2025-01-01&to=2025-12-31'],
  ['payees', '/payees?q=Mar'],
  ['history', '/history'],
];

export const options = {
  scenarios: {
    reads: { executor: 'constant-arrival-rate', rate: RATE, timeUnit: '1s', duration: DURATION,
             preAllocatedVUs: 50, maxVUs: 200, exec: 'reads' },
    writes: { executor: 'constant-arrival-rate', rate: Number(__ENV.WRITE_RATE || 2), timeUnit: '1s',
              duration: DURATION, preAllocatedVUs: 5, maxVUs: 20, exec: 'writes' },
  },
  thresholds: {
    'http_req_duration{scenario:reads}': ['p(95)<500', 'p(99)<1000'],
    'http_req_waiting{scenario:reads}': ['p(95)<500'],
    'http_req_duration{scenario:writes}': ['p(95)<800', 'p(99)<1500'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max', 'count'],
};

export function reads() {
  const [name, path] = READS[Math.floor(Math.random() * READS.length)];
  const res = http.get(BASE + path, { tags: { name } });
  check(res, { 'read 200': (r) => r.status === 200, 'json body': (r) => r.body && r.body.length > 1 });
}

const PAYEES = ['Hy-Vee', 'Fresh Thyme Market', 'Kwik Trip', 'Panera Bread', 'Target'];
export function writes() {
  // The head from /version goes into If-Match; a conflict is tried again.
  for (let attempt = 0; attempt < 3; attempt++) {
    const head = http.get(BASE + '/version', { tags: { name: 'write_head' } }).json('head');
    const body = JSON.stringify({
      date: '2026-11-' + String(1 + Math.floor(Math.random() * 28)).padStart(2, '0'),
      description: PAYEES[Math.floor(Math.random() * PAYEES.length)],
      postings: [{ account: 'expenses:groceries', amount: (5 + Math.random() * 90).toFixed(2) },
                 { account: 'assets:bank:checking' }],
    });
    const res = http.post(BASE + '/transactions', body, {
      headers: { 'content-type': 'application/json', 'If-Match': head },
      tags: { name: 'add_transaction' },
      responseCallback: http.expectedStatuses(201, 409, 412),
    });
    if (res.status === 201) { check(res, { 'write 201': () => true }); return; }
    conflicts.add(1);
    sleep(0.05);
  }
  check(null, { 'write 201': () => false });
}
