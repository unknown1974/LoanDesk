import { calculateInterestPaise } from '../interest/interest.engine.js';

export const canEditPeriod = p => (p.interestPaidPaise ?? 0) === 0;

export function revisedPeriod(period, terms) {
  const fixed = terms.fixedInterestPaise != null;
  const method = fixed ? 'fixed' : terms.interestMethod;
  const rateBps = fixed ? undefined : terms.monthlyRateBps;
  const interestDuePaise = calculateInterestPaise({
    principalPaise: period.openingPrincipalPaise, rateBps, fixedInterestPaise: terms.fixedInterestPaise,
    periodStart: period.periodStart, periodEnd: period.periodEnd, method,
  });
  if (period.method === method && period.rateBps == rateBps && period.interestDuePaise === interestDuePaise) return period;
  return { ...period, method, rateBps, interestDuePaise, status: interestDuePaise ? 'open' : 'paid' };
}

// A correction can fall on either side of a paid month. Derive effective dates
// from the final bills and keep the loan's terms for the following period.
export function historyFromBills(rows, future, previous) {
  const history = [];
  const same = (a, b) => a && a.rateBps == b.rateBps && a.fixedInterestPaise == b.fixedInterestPaise && a.method === b.method;
  function add(entry) {
    if (same(history.at(-1), entry)) return;
    const existing = previous.find(h => same(h, entry) && h.effectiveFrom?.getTime() === entry.effectiveFrom.getTime());
    history.push(existing ?? entry);
  }
  for (const row of rows) {
    const fixed = row.method === 'fixed';
    add({ rateBps: fixed ? undefined : row.rateBps, fixedInterestPaise: fixed ? row.interestDuePaise : undefined,
      method: fixed ? 'monthly' : row.method, effectiveFrom: row.periodStart });
  }
  add({ rateBps: future.monthlyRateBps, fixedInterestPaise: future.fixedInterestPaise,
    method: future.interestMethod, effectiveFrom: rows.at(-1)?.periodEnd ?? future.startDate });
  return history;
}
